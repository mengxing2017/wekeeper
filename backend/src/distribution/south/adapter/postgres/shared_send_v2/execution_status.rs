//! Observations never grant UI ownership or reserve quota.
use super::*;
fn add(
    rows: &mut Vec<ExecutionCondition>,
    code: &str,
    message: &str,
    owner: &str,
    automatic: bool,
    device: Uuid,
) {
    rows.push(ExecutionCondition {
        code: code.into(),
        category: "execution".into(),
        affected_action: "delivery".into(),
        scope_type: "device".into(),
        scope_id: device,
        owner: match owner {
            "platform" => "admin",
            other => other,
        }
        .into(),
        message: message.into(),
        automatic,
        next_action: if automatic {
            "等待系统自动处理"
        } else {
            "查看并处理此条件"
        }
        .into(),
        observed_at: chrono::Utc::now(),
        waiting_since: None,
        reason_changed_at: None,
        valid_until: None,
        retry_at: None,
    });
}
pub(super) async fn task(tx: &mut Tx<'_>, value: &mut Value) -> Result<()> {
    let snapshot = value.clone();
    if let Some(items) = value["items"].as_array_mut() {
        for item in items {
            let position = item["position"].as_i64().unwrap_or(-1);
            if let Some(attempts) = item["attempts"].as_array_mut() {
                for attempt in attempts {
                    attempt["execution_status"] = assess(tx, &snapshot, position, attempt).await?;
                }
            }
        }
    }
    Ok(())
}
/// Display the durable dispatcher and grant facts. Runtime telemetry is informational only.
pub(super) async fn assess(
    tx: &mut Tx<'_>,

    task: &Value,
    _position: i64,
    attempt: &Value,
) -> Result<Value> {
    let device = uid(&attempt["plan"], "device_id")?;
    let state = attempt["state"].as_str().unwrap_or("unknown");
    let current = attempt["current"] == true;
    let dispatch: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(ds) FROM mobile_v9_dispatch_state ds WHERE item_id=$1")
            .bind(uid(attempt, "item_id")?)
            .fetch_optional(&mut **tx)
            .await?;
    let grant:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('state',state,'accepted_at',accepted_at,'receipt_deadline_at',receipt_deadline_at,'outcome',result_body->>'outcome','result_deadline_at',result_deadline_at) FROM mobile_execution_grants WHERE attempt_id=$1").bind(uid(attempt,"id")?).fetch_optional(&mut **tx).await?;
    let mut conditions = Vec::new();
    if current && !matches!(state, "observed_sent" | "manually_confirmed_sent") {
        let expired = task["confirmed_until"]
            .as_str()
            .and_then(|s| s.parse::<chrono::DateTime<chrono::Utc>>().ok())
            .is_some_and(|t| t <= chrono::Utc::now());
        if task["stopped"] == true {
            add(
                &mut conditions,
                "task_stopped",
                "任务已停止，撤销消息已排队",
                "admin",
                false,
                device,
            );
        } else if dispatch
            .as_ref()
            .is_some_and(|d| d["state"] == "dispatch_failed")
        {
            let code = dispatch
                .as_ref()
                .and_then(|dispatch| dispatch["reason"].as_str())
                .unwrap_or("dispatch_round_limit_exceeded");
            add(
                &mut conditions,
                code,
                &format!(
                    "任务下发失败：{}；历史结果仍可补报",
                    crate::distribution::domain::shared_mobile::dispatch_records::reason_label(
                        code
                    )
                ),
                "admin",
                false,
                device,
            );
        } else if expired {
            add(
                &mut conditions,
                "confirmation_expired",
                "任务确认已到期，请重新确认业务意图",
                "admin",
                false,
                device,
            );
        } else if let Some(g) = &grant
            && g["state"] == "active"
        {
            add(
                &mut conditions,
                if g["accepted_at"].is_null() && g["outcome"].is_null() {
                    "awaiting_execution_receipt"
                } else {
                    "awaiting_execution_result"
                },
                if g["accepted_at"].is_null() && g["outcome"].is_null() {
                    "等待手机落盘接收确认，超时自动换机"
                } else if state == "unknown" {
                    "原尝试结果不确定，平台将在截止时间自动切机"
                } else {
                    "等待手机最终结果；离线或明确失败直接切机"
                },
                "system",
                true,
                device,
            );
            conditions.last_mut().ok_or(Error::Conflict)?.retry_at =
                serde_json::from_value(if g["accepted_at"].is_null() && g["outcome"].is_null() {
                    g["receipt_deadline_at"].clone()
                } else {
                    g["result_deadline_at"].clone()
                })
                .ok();
        }
        if grant.is_none()
            && let Some(d) = &dispatch
            && matches!(
                d["reason"].as_str(),
                Some("business_scheme_wait" | "quota_wait")
            )
        {
            add(
                &mut conditions,
                "business_scheme_wait",
                "等待本单位方案允许的执行开关、时段或额度",
                "admin",
                true,
                device,
            );
            let condition = conditions.last_mut().ok_or(Error::Conflict)?;
            condition.scope_type = "business_context".into();
            condition.scope_id = task["business_unit_id"]
                .as_str()
                .and_then(|v| v.parse().ok())
                .unwrap_or(uid(task, "id")?);
            condition.retry_at = serde_json::from_value(d["next_retry_at"].clone()).ok();
        }
        if conditions.is_empty()
            && let Some(d) = &dispatch
            && d["state"] != "assigned"
            && d["state"] != "completed"
        {
            add(
                &mut conditions,
                match d["reason"].as_str() {
                    Some("awaiting_round_deadline") => "awaiting_round_deadline",
                    Some("device_capacity_wait") => "device_capacity_wait",
                    Some("fairness_queue_wait") => "fairness_queue_wait",
                    _ => "waiting_resources",
                },
                match d["reason"].as_str() {
                    Some("awaiting_round_deadline") => {
                        "本轮候选已遍历，等待本轮截止后按剩余轮次重评"
                    }
                    Some("device_capacity_wait") => "等待授权手机空闲，将自动继续",
                    Some("fairness_queue_wait") => "等待更早的合法任务取得手机，将自动继续",
                    _ => "平台正在已授权候选范围内自动选择可用手机",
                },
                "system",
                true,
                device,
            );
            conditions.last_mut().ok_or(Error::Conflict)?.retry_at =
                serde_json::from_value(d["next_retry_at"].clone()).ok();
        }
    }
    let phase = if grant.as_ref().is_some_and(|g| g["state"] == "superseded")
        && !matches!(
            state,
            "observed_sent" | "manually_confirmed_sent" | "unknown"
        ) {
        ExecutionPhase::Blocked
    } else {
        ExecutionPhase::project(state, current, !conditions.is_empty())
    };
    serde_json::to_value(ExecutionStatus {
        phase,
        observed_at: chrono::Utc::now(),
        device_state_observed_at: None,
        conditions,
    })
    .map_err(|_| Error::Conflict)
}
