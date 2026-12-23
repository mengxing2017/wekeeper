use super::*;
use crate::{business::Actor, source_access::domain::projection};
#[derive(Clone)]
pub struct ReceiptsRepository(pub PgPool);
impl crate::source_access::south::port::ProjectionStore for ReceiptsRepository {
    async fn execute(&self, actor: &Actor, command: projection::Command) -> Result<Value> {
        match command {
            projection::Command::List { route, page } => self.list(actor, route, page).await,
            projection::Command::Search { route, query } => self.search(actor, route, query).await,
        }
    }
}
impl ReceiptsRepository {
    async fn list(
        &self,
        actor: &Actor,
        route: String,
        page: crate::business::Page,
    ) -> Result<Value> {
        let (limit, offset) = page.fetch_bounds().map_err(|_| Fault("invalid_page"))?;
        let mut tx = self.0.begin().await?;
        super::routing::administrator(&mut tx, actor.id).await?;
        let fields = "jsonb_build_object('id',r.receipt_id,'event_id',r.event_id,'status',r.status,'reason_code',r.reason_code,'processing_stage',r.processing_stage,'received_at',r.received_at,'updated_at',r.updated_at,'revision',r.processing_revision,'sending',r.sending,'summary_version',r.summary_version,'summary_revision',r.summary_revision,'summary_total',r.summary_total)";
        let rows: Vec<Value> = sqlx::query_scalar(&format!("SELECT {fields} FROM source_receipts r WHERE r.route_id=$1 ORDER BY r.received_at DESC,r.receipt_id DESC LIMIT $2 OFFSET $3"))
            .bind(&route).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
        crate::audit::record(
            &mut tx,
            actor,
            "source.receipts.read",
            actor.id,
            json!({"route_id":route}),
        )
        .await
        .map_err(|_| Fault("temporarily_unavailable"))?;
        tx.commit().await?;
        Ok(
            json!({"items":rows.iter().take(limit as usize - 1).collect::<Vec<_>>(),"has_more":rows.len() >= limit as usize}),
        )
    }
    async fn search(
        &self,
        actor: &Actor,
        route: String,
        query: projection::ReceiptQuery,
    ) -> Result<Value> {
        query.validate()?;
        ensure(!route.is_empty() && route.len() <= 256, "invalid_request")?;
        let filter_key = query.filter_key();
        let cursor: Option<projection::ReceiptCursor> = query
            .cursor
            .as_deref()
            .map(|value| {
                let bytes = decode(value).map_err(|_| Fault("cursor_stale"))?;
                let cursor: projection::ReceiptCursor =
                    serde_json::from_slice(&bytes).map_err(|_| Fault("cursor_stale"))?;
                ensure(
                    cursor.route == route && cursor.filters == filter_key,
                    "cursor_stale",
                )?;
                Ok::<_, Fault>(cursor)
            })
            .transpose()?;
        let mut tx = self.0.begin().await?;
        super::routing::administrator(&mut tx, actor.id).await?;
        sqlx::query("SET LOCAL statement_timeout = '5s'")
            .execute(&mut *tx)
            .await?;
        let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM source_routes WHERE route_id=$1) OR EXISTS(SELECT 1 FROM source_receipts WHERE route_id=$1)").bind(&route).fetch_one(&mut *tx).await?;
        ensure(exists, "not_found")?;
        let info:Option<(String,Option<String>)>=sqlx::query_as("SELECT r.route_name,(SELECT c.unit_name FROM source_credentials c WHERE c.source_id=r.source_id LIMIT 1) FROM source_routes r WHERE r.route_id=$1").bind(&route).fetch_optional(&mut *tx).await?;
        let is_content = query.search_kind.as_deref() == Some("content");
        if is_content {
            let incomplete:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM source_receipts WHERE route_id=$1 AND NOT source_content_indexed)").bind(&route).fetch_one(&mut *tx).await?;
            ensure(!incomplete, "source_search_index_incomplete")?;
        }
        let content = if is_content {
            query.search.as_deref()
        } else {
            None
        };
        let grams = content.map(|value| projection::scoped_content_grams(&route, value));
        let event = if query.search_kind.as_deref() == Some("event_id") {
            Some(
                Uuid::parse_str(query.search.as_deref().unwrap_or_default())
                    .map_err(|_| Fault("invalid_request"))?,
            )
        } else {
            None
        };
        let limit = query.page_size.unwrap_or(30);
        // Build only the active predicates: nullable OR predicates can force a
        // generic plan to scan an entire route instead of using the GIN index.
        let mut sql = sqlx::QueryBuilder::<Postgres>::new(
            r#"SELECT jsonb_build_object('id',r.receipt_id,'event_id',r.event_id,'status',r.status,'reason_code',r.reason_code,'processing_stage',r.processing_stage,'received_at',r.received_at,'updated_at',r.updated_at,'revision',r.processing_revision,'sending',r.sending,'summary_version',r.summary_version,'summary_revision',r.summary_revision,'summary_total',r.summary_total,'source_content',i.source_content) AS value,CASE WHEN i.source_content IS NULL THEN i.request_body ELSE NULL END AS request_body
            FROM source_receipts r LEFT JOIN source_inbox i ON i.receipt_id=r.receipt_id WHERE r.route_id="#,
        );
        sql.push_bind(&route);
        if let Some(stage) = &query.processing_stage {
            sql.push(" AND r.processing_stage=").push_bind(stage);
        }
        if let Some(event) = event {
            sql.push(" AND r.event_id=").push_bind(event);
        }
        if let (Some(content), Some(grams)) = (content, grams.as_ref()) {
            sql.push(" AND i.source_content_grams @> ")
                .push_bind(grams)
                .push(" AND strpos(i.source_content,")
                .push_bind(content)
                .push(")>0");
        }
        if let Some(cursor) = &cursor {
            sql.push(" AND (r.received_at,r.receipt_id)<(")
                .push_bind(cursor.received_at)
                .push(",")
                .push_bind(cursor.receipt_id)
                .push(")");
        }
        sql.push(" ORDER BY r.received_at DESC,r.receipt_id DESC LIMIT ")
            .push_bind(limit + 1);
        let rows = sql.build().fetch_all(&mut *tx).await?;
        let more = rows.len() > limit as usize;
        let mut items = Vec::new();
        for row in rows.into_iter().take(limit as usize) {
            let mut value: Value = row.get("value");
            if value["source_content"].is_null() {
                let raw: Option<Vec<u8>> = row.get("request_body");
                if let Some(content) = raw
                    .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok())
                    .and_then(|v| {
                        v.pointer("/data/attributes/content")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                    })
                {
                    value["source_content"] = json!(content);
                }
            }
            value["source_content_state"] = json!(if value["source_content"].is_string() {
                "available"
            } else {
                "unavailable"
            });
            items.push(value);
        }
        let next_cursor = if more {
            let last = items.last().ok_or(Fault("temporarily_unavailable"))?;
            let cursor = projection::ReceiptCursor {
                route: route.clone(),
                filters: filter_key,
                received_at: serde_json::from_value(last["received_at"].clone())
                    .map_err(|_| Fault("temporarily_unavailable"))?,
                receipt_id: serde_json::from_value(last["id"].clone())
                    .map_err(|_| Fault("temporarily_unavailable"))?,
            };
            Some(encode(
                &serde_json::to_vec(&cursor).map_err(|_| Fault("temporarily_unavailable"))?,
            ))
        } else {
            None
        };
        crate::audit::record(
            &mut tx,
            actor,
            "source.receipts.read",
            actor.id,
            json!({"route_id":route,"search_kind":query.search_kind}),
        )
        .await
        .map_err(|_| Fault("temporarily_unavailable"))?;
        tx.commit().await?;
        let (route_name, caller_name) = info.map(|(r, c)| (Some(r), c)).unwrap_or((None, None));
        serde_json::to_value(projection::ReceiptQueryResult {
            items,
            has_more: more,
            next_cursor,
            route_name,
            caller_name,
        })
        .map_err(|_| Fault("temporarily_unavailable"))
    }
}
