use super::*;
use chrono::{DateTime, Utc};

pub(super) async fn refresh(tx: &mut Tx<'_>, execution: Uuid) -> Result<()> {
    let changed: Option<(Uuid, DateTime<Utc>, DateTime<Utc>)> = sqlx::query_as(
        "WITH projection AS (
            SELECT task.id, task.next_eligible_at AS previous,
                   greatest(task.initial_eligible_at, (
                       SELECT max(grant_row.task_interval_until)
                       FROM mobile_v9_task_items item
                       JOIN mobile_v9_attempts attempt ON attempt.item_id=item.id
                       JOIN mobile_execution_grants grant_row ON grant_row.attempt_id=attempt.id AND grant_row.kind='send'
                       WHERE item.task_id=task.id AND grant_row.task_interval_until IS NOT NULL
                         AND NOT EXISTS (
                             SELECT 1 FROM mobile_execution_rejections rejection
                             WHERE rejection.execution_id=grant_row.id AND rejection.status='capacity_requeued'
                               AND rejection.contradictory_receipt_at IS NULL AND rejection.contradictory_result_id IS NULL
                         )
                   )) AS eligible_at
            FROM mobile_execution_grants issued
            JOIN mobile_v9_attempts attempted ON attempted.id=issued.attempt_id
            JOIN mobile_v9_task_items targeted ON targeted.id=attempted.item_id
            JOIN mobile_v9_tasks task ON task.id=targeted.task_id
            WHERE issued.id=$1 AND issued.task_interval_until IS NOT NULL
        )
        UPDATE mobile_v9_tasks task SET next_eligible_at=projection.eligible_at
        FROM projection WHERE task.id=projection.id AND task.next_eligible_at IS DISTINCT FROM projection.eligible_at
        RETURNING task.id,projection.previous,task.next_eligible_at",
    )
    .bind(execution)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some((task, previous, eligible_at)) = changed {
        tracing::info!(%execution, %task, %previous, %eligible_at, "mobile task send interval changed");
    }
    Ok(())
}
