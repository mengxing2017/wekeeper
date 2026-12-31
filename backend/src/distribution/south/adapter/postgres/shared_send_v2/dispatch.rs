//! Fixed-rate database reconciliation; no task owns a waiting thread or connection.
use super::*;
use crate::distribution::domain::shared_mobile::candidate_scheduling::CandidateReadiness;
use crate::distribution::domain::shared_mobile::execution::{
    dispatch_terminal, replacement_reason,
};
use chrono::{DateTime, Utc};
impl Repository {
    pub async fn reconcile_dispatch(&self) -> Result<()> {
        {
            let mut tx = self.0.begin().await?;
            guard(&mut tx).await?;
            execution::apply_results(&mut tx).await?;
            busy_feedback::expire(&mut tx).await?;
            let released: Vec<Uuid> = sqlx::query_scalar("UPDATE mobile_execution_grants SET session_closed=true WHERE NOT session_closed AND execute_before<=clock_timestamp() RETURNING device_id").fetch_all(&mut *tx).await?;
            for device in released {
                wake_device_queue(&mut tx, device).await?;
            }
            sqlx::query("UPDATE mobile_execution_grants SET state='superseded',session_closed=true WHERE kind='inspection' AND state='active' AND result_deadline_at<=clock_timestamp()").execute(&mut *tx).await?;
            tx.commit().await?;
        }
        let ids: Vec<Uuid> = sqlx::query_scalar(
            "WITH recovery AS MATERIALIZED (
                 SELECT item_id, min(probe_after) AS due_at, accepted_at, position
                 FROM mobile_v9_ready_recoveries GROUP BY item_id, accepted_at, position
             ), free_devices AS MATERIALIZED (
                 SELECT p.id, s.credential_generation FROM device_control_presence p JOIN device_control_sessions s ON s.device_id=p.id
                 WHERE p.state='online' AND s.connected AND s.transport='wss' AND s.runtime_epoch IS NOT NULL
                   AND NOT EXISTS (SELECT 1 FROM mobile_device_execution_occupancy o WHERE o.device_id=p.id)
             ), due AS (
                 SELECT ds.item_id, ds.next_retry_at AS due_at,
                        CASE WHEN ds.reason IN ('device_capacity_wait','fairness_queue_wait') THEN 1 ELSE 0 END AS lane,
                        NULL::timestamptz AS accepted_at, NULL::integer AS position,
                        CASE WHEN ds.reason IN ('device_capacity_wait','fairness_queue_wait') THEN EXISTS (
                             SELECT 1 FROM mobile_v9_dispatch_scopes sc JOIN free_devices d
                             ON sc.candidates @> jsonb_build_array(jsonb_build_object('device_id',d.id,'credential_generation',d.credential_generation))
                             WHERE sc.item_id=ds.item_id
                        ) ELSE false END AS free_candidate
                 FROM mobile_v9_dispatch_state ds
                 WHERE ds.next_retry_at<=statement_timestamp()
                   AND ds.state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')
                   AND NOT EXISTS (SELECT 1 FROM recovery WHERE item_id=ds.item_id)
                 UNION ALL
                 SELECT item_id, due_at, 2, accepted_at, position, false FROM recovery
             ), ordered AS (
                 SELECT *, row_number() OVER (PARTITION BY lane ORDER BY free_candidate DESC,accepted_at,position,due_at,item_id) AS ordinal
                 FROM due
             )
             SELECT item_id FROM ordered
             ORDER BY ordinal>33, free_candidate DESC, CASE WHEN lane=2 THEN accepted_at ELSE due_at END, position, item_id
             LIMIT 100",
        )
        .fetch_all(&self.0)
        .await?;
        for id in ids {
            let mut tx = self.0.begin().await?;
            if !sqlx::query_scalar::<_, bool>("SELECT pg_try_advisory_xact_lock(78234610243)")
                .fetch_one(&mut *tx)
                .await?
            {
                continue;
            }
            sqlx::query("SET LOCAL statement_timeout='2s'")
                .execute(&mut *tx)
                .await?;
            // The due set may have changed before this writer acquired the lock.
            let due: Option<(DateTime<Utc>, Option<DateTime<Utc>>)> = sqlx::query_as("SELECT next_retry_at,capacity_woken_at FROM mobile_v9_dispatch_state WHERE item_id=$1 AND next_retry_at<=clock_timestamp() AND state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')")
                .bind(id).fetch_optional(&mut *tx).await?;
            let scheduled = due.is_some();
            if !scheduled {
                let recoverable: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM mobile_v9_ready_recoveries WHERE item_id=$1)",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
                if !recoverable {
                    continue;
                }
            }
            let operation = records::begin_evaluation(&self.0, id).await?;
            if let Some(op) = operation {
                records::context(&mut tx, "wekeeper.mobile_operation", op).await?;
            }
            match reconcile(&mut tx, id).await {
                Ok(()) => {
                    let timing = if let Some((_, Some(_))) = due {
                        sqlx::query_as::<_, (DateTime<Utc>, bool)>("SELECT ds.evaluated_at,EXISTS(SELECT 1 FROM mobile_v9_attempts a JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=ds.item_id AND a.current AND g.assigned_at>=transaction_timestamp()) FROM mobile_v9_dispatch_state ds WHERE ds.item_id=$1")
                            .bind(id).fetch_optional(&mut *tx).await?
                    } else {
                        None
                    };
                    tx.commit().await?;
                    if let Some((deadline, released)) = due {
                        let committed_at = Utc::now();
                        let overdue_ms = (committed_at - deadline).num_milliseconds().max(0);
                        if let (Some(released), Some((evaluated, granted))) = (released, timing) {
                            tracing::debug!(item=%id, overdue_ms,
                                release_to_evaluation_ms=(evaluated-released).num_milliseconds().max(0),
                                release_to_grant_commit_ms=?granted.then(|| (committed_at-released).num_milliseconds().max(0)),
                                "mobile capacity rechecked");
                        } else {
                            tracing::debug!(item=%id, overdue_ms, "mobile dispatch rechecked");
                        }
                    }
                }
                Err(error) => {
                    tx.rollback().await?;
                    let mut retry = self.0.begin().await?;
                    guard(&mut retry).await?;
                    let retry_at: Option<chrono::DateTime<chrono::Utc>> = if scheduled {
                        sqlx::query_scalar("UPDATE mobile_v9_dispatch_state SET infrastructure_failures=least(infrastructure_failures+1,4),next_retry_at=clock_timestamp()+make_interval(secs=>least(60,5*power(2,infrastructure_failures+1))::double precision) WHERE item_id=$1 AND state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed') RETURNING next_retry_at").bind(id).fetch_optional(&mut *retry).await?
                    } else {
                        dispatch_recovery::back_off(&mut retry, id).await?
                    };
                    if let Some(op) = operation {
                        sqlx::query("UPDATE mobile_dispatch_operations SET result='retrying',reason_code=$2,finished_at=clock_timestamp(),retry_at=$3 WHERE id=$1 AND result='started'").bind(op).bind(records::failure(&error)).bind(retry_at).execute(&mut *retry).await?;
                        sqlx::query("INSERT INTO mobile_v9_dispatch_events(intake_id,item_id,operation_id,kind,reason,result,evidence) SELECT intake_id,$2,id,'evaluation_failed',$3,'retrying',jsonb_build_object('step','dispatch_reconcile') FROM mobile_dispatch_operations WHERE id=$1").bind(op).bind(id).bind(records::failure(&error)).execute(&mut *retry).await?;
                    }
                    retry.commit().await?;
                    tracing::warn!(%error,item=%id,"execution dispatch infrastructure error; retry backed off");
                }
            }
        }
        Ok(())
    }
}
pub(super) async fn wake_device_queue(tx: &mut Tx<'_>, device: Uuid) -> Result<()> {
    sqlx::query("WITH waiting AS (SELECT ds.item_id FROM mobile_v9_dispatch_state ds JOIN mobile_v9_dispatch_scopes sc ON sc.item_id=ds.item_id WHERE ds.state='waiting_resources' AND ds.reason IN ('device_capacity_wait','fairness_queue_wait') AND ds.infrastructure_failures=0 AND sc.candidates @> jsonb_build_array(jsonb_build_object('device_id',$1::uuid)) AND NOT EXISTS (SELECT 1 FROM mobile_device_execution_occupancy WHERE device_id=$1) ORDER BY ds.next_retry_at,ds.item_id LIMIT 100 FOR UPDATE OF ds SKIP LOCKED) UPDATE mobile_v9_dispatch_state ds SET next_retry_at=least(ds.next_retry_at,statement_timestamp()),capacity_woken_at=coalesce(ds.capacity_woken_at,statement_timestamp()) FROM waiting WHERE ds.item_id=waiting.item_id")
        .bind(device).execute(&mut **tx).await?;
    Ok(())
}
pub(super) async fn wake_business_queue(tx: &mut Tx<'_>, attempt: Uuid) -> Result<()> {
    sqlx::query("WITH released AS MATERIALIZED (
        SELECT item.target_id,plan.device_id,charge.budget_root,quota.dimension_key AS unit_key
        FROM mobile_v9_attempts a JOIN mobile_v9_task_items item ON item.id=a.item_id
        JOIN mobile_v9_plans plan ON plan.id=a.plan_id
        JOIN mobile_v9_quota_reservations quota ON quota.attempt_id=a.id AND quota.dimension_key LIKE '%:total'
        LEFT JOIN mobile_execution_grants grant_row ON grant_row.attempt_id=a.id
        LEFT JOIN mobile_execution_resource_charges charge ON charge.execution_id=grant_row.id
        WHERE a.id=$1
    ), waiting AS (
        SELECT ds.item_id FROM mobile_v9_dispatch_state ds
        JOIN mobile_v9_task_items i ON i.id=ds.item_id JOIN mobile_v9_tasks t ON t.id=i.task_id
        JOIN mobile_v9_dispatch_scopes sc ON sc.item_id=i.id
        WHERE ds.state='waiting_resources' AND ds.reason IN ('business_scheme_wait','quota_wait')
          AND ds.infrastructure_failures=0 AND ds.next_retry_at>statement_timestamp()
          AND EXISTS (SELECT 1 FROM released r WHERE CASE
                WHEN ds.wait_detail->>'scope'='binding' THEN EXISTS (
                    SELECT 1 FROM jsonb_array_elements(sc.candidates) candidate JOIN mobile_device_target_bindings binding
                    ON binding.id=(candidate->>'binding_id')::uuid WHERE binding.budget_root=r.budget_root)
                WHEN ds.wait_detail->>'reason' IN ('execution_paused','outside_allowed_window') THEN false
                ELSE r.unit_key=coalesce('unit:'||t.business_unit_id::text,'unassigned_manual')||':total'
                    AND CASE ds.wait_detail->>'scope'
                        WHEN 'target' THEN i.target_id=r.target_id
                        WHEN 'device' THEN sc.candidates @> jsonb_build_array(jsonb_build_object('device_id',r.device_id))
                        ELSE true END
              END)
        ORDER BY t.created_at,i.position,ds.item_id LIMIT 100 FOR UPDATE OF ds SKIP LOCKED
    ) UPDATE mobile_v9_dispatch_state ds SET next_retry_at=statement_timestamp() FROM waiting WHERE ds.item_id=waiting.item_id")
        .bind(attempt).execute(&mut **tx).await?;
    Ok(())
}
pub(super) async fn status(tx: &mut Tx<'_>, item: Uuid, state: &str, reason: &str) -> Result<()> {
    status_with_detail(tx, item, state, reason, None).await
}
pub(super) async fn status_with_detail(
    tx: &mut Tx<'_>,
    item: Uuid,
    state: &str,
    reason: &str,
    detail: Option<device::BusinessBlock>,
) -> Result<()> {
    sqlx::query("UPDATE mobile_v9_dispatch_state SET revision=revision+CASE WHEN (state,reason,wait_detail) IS DISTINCT FROM ($2,$3,$4) THEN 1 ELSE 0 END,state=$2,reason=$3,wait_detail=$4,infrastructure_failures=0,next_retry_at=CASE WHEN $2 IN ('completed','stopped','confirmation_expired','dispatch_failed') THEN NULL ELSE clock_timestamp()+interval '5 seconds' END,finished_at=CASE WHEN $2 IN ('completed','stopped','confirmation_expired','dispatch_failed') THEN coalesce(finished_at,clock_timestamp()) ELSE finished_at END,updated_at=CASE WHEN (state,reason,wait_detail) IS DISTINCT FROM ($2,$3,$4) THEN clock_timestamp() ELSE updated_at END WHERE item_id=$1").bind(item).bind(state).bind(reason).bind(detail.map(|block| json!(block))).execute(&mut **tx).await?;
    if dispatch_terminal(state) {
        dispatch_recovery::forget(tx, item, None).await?;
    }
    Ok(())
}
async fn presence_offline(tx: &mut Tx<'_>, device: Uuid) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM device_control_presence WHERE id=$1 AND state='offline')",
    )
    .bind(device)
    .fetch_one(&mut **tx)
    .await?)
}
pub(super) async fn ready(
    tx: &mut Tx<'_>,
    candidate: &Value,
    item: Uuid,
    observe: bool,
) -> Result<CandidateReadiness> {
    let facts:Value=sqlx::query_scalar("SELECT jsonb_build_object('presence',(SELECT state FROM device_control_presence WHERE id=$1),'enabled',d.enabled,'generation',d.credential_generation,'expected_generation',$2::bigint,'connection_available',EXISTS(SELECT 1 FROM device_control_sessions s JOIN device_credentials c ON c.device_id=s.device_id AND c.generation=s.credential_generation WHERE s.device_id=d.id AND s.connected AND s.transport='wss' AND s.runtime_epoch IS NOT NULL AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()+make_interval(secs=>$3::int)),'busy',(SELECT jsonb_build_object('execution_id',execution_id,'attempt_id',attempt_id,'execute_before',execute_before,'reported_busy',reported_busy) FROM mobile_device_execution_occupancy WHERE device_id=$1 ORDER BY reported_busy DESC,assigned_at LIMIT 1)) FROM execution_devices d WHERE id=$1")
        .bind(uid(candidate,"device_id")?).bind(candidate["credential_generation"].as_i64()).bind(crate::distribution::domain::shared_mobile::execution::ExecutionTimingPolicy::SEND.grant_window_seconds).fetch_optional(&mut **tx).await?.unwrap_or(json!({}));
    let reported_busy = facts["busy"]["reported_busy"] == true;
    let reason =
        crate::distribution::domain::shared_mobile::dispatch_records::candidate_reason(&facts);
    let reason = if reported_busy && matches!(reason, "device_offline" | "device_presence_unknown")
    {
        "device_busy"
    } else {
        reason
    };
    let reason = if matches!(reason, "passed" | "device_busy")
        && !resource_budgets::check(tx, uid(candidate, "binding_id")?).await?
    {
        "resource_budget_unavailable"
    } else if matches!(reason, "passed" | "device_busy")
        && !reported_busy
        && facts["connection_available"] != true
    {
        "delivery_connection_unavailable"
    } else {
        reason
    };
    let other_execution = if reported_busy {
        true
    } else if let Some(execution) = facts["busy"]["execution_id"].as_str() {
        sqlx::query_scalar::<_, bool>("SELECT NOT EXISTS(SELECT 1 FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE g.id=$1 AND a.item_id=$2)")
            .bind(execution.parse::<Uuid>().map_err(|_| Error::Conflict)?).bind(item).fetch_one(&mut **tx).await?
    } else {
        false
    };
    let readiness = CandidateReadiness::from_reason(reason, other_execution);
    if observe {
        records::check(
            tx,
            uid(candidate, "device_id")?,
            "candidate_readiness",
            readiness.reason(),
            facts,
        )
        .await?;
    }
    Ok(readiness)
}
pub(super) async fn reconcile(tx: &mut Tx<'_>, item: Uuid) -> Result<()> {
    let previous: Option<String> =
        sqlx::query_scalar("SELECT nullif(current_setting('wekeeper.mobile_operation',true),'')")
            .fetch_one(&mut **tx)
            .await?;
    let evaluation: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM mobile_dispatch_operations WHERE id=$1 AND kind='evaluate'",
    )
    .bind(previous.as_deref().and_then(|s| s.parse::<Uuid>().ok()))
    .fetch_optional(&mut **tx)
    .await?;
    let op = if let Some(op) = evaluation {
        Some(op)
    } else {
        let op = Uuid::now_v7();
        let inserted=sqlx::query("INSERT INTO mobile_dispatch_operations(id,intake_id,kind,round_no,attempt_id) SELECT $1,i.id,'evaluate',least(d.completed_rounds+1,3),a.id FROM mobile_dispatch_intakes i JOIN mobile_v9_dispatch_state d ON d.item_id=i.item_id JOIN mobile_v9_attempts a ON a.item_id=i.item_id AND a.current WHERE i.item_id=$2").bind(op).bind(item).execute(&mut **tx).await?.rows_affected();
        if inserted > 0 { Some(op) } else { None }
    };
    if let Some(op) = op {
        records::context(tx, "wekeeper.mobile_operation", op).await?;
    }
    reconcile_inner(tx, item).await?;
    sqlx::query(
        "UPDATE mobile_v9_dispatch_state SET evaluated_at=clock_timestamp(),capacity_woken_at=NULL WHERE item_id=$1",
    )
    .bind(item)
    .execute(&mut **tx)
    .await?;
    if let Some(op) = op {
        sqlx::query("UPDATE mobile_dispatch_operations o SET result=d.state,reason_code=d.reason,finished_at=clock_timestamp(),retry_at=d.next_retry_at FROM mobile_v9_dispatch_state d WHERE o.id=$1 AND d.item_id=$2").bind(op).bind(item).execute(&mut **tx).await?;
    }
    sqlx::query("SELECT set_config('wekeeper.mobile_operation',$1,true)")
        .bind(previous.unwrap_or_default())
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn reconcile_inner(tx: &mut Tx<'_>, item: Uuid) -> Result<()> {
    let row:Value=sqlx::query_scalar("SELECT to_jsonb(a)||jsonb_build_object('plan',p.plan,'snapshot_id',p.snapshot_id,'target_id',i.target_id,'task_id',t.id,'stopped',t.stopped,'authorization_kind',t.authorization_kind,'expired',t.confirmed_until<=clock_timestamp(),'candidates',sc.candidates,'candidate_cursor',ds.candidate_cursor,'dispatch_state',ds.state,'dispatch_reason',ds.reason,'deferred_candidate_ids',ds.deferred_candidate_ids,'completed_rounds',ds.completed_rounds,'round_origin',ds.round_origin,'due',ds.next_retry_at<=clock_timestamp(),'eligible',a.not_before<=clock_timestamp() AND t.next_eligible_at<=clock_timestamp()) FROM mobile_v9_task_items i JOIN mobile_v9_tasks t ON t.id=i.task_id JOIN mobile_v9_attempts a ON a.item_id=i.id AND a.current JOIN mobile_v9_plans p ON p.id=a.plan_id JOIN mobile_v9_dispatch_scopes sc ON sc.item_id=i.id JOIN mobile_v9_dispatch_state ds ON ds.item_id=i.id WHERE i.id=$1 FOR UPDATE OF a,ds").bind(item).fetch_one(&mut **tx).await?;
    if dispatch_terminal(row["dispatch_state"].as_str().unwrap_or("")) {
        return Ok(());
    }
    let recovered: Vec<Uuid> =
        sqlx::query_scalar("SELECT device_id FROM mobile_v9_ready_recoveries WHERE item_id=$1")
            .bind(item)
            .fetch_all(&mut **tx)
            .await?;
    let early = row["due"] != true;
    if early && recovered.is_empty() {
        return Ok(());
    }
    let aid = uid(&row, "id")?;
    if row["stopped"] == true || row["expired"] == true {
        sqlx::query("UPDATE mobile_execution_grants SET state='superseded',superseded_reason=$2 WHERE attempt_id=$1 AND state='active'").bind(aid).bind("task_not_active").execute(&mut **tx).await?;
        return status(
            tx,
            item,
            if row["stopped"] == true {
                "stopped"
            } else {
                "confirmation_expired"
            },
            "task_not_active",
        )
        .await;
    }
    let sent:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_v9_attempts a LEFT JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=$1 AND (a.state IN ('observed_sent','manually_confirmed_sent') OR g.result_body->>'outcome'='observed_sent'))").bind(item).fetch_one(&mut **tx).await?;
    if sent {
        sqlx::query("UPDATE mobile_execution_grants g SET state='superseded' FROM mobile_v9_attempts a WHERE a.item_id=$1 AND g.attempt_id=a.id AND g.state='active'").bind(item).execute(&mut **tx).await?;
        return status(tx, item, "completed", "result_recorded").await;
    }
    let issued: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM mobile_execution_grants WHERE attempt_id=$1)",
    )
    .bind(aid)
    .fetch_one(&mut **tx)
    .await?;
    let failures = candidate_results::failures(tx, item).await?;
    let current_closed = failures.contains_key(&uid(&row["plan"], "device_id")?);
    let approved = row["candidates"].as_array().ok_or(Error::Conflict)?;
    for candidate in approved {
        if let Some(failure) = failures.get(&uid(candidate, "device_id")?) {
            candidate_results::record(tx, item, failure).await?;
        }
    }
    if early {
        return dispatch_candidates::reconcile(tx, &row, issued, &recovered, true).await;
    }
    if row["eligible"] != true && !issued && !current_closed {
        dispatch_candidates::pause_round(tx, item).await?;
        return status(tx, item, "scheduling", "business_interval").await;
    }
    if issued
        && !matches!(
            row["dispatch_reason"].as_str(),
            Some(
                "device_capacity_wait"
                    | "fairness_queue_wait"
                    | "business_interval"
                    | "business_scheme_wait"
                    | "quota_wait"
            )
        )
    {
        dispatch_candidates::resume_round(tx, item).await?;
    }
    let grant:Option<Value>=sqlx::query_scalar("SELECT (to_jsonb(g)-'envelope')||jsonb_build_object('deadline_reached',CASE WHEN accepted_at IS NULL AND result_id IS NULL THEN receipt_deadline_at ELSE result_deadline_at END<=clock_timestamp()) FROM mobile_execution_grants g WHERE attempt_id=$1").bind(aid).fetch_optional(&mut **tx).await?;
    if grant
        .as_ref()
        .is_some_and(|value| value["superseded_reason"] == "device_busy")
    {
        if row["eligible"] != true {
            if busy_feedback::occupied(tx, uid(&row["plan"], "device_id")?).await? {
                return status(tx, item, "waiting_resources", "device_capacity_wait").await;
            }
            return status(tx, item, "scheduling", "business_interval").await;
        }
        return dispatch_candidates::reconcile(tx, &row, true, &recovered, false).await;
    }
    let state = row["state"].as_str().ok_or(Error::Conflict)?;
    let outcome = grant
        .as_ref()
        .and_then(|g| g["result_body"]["outcome"].as_str())
        .or(
            if matches!(
                state,
                "failed_before_call" | "invalidated" | "verified_not_sent"
            ) {
                Some("failed")
            } else {
                None
            },
        );
    // Delivery is a durable execution fact. New-assignment checks (business policy,
    // heartbeat freshness, etc.) cannot cancel an already delivered packet.
    // A disconnected phone can still hand off to an unvisited authorized
    // candidate, but a singleton must retain its full result-wait deadline.
    let available = if grant.is_some() {
        let has_successor = row["candidate_cursor"].as_u64().ok_or(Error::Conflict)?
            < row["candidates"].as_array().ok_or(Error::Conflict)?.len() as u64
            || !row["deferred_candidate_ids"]
                .as_array()
                .ok_or(Error::Conflict)?
                .is_empty();
        !has_successor || !presence_offline(tx, uid(&row["plan"], "device_id")?).await?
    } else {
        true
    };
    let mut reason = replacement_reason(
        available,
        outcome,
        grant
            .as_ref()
            .is_some_and(|g| g["deadline_reached"] == true),
    );
    if grant.is_none() && current_closed {
        reason = Some("candidate_execution_finished");
    }
    if reason == Some("result_timeout")
        && grant
            .as_ref()
            .is_some_and(|g| g["accepted_at"].is_null() && g["result_id"].is_null())
    {
        reason = Some("receipt_timeout");
    }
    if let Some(issued) = &grant
        && issued["state"] == "superseded"
        && matches!(
            issued["superseded_reason"].as_str(),
            Some("receipt_timeout" | "delivery_write_failed")
        )
    {
        reason = Some(if issued["superseded_reason"] == "receipt_timeout" {
            "receipt_timeout"
        } else {
            "delivery_write_failed"
        });
    }
    if reason.is_none() && grant.is_some() {
        return status(
            tx,
            item,
            "executing",
            if grant
                .as_ref()
                .is_some_and(|value| value["accepted_at"].is_null() && value["result_id"].is_null())
            {
                "awaiting_receipt"
            } else {
                "awaiting_result"
            },
        )
        .await;
    }
    if let Some(reason) = reason.filter(|_| grant.is_some()) {
        sqlx::query("UPDATE mobile_execution_grants SET state='superseded',superseded_reason=$2 WHERE attempt_id=$1 AND state='active'").bind(aid).bind(reason).execute(&mut **tx).await?;
        sqlx::query("UPDATE mobile_v9_quota_reservations SET state='risk_held' WHERE attempt_id=$1 AND state='reserved'").bind(aid).execute(&mut **tx).await?;
        sqlx::query("UPDATE mobile_v9_attempts a SET termination_reason=$2,state=CASE WHEN a.state IN ('queued','leased') AND EXISTS(SELECT 1 FROM mobile_execution_grants g WHERE g.attempt_id=a.id AND g.result_id IS NULL) THEN 'unknown' ELSE a.state END,revision=revision+CASE WHEN a.state IN ('queued','leased') AND EXISTS(SELECT 1 FROM mobile_execution_grants g WHERE g.attempt_id=a.id AND g.result_id IS NULL) THEN 1 ELSE 0 END WHERE id=$1")
            .bind(aid).bind(reason).execute(&mut **tx).await?;
        if row["dispatch_state"] != "waiting_resources" {
            event(
                tx,
                item,
                &row,
                "assignment_failed",
                Some(uid(&row["plan"], "device_id")?),
                reason,
            )
            .await?;
        }
    }
    dispatch_candidates::reconcile(tx, &row, grant.is_some(), &recovered, false).await
}
pub(super) async fn event(
    tx: &mut Tx<'_>,
    item: Uuid,
    row: &Value,
    kind: &str,
    device: Option<Uuid>,
    reason: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO mobile_v9_dispatch_events(item_id,round_no,kind,device_id,attempt_id,reason) VALUES($1,$2,$3,$4,$5,$6)")
        .bind(item).bind(row["completed_rounds"].as_i64().ok_or(Error::Conflict)? as i32+1).bind(kind).bind(device).bind(uid(row,"id")?).bind(reason).execute(&mut **tx).await?;
    Ok(())
}
pub(super) async fn replace(
    tx: &mut Tx<'_>,
    old: &Value,
    candidate: &Value,
    source: &str,
    reason: &str,
) -> Result<Uuid> {
    require(
        !candidate_results::failures(tx, uid(old, "item_id")?)
            .await?
            .contains_key(&uid(candidate, "device_id")?),
        "candidate_execution_finished",
    )?;
    let aid = Uuid::now_v7();
    let pid = Uuid::now_v7();
    let mut plan = candidate.clone();
    for k in [
        "schema",
        "intent_id",
        "item_id",
        "message",
        "content_digest",
        "selection_policy",
        "between_targets_seconds",
        "policy_id",
    ] {
        plan[k] = old["plan"][k].clone();
    }
    plan["attempt_id"] = json!(aid);
    sqlx::query(
        "UPDATE mobile_v9_attempts SET current=false,revision=revision+1 WHERE id=$1 AND current",
    )
    .bind(uid(old, "id")?)
    .execute(&mut **tx)
    .await?;
    sqlx::query("INSERT INTO mobile_v9_plans(id,item_id,target_id,device_id,snapshot_id,plan,digest,content_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(pid).bind(uid(old,"item_id")?).bind(uid(old,"target_id")?).bind(uid(&plan,"device_id")?).bind(uid(old,"snapshot_id")?).bind(&plan).bind(digest(&plan)?).bind(plan["content_digest"].as_str()).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO mobile_v9_attempts(id,item_id,plan_id,attempt_no,confirmed_by) VALUES($1,$2,$3,$4,$5)")
        .bind(aid).bind(uid(old,"item_id")?).bind(pid).bind(old["attempt_no"].as_i64().ok_or(Error::Conflict)? as i32+1).bind(uid(old,"confirmed_by")?).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO mobile_v9_reassignments(id,old_attempt_id,new_attempt_id,actor_id,reason,source) VALUES($1,$2,$3,$4,$5,$6)")
        .bind(Uuid::now_v7()).bind(uid(old,"id")?).bind(aid).bind(uid(old,"confirmed_by")?).bind(reason).bind(source).execute(&mut **tx).await?;
    Ok(aid)
}
