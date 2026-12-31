use super::*;
use crate::distribution::domain::shared_mobile::{
    candidate_scheduling::CandidateReadiness, execution::round_exhausted,
};

pub(super) async fn resume_round(tx: &mut Tx<'_>, item: Uuid) -> Result<()> {
    sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=coalesce(round_started_at,clock_timestamp()),round_charge_started_at=coalesce(round_charge_started_at,clock_timestamp()) WHERE item_id=$1")
        .bind(item).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn pause_round(tx: &mut Tx<'_>, item: Uuid) -> Result<()> {
    pause_round_at(tx, item, None).await
}

pub(super) async fn pause_round_at(
    tx: &mut Tx<'_>,
    item: Uuid,
    charged_until: Option<chrono::DateTime<chrono::Utc>>,
) -> Result<()> {
    sqlx::query("UPDATE mobile_v9_dispatch_state SET round_chargeable_ms=round_chargeable_ms+CASE WHEN round_charge_started_at IS NULL THEN 0 ELSE greatest(0,floor(extract(epoch FROM coalesce($2::timestamptz,clock_timestamp())-round_charge_started_at)*1000))::bigint END,round_charge_started_at=NULL,assigned_at=NULL WHERE item_id=$1")
        .bind(item).bind(charged_until).execute(&mut **tx).await?;
    Ok(())
}

async fn designated_result_pending(tx: &mut Tx<'_>, item: Uuid) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_dispatch_intakes i JOIN receiving_dispatch_deliveries d ON d.id=i.delivery_id WHERE i.item_id=$1 AND d.device_id IS NOT NULL) AND EXISTS(SELECT 1 FROM mobile_v9_attempts a JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=$1 AND a.state NOT IN ('verified_not_sent','failed_before_call','observed_sent','manually_confirmed_sent') AND g.superseded_reason IS DISTINCT FROM 'device_busy' AND (g.result_id IS NULL OR g.result_body->>'outcome'='unknown'))")
        .bind(item).fetch_one(&mut **tx).await?)
}

async fn older_ready_target(tx: &mut Tx<'_>, row: &Value, device: Uuid) -> Result<bool> {
    let older: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(a)||jsonb_build_object(
             'authorization_kind',t.authorization_kind,'candidates',sc.candidates,'target_id',i.target_id,
             'candidate_cursor',ds.candidate_cursor,'round_origin',ds.round_origin,'deferred_candidate_ids',ds.deferred_candidate_ids,
             'issued',EXISTS(SELECT 1 FROM mobile_execution_grants WHERE attempt_id=a.id),
             'plan_device_id',(SELECT device_id FROM mobile_v9_plans WHERE id=a.plan_id),
             'normal',eligibility.normal,'recovered',eligibility.recovered)
         FROM mobile_v9_task_items i JOIN mobile_v9_tasks t ON t.id=i.task_id
         JOIN mobile_v9_attempts a ON a.item_id=i.id AND a.current
         JOIN mobile_v9_dispatch_state ds ON ds.item_id=i.id
         JOIN mobile_v9_dispatch_scopes sc ON sc.item_id=i.id
         CROSS JOIN LATERAL (SELECT
             ds.next_retry_at<=statement_timestamp() OR (ds.infrastructure_failures=0 AND ds.reason IN
                 ('device_capacity_wait','fairness_queue_wait','quota_wait','business_scheme_wait','business_interval')) AS normal,
             EXISTS(SELECT 1 FROM mobile_v9_ready_recoveries WHERE item_id=i.id AND device_id=$2) AS recovered
         ) eligibility
         WHERE (t.created_at,i.position,i.id)<(SELECT t.created_at,i.position,i.id FROM mobile_v9_task_items i
                   JOIN mobile_v9_tasks t ON t.id=i.task_id WHERE i.id=$1)
           AND NOT t.stopped AND t.confirmed_until>clock_timestamp() AND t.next_eligible_at<=clock_timestamp()
           AND a.not_before<=clock_timestamp() AND ds.state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')
           AND (eligibility.normal OR eligibility.recovered)
           AND sc.candidates @> jsonb_build_array(jsonb_build_object('device_id',$2::uuid))
           AND (NOT EXISTS(SELECT 1 FROM mobile_execution_grants WHERE attempt_id=a.id) OR ds.state='waiting_resources')
           AND NOT EXISTS(SELECT 1 FROM mobile_v9_attempts sent LEFT JOIN mobile_execution_grants g ON g.attempt_id=sent.id
               WHERE sent.item_id=i.id AND (sent.state IN ('observed_sent','manually_confirmed_sent') OR g.result_body->>'outcome'='observed_sent'))
         ORDER BY t.created_at,i.position,i.id",
    )
    .bind(uid(row, "item_id")?)
    .bind(device)
    .fetch_all(&mut **tx)
    .await?;
    for pending in older {
        let pending_item = uid(&pending, "item_id")?;
        if designated_result_pending(tx, pending_item).await? {
            continue;
        }
        if pending["authorization_kind"] != "source_route" {
            match authorize(tx, uid(&pending, "confirmed_by")?, true).await {
                Ok(()) => {}
                Err(Error::Forbidden | Error::Unauthorized | Error::NotFound) => continue,
                Err(error) => return Err(error),
            }
        }
        if candidate_results::failures(tx, pending_item)
            .await?
            .contains_key(&device)
        {
            continue;
        }
        let snapshots = pending["candidates"].as_array().ok_or(Error::Conflict)?;
        let deferred: Vec<Uuid> = serde_json::from_value(pending["deferred_candidate_ids"].clone())
            .map_err(|_| Error::Conflict)?;
        let cursor = pending["candidate_cursor"]
            .as_u64()
            .ok_or(Error::Conflict)? as usize;
        let origin = pending["round_origin"].as_u64().ok_or(Error::Conflict)? as usize;
        for (index, snapshot) in snapshots.iter().enumerate() {
            if uid(snapshot, "device_id")? != device {
                continue;
            }
            let offset = (index + snapshots.len() - origin % snapshots.len()) % snapshots.len();
            let current = pending["issued"] == false
                && pending["state"] == "queued"
                && pending["plan_device_id"] == snapshot["device_id"];
            if pending["recovered"] != true
                && (pending["normal"] != true
                    || (offset < cursor && !current && !deferred.contains(&device)))
            {
                continue;
            }
            match tasks::validate_plan(tx, snapshot).await {
                Ok(()) => {}
                Err(Error::Policy(_) | Error::Forbidden | Error::NotFound | Error::Invalid(_)) => {
                    continue;
                }
                Err(error) => return Err(error),
            }
            if device::business_block(
                tx,
                device,
                uid(&pending, "target_id")?,
                uid(&pending, "id")?,
                true,
            )
            .await?
            .is_none()
                && dispatch::ready(tx, snapshot, pending_item, false).await?
                    == CandidateReadiness::Ready
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

pub(super) async fn reconcile(
    tx: &mut Tx<'_>,
    row: &Value,
    issued: bool,
    recovered: &[Uuid],
    early: bool,
) -> Result<()> {
    let item = uid(row, "item_id")?;
    let attempt = uid(row, "id")?;
    if row["authorization_kind"] != "source_route" {
        match authorize(tx, uid(row, "confirmed_by")?, true).await {
            Ok(()) => {}
            Err(Error::Forbidden | Error::Unauthorized | Error::NotFound) => {
                return dispatch::status(tx, item, "stopped", "authorization_revoked").await;
            }
            Err(error) => return Err(error),
        }
    }
    let approved = row["candidates"].as_array().ok_or(Error::Conflict)?;
    let failures = candidate_results::failures(tx, item).await?;
    if !approved.is_empty()
        && approved.iter().all(|snapshot| {
            uid(snapshot, "device_id").is_ok_and(|device| failures.contains_key(&device))
        })
    {
        let failure = failures
            .get(&uid(&row["plan"], "device_id")?)
            .ok_or(Error::Conflict)?;
        sqlx::query(
            "UPDATE mobile_v9_dispatch_state SET last_failed_attempt_id=$2 WHERE item_id=$1",
        )
        .bind(item)
        .bind(failure.attempt_id)
        .execute(&mut **tx)
        .await?;
        dispatch::event(
            tx,
            item,
            row,
            "dispatch_failed",
            None,
            "authorized_candidates_failed",
        )
        .await?;
        return dispatch::status(tx, item, "dispatch_failed", "authorized_candidates_failed").await;
    }
    let choices = tasks::raw_candidates(tx, uid(row, "target_id")?).await?;
    let cursor = row["candidate_cursor"].as_u64().ok_or(Error::Conflict)? as usize;
    let origin = row["round_origin"].as_u64().ok_or(Error::Conflict)? as usize;
    let deferred: Vec<Uuid> = serde_json::from_value(row["deferred_candidate_ids"].clone())
        .map_err(|_| Error::Conflict)?;
    let designated_unknown = designated_result_pending(tx, item).await?;
    let mut pending_devices = Vec::new();
    let mut available = Vec::new();
    let mut capacity_wait = false;
    let mut business_wait = None;
    let mut quota_wait = None;
    let mut fairness_wait = false;
    for offset in 0..approved.len() {
        let snapshot = &approved[(origin + offset) % approved.len()];
        let device = uid(snapshot, "device_id")?;
        let recovering = recovered.contains(&device);
        let current = !issued
            && row["state"] == "queued"
            && row["plan"]["device_id"] == snapshot["device_id"];
        if failures.contains_key(&device) {
            if recovering {
                dispatch_recovery::forget(tx, item, Some(device)).await?;
            }
            continue;
        }
        if !recovering && (early || (offset < cursor && !current && !deferred.contains(&device))) {
            continue;
        }
        if designated_unknown {
            dispatch::event(
                tx,
                item,
                row,
                "candidate_skipped",
                Some(device),
                "designated_phone_result_unknown",
            )
            .await?;
            continue;
        }
        dispatch::event(
            tx,
            item,
            row,
            "candidate_checked",
            Some(device),
            "evaluating",
        )
        .await?;
        let Some(candidate) = choices
            .iter()
            .find(|candidate| tasks::dependencies(candidate) == tasks::dependencies(snapshot))
        else {
            if recovering {
                dispatch_recovery::forget(tx, item, Some(device)).await?;
            }
            records::check(
                tx,
                device,
                "frozen_dependencies",
                "plan_dependency_changed",
                json!({"binding_id":snapshot["binding_id"]}),
            )
            .await?;
            continue;
        };
        if recovering {
            records::check(tx, device, "candidate_recovery", "rechecking", json!({})).await?;
        }
        match tasks::validate_plan(tx, snapshot).await {
            Ok(()) => {}
            Err(
                ref error @ (Error::Policy(_)
                | Error::Forbidden
                | Error::NotFound
                | Error::Invalid(_)),
            ) => {
                records::check(
                    tx,
                    device,
                    "plan_authorization",
                    &records::failure(error),
                    json!({}),
                )
                .await?;
                continue;
            }
            Err(error) => return Err(error),
        }
        if let Some(block) =
            device::business_block(tx, device, uid(row, "target_id")?, attempt, false).await?
        {
            block.audit(tx, device).await?;
            pending_devices.push(device);
            business_wait.get_or_insert(block);
            continue;
        }
        let readiness = dispatch::ready(tx, candidate, item, true).await?;
        if readiness.reason() == "resource_budget_unavailable" {
            pending_devices.push(device);
            quota_wait.get_or_insert_with(device::BusinessBlock::binding);
            continue;
        }
        if matches!(readiness, CandidateReadiness::Unavailable(_)) {
            if dispatch_recovery::recoverable(readiness.reason()) {
                dispatch_recovery::remember(tx, item, device, readiness.reason()).await?;
            }
            dispatch::event(
                tx,
                item,
                row,
                "candidate_skipped",
                Some(device),
                readiness.reason(),
            )
            .await?;
            continue;
        }
        if let Some(block) =
            device::business_block(tx, device, uid(row, "target_id")?, attempt, true).await?
        {
            block.audit(tx, device).await?;
            pending_devices.push(device);
            quota_wait.get_or_insert(block);
            continue;
        }
        if readiness == CandidateReadiness::CapacityWait {
            pending_devices.push(device);
            capacity_wait = true;
            dispatch::event(
                tx,
                item,
                row,
                "candidate_skipped",
                Some(device),
                "device_busy",
            )
            .await?;
            continue;
        }
        if older_ready_target(tx, row, device).await? {
            pending_devices.push(device);
            fairness_wait = true;
            records::check(
                tx,
                device,
                "dispatch_fairness",
                "fairness_queue_wait",
                json!({}),
            )
            .await?;
            continue;
        }
        let last_assigned: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar("SELECT max(assigned_at) FROM mobile_execution_grants WHERE device_id=$1 AND kind='send'")
            .bind(device).fetch_one(&mut **tx).await?;
        let preferred = current
            && deferred.is_empty()
            && row["dispatch_reason"] != "device_capacity_wait"
            && row["dispatch_reason"] != "fairness_queue_wait";
        available.push((!preferred, last_assigned, offset, device, candidate));
    }
    available.sort_by_key(|(not_preferred, last_assigned, offset, device, _)| {
        (*not_preferred, *last_assigned, *offset, *device)
    });
    let available_devices: Vec<Uuid> = available.iter().map(|entry| entry.3).collect();
    for (_, _, offset, device, candidate) in available {
        sqlx::query("SAVEPOINT dispatch_candidate")
            .execute(&mut **tx)
            .await?;
        let next_attempt = if !issued
            && row["state"] == "queued"
            && row["plan"]["device_id"] == candidate["device_id"]
        {
            attempt
        } else {
            let next =
                dispatch::replace(tx, row, candidate, "automatic", "candidate_ready").await?;
            sqlx::query("UPDATE mobile_v9_attempts SET state='invalidated',invalidation_reason='candidate_ready',invalidated_at=clock_timestamp(),revision=revision+1 WHERE id=$1 AND state='queued' AND NOT EXISTS(SELECT 1 FROM mobile_execution_grants WHERE attempt_id=$1)")
                .bind(attempt).execute(&mut **tx).await?;
            next
        };
        dispatch::status(tx, item, "assigned", "candidate_ready").await?;
        let mut remaining_devices = if early { deferred.clone() } else { Vec::new() };
        remaining_devices.extend(pending_devices.iter().copied());
        remaining_devices.extend(
            available_devices
                .iter()
                .copied()
                .filter(|other| *other != device),
        );
        remaining_devices.retain(|other| *other != device);
        remaining_devices.sort_unstable();
        remaining_devices.dedup();
        sqlx::query("UPDATE mobile_v9_dispatch_state SET candidate_cursor=$2,deferred_candidate_ids=$3,assigned_at=clock_timestamp() WHERE item_id=$1")
            .bind(item).bind(cursor.max(offset + 1) as i32).bind(&remaining_devices).execute(&mut **tx).await?;
        match push::prepare(tx, next_attempt).await? {
            None => {
                sqlx::query("RELEASE SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                dispatch_recovery::forget(tx, item, Some(device)).await?;
                resume_round(tx, item).await?;
                return dispatch::status(tx, item, "executing", "awaiting_receipt").await;
            }
            Some(push::Blocked::Business(block)) => {
                sqlx::query("ROLLBACK TO SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                sqlx::query("RELEASE SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                block.audit(tx, device).await?;
                pending_devices.push(device);
                quota_wait.get_or_insert(block);
            }
            Some(push::Blocked::Other(reason))
                if !early && reason != "device_busy" && !dispatch_recovery::recoverable(reason) =>
            {
                sqlx::query("RELEASE SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                pause_round(tx, item).await?;
                return dispatch::status(tx, item, "assigned", reason).await;
            }
            Some(push::Blocked::Other(reason)) => {
                sqlx::query("ROLLBACK TO SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                sqlx::query("RELEASE SAVEPOINT dispatch_candidate")
                    .execute(&mut **tx)
                    .await?;
                records::check(
                    tx,
                    device,
                    "delivery_readiness",
                    reason,
                    json!({"attempt_id":attempt}),
                )
                .await?;
                if reason == "device_busy" {
                    pending_devices.push(device);
                    capacity_wait = true;
                } else if dispatch_recovery::recoverable(reason) {
                    dispatch_recovery::remember(tx, item, device, reason).await?;
                }
            }
        }
    }
    dispatch_recovery::defer(tx, item, recovered).await?;
    if early && !(capacity_wait || business_wait.is_some() || fairness_wait || quota_wait.is_some())
    {
        return Ok(());
    }
    if early {
        pending_devices.extend(deferred.iter().copied());
        pending_devices.sort_unstable();
        pending_devices.dedup();
    }
    sqlx::query("UPDATE mobile_v9_dispatch_state SET deferred_candidate_ids=$2 WHERE item_id=$1")
        .bind(item)
        .bind(&pending_devices)
        .execute(&mut **tx)
        .await?;
    if capacity_wait || business_wait.is_some() || fairness_wait || quota_wait.is_some() {
        pause_round(tx, item).await?;
        let (reason, detail) = if capacity_wait {
            ("device_capacity_wait", None)
        } else if fairness_wait {
            ("fairness_queue_wait", None)
        } else if quota_wait.is_some() {
            ("quota_wait", quota_wait)
        } else {
            ("business_scheme_wait", business_wait)
        };
        return dispatch::status_with_detail(tx, item, "waiting_resources", reason, detail).await;
    }
    if !approved.iter().any(|snapshot| {
        choices.iter().any(|candidate| {
            tasks::dependencies(candidate) == tasks::dependencies(snapshot)
                && snapshot["target"]["search_query"] == snapshot["target_name"]
        })
    }) {
        return dispatch::status(tx, item, "stopped", "plan_dependency_changed").await;
    }
    resume_round(tx, item).await?;
    let remaining_ms: i64 = sqlx::query_scalar("SELECT greatest(0,300000-round_chargeable_ms-floor(extract(epoch FROM clock_timestamp()-round_charge_started_at)*1000)::bigint) FROM mobile_v9_dispatch_state WHERE item_id=$1")
        .bind(item).fetch_one(&mut **tx).await?;
    sqlx::query("UPDATE mobile_v9_attempts SET state='invalidated',invalidation_reason='candidate_unavailable',invalidated_at=clock_timestamp(),revision=revision+1 WHERE id=$1 AND state='queued' AND NOT EXISTS(SELECT 1 FROM mobile_execution_grants WHERE attempt_id=$1)")
        .bind(attempt).execute(&mut **tx).await?;
    if remaining_ms > 0 {
        dispatch::status(tx, item, "waiting_resources", "awaiting_round_deadline").await?;
        sqlx::query("UPDATE mobile_v9_dispatch_state SET candidate_cursor=$2,next_retry_at=clock_timestamp()+make_interval(secs=>$3::double precision/1000) WHERE item_id=$1")
            .bind(item).bind(approved.len() as i32).bind(remaining_ms as f64).execute(&mut **tx).await?;
        return Ok(());
    }
    dispatch::event(
        tx,
        item,
        row,
        "round_exhausted",
        None,
        "no_available_authorized_candidate",
    )
    .await?;
    let exhausted =
        round_exhausted(row["completed_rounds"].as_i64().ok_or(Error::Conflict)? as i32);
    sqlx::query("UPDATE mobile_v9_dispatch_state SET completed_rounds=completed_rounds+1,last_failed_attempt_id=$2,assigned_at=NULL,round_started_at=NULL,round_chargeable_ms=0,round_charge_started_at=NULL,candidate_cursor=0,deferred_candidate_ids='{}',revision=revision+1 WHERE item_id=$1")
        .bind(item).bind(attempt).execute(&mut **tx).await?;
    dispatch_recovery::forget(tx, item, None).await?;
    if exhausted {
        dispatch::event(
            tx,
            item,
            row,
            "dispatch_failed",
            None,
            "dispatch_round_limit_exceeded",
        )
        .await?;
        dispatch::status(tx, item, "dispatch_failed", "dispatch_round_limit_exceeded").await
    } else {
        dispatch::status(
            tx,
            item,
            "waiting_resources",
            "no_available_authorized_candidate",
        )
        .await
    }
}
