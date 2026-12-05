use super::*;
use crate::distribution::domain::shared_mobile::task_queries::{ManualTaskQuery, ManualTaskRow};

pub(super) async fn read(
    pool: &PgPool,
    actor: &Actor,
    query: ManualTaskQuery,
    drafts: bool,
) -> Result<Value> {
    let limit = query.validate()? as usize;
    require(
        !drafts || query.status.is_none(),
        "草稿查询不支持执行状态筛选",
    )?;
    require(drafts || query.draft_id.is_none(), "任务查询不支持草稿定位")?;
    let mut position = query.position()?;
    let mut tx = pool.begin().await?;
    authorize(&mut tx, actor.id, false).await?;
    let observed_at: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT transaction_timestamp()")
            .fetch_one(&mut *tx)
            .await?;
    let mut items = Vec::new();
    loop {
        let mut sql = sqlx::QueryBuilder::<Postgres>::new(if drafts {
            "SELECT to_jsonb(d)||jsonb_build_object('targets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.search_text) ORDER BY ids.n) FROM unnest(d.target_ids) WITH ORDINALITY ids(id,n) JOIN mobile_targets t ON t.id=ids.id),'[]'::jsonb)) FROM mobile_v9_task_drafts d WHERE NOT EXISTS(SELECT 1 FROM mobile_v9_tasks t WHERE t.draft_id=d.id) AND NOT EXISTS(SELECT 1 FROM mobile_v9_previews p WHERE p.draft_id=d.id AND p.plan->>'authorization_kind'='source_route')"
        } else {
            "SELECT to_jsonb(t)||jsonb_build_object('client_kind',d.client_kind,'message_summary',left(d.message,80)) FROM mobile_v9_tasks t JOIN mobile_v9_task_drafts d ON d.id=t.draft_id WHERE t.authorization_kind='manual'"
        });
        let alias = if drafts { "d" } else { "t" };
        if let Some((created_at, id)) = position {
            sql.push(format!(" AND ({alias}.created_at,{alias}.id)<("))
                .push_bind(created_at)
                .push(",")
                .push_bind(id)
                .push(")");
        }
        if let Some(id) = query.draft_id {
            sql.push(" AND d.id=").push_bind(id);
        }
        if let Some(client) = query.client_kind {
            sql.push(" AND d.client_kind=").push_bind(client.as_str());
        }
        if let Some(unit) = query.business_unit_id {
            sql.push(format!(" AND {alias}.business_unit_id="))
                .push_bind(unit);
        }
        if query.without_unit == Some(true) {
            sql.push(format!(" AND {alias}.business_unit_id IS NULL"));
        }
        if let Some(search) = &query.search {
            sql.push(" AND (strpos(lower(d.message),lower(")
                .push_bind(search)
                .push("))>0 OR strpos(")
                .push(format!("{alias}.id::text,"))
                .push_bind(search)
                .push(")>0)");
        }
        if let Some(from) = query.from {
            sql.push(format!(" AND {alias}.created_at>="))
                .push_bind(from);
        }
        if let Some(until) = query.until {
            sql.push(format!(" AND {alias}.created_at<="))
                .push_bind(until);
        }
        sql.push(format!(
            " ORDER BY {alias}.created_at DESC,{alias}.id DESC LIMIT 100"
        ));
        let mut batch: Vec<Value> = sql.build_query_scalar().fetch_all(&mut *tx).await?;
        let exhausted = batch.len() < 100;
        if !drafts {
            task_status::attach(&mut tx, &mut batch).await?;
        }
        for value in batch {
            let created_at =
                serde_json::from_value(value["created_at"].clone()).map_err(|_| Error::Conflict)?;
            position = Some((created_at, uid(&value, "id")?));
            if !drafts
                && query.status.is_some_and(|status| {
                    serde_json::to_value(status).ok().as_ref() != Some(&value["status"])
                })
            {
                continue;
            }
            items.push(if drafts {
                value
            } else {
                serde_json::to_value(
                    serde_json::from_value::<ManualTaskRow>(value).map_err(|_| Error::Conflict)?,
                )
                .map_err(|_| Error::Conflict)?
            });
            if items.len() > limit {
                break;
            }
        }
        if exhausted || items.len() > limit {
            break;
        }
    }
    let has_more = items.len() > limit;
    items.truncate(limit);
    let next_cursor = if has_more {
        items
            .last()
            .map(|value| serde_json::to_string(&(value["created_at"].clone(), value["id"].clone())))
            .transpose()
            .map_err(|_| Error::Conflict)?
    } else {
        None
    };
    tx.commit().await?;
    Ok(
        json!({"id":if drafts {"manual-drafts"} else {"manual-tasks"},"items":items,"has_more":has_more,"next_cursor":next_cursor,"observed_at":observed_at}),
    )
}
