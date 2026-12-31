//! Durable grants and completion facts; the fixed-rate dispatcher applies results.
use super::*;
use crate::distribution::domain::shared_mobile::execution::{
    Completion, DELIVERY_RECEIPT_WAIT_SECONDS, ExecutionReceipt, ExecutionTimingPolicy,
    GrantRequest,
};
pub(super) async fn context(repo: &Repository, c: &Credential) -> Result<Value> {
    let mut tx = repo.0.begin().await?;
    authenticate(&mut tx, c, false).await?;
    let turns:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'interval_ms',0) FROM mobile_v9_attempts a JOIN mobile_v9_plans p ON p.id=a.plan_id JOIN mobile_v9_task_items i ON i.id=a.item_id JOIN mobile_v9_tasks t ON t.id=i.task_id WHERE NOT EXISTS(SELECT 1 FROM mobile_v9_dispatch_state ds WHERE ds.item_id=a.item_id AND ds.state IN ('waiting_resources','completed','stopped','confirmation_expired','dispatch_failed')) AND p.device_id=$1 AND a.current AND a.state='queued' AND (p.plan->>'credential_generation')::bigint=$2 AND NOT t.stopped AND t.confirmed_until>clock_timestamp() ORDER BY t.created_at,i.position LIMIT 100").bind(c.device_id).bind(c.generation).fetch_all(&mut *tx).await?;
    let inspections:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',b.id,'target',jsonb_build_object('kind','group','search_query',t.search_text,'match_policy','exact_unique','identity_constraints','[]'::jsonb)) FROM mobile_device_target_bindings b JOIN mobile_targets t ON t.id=b.target_id WHERE b.device_id=$1 AND b.enabled AND t.enabled AND t.archived_at IS NULL LIMIT 100").bind(c.device_id).fetch_all(&mut *tx).await?;
    let (public_key, _) = secrets::sign(&json!({}))?;
    tx.commit().await?;
    Ok(
        json!({"id":c.device_id,"protocol_version":10,"turns":turns,"inspections":inspections,"verification_key":public_key}),
    )
}
pub(super) async fn inspection(
    tx: &mut Tx<'_>,
    c: &Credential,
    v: crate::distribution::domain::shared_mobile::execution::InspectionRequest,
) -> Result<Value> {
    let value = grant(
        tx,
        c,
        GrantRequest {
            runtime_epoch: v.runtime_epoch,
            eligible_attempt_ids: vec![],
            inspection_id: Some(v.inspection_id),
        },
    )
    .await?;
    delivery_response(value)
}
/// Closed results and success on any attempt fence replay before projection reconciliation.
pub(super) async fn can_redeliver(tx: &mut Tx<'_>, id: Uuid) -> Result<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_execution_grants g LEFT JOIN mobile_v9_attempts a ON a.id=g.attempt_id LEFT JOIN mobile_v9_task_items i ON i.id=a.item_id LEFT JOIN mobile_v9_tasks t ON t.id=i.task_id WHERE g.id=$1 AND g.state='active' AND NOT g.session_closed AND g.result_id IS NULL AND g.execute_before>clock_timestamp() AND g.accepted_at IS NULL AND g.receipt_deadline_at>clock_timestamp() AND (g.kind='inspection' OR (a.current AND NOT t.stopped AND NOT EXISTS(SELECT 1 FROM mobile_v9_dispatch_state ds WHERE ds.item_id=a.item_id AND ds.state IN ('waiting_resources','completed','stopped','confirmation_expired','dispatch_failed')) AND NOT EXISTS(SELECT 1 FROM mobile_v9_attempts sent LEFT JOIN mobile_execution_grants result ON result.attempt_id=sent.id WHERE sent.item_id=a.item_id AND (sent.state IN ('observed_sent','manually_confirmed_sent') OR result.result_body->>'outcome'='observed_sent')))))")
        .bind(id).fetch_one(&mut **tx).await?)
}
/// Delivery metadata is outside the signed executable envelope and contains no new permission.
pub(super) fn delivery_response(value: Value) -> Result<Value> {
    let (public_key, _) = secrets::sign(&json!({}))?;
    let rejected = value["state"] == "rejected";
    let response = crate::distribution::domain::shared_mobile::execution::TaskDelivery {
        id: uid(&value, "id")?,
        schema: "task_delivery/1".into(),
        state: if rejected {
            "idle".into()
        } else {
            value["state"].as_str().ok_or(Error::Conflict)?.into()
        },
        reason: if rejected {
            Some("queue_refreshed".into())
        } else {
            value["reason"].as_str().map(str::to_owned)
        },
        verification_key: public_key,
        execution: if value["state"] == "granted" {
            Some(value)
        } else {
            None
        },
    };
    serde_json::to_value(response).map_err(|_| Error::Conflict)
}
pub(super) async fn grant(tx: &mut Tx<'_>, c: &Credential, v: GrantRequest) -> Result<Value> {
    require(
        v.eligible_attempt_ids.len() <= 100 && !v.runtime_epoch.is_nil(),
        "execution_request_invalid",
    )?;
    let policy = if v.inspection_id.is_some() {
        ExecutionTimingPolicy::INSPECTION
    } else {
        ExecutionTimingPolicy::SEND
    };
    require(sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM device_credentials WHERE token_hash=$1 AND expires_at>clock_timestamp()+make_interval(secs=>$2::int))").bind(&c.token_hash).bind(policy.grant_window_seconds).fetch_one(&mut **tx).await?,"execution_credential_renewal_required")?;
    if busy_feedback::occupied(tx, c.device_id).await? {
        return Ok(json!({"id":c.device_id,"state":"waiting","reason":"device_busy"}));
    }
    if let Some(binding) = v.inspection_id {
        let row:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(b) FROM mobile_device_target_bindings b JOIN mobile_targets t ON t.id=b.target_id WHERE b.id=$1 AND b.device_id=$2 AND b.enabled AND t.enabled AND t.archived_at IS NULL").bind(binding).bind(c.device_id).fetch_optional(&mut **tx).await?;
        let Some(row) = row else {
            return Ok(dependency_rejection(c.device_id));
        };

        let target = uid(&row, "target_id")?;
        let plan = tasks::raw_candidates(tx, target)
            .await?
            .into_iter()
            .find(|p| p["binding_id"] == json!(binding));
        let Some(plan) = plan else {
            return Ok(dependency_rejection(c.device_id));
        };
        match tasks::validate_plan(tx, &plan).await {
            Ok(()) => {}
            Err(Error::Policy(_) | Error::NotFound | Error::Forbidden | Error::Invalid(_)) => {
                return Ok(dependency_rejection(c.device_id));
            }
            Err(error) => return Err(error),
        }
        let id = Uuid::now_v7();
        let secret = secrets::token();
        let timing:Value=sqlx::query_scalar("SELECT jsonb_build_object('server_time',statement_timestamp(),'not_before',statement_timestamp(),'execute_before',statement_timestamp()+make_interval(secs=>$1::int))").bind(policy.grant_window_seconds).fetch_one(&mut **tx).await?;
        let mut envelope = json!({"id":id,"execution_id":id,"capability_id":id,"schema":"durable_execution/1","protocol_version":10,"kind":"inspection","state":"granted","max_calls":0,"local_budget_ms":policy.local_budget_ms,"inspection_id":binding,"device_id":c.device_id,"credential_generation":c.generation,"plan":plan,"plan_digest":digest(&plan)?,"timing":timing,"result_credential":secret});
        let (public_key, signature) =
            secrets::sign(&envelope).map_err(|_| Error::Policy("signature_failed"))?;
        envelope["signature"] = json!(signature);
        envelope["key_id"] = json!(hash(&public_key));
        sqlx::query("INSERT INTO mobile_execution_grants(id,inspection_id,device_id,credential_generation,kind,result_credential_hash,envelope) VALUES($1,$2,$3,$4,'inspection',$5,$6)").bind(id).bind(binding).bind(c.device_id).bind(c.generation).bind(hash(&secret)).bind(secrets::seal(&envelope).map_err(|_|Error::Policy("encryption_failed"))?).execute(&mut **tx).await?;
        return Ok(envelope);
    }

    let allowed_attempts = &v.eligible_attempt_ids;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(a)||jsonb_build_object('plan',p.plan,'plan_digest',p.digest,'content_digest',p.content_digest,'task_id',t.id,'target_id',i.target_id,'confirmed_until',t.confirmed_until,'authorization_kind',t.authorization_kind) FROM mobile_v9_attempts a JOIN mobile_v9_plans p ON p.id=a.plan_id JOIN mobile_v9_task_items i ON i.id=a.item_id JOIN mobile_v9_tasks t ON t.id=i.task_id WHERE NOT EXISTS(SELECT 1 FROM mobile_v9_dispatch_state ds WHERE ds.item_id=a.item_id AND ds.state IN ('waiting_resources','completed','stopped','confirmation_expired','dispatch_failed')) AND p.device_id=$1 AND a.id=ANY($2) AND a.current AND a.state='queued' AND a.not_before<=clock_timestamp() AND NOT t.stopped AND t.confirmed_until>clock_timestamp() AND t.next_eligible_at<=clock_timestamp() ORDER BY t.created_at,i.position FOR UPDATE OF a,t").bind(c.device_id).bind(allowed_attempts).fetch_all(&mut **tx).await?;
    let mut rejected = false;
    let mut rejection_reason = "plan_dependency_changed";
    for row in rows {
        // Completion facts are authoritative even before the next projection scan.
        let already_sent:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_v9_attempts a LEFT JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=$1 AND (a.state IN ('observed_sent','manually_confirmed_sent') OR g.result_body->>'outcome'='observed_sent'))").bind(uid(&row,"item_id")?).fetch_one(&mut **tx).await?;
        if already_sent {
            continue;
        }
        let aid = uid(&row, "id")?;
        if let Some(failure) = candidate_results::failures(tx, uid(&row, "item_id")?)
            .await?
            .get(&c.device_id)
        {
            candidate_results::record(tx, uid(&row, "item_id")?, failure).await?;
            reject_attempt(tx, aid, "candidate_execution_finished").await?;
            rejected = true;
            rejection_reason = "candidate_execution_finished";
            continue;
        }
        sqlx::query("UPDATE mobile_delivery_exchanges SET intake_id=(SELECT id FROM mobile_dispatch_intakes WHERE item_id=$1),attempt_id=$2 WHERE id=nullif(current_setting('wekeeper.mobile_exchange',true),'')::uuid").bind(uid(&row,"item_id")?).bind(aid).execute(&mut **tx).await?;

        let authorization = if row["authorization_kind"] == "source_route" {
            Ok(()) // Route guard above verified the business chain and frozen targets.
        } else {
            authorize(tx, uid(&row, "confirmed_by")?, true).await
        };
        let validation = match authorization {
            Ok(()) => tasks::validate_plan(tx, &row["plan"]).await,
            Err(error) => Err(error),
        };
        match validation {
            Ok(()) => {}
            Err(Error::Policy(reason)) => {
                records::check(
                    tx,
                    c.device_id,
                    "delivery_authorization",
                    reason,
                    json!({"attempt_id":aid}),
                )
                .await?;
                reject_attempt(tx, aid, reason).await?;
                rejected = true;
                continue;
            }
            Err(Error::Forbidden | Error::Unauthorized | Error::NotFound | Error::Invalid(_)) => {
                reject_attempt(tx, aid, "plan_dependency_changed").await?;
                rejected = true;
                continue;
            }
            Err(error) => return Err(error),
        }
        let target = uid(&row, "target_id")?;
        if let Some(block) = device::business_block(tx, c.device_id, target, aid, true).await? {
            return Ok(json!({"id":c.device_id,"state":"waiting","wait_detail":block}));
        }
        if !resource_budgets::check(tx, uid(&row["plan"], "binding_id")?).await? {
            return Ok(
                json!({"id":c.device_id,"state":"waiting","wait_detail":device::BusinessBlock::binding()}),
            );
        }
        let id = Uuid::now_v7();
        let secret = secrets::token();
        let timing = match timing(tx, &row, c.device_id).await {
            Ok(timing) => timing,
            Err(Error::Policy("execution_window_too_short")) => {
                records::check(
                    tx,
                    c.device_id,
                    "execution_window",
                    "execution_window_too_short",
                    json!({"attempt_id":aid}),
                )
                .await?;
                return Ok(
                    json!({"id":c.device_id,"state":"waiting","reason":"execution_window_too_short"}),
                );
            }
            Err(error) => return Err(error),
        };
        if let Some(block) = device::business_block(tx, c.device_id, target, aid, true).await? {
            return Ok(json!({"id":c.device_id,"state":"waiting","wait_detail":block}));
        }
        device::reserve(tx, c.device_id, target, aid).await?;
        let mut envelope = json!({"id":id,"execution_id":id,"capability_id":id,"schema":"durable_execution/1","protocol_version":10,"kind":"send","state":"granted","max_calls":1,"local_budget_ms":policy.local_budget_ms,"attempt_id":aid,"task_id":row["task_id"],"target_id":row["target_id"],"device_id":c.device_id,"credential_generation":c.generation,"assignment_revision":row["revision"],"runtime_epoch":v.runtime_epoch,"plan":row["plan"],"plan_digest":digest(&row["plan"])?,"content_digest":row["content_digest"],"timing":timing,"result_credential":secret});
        let (public_key, signature) =
            secrets::sign(&envelope).map_err(|_| Error::Policy("signature_failed"))?;
        envelope["signature"] = json!(signature);
        envelope["key_id"] = json!(hash(&public_key));
        require(
            serde_json::to_vec(&envelope)
                .map_err(|_| Error::Conflict)?
                .len()
                <= crate::distribution::domain::shared_mobile::execution::DELIVERY_MAX_BYTES
                    - 262144,
            "execution_delivery_too_large",
        )?;
        sqlx::query("WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now) INSERT INTO mobile_execution_grants(id,attempt_id,device_id,credential_generation,kind,execute_before,result_credential_hash,envelope,assigned_at,result_deadline_at,receipt_deadline_at,task_interval_until) SELECT $1,$2,$3,$4,'send',$5::text::timestamptz,$6,$7,now,now+make_interval(secs=>$8::int),now+make_interval(secs=>$9::int),now+make_interval(secs=>greatest(1,($10::jsonb->>'between_targets_seconds')::int)) FROM clock").bind(id).bind(aid).bind(c.device_id).bind(c.generation).bind(timing["execute_before"].as_str().ok_or(Error::Conflict)?).bind(hash(&secret)).bind(secrets::seal(&envelope).map_err(|_|Error::Policy("encryption_failed"))?).bind(policy.result_wait_seconds).bind(DELIVERY_RECEIPT_WAIT_SECONDS).bind(&row["plan"]).execute(&mut **tx).await?;
        resource_budgets::record(tx, id, uid(&row["plan"], "binding_id")?).await?;
        sqlx::query("UPDATE mobile_v9_attempts SET state='leased',revision=revision+1 WHERE id=$1")
            .bind(aid)
            .execute(&mut **tx)
            .await?;
        send_interval::refresh(tx, id).await?;
        return Ok(envelope);
    }
    Ok(
        json!({"id":c.device_id,"state":if rejected {"rejected"} else {"idle"},"reason":if rejected {json!(rejection_reason)} else {Value::Null}}),
    )
}
fn dependency_rejection(device: Uuid) -> Value {
    json!({"id":device,"state":"rejected","reason":"plan_dependency_changed"})
}
/// Only unissued queued attempts can be ended here. Preserve every issued envelope.
async fn reject_attempt(tx: &mut Tx<'_>, attempt: Uuid, reason: &str) -> Result<()> {
    sqlx::query("UPDATE mobile_v9_attempts a SET state='invalidated',revision=revision+1,invalidation_reason=$2,termination_reason=$2,invalidated_at=clock_timestamp() WHERE a.id=$1 AND a.state='queued' AND NOT EXISTS(SELECT 1 FROM mobile_execution_grants g WHERE g.attempt_id=a.id)")
        .bind(attempt).bind(reason).execute(&mut **tx).await?;
    sqlx::query("UPDATE mobile_v9_dispatch_state ds SET next_retry_at=clock_timestamp() FROM mobile_v9_attempts a WHERE a.id=$1 AND ds.item_id=a.item_id AND ds.state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')")
        .bind(attempt).execute(&mut **tx).await?;
    tracing::warn!(%attempt, reason, stage="before_grant", comparison_policy="group_target/1",
        "unissued execution attempt invalidated; continuing eligible tasks");
    Ok(())
}
pub(crate) async fn receipt(tx: &mut Tx<'_>, c: &Credential, v: ExecutionReceipt) -> Result<Value> {
    let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_execution_grants WHERE id=$1 AND device_id=$2 AND credential_generation=$3)").bind(v.execution_id).bind(c.device_id).bind(c.generation).fetch_one(&mut **tx).await?;
    require(exists, "execution_identity_mismatch")?;
    if busy_feedback::record_contradiction(tx, v.execution_id, None).await? {
        return Ok(json!({"id":v.execution_id,"accepted":false,"recorded":false}));
    }
    let count = sqlx::query("WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now) UPDATE mobile_execution_grants SET accepted_at=clock.now,state=CASE WHEN state='active' AND receipt_deadline_at<=clock.now AND result_id IS NULL THEN 'superseded' ELSE state END,superseded_reason=CASE WHEN state='active' AND receipt_deadline_at<=clock.now AND result_id IS NULL THEN 'receipt_timeout' ELSE superseded_reason END,result_deadline_at=CASE WHEN state='active' AND receipt_deadline_at>clock.now AND result_id IS NULL THEN clock.now+make_interval(secs=>CASE kind WHEN 'send' THEN $4::int ELSE $5::int END) ELSE result_deadline_at END FROM clock WHERE id=$1 AND device_id=$2 AND credential_generation=$3 AND accepted_at IS NULL")
        .bind(v.execution_id).bind(c.device_id).bind(c.generation)
        .bind(ExecutionTimingPolicy::SEND.result_wait_seconds)
        .bind(ExecutionTimingPolicy::INSPECTION.result_wait_seconds)
        .execute(&mut **tx).await?.rows_affected();
    sqlx::query("UPDATE mobile_v9_dispatch_state ds SET next_retry_at=clock_timestamp() FROM mobile_v9_attempts a JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE g.id=$1 AND ds.item_id=a.item_id AND ds.state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')").bind(v.execution_id).execute(&mut **tx).await?;
    Ok(json!({"id":v.execution_id,"accepted":count==1,"recorded":true}))
}
pub(super) async fn complete(tx: &mut Tx<'_>, v: Completion) -> Result<Option<Value>> {
    v.validate()?;
    let mut body = json!(v);
    body.as_object_mut()
        .ok_or(Error::Conflict)?
        .remove("result_credential");
    let h = digest(&body)?;
    let row:Value=sqlx::query_scalar("SELECT to_jsonb(g)-'envelope' FROM mobile_execution_grants g WHERE id=$1 AND result_credential_hash=$2 FOR UPDATE").bind(v.execution_id).bind(hash(&v.result_credential)).fetch_optional(&mut **tx).await?.ok_or(Error::Unauthorized)?;
    if !row["result_id"].is_null() {
        require(
            row["result_id"] == json!(v.result_id) && row["result_hash"] == h,
            "execution_result_conflict",
        )?;
        return Ok(Some(row["receipt"].clone()));
    }
    require(
        (row["kind"] == "send" && !v.outcome.starts_with("inspection_"))
            || (row["kind"] == "inspection"
                && v.outcome.starts_with("inspection_")
                && !v.consumed
                && !v.calling_marked),
        "execution_kind_mismatch",
    )?;
    if busy_feedback::record_contradiction(tx, v.execution_id, Some((v.result_id, &v.outcome)))
        .await?
    {
        return Ok(None);
    }
    let receipt = json!({"id":Uuid::now_v7(),"result_id":v.result_id,"execution_id":v.execution_id,"body_digest":h,"recorded":true});
    sqlx::query("UPDATE mobile_execution_grants SET result_id=$2,result_body=$3,result_hash=$4,receipt=$5,result_received_at=clock_timestamp(),session_closed=true,device_started_at=$6,device_finished_at=$7 WHERE id=$1").bind(v.execution_id).bind(v.result_id).bind(body).bind(h).bind(&receipt).bind(v.device_started_at).bind(v.device_finished_at).execute(&mut **tx).await?;
    sqlx::query("UPDATE mobile_v9_dispatch_state ds SET next_retry_at=clock_timestamp() FROM mobile_v9_attempts a WHERE a.id=$1 AND ds.item_id=a.item_id AND ds.state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')").bind(row["attempt_id"].as_str().and_then(|v|v.parse::<Uuid>().ok())).execute(&mut **tx).await?;
    let device = uid(&row, "device_id")?;
    if row["session_closed"] == false {
        dispatch::wake_device_queue(tx, device).await?;
    }
    Ok(Some(receipt))
}
/// Apply immutable result facts once. Unknown frees the physical session but retains its deadline.
pub(super) async fn apply_results(tx: &mut Tx<'_>) -> Result<()> {
    let rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(g)-'envelope' FROM mobile_execution_grants g WHERE result_id IS NOT NULL AND NOT applied ORDER BY result_received_at LIMIT 100 FOR UPDATE SKIP LOCKED").fetch_all(&mut **tx).await?;
    for row in rows {
        if row["kind"] == "inspection" {
            sqlx::query(
                "UPDATE mobile_execution_grants SET applied=true,state='completed' WHERE id=$1",
            )
            .bind(uid(&row, "id")?)
            .execute(&mut **tx)
            .await?;
            continue;
        }
        let aid = uid(&row, "attempt_id")?;
        let outcome = row["result_body"]["outcome"]
            .as_str()
            .ok_or(Error::Conflict)?;
        settle_attempt(tx, aid, outcome).await?;
        sqlx::query("UPDATE mobile_execution_grants SET applied=true,state=CASE WHEN $2='unknown' AND state='active' THEN 'active' ELSE 'completed' END WHERE id=$1").bind(uid(&row,"id")?).bind(outcome).execute(&mut **tx).await?;
    }
    Ok(())
}

/// Shorten the fixed local budget at confirmation, resource and business scheme time boundaries.
async fn timing(tx: &mut Tx<'_>, row: &Value, device: Uuid) -> Result<Value> {
    let now: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut **tx)
        .await?;
    let mut until = now
        + chrono::Duration::seconds(i64::from(ExecutionTimingPolicy::SEND.grant_window_seconds));
    let confirmed: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(row["confirmed_until"].clone()).map_err(|_| Error::Conflict)?;
    until = until.min(confirmed);
    if let Some(expiry) = resource_budgets::expiry(tx, device, uid(row, "target_id")?).await? {
        until = until.min(expiry);
    }
    let policies = [
        device::frozen_policy(tx, uid(row, "id")?).await?,
        business_scheme::current_for_attempt(tx, uid(row, "id")?).await?,
    ];
    for policy in policies {
        let boundary:Option<chrono::DateTime<chrono::Utc>>=sqlx::query_scalar("WITH times AS (SELECT t,extract(isodow FROM t AT TIME ZONE $1)::int AS day,(extract(hour FROM t AT TIME ZONE $1)*60+extract(minute FROM t AT TIME ZONE $1))::int AS minute FROM generate_series($3::timestamptz,$4::timestamptz,interval '1 second') t) SELECT min(t) FROM times n WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements($2::jsonb) w WHERE CASE WHEN (w->>'start_minute')::int<(w->>'end_minute')::int THEN (w->'weekdays') @> to_jsonb(ARRAY[n.day]) AND n.minute>=(w->>'start_minute')::int AND n.minute<(w->>'end_minute')::int ELSE ((w->'weekdays') @> to_jsonb(ARRAY[n.day]) AND n.minute>=(w->>'start_minute')::int) OR ((w->'weekdays') @> to_jsonb(ARRAY[((n.day+5)%7)+1]) AND n.minute<(w->>'end_minute')::int) END)").bind(policy["timezone"].as_str().ok_or(Error::Conflict)?).bind(&policy["allowed_windows"]).bind(now).bind(until).fetch_one(&mut **tx).await?;
        // Subsecond conservative margin: never run across the first disallowed minute.
        if let Some(boundary) = boundary {
            until = until.min(boundary - chrono::Duration::seconds(1));
        }
    }
    require(
        until > now + chrono::Duration::seconds(5),
        "execution_window_too_short",
    )?;
    Ok(json!({"server_time":now,"not_before":now,"execute_before":until}))
}

/// One projection for device results and explicit human reconciliation, under the dispatch barrier.
pub(super) async fn settle_attempt(tx: &mut Tx<'_>, aid: Uuid, outcome: &str) -> Result<()> {
    let review: Option<String> = sqlx::query_scalar("SELECT decision FROM mobile_v9_reviews WHERE attempt_id=$1 AND decision<>'still_unknown' ORDER BY created_at DESC,id DESC LIMIT 1")
        .bind(aid).fetch_optional(&mut **tx).await?;
    let state = crate::distribution::domain::shared_mobile::execution::settled_attempt_state(
        outcome,
        review.as_deref(),
    );
    sqlx::query("UPDATE mobile_v9_attempts SET state=$2,revision=revision+1 WHERE id=$1")
        .bind(aid)
        .bind(state)
        .execute(&mut **tx)
        .await?;
    let quota = match state {
        "observed_sent" | "manually_confirmed_sent" => "consumed",
        "unknown" => "risk_held",
        _ => "released",
    };
    let changed = sqlx::query(
        "UPDATE mobile_v9_quota_reservations SET state=$2 WHERE attempt_id=$1 AND state<>$2",
    )
    .bind(aid)
    .bind(quota)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if quota == "released" && changed > 0 {
        dispatch::wake_business_queue(tx, aid).await?;
    }
    if matches!(state, "observed_sent" | "manually_confirmed_sent") {
        sqlx::query("UPDATE mobile_execution_grants g SET state='superseded' FROM mobile_v9_attempts a WHERE g.attempt_id=a.id AND a.item_id=(SELECT item_id FROM mobile_v9_attempts WHERE id=$1) AND g.state='active'")
            .bind(aid).execute(&mut **tx).await?;
        let item: Option<Uuid> = sqlx::query_scalar("UPDATE mobile_v9_dispatch_state SET state='completed',reason=$2,next_retry_at=NULL,finished_at=coalesce(finished_at,clock_timestamp()),revision=revision+1,updated_at=clock_timestamp() WHERE item_id=(SELECT item_id FROM mobile_v9_attempts WHERE id=$1) RETURNING item_id")
            .bind(aid).bind(state).fetch_optional(&mut **tx).await?;
        if let Some(item) = item {
            dispatch_recovery::forget(tx, item, None).await?;
        }
    }
    Ok(())
}
