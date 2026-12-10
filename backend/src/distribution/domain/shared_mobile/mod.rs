//! Device execution has no official customer-group or sending-account identity.
use crate::business::{Result, require};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MobileClient {
    Wecom,
    Wechat,
}
impl MobileClient {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Wecom => "wecom",
            Self::Wechat => "wechat",
        }
    }
    pub fn capability(self) -> &'static str {
        match self {
            Self::Wecom => "wecom.group_text",
            Self::Wechat => "wechat.group_text",
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TargetInput {
    pub client_kind: MobileClient,
    pub search_text: String,
    #[serde(default)]
    pub remark: String,
    #[serde(default)]
    pub duplicate_confirmation: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DuplicateConfirmation {
    pub id: Uuid,
    pub confirmation_required: bool,
    pub duplicate_confirmation: String,
}
impl TargetInput {
    pub fn validate(&self) -> Result<()> {
        validate_text(&self.search_text, 1, 256, 1024)?;
        validate_text(&self.remark, 0, 2000, 8000)?;
        Ok(())
    }
}
pub fn validate_text(value: &str, min: usize, max: usize, bytes: usize) -> Result<()> {
    require(
        (min..=max).contains(&value.chars().count()) && value.len() <= bytes,
        "文字长度不合法",
    )?;
    require(
        value == value.trim() && !value.chars().any(char::is_control),
        "请移除首尾空白、换行或控制字符",
    )
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SharedBindingInput {
    pub target_id: Uuid,
    pub device_ids: Vec<Uuid>,
}
impl SharedBindingInput {
    pub fn validate(&self) -> Result<()> {
        require(!self.target_id.is_nil(), "请选择目标群")?;
        require(
            !self.device_ids.is_empty() && self.device_ids.len() <= 100,
            "请选择 1–100 台设备",
        )?;
        let ids: std::collections::BTreeSet<_> = self.device_ids.iter().collect();
        require(
            ids.len() == self.device_ids.len() && self.device_ids.iter().all(|id| !id.is_nil()),
            "设备不可重复或为空",
        )?;
        Ok(())
    }
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SharedBindingUpdate {
    pub expected_revision: i64,
    pub enabled: bool,
    pub max_calls: Option<i64>,
    pub valid_until: Option<chrono::DateTime<chrono::Utc>>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RevisionInput {
    pub expected_revision: i64,
    pub reason: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn locator_preserves_internal_whitespace_and_unicode() {
        let v = TargetInput {
            client_kind: MobileClient::Wecom,
            search_text: "家长  A群🦦".into(),
            remark: String::new(),
            duplicate_confirmation: None,
        };
        v.validate().unwrap();
        assert_eq!(v.search_text, "家长  A群🦦");
        for bad in [" ", " 群", "群 ", "群\n名", "群\u{0}名"] {
            assert!(validate_text(bad, 1, 256, 1024).is_err());
        }
        assert!(validate_text(&"🦦".repeat(256), 1, 256, 1024).is_ok());
        assert!(validate_text(&"🦦".repeat(257), 1, 256, 1024).is_err());
    }
    #[test]
    fn group_name_alone_can_create_and_update_a_target() {
        let input: TargetInput = serde_json::from_value(
            serde_json::json!({"client_kind":"wecom","search_text":"通知群"}),
        )
        .unwrap();
        input.validate().unwrap();
        let update: TargetUpdate = serde_json::from_value(serde_json::json!({"client_kind":"wecom","search_text":"通知群","expected_revision":1,"remark":"","enabled":true})).unwrap();
        assert_eq!(update.search_text, input.search_text);
    }
    #[test]
    fn targets_reject_official_and_sender_identity_fields() {
        for field in [
            "exact_name",
            "alias",
            "wecom_group_id",
            "sender_account_id",
            "identity_mode",
        ] {
            let value = serde_json::json!({"search_text":"群",field:"forbidden"});
            assert!(serde_json::from_value::<TargetInput>(value).is_err());
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TargetUpdate {
    pub client_kind: MobileClient,
    pub expected_revision: i64,
    pub search_text: String,
    pub remark: String,
    pub enabled: bool,
}

#[cfg(test)]
mod shared_binding_tests {
    use super::*;
    #[test]
    fn binding_wire_rejects_retired_authorization_and_search_fields() {
        let value =
            serde_json::json!({"target_id":Uuid::from_u128(1),"device_ids":[Uuid::from_u128(2)]});
        let input: SharedBindingInput = serde_json::from_value(value.clone()).unwrap();
        input.validate().unwrap();
        assert_eq!(serde_json::to_value(&input).unwrap(), value);
        for field in ["grant_id", "sender_account_id", "search_text_override"] {
            let mut bad = value.clone();
            bad[field] = serde_json::json!("retired");
            assert!(serde_json::from_value::<SharedBindingInput>(bad).is_err());
        }
        let update = serde_json::json!({"expected_revision":1,"enabled":true,"max_calls":null,"valid_until":null});
        assert_eq!(
            serde_json::to_value(
                serde_json::from_value::<SharedBindingUpdate>(update.clone()).unwrap()
            )
            .unwrap(),
            update
        );
        for retired in [serde_json::Value::Null, serde_json::json!("旧搜索词")] {
            let mut bad = update.clone();
            bad["search_text_override"] = retired;
            assert!(serde_json::from_value::<SharedBindingUpdate>(bad.clone()).is_err());
            bad = value.clone();
            bad["search_text_override"] = serde_json::Value::Null;
            assert!(serde_json::from_value::<SharedBindingInput>(bad).is_err());
        }
        let mut duplicate = value;
        duplicate["device_ids"] = serde_json::json!([Uuid::from_u128(2), Uuid::from_u128(2)]);
        assert!(
            serde_json::from_value::<SharedBindingInput>(duplicate)
                .unwrap()
                .validate()
                .is_err()
        );
        assert!(
            serde_json::from_value::<TargetInput>(
                serde_json::json!({"search_text":"群","device_ids":[]})
            )
            .is_err()
        );
    }
}

pub mod shared_send_v2;

pub mod business_scheme;
pub mod candidate_scheduling;

pub mod execution;

pub mod dispatch_records;
pub mod task_queries;

#[cfg(test)]
mod mobile_client_tests {
    use super::*;
    #[test]
    fn group_type_is_explicit_and_closed_for_both_clients() {
        for kind in ["wecom", "wechat"] {
            let value = serde_json::json!({"client_kind":kind,"search_text":"同名通知群"});
            let target: TargetInput = serde_json::from_value(value).unwrap();
            target.validate().unwrap();
            assert_eq!(target.client_kind.as_str(), kind);
            assert_eq!(
                target.client_kind.capability(),
                format!("{kind}.group_text")
            );
        }
        for kind in [
            serde_json::Value::Null,
            serde_json::json!("automation"),
            serde_json::json!("personal_location"),
        ] {
            assert!(
                serde_json::from_value::<TargetInput>(
                    serde_json::json!({"client_kind":kind,"search_text":"通知群"})
                )
                .is_err()
            );
        }
        assert!(
            serde_json::from_value::<TargetInput>(serde_json::json!({"search_text":"通知群"}))
                .is_err()
        );
    }
}
