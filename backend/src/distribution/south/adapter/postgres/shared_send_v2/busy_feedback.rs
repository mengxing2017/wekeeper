use super::*;
use crate::distribution::domain::device_control::{
    ExecutionRejection, ExecutionRejectionStatus, ExecutionSlotReleaseStatus,
};

pub(super) async fn occupied(tx: &mut Tx<'_>, device: Uuid) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM mobile_device_execution_occupancy WHERE device_id=$1)",
    )
    .bind(device)
    .fetch_one(&mut **tx)
    .await?)
}

pub(in crate::distribution::south::adapter::postgres) async fn reject(
    tx: &mut Tx<'_>,
    credential: &Credential,
    rejection: ExecutionRejection,
) -> Result<ExecutionRejectionStatus> {
    use ExecutionRejectionStatus::{CapacityRequeued, Conflict, LateIgnored};

    let execution = rejection.execution_id;
    let blocker = rejection.blocking_execution_id;
    let transmission = rejection.transmission_id;
    let row: Option<(Uuid, Uuid, chrono::DateTime<chrono::Utc>, String)> = sqlx::query_as(
        "SELECT a.id,a.item_id,g.assigned_at,CASE
            WHEN g.accepted_at IS NOT NULL OR g.result_id IS NOT NULL THEN 'conflict'
            WHEN NOT a.current OR g.state<>'active' OR g.session_closed OR t.stopped
                OR least(g.receipt_deadline_at,g.execute_before,t.confirmed_until)<=clock_timestamp()
                OR ds.state IN ('completed','stopped','confirmation_expired','dispatch_failed')
                OR EXISTS(SELECT 1 FROM mobile_v9_attempts sent LEFT JOIN mobile_execution_grants result
                    ON result.attempt_id=sent.id WHERE sent.item_id=a.item_id
                    AND (sent.state IN ('observed_sent','manually_confirmed_sent') OR result.result_body->>'outcome'='observed_sent'))
                THEN 'late_ignored'
            ELSE 'capacity_requeued' END
         FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id
         JOIN mobile_v9_task_items i ON i.id=a.item_id JOIN mobile_v9_tasks t ON t.id=i.task_id
         JOIN mobile_v9_dispatch_state ds ON ds.item_id=a.item_id
         JOIN mobile_delivery_exchanges x ON x.id=$4 AND x.execution_id=g.id AND x.attempt_id=a.id
            AND x.device_id=g.device_id AND x.generation=g.credential_generation
            AND x.transport='wss' AND x.connection_id IS NOT NULL AND x.connection_epoch IS NOT NULL
            AND x.result='granted'
         JOIN mobile_execution_grants blocker ON blocker.id=$5 AND blocker.device_id=g.device_id AND blocker.id<>g.id
         WHERE g.id=$1 AND g.device_id=$2 AND g.credential_generation=$3 AND g.kind='send'",
    )
    .bind(execution).bind(credential.device_id).bind(credential.generation).bind(transmission).bind(blocker)
    .fetch_optional(&mut **tx).await?;
    let Some((attempt, item, assigned_at, status)) = row else {
        return Ok(Conflict);
    };
    if let Some((previous_blocker, previous_status)) = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT blocking_execution_id,status::text FROM mobile_execution_rejections WHERE execution_id=$1",
    )
    .bind(execution).fetch_optional(&mut **tx).await?
    {
        return Ok(match (previous_blocker == blocker, previous_status.as_str()) {
            (true, "capacity_requeued") => CapacityRequeued,
            (true, "late_ignored") => LateIgnored,
            _ => Conflict,
        });
    }
    sqlx::query("INSERT INTO mobile_execution_rejections(execution_id,transmission_id,blocking_execution_id,status) VALUES($1,$2,$3,$4::text::mobile_execution_rejection_status)")
        .bind(execution).bind(transmission).bind(blocker).bind(&status).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO mobile_v9_dispatch_events(intake_id,item_id,round_no,kind,device_id,attempt_id,execution_id,delivery_request_id,reason,result,evidence)
         SELECT x.intake_id,ds.item_id,least(ds.completed_rounds+1,3),'busy_rejected',x.device_id,x.attempt_id,x.execution_id,x.id,'device_busy',$4,jsonb_build_object('blocking_execution_id',$3::uuid)
         FROM mobile_v9_dispatch_state ds JOIN mobile_delivery_exchanges x ON x.id=$2 WHERE ds.item_id=$1")
        .bind(item).bind(transmission).bind(blocker).bind(&status).execute(&mut **tx).await?;
    if status != "capacity_requeued" {
        return Ok(if status == "late_ignored" {
            LateIgnored
        } else {
            Conflict
        });
    }

    sqlx::query("UPDATE mobile_execution_grants SET state='superseded',superseded_reason='device_busy',session_closed=true WHERE id=$1")
        .bind(execution).execute(&mut **tx).await?;
    sqlx::query("UPDATE mobile_execution_delivery_outbox SET finished_at=coalesce(finished_at,clock_timestamp()) WHERE execution_id=$1")
        .bind(execution).execute(&mut **tx).await?;
    sqlx::query("UPDATE mobile_v9_attempts SET state='invalidated',invalidation_reason='device_busy',invalidated_at=clock_timestamp(),revision=revision+1 WHERE id=$1")
        .bind(attempt).execute(&mut **tx).await?;
    sqlx::query("UPDATE mobile_v9_quota_reservations SET state='released' WHERE attempt_id=$1 AND state='reserved'")
        .bind(attempt).execute(&mut **tx).await?;
    send_interval::refresh(tx, execution).await?;
    sqlx::query("INSERT INTO mobile_execution_slot_feedback(execution_id,device_id,blocked_until)
         SELECT id,device_id,clock_timestamp()+interval '600 seconds' FROM mobile_execution_grants
         WHERE id=$1 AND result_id IS NULL
         ON CONFLICT(execution_id) DO UPDATE SET blocked_until=EXCLUDED.blocked_until
         WHERE mobile_execution_slot_feedback.released_at IS NULL
           AND (mobile_execution_slot_feedback.blocked_until IS NULL OR mobile_execution_slot_feedback.blocked_until<=clock_timestamp())")
        .bind(blocker).execute(&mut **tx).await?;
    dispatch_candidates::pause_round_at(tx, item, Some(assigned_at)).await?;
    dispatch::status(tx, item, "waiting_resources", "device_capacity_wait").await?;
    sqlx::query("UPDATE mobile_v9_dispatch_state SET deferred_candidate_ids=CASE WHEN $2=ANY(deferred_candidate_ids) THEN deferred_candidate_ids ELSE array_append(deferred_candidate_ids,$2) END,next_retry_at=clock_timestamp() WHERE item_id=$1")
        .bind(item).bind(credential.device_id).execute(&mut **tx).await?;
    dispatch::wake_device_queue(tx, credential.device_id).await?;
    Ok(CapacityRequeued)
}

pub(in crate::distribution::south::adapter::postgres) async fn release(
    tx: &mut Tx<'_>,
    device: Uuid,
    execution: Uuid,
) -> Result<ExecutionSlotReleaseStatus> {
    let changed = sqlx::query("INSERT INTO mobile_execution_slot_feedback(execution_id,device_id,released_at)
         SELECT id,device_id,clock_timestamp() FROM mobile_execution_grants WHERE id=$1 AND device_id=$2
         ON CONFLICT(execution_id) DO UPDATE SET blocked_until=NULL,released_at=EXCLUDED.released_at
         WHERE mobile_execution_slot_feedback.released_at IS NULL")
        .bind(execution).bind(device).execute(&mut **tx).await?.rows_affected() > 0;
    if changed {
        dispatch::wake_device_queue(tx, device).await?;
    } else if !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM mobile_execution_slot_feedback WHERE execution_id=$1 AND device_id=$2 AND released_at IS NOT NULL)")
        .bind(execution).bind(device).fetch_one(&mut **tx).await?
    {
        return Ok(ExecutionSlotReleaseStatus::Conflict);
    }
    Ok(ExecutionSlotReleaseStatus::Released)
}

pub(super) async fn expire(tx: &mut Tx<'_>) -> Result<()> {
    let devices: Vec<Uuid> = sqlx::query_scalar("WITH expired AS (UPDATE mobile_execution_slot_feedback SET blocked_until=NULL WHERE blocked_until<=clock_timestamp() RETURNING device_id) SELECT DISTINCT device_id FROM expired")
        .fetch_all(&mut **tx).await?;
    for device in devices {
        dispatch::wake_device_queue(tx, device).await?;
    }
    Ok(())
}

pub(super) async fn result_releases_slot(
    tx: &mut Tx<'_>,
    device: Uuid,
    execution: Uuid,
) -> Result<()> {
    if sqlx::query("UPDATE mobile_execution_slot_feedback SET blocked_until=NULL,released_at=clock_timestamp() WHERE execution_id=$1 AND released_at IS NULL")
        .bind(execution).execute(&mut **tx).await?.rows_affected() > 0
    {
        dispatch::wake_device_queue(tx, device).await?;
    }
    Ok(())
}

pub(super) async fn record_contradiction(
    tx: &mut Tx<'_>,
    execution: Uuid,
    result: Option<(Uuid, &str)>,
) -> Result<bool> {
    let contradiction = match result {
        Some((id, outcome)) => sqlx::query_scalar::<_, Uuid>("UPDATE mobile_execution_rejections SET contradictory_result_id=coalesce(contradictory_result_id,$2),contradictory_result_outcome=coalesce(contradictory_result_outcome,$3),contradictory_result_at=coalesce(contradictory_result_at,clock_timestamp()) WHERE execution_id=$1 AND status='capacity_requeued' RETURNING execution_id")
            .bind(execution).bind(id).bind(outcome).fetch_optional(&mut **tx).await?,
        None => sqlx::query_scalar::<_, Uuid>("UPDATE mobile_execution_rejections SET contradictory_receipt_at=coalesce(contradictory_receipt_at,clock_timestamp()) WHERE execution_id=$1 AND status='capacity_requeued' RETURNING execution_id")
            .bind(execution).fetch_optional(&mut **tx).await?,
    };
    if contradiction.is_some() {
        sqlx::query("UPDATE mobile_v9_quota_reservations SET state='risk_held' WHERE attempt_id=(SELECT attempt_id FROM mobile_execution_grants WHERE id=$1) AND state='released'")
            .bind(execution).execute(&mut **tx).await?;
        send_interval::refresh(tx, execution).await?;
        tracing::warn!(%execution, "execution feedback contradicts a recorded busy rejection");
    }
    Ok(contradiction.is_some())
}
