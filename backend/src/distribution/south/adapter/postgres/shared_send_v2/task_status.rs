//! Batch observations for list and detail; outcome precedence lives in the domain.
use super::*;
pub(super) async fn attach(tx: &mut Tx<'_>, tasks: &mut [Value]) -> Result<()> {
    let ids: Vec<Uuid> = tasks
        .iter()
        .map(|task| uid(task, "id"))
        .collect::<Result<_>>()?;
    let rows: Vec<(Uuid, Value)> = sqlx::query_as("SELECT i.task_id,jsonb_build_object('dispatch_state',ds.state,'attempt_state',a.state,'sent',EXISTS(SELECT 1 FROM mobile_v9_attempts sent LEFT JOIN mobile_execution_grants g ON g.attempt_id=sent.id WHERE sent.item_id=i.id AND (sent.state IN ('observed_sent','manually_confirmed_sent') OR g.result_body->>'outcome'='observed_sent'))) FROM mobile_v9_task_items i JOIN mobile_v9_attempts a ON a.item_id=i.id AND a.current LEFT JOIN mobile_v9_dispatch_state ds ON ds.item_id=i.id WHERE i.task_id=ANY($1)").bind(&ids).fetch_all(&mut **tx).await?;
    let risks: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT i.task_id FROM mobile_v9_attempts a JOIN mobile_v9_task_items i ON i.id=a.item_id WHERE i.task_id=ANY($1) AND a.state='unknown'").bind(&ids).fetch_all(&mut **tx).await?;
    for task in tasks {
        let id = uid(task, "id")?;
        task.as_object_mut()
            .ok_or(Error::Conflict)?
            .remove("initial_eligible_at");
        let targets: Vec<TaskTargetProgress> = rows
            .iter()
            .filter(|(task_id, _)| *task_id == id)
            .map(|(_, value)| serde_json::from_value(value.clone()).map_err(|_| Error::Conflict))
            .collect::<Result<_>>()?;
        task["status"] =
            serde_json::to_value(TaskStatus::project(task["stopped"] == true, &targets))
                .map_err(|_| Error::Conflict)?;
        task["target_count"] = json!(targets.len());
        task["completed_count"] = json!(
            targets
                .iter()
                .filter(|target| target.sent
                    || matches!(
                        target.attempt_state.as_str(),
                        "observed_sent" | "manually_confirmed_sent"
                    ))
                .count()
        );
        task["historical_risk"] = json!(risks.contains(&id));
    }
    Ok(())
}
