use super::{Tx, diagnostics::StatisticsQuery};
use crate::{
    business::Result,
    message_statistics::domain::{Filter, Module, periods},
};
use chrono::{DateTime, Utc};
use serde_json::json;

pub(super) const FINGERPRINT_VERSION: &str = "stats-v3:";

pub(super) async fn prepare(
    tx: &mut Tx<'_>,
    filter: &Filter,
    now: DateTime<Utc>,
    module: Option<Module>,
) -> Result<String> {
    let (start, end) = filter.bounds();
    let filter = json!(filter);
    if module == Some(Module::ReceivingTrend) {
        sqlx::query(r#"CREATE TEMP TABLE stats_m ON COMMIT DROP AS
 SELECT r.receipt_id id,r.received_at cohort_at,r.business_unit_id,
 coalesce(u.name,r.business_unit_id::text) unit_name FROM source_receipts r
 LEFT JOIN business_units u ON u.id=r.business_unit_id
 WHERE ($1::jsonb->>'platform_id' IS NULL OR r.source_id=($1::jsonb->>'platform_id')::uuid)
 AND ($1::jsonb->>'business_unit_id' IS NULL OR r.business_unit_id=($1::jsonb->>'business_unit_id')::uuid)
 AND ($1::jsonb->>'route_id' IS NULL OR r.route_id=$1::jsonb->>'route_id') AND $1::jsonb->>'source_kind'<>'manual'
 AND r.received_at<$2 AND r.received_at >= $3 AND r.received_at<$4"#)
        .bind(&filter).bind(now).bind(start).bind(end).execute(&mut **tx).statistics_stage("prepare_receiving_trend").await?;
        return fingerprint(tx, &["stats_m"]).await;
    }
    if module.is_none() || module == Some(Module::ReceivingPeriods) {
        let mut intervals = vec![];
        for period in periods(now) {
            intervals.push(json!({"start": period.start, "end": period.end}));
            intervals.push(json!({"start": period.comparison_start, "end": period.comparison_end}));
        }
        sqlx::query(r#"CREATE TEMP TABLE stats_card_m ON COMMIT DROP AS SELECT r.receipt_id id,r.received_at cohort_at FROM source_receipts r
 WHERE ($1::jsonb->>'platform_id' IS NULL OR r.source_id=($1::jsonb->>'platform_id')::uuid)
 AND ($1::jsonb->>'business_unit_id' IS NULL OR r.business_unit_id=($1::jsonb->>'business_unit_id')::uuid)
 AND ($1::jsonb->>'route_id' IS NULL OR r.route_id=$1::jsonb->>'route_id') AND $1::jsonb->>'source_kind'<>'manual' AND r.received_at<$2
 AND EXISTS(SELECT 1 FROM jsonb_array_elements($3::jsonb) p WHERE r.received_at >= (p->>'start')::timestamptz AND r.received_at<(p->>'end')::timestamptz)"#)
        .bind(&filter).bind(now).bind(json!(intervals)).execute(&mut **tx).statistics_stage("prepare_stats_card_m").await?;
        if module.is_some() {
            return fingerprint(tx, &["stats_card_m"]).await;
        }
    }
    let mut tables = vec!["stats_t"];
    if module.is_none()
        || matches!(
            module,
            Some(
                Module::Overview | Module::FailureSummary | Module::FailureReasons | Module::Units
            )
        )
    {
        sqlx::query(r#"CREATE TEMP TABLE stats_m ON COMMIT DROP AS SELECT m.* FROM statistics_messages m
 WHERE ($1::jsonb->>'platform_id' IS NULL OR m.platform_id=($1::jsonb->>'platform_id')::uuid)
 AND ($1::jsonb->>'business_unit_id' IS NULL OR m.business_unit_id=($1::jsonb->>'business_unit_id')::uuid)
 AND ($1::jsonb->>'route_id' IS NULL OR m.route_id=$1::jsonb->>'route_id') AND $1::jsonb->>'source_kind'<>'manual' AND m.cohort_at<$2
 AND m.cohort_at >= $3 AND m.cohort_at<$4"#)
        .bind(&filter).bind(now).bind(start).bind(end).execute(&mut **tx).statistics_stage("prepare_stats_m").await?;
        tables.push("stats_m");
    }
    let history = module.is_none() || module == Some(Module::Attention);
    sqlx::query(include_str!("target_keys.sql"))
        .bind(&filter)
        .bind(now)
        .bind(start)
        .bind(end)
        .bind(history)
        .execute(&mut **tx)
        .statistics_stage("target_keys")
        .await?;
    sqlx::query("CREATE INDEX ON stats_target_keys(message_id,channel,target_id)")
        .execute(&mut **tx)
        .statistics_stage("target_keys_index")
        .await?;
    sqlx::query("ANALYZE stats_target_keys")
        .execute(&mut **tx)
        .statistics_stage("target_keys_analyze")
        .await?;
    if tables.contains(&"stats_m") {
        sqlx::query("CREATE TEMP TABLE stats_target_presence ON COMMIT DROP AS SELECT DISTINCT k.receipt_id FROM stats_target_keys k JOIN stats_m m ON m.id=k.receipt_id WHERE m.cohort_at >= $1 AND m.cohort_at<$2")
        .bind(start).bind(end).execute(&mut **tx).statistics_stage("target_presence").await?;
        sqlx::query("CREATE UNIQUE INDEX ON stats_target_presence(receipt_id)")
            .execute(&mut **tx)
            .statistics_stage("target_presence_index")
            .await?;
        tables.push("stats_target_presence");
    }
    sqlx::query("DELETE FROM stats_target_keys WHERE $1::text IS NOT NULL AND channel<>$1")
        .bind(filter["channel"].as_str())
        .execute(&mut **tx)
        .statistics_stage("target_keys_channel")
        .await?;
    sqlx::query("CREATE TEMP TABLE stats_t (id text,source_kind text,receipt_id uuid,message_id uuid,platform_id uuid,business_unit_id uuid,route_id text,cohort_at timestamptz,channel text,client_kind text,target_id uuid,target_name text,task_id uuid,dispatch_target_id uuid,outcome text,reason_code text,historical_risk boolean,expected bigint,sent bigint,failed bigint,unknown bigint,pending bigint,unit_name text,platform_name text) ON COMMIT DROP")
        .execute(&mut **tx).statistics_stage("create_stats_t").await?;
    for (kind, source, stage) in [
        (
            "source_route",
            include_str!("targets_automatic.sql"),
            "prepare_stats_t_automatic",
        ),
        (
            "manual_mobile",
            include_str!("targets_mobile.sql"),
            "prepare_stats_t_mobile",
        ),
        (
            "manual_official",
            include_str!("targets_official.sql"),
            "prepare_stats_t_official",
        ),
    ] {
        let has_targets: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM stats_target_keys WHERE source_kind=$1)",
        )
        .bind(kind)
        .fetch_one(&mut **tx)
        .statistics_stage("target_presence_check")
        .await?;
        if has_targets {
            let sql = format!(
                r#"INSERT INTO stats_t WITH facts AS ({source})
 SELECT f.*,coalesce(u.name,CASE WHEN f.business_unit_id IS NULL THEN '未关联业务单位（手动任务）' ELSE f.business_unit_id::text END) AS unit_name,
 coalesce(c.unit_name,f.platform_id::text,'未关联来源平台') AS platform_name
 FROM facts f LEFT JOIN business_units u ON u.id=f.business_unit_id LEFT JOIN source_credentials c ON c.source_id=f.platform_id
 WHERE (CASE WHEN $4 THEN f.outcome IN ('pending','unknown')
             ELSE (f.cohort_at >= $2 AND f.cohort_at<$3) OR ($5 AND f.outcome IN ('pending','unknown')) END)
 AND ($1::jsonb->>'channel' IS NULL OR f.channel=$1::jsonb->>'channel')
 AND ($1::jsonb->>'client_kind' IS NULL OR f.client_kind=$1::jsonb->>'client_kind')"#
            );
            sqlx::query(&sql)
                .bind(&filter)
                .bind(start)
                .bind(end)
                .bind(module == Some(Module::Attention))
                .bind(module.is_none())
                .execute(&mut **tx)
                .statistics_stage(stage)
                .await?;
        }
    }
    if tables.contains(&"stats_m") {
        sqlx::query("CREATE INDEX ON stats_t(receipt_id)")
            .execute(&mut **tx)
            .statistics_stage("stats_t_index")
            .await?;
    }
    if module.is_none()
        || matches!(
            module,
            Some(Module::SendingResponsibilities | Module::SendingChannels | Module::Units)
        )
    {
        prepare_responsibilities(tx).await?;
        tables.push("stats_r");
    }
    if module.is_none() {
        tables.push("stats_card_m");
    }
    fingerprint(tx, &tables).await
}

async fn prepare_responsibilities(tx: &mut Tx<'_>) -> Result<()> {
    sqlx::query("CREATE TEMP TABLE stats_r (id text,receipt_id uuid,task_id uuid,target_name text,unit_name text,channel text,client_kind text,cohort_at timestamptz,outcome text,reason_code text,device_id uuid,historical_risk boolean,business_unit_id uuid) ON COMMIT DROP")
        .execute(&mut **tx).statistics_stage("create_stats_r").await?;
    sqlx::query("INSERT INTO stats_r SELECT id||':0',receipt_id,task_id,target_name,unit_name,channel,client_kind,cohort_at,outcome,reason_code,NULL::uuid,historical_risk,business_unit_id FROM stats_t WHERE dispatch_target_id IS NULL")
        .execute(&mut **tx).statistics_stage("prepare_stats_r_direct").await?;
    let has_responsibilities: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM stats_t WHERE dispatch_target_id IS NOT NULL)",
    )
    .fetch_one(&mut **tx)
    .statistics_stage("responsibility_presence_check")
    .await?;
    if has_responsibilities {
        sqlx::query(r#"INSERT INTO stats_r
 SELECT t.id||':'||p.n id,t.receipt_id,coalesce(d.task_id,t.task_id) task_id,t.target_name,t.unit_name,t.channel,t.client_kind,t.cohort_at,
 CASE WHEN t.dispatch_target_id IS NULL THEN t.outcome ELSE coalesce(d.outcome,CASE WHEN rt.stopped THEN 'failed' ELSE 'pending' END) END outcome,
 coalesce(d.reason_code,t.reason_code) reason_code,
 coalesce(d.device_id,CASE WHEN rt.plan->>'device_dispatch_mode'='all' THEN (rt.plan->'device_ids'->>p.n)::uuid END) device_id,
 coalesce(d.historical_risk,t.historical_risk) historical_risk,t.business_unit_id
 FROM stats_t t CROSS JOIN LATERAL generate_series(0,t.expected::integer-1) p(n)
 LEFT JOIN receiving_dispatch_targets rt ON rt.id=t.dispatch_target_id
 LEFT JOIN LATERAL (SELECT d.* FROM receiving_delivery_progress d WHERE d.dispatch_target_id=t.dispatch_target_id AND d.position=p.n) d ON true
 WHERE t.dispatch_target_id IS NOT NULL"#)
            .execute(&mut **tx).statistics_stage("prepare_stats_r").await?;
    }
    Ok(())
}

async fn fingerprint(tx: &mut Tx<'_>, tables: &[&str]) -> Result<String> {
    let hashes = tables
        .iter()
        .map(|table| format!("SELECT md5(to_jsonb(fact)::text) h FROM {table} fact"))
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    let digest: String = sqlx::query_scalar(&format!(
        r#"WITH hashes AS ({hashes}),
 sums AS (SELECT count(*) n,sum(('x'||substr(h,1,16))::bit(64)::bigint::numeric) a,
 sum(('x'||substr(h,17,16))::bit(64)::bigint::numeric) b FROM hashes)
 SELECT md5(concat_ws(':',n,a,b)) FROM sums"#
    ))
    .fetch_one(&mut **tx)
    .statistics_stage("fingerprint")
    .await?;
    Ok(format!("{FINGERPRINT_VERSION}{digest}"))
}
