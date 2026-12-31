use super::*;
#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum BlockReason {
    ExecutionPaused,
    OutsideAllowedWindow,
    QuotaCooldown,
    QuotaWindowExhausted,
    QuotaDailyExhausted,
    ResourceBudgetUnavailable,
}

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scope {
    Unit,
    Device,
    Target,
    Binding,
}

#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
enum PolicySource {
    Frozen,
    Current,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(super) struct BusinessBlock {
    reason: BlockReason,
    scope: Scope,
    policy: Option<PolicySource>,
    eligible_after: Option<chrono::DateTime<chrono::Utc>>,
}

impl BusinessBlock {
    pub(super) fn binding() -> Self {
        Self {
            reason: BlockReason::ResourceBudgetUnavailable,
            scope: Scope::Binding,
            policy: None,
            eligible_after: None,
        }
    }

    pub(super) async fn audit(&self, tx: &mut Tx<'_>, device: Uuid) -> Result<()> {
        let (kind, reason) = match self.reason {
            BlockReason::ExecutionPaused => ("business_scheme", "execution_paused"),
            BlockReason::OutsideAllowedWindow => ("quota", "outside_allowed_window"),
            BlockReason::QuotaCooldown => ("quota", "quota_cooldown"),
            BlockReason::QuotaWindowExhausted | BlockReason::QuotaDailyExhausted => {
                ("quota", "quota_exhausted")
            }
            BlockReason::ResourceBudgetUnavailable => ("quota", "resource_budget_unavailable"),
        };
        records::check(tx, device, kind, reason, json!(self)).await
    }
}

pub(super) async fn business_block(
    tx: &mut Tx<'_>,
    device: Uuid,
    target: Uuid,
    attempt: Uuid,
    include_device: bool,
) -> Result<Option<BusinessBlock>> {
    let current = business_scheme::current_for_attempt(tx, attempt).await?;
    if current["mode"] != "enabled" {
        return Ok(Some(BusinessBlock {
            reason: BlockReason::ExecutionPaused,
            scope: Scope::Unit,
            policy: Some(PolicySource::Current),
            eligible_after: None,
        }));
    }
    let frozen = frozen_policy(tx, attempt).await?;
    for (source, policy) in [
        (PolicySource::Frozen, frozen),
        (PolicySource::Current, current),
    ] {
        if let Some(block) = quota_policy(
            tx,
            (device, target, attempt),
            &policy,
            source,
            include_device,
        )
        .await?
        {
            return Ok(Some(block));
        }
    }
    Ok(None)
}
pub(super) async fn frozen_policy(tx: &mut Tx<'_>, attempt: Uuid) -> Result<Value> {
    business_scheme::frozen_for_attempt(tx, attempt).await
}
async fn quota_policy(
    tx: &mut Tx<'_>,
    (device, target, attempt): (Uuid, Uuid, Uuid),
    p: &Value,
    source: PolicySource,
    include_device: bool,
) -> Result<Option<BusinessBlock>> {
    let limits: Limits = serde_json::from_value(p["limits"].clone())
        .map_err(|_| Error::Policy("shared_send_policy_invalid"))?;
    limits.validate()?;
    let timezone = p["timezone"]
        .as_str()
        .ok_or(Error::Policy("shared_send_policy_invalid"))?;
    let permitted:bool=sqlx::query_scalar("WITH local AS (SELECT clock_timestamp() AT TIME ZONE $1 AS t), n AS (SELECT extract(isodow FROM t)::int AS day,(extract(hour FROM t)*60+extract(minute FROM t))::int AS minute FROM local) SELECT EXISTS(SELECT 1 FROM n,jsonb_array_elements($2::jsonb) w WHERE CASE WHEN (w->>'start_minute')::int<(w->>'end_minute')::int THEN (w->'weekdays') @> to_jsonb(ARRAY[n.day]) AND n.minute>=(w->>'start_minute')::int AND n.minute<(w->>'end_minute')::int ELSE ((w->'weekdays') @> to_jsonb(ARRAY[n.day]) AND n.minute>=(w->>'start_minute')::int) OR ((w->'weekdays') @> to_jsonb(ARRAY[((n.day+5)%7)+1]) AND n.minute<(w->>'end_minute')::int) END)").bind(timezone).bind(&p["allowed_windows"]).fetch_one(&mut **tx).await?;
    if !permitted {
        return Ok(Some(BusinessBlock {
            reason: BlockReason::OutsideAllowedWindow,
            scope: Scope::Unit,
            policy: Some(source),
            eligible_after: None,
        }));
    }
    for ((scope, key), limit) in
        quota_keys(p, device, target)
            .into_iter()
            .zip([limits.total, limits.device, limits.target])
    {
        if !include_device && matches!(scope, Scope::Device) {
            continue;
        }
        let row = sqlx::query("WITH bounds AS (SELECT statement_timestamp() AS now,date_trunc('day',statement_timestamp() AT TIME ZONE $5) AS local_day),
            usage AS (SELECT recorded_at FROM mobile_v9_quota_reservations,bounds WHERE dimension_key=$1 AND state<>'released' AND attempt_id<>$4
                AND recorded_at>=least(local_day AT TIME ZONE $5,now-make_interval(secs=>greatest($2,$3))))
            SELECT (SELECT count(*) FROM usage WHERE recorded_at>=local_day AT TIME ZONE $5) AS daily,
                (local_day+interval '1 day') AT TIME ZONE $5 AS next_day,
                (SELECT recorded_at+make_interval(secs=>$2) FROM usage WHERE recorded_at>now-make_interval(secs=>$2)
                    ORDER BY recorded_at DESC OFFSET ($6::bigint-1) LIMIT 1) AS window_end,
                (SELECT max(recorded_at)+make_interval(secs=>$3) FROM usage WHERE recorded_at>now-make_interval(secs=>$3)) AS cooldown_end FROM bounds")
            .bind(key).bind(limit.window_seconds as f64).bind(limit.interval_seconds as f64).bind(attempt).bind(timezone).bind(limit.max_calls)
            .fetch_one(&mut **tx).await?;
        let daily_end =
            (row.get::<i64, _>("daily") >= limit.daily_max_calls).then(|| row.get("next_day"));
        let rolling_end = row.get("window_end");
        let cooldown_end = row.get("cooldown_end");
        let reason = if daily_end.is_some() {
            BlockReason::QuotaDailyExhausted
        } else if Option::<chrono::DateTime<chrono::Utc>>::is_some(&rolling_end) {
            BlockReason::QuotaWindowExhausted
        } else if Option::<chrono::DateTime<chrono::Utc>>::is_some(&cooldown_end) {
            BlockReason::QuotaCooldown
        } else {
            continue;
        };
        return Ok(Some(BusinessBlock {
            reason,
            scope,
            policy: Some(source),
            eligible_after: daily_end.max(rolling_end).max(cooldown_end),
        }));
    }
    Ok(None)
}

fn quota_keys(policy: &Value, device: Uuid, target: Uuid) -> [(Scope, String); 3] {
    let unit = policy["business_unit_id"]
        .as_str()
        .map(|id| format!("unit:{id}"))
        .unwrap_or_else(|| "unassigned_manual".into());
    [
        (Scope::Unit, format!("{unit}:total")),
        (Scope::Device, format!("{unit}:device:{device}")),
        (Scope::Target, format!("{unit}:target:{target}")),
    ]
}

pub(super) async fn reserve(
    tx: &mut Tx<'_>,
    device: Uuid,
    target: Uuid,
    attempt: Uuid,
) -> Result<()> {
    let policy = business_scheme::current_for_attempt(tx, attempt).await?;
    for (_, key) in quota_keys(&policy, device, target) {
        sqlx::query("INSERT INTO mobile_v9_quota_reservations(attempt_id,dimension_key,state) VALUES($1,$2,'reserved') ON CONFLICT(attempt_id,dimension_key) DO UPDATE SET state='reserved',recorded_at=clock_timestamp() WHERE mobile_v9_quota_reservations.state='released'").bind(attempt).bind(key).execute(&mut **tx).await?;
    }
    Ok(())
}
pub(super) async fn write(
    repo: &Repository,
    c: &Credential,
    key: &str,
    command: DeviceCommand,
) -> Result<Value> {
    let mut tx = repo.0.begin().await?;
    if matches!(&command, DeviceCommand::Inspection(_)) {
        guard(&mut tx).await?;
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 78234610244))")
        .bind(c.device_id.to_string())
        .execute(&mut *tx)
        .await?;
    authenticate(
        &mut tx,
        c,
        !matches!(
            &command,
            DeviceCommand::Environment(_) | DeviceCommand::Diagnostic(_)
        ),
    )
    .await?;
    let (scope, body) = match &command {
        DeviceCommand::Inspection(v) => ("inspection-execution", json!(v)),
        DeviceCommand::Environment(v) => ("environment-observation", json!(v)),
        DeviceCommand::Diagnostic(v) => ("diagnostic", json!(v)),
    };
    if let Some(mut old) = replay(&mut tx, c.device_id, c.generation, scope, key, &body).await? {
        if let Some(id) = old["grant_ref"].as_str() {
            let encrypted: Vec<u8> =
                sqlx::query_scalar("SELECT envelope FROM mobile_execution_grants WHERE id=$1")
                    .bind(id.parse::<Uuid>().map_err(|_| Error::Conflict)?)
                    .fetch_one(&mut *tx)
                    .await?;
            old = execution::delivery_response(secrets::open(&encrypted)?)?;
        }
        tx.commit().await?;
        return Ok(old);
    }
    let result = match command {
        DeviceCommand::Inspection(v) => execution::inspection(&mut tx, c, v).await?,
        DeviceCommand::Diagnostic(v) => diagnostics::diagnostic(&mut tx, c, v).await?,
        DeviceCommand::Environment(v) => {
            v.validate()?;
            // Observation order is independent of delivery and cannot change eligibility.
            sqlx::query("INSERT INTO mobile_device_environments(device_id,credential_generation,observation_id,observed_at,observation) VALUES($1,$2,$3,$4,$5) ON CONFLICT(device_id) DO UPDATE SET credential_generation=$2,observation_id=$3,observed_at=$4,observation=$5,recorded_at=clock_timestamp() WHERE mobile_device_environments.credential_generation<>$2 OR mobile_device_environments.observed_at<$4")
                .bind(c.device_id).bind(c.generation).bind(v.observation_id).bind(v.observed_at).bind(json!(v)).execute(&mut *tx).await?;
            json!({"id":v.observation_id,"recorded":true})
        }
    };
    let stored = if scope == "inspection-execution" && result["state"] == "granted" {
        json!({"grant_ref":result["id"]})
    } else {
        result.clone()
    };
    remember(
        &mut tx,
        c.device_id,
        c.generation,
        scope,
        key,
        &body,
        &stored,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}
