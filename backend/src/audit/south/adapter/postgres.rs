use crate::business::{Actor, Result};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
pub async fn record(
    tx: &mut PgConnection,
    a: &Actor,
    action: &str,
    object: Uuid,
    detail: Value,
) -> Result<()> {
    record_raw(tx, a, action, object, detail).await?;
    Ok(())
}
pub(crate) async fn record_raw(
    tx: &mut PgConnection,
    a: &Actor,
    action: &str,
    object: Uuid,
    detail: Value,
) -> std::result::Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO audit_events(id,actor_id,action,object_id,detail,request_id) VALUES($1,$2,$3,$4,$5,$6)").bind(Uuid::now_v7()).bind(a.id).bind(action).bind(object).bind(detail).bind(&a.request_id).execute(tx).await?;
    Ok(())
}
pub async fn list(
    pool: &PgPool,
    search: Option<&str>,
    limit: i64,
    offset: i64,
) -> Result<Vec<Value>> {
    let search = search
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    Ok(sqlx::query_scalar("SELECT to_jsonb(e) FROM audit_events e WHERE ($1::text IS NULL OR action ILIKE $1 OR actor_id::text ILIKE $1 OR object_id::text ILIKE $1 OR request_id ILIKE $1) ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3").bind(search).bind(limit).bind(offset).fetch_all(pool).await?)
}
