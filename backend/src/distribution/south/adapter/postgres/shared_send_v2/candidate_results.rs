use super::*;
use crate::distribution::domain::shared_mobile::execution::closes_candidate;
use std::collections::BTreeMap;

#[derive(sqlx::FromRow)]
pub(super) struct Failure {
    pub device_id: Uuid,
    pub attempt_id: Uuid,
    pub execution_id: Uuid,
    pub result_id: Uuid,
    pub outcome: String,
    reason: String,
}

pub(super) async fn failures(tx: &mut Tx<'_>, item: Uuid) -> Result<BTreeMap<Uuid, Failure>> {
    let results: Vec<Failure> = sqlx::query_as("SELECT p.device_id,a.id AS attempt_id,g.id AS execution_id,g.result_id,g.result_body->>'outcome' AS outcome,coalesce(g.result_body->>'reason','') AS reason FROM mobile_v9_attempts a JOIN mobile_v9_plans p ON p.id=a.plan_id JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=$1 AND g.result_id IS NOT NULL ORDER BY g.result_received_at,g.id")
        .bind(item).fetch_all(&mut **tx).await?;
    Ok(results
        .into_iter()
        .filter(|result| closes_candidate(&result.outcome))
        .map(|result| (result.device_id, result))
        .collect())
}

pub(super) async fn record(tx: &mut Tx<'_>, item: Uuid, failure: &Failure) -> Result<()> {
    let inserted = sqlx::query("INSERT INTO mobile_v9_dispatch_events(item_id,round_no,kind,device_id,attempt_id,execution_id,reason,result,evidence) SELECT $1,least(completed_rounds+1,3),'candidate_execution_finished',$2,$3,$4,'candidate_execution_finished','excluded',$5 FROM mobile_v9_dispatch_state WHERE item_id=$1 AND NOT EXISTS(SELECT 1 FROM mobile_v9_dispatch_events WHERE item_id=$1 AND execution_id=$4 AND kind='candidate_execution_finished')")
        .bind(item).bind(failure.device_id).bind(failure.attempt_id).bind(failure.execution_id)
        .bind(json!({"result_id":failure.result_id,"outcome":failure.outcome}))
        .execute(&mut **tx).await?.rows_affected();
    if inserted > 0 {
        let reason_code = match failure.reason.as_str() {
            "wecom_not_logged_in"
            | "wechat_not_logged_in"
            | "wecom_verification_required"
            | "wechat_verification_required"
            | "device_unavailable"
            | "accessibility_required"
            | "adapter_incompatible"
            | "local_execution_failed" => failure.reason.as_str(),
            _ => "device_reported_failure",
        };
        tracing::info!(%item, device=%failure.device_id, attempt=%failure.attempt_id, execution=%failure.execution_id, result=%failure.result_id, outcome=%failure.outcome, reason_code, decision="candidate_execution_finished", "final failure closes target candidate");
    }
    Ok(())
}
