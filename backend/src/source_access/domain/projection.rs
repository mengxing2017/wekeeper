//! Text fingerprints, internal processing views and machine acceptance facts.
use super::*;
pub fn fingerprint(event: &Event) -> String {
    #[derive(Serialize)]
    struct Payload<'a> {
        algorithm: &'static str,
        event_type: &'a str,
        content: &'a str,
    }
    digest(
        &serde_json::to_vec(&Payload {
            algorithm: "source-payload/2",
            event_type: &event.event_type,
            content: &event.content,
        })
        .expect("serializing fixed payload"),
    )
}
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Sending {
    pub pending: i64,
    pub sent: i64,
    pub failed: i64,
    pub unknown: i64,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptStatus {
    Received,
    Applied,
    Rejected,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub event_id: Uuid,
    pub status: ReceiptStatus,
    pub reason_code: Option<String>,
    pub processing_stage: String,
    pub received_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
    pub sending: Option<Sending>,
}
/// Machine-visible immutable acceptance fact, independent of processing outcomes.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AcceptanceReceipt {
    pub event_id: Uuid,
    pub status: AcceptanceStatus,
    pub received_at: chrono::DateTime<chrono::Utc>,
}
#[derive(Debug, Serialize, Deserialize)]
pub enum AcceptanceStatus {
    #[serde(rename = "received")]
    Received,
}
/// Immutable unigrams and bigrams provide indexed candidates for short and
/// long literal substring searches; exact matching is still checked in SQL.
pub fn content_grams(content: &str) -> Vec<String> {
    let chars: Vec<char> = content.chars().collect();
    let mut grams = std::collections::BTreeSet::new();
    for (index, ch) in chars.iter().enumerate() {
        grams.insert(ch.to_string());
        if let Some(next) = chars.get(index + 1) {
            grams.insert(format!("{ch}{next}"));
        }
    }
    grams.into_iter().collect()
}
/// Include the route in each index token so a common word in other routes
/// does not enlarge the candidate set for this route.
pub fn scoped_content_grams(route: &str, content: &str) -> Vec<String> {
    content_grams(content)
        .into_iter()
        .map(|gram| format!("{}:{route}{gram}", route.len()))
        .collect()
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReceiptQuery {
    pub search_kind: Option<String>,
    pub search: Option<String>,
    pub processing_stage: Option<String>,
    pub cursor: Option<String>,
    pub page_size: Option<i64>,
}
impl ReceiptQuery {
    pub fn validate(&self) -> Result<()> {
        ensure(
            (1..=100).contains(&self.page_size.unwrap_or(30)),
            "invalid_page",
        )?;
        if let Some(stage) = &self.processing_stage {
            ensure(
                matches!(
                    stage.as_str(),
                    "received" | "delegation_pending" | "task_created" | "not_dispatched"
                ),
                "invalid_request",
            )?;
        }
        match (&self.search_kind, &self.search) {
            (None, None) => {}
            (Some(kind), Some(search)) => {
                ensure(
                    !search.trim().is_empty()
                        && search.chars().count() <= 200
                        && !search.contains('\0'),
                    "invalid_request",
                )?;
                match kind.as_str() {
                    "content" => {}
                    "event_id" => {
                        Uuid::parse_str(search).map_err(|_| Fault("invalid_request"))?;
                    }
                    _ => return Err(Fault("invalid_request")),
                }
            }
            _ => return Err(Fault("invalid_request")),
        }
        if let Some(cursor) = &self.cursor {
            ensure(cursor.len() <= 2048, "cursor_stale")?;
        }
        Ok(())
    }
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReceiptCursor {
    pub route: String,
    pub filters: String,
    pub received_at: chrono::DateTime<chrono::Utc>,
    pub receipt_id: Uuid,
}
impl ReceiptQuery {
    pub fn filter_key(&self) -> String {
        digest(
            &serde_json::to_vec(&(
                &self.search_kind,
                &self.search,
                &self.processing_stage,
                self.page_size.unwrap_or(30),
            ))
            .expect("fixed receipt query"),
        )
    }
}
#[derive(Debug, Serialize, Deserialize)]
pub struct ReceiptQueryResult {
    pub items: Vec<serde_json::Value>,
    pub has_more: bool,
    pub next_cursor: Option<String>,
    pub route_name: Option<String>,
    pub caller_name: Option<String>,
}
pub enum Command {
    List {
        route: String,
        page: crate::business::Page,
    },
    Search {
        route: String,
        query: ReceiptQuery,
    },
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn semantic_fingerprint_is_independent_of_transport_identity_and_preserves_text() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/source-projection.json"
        ))
        .unwrap();
        let mut event: Event = serde_json::from_value(fixture["event"].clone()).unwrap();
        let expected = fingerprint(&event);
        assert_eq!(expected, fixture["sha256"]);
        event.event_id = Uuid::new_v4();
        event.occurred_at = chrono::Utc::now();
        assert_eq!(fingerprint(&event), expected);
        event.content.push(' ');
        assert_ne!(fingerprint(&event), expected);
    }
    #[test]
    fn all_receipt_projection_states_roundtrip_with_typed_rust_serialization() {
        let fixtures: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/source-receipt-projection.json"
        ))
        .unwrap();
        for value in fixtures {
            let typed: Receipt = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(serde_json::to_value(typed).unwrap(), value);
        }
    }
    #[test]
    fn receipt_search_contract_and_grams() {
        let query: ReceiptQuery = serde_json::from_value(
            serde_json::json!({"search_kind":"content","search":"通知","page_size":30}),
        )
        .unwrap();
        assert!(query.validate().is_ok());
        assert_eq!(serde_json::to_value(&query).unwrap()["search"], "通知");
        assert!(content_grams("通知🙂").contains(&"知🙂".to_string()));
        let route_a = scoped_content_grams("a", "通知");
        let route_b = scoped_content_grams("a:通", "知");
        assert!(!route_a.iter().any(|gram| route_b.contains(gram)));
        let result = ReceiptQueryResult {
            items: vec![],
            has_more: false,
            next_cursor: None,
            route_name: Some("单位".into()),
            caller_name: None,
        };
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["route_name"], "单位");
        assert!(value["next_cursor"].is_null());
        let invalid: ReceiptQuery =
            serde_json::from_value(serde_json::json!({"search_kind":"event_id","search":"short"}))
                .unwrap();
        assert!(invalid.validate().is_err());
        assert!(
            serde_json::from_value::<ReceiptQuery>(serde_json::json!({"unexpected":true})).is_err()
        );
    }
    #[test]
    fn receipt_shared_fixture() {
        let value: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/source-receipt-v2.json"
        ))
        .unwrap();
        let typed: AcceptanceReceipt =
            serde_json::from_value(value["data"]["attributes"].clone()).unwrap();
        assert_eq!(
            serde_json::to_value(typed).unwrap(),
            value["data"]["attributes"]
        );
    }
}
