use crate::{
    business::{Actor, Error, Result},
    message_statistics::{domain::*, south::port::StatisticsStore},
};
use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use sqlx::{Connection, PgConnection, PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

pub(crate) mod connection;
pub(crate) mod diagnostics;
mod prepare;
use connection::ManagedConnection;
use diagnostics::{StatisticsQuery, decode};
use prepare::prepare;

pub struct Repository(pub PgPool);
// Bound analytics concurrency independently from delivery processing.
static QUERIES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
async fn permit() -> Result<tokio::sync::SemaphorePermit<'static>> {
    let context = crate::message_statistics::execution::Context::current().unwrap_or_else(|| {
        crate::message_statistics::execution::Context::new(
            crate::message_statistics::execution::REQUEST_BUDGET,
        )
    });
    context
        .run("permit", async {
            QUERIES.acquire().await.map_err(|_| Error::Unavailable)
        })
        .await
}
type Tx<'a> = Transaction<'a, Postgres>;
async fn begin<'connection>(
    connection: &'connection mut PgConnection,
    actor: &Actor,
) -> Result<Tx<'connection>> {
    let mut tx = connection
        .begin()
        .statistics_stage("transaction_begin")
        .await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .statistics_stage("set_isolation")
        .await?;
    diagnostics::configure_limits(&mut tx, "set_limits").await?;
    let authorized: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=$1 AND active AND platform_admin)",
    )
    .bind(actor.id)
    .fetch_one(&mut *tx)
    .statistics_stage("authorize")
    .await?;
    if !authorized {
        return Err(Error::Forbidden);
    }
    Ok(tx)
}
fn counts() -> String {
    "jsonb_build_object('total',count(*)::text,'sent',count(*) FILTER(WHERE outcome='sent')::text,'failed',count(*) FILTER(WHERE outcome='failed')::text,'unknown',count(*) FILTER(WHERE outcome='unknown')::text,'pending',count(*) FILTER(WHERE outcome='pending')::text)".into()
}
fn responsibilities() -> String {
    "jsonb_build_object('total',coalesce(sum(expected),0)::text,'sent',coalesce(sum(sent),0)::text,'failed',coalesce(sum(failed),0)::text,'unknown',coalesce(sum(unknown),0)::text,'pending',coalesce(sum(pending),0)::text)".into()
}
async fn aggregate(
    tx: &mut Tx<'_>,
    f: Filter,
    now: DateTime<Utc>,
    id: Uuid,
    module: Option<Module>,
) -> Result<Overview> {
    let (start, end) = f.bounds();
    let includes = |wanted| module.is_none_or(|selected| selected == wanted);
    let mut summary = Summary::default();
    if module.is_none() {
        summary=decode(sqlx::query_scalar::<_,Value>(&format!(r#"SELECT jsonb_build_object(
 'received',(SELECT count(*)::text FROM stats_m WHERE cohort_at >= $1 AND cohort_at<$2),
 'dispatched',(SELECT count(*)::text FROM stats_m m WHERE m.cohort_at >= $1 AND m.cohort_at<$2 AND EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id)),
 'not_dispatched',(SELECT count(*)::text FROM stats_m m WHERE m.cohort_at >= $1 AND m.cohort_at<$2 AND m.processing_terminal AND NOT EXISTS(SELECT 1 FROM stats_target_presence t WHERE t.receipt_id=m.id)),
 'partial_channel_failure',(SELECT count(*)::text FROM stats_m m WHERE m.cohort_at >= $1 AND m.cohort_at<$2 AND m.channel_failure AND EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id)),
 'processing',(SELECT count(*)::text FROM stats_m m WHERE m.cohort_at >= $1 AND m.cohort_at<$2 AND (NOT m.scope_complete OR EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id AND t.outcome='pending'))),
 'incomplete',(SELECT count(*)::text FROM stats_m WHERE cohort_at >= $1 AND cohort_at<$2 AND NOT scope_complete),
 'historical_risk',count(*) FILTER(WHERE historical_risk)::text,
 'targets',{},'responsibilities',{},'attention',(SELECT {} FROM stats_t WHERE outcome IN ('pending','unknown')))
 FROM stats_t WHERE cohort_at >= $1 AND cohort_at<$2"#,counts(),responsibilities(),counts())).bind(start).bind(end).fetch_one(&mut **tx).statistics_stage("summary").await?)?;
    } else if module == Some(Module::Overview) {
        let (received, dispatched, incomplete, targets) = sqlx::query_as::<_, (String, String, String, Value)>(&format!(r#"SELECT
 (SELECT count(*)::text FROM stats_m),
 (SELECT count(*)::text FROM stats_m m WHERE EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id)),
 (SELECT count(*)::text FROM stats_m WHERE NOT scope_complete),
 {} FROM stats_t"#, counts())).fetch_one(&mut **tx).statistics_stage("summary").await?;
        summary.received = received;
        summary.dispatched = dispatched;
        summary.incomplete = incomplete;
        summary.targets = decode(targets)?;
    } else if module == Some(Module::FailureSummary) {
        let (not_dispatched, risk, targets) = sqlx::query_as::<_, (String, String, Value)>(&format!(r#"SELECT
 (SELECT count(*)::text FROM stats_m m WHERE m.processing_terminal AND NOT EXISTS(SELECT 1 FROM stats_target_presence t WHERE t.receipt_id=m.id)),
 count(*) FILTER(WHERE historical_risk)::text,{} FROM stats_t"#, counts())).fetch_one(&mut **tx).statistics_stage("summary").await?;
        summary.not_dispatched = not_dispatched;
        summary.historical_risk = risk;
        summary.targets = decode(targets)?;
    } else if let Some(
        selected @ (Module::SendingTargets | Module::SendingResponsibilities | Module::Attention),
    ) = module
    {
        let aggregate = if selected == Module::SendingResponsibilities {
            responsibilities()
        } else {
            counts()
        };
        let result = decode(
            sqlx::query_scalar::<_, Value>(&format!("SELECT {aggregate} FROM stats_t"))
                .fetch_one(&mut **tx)
                .statistics_stage("summary")
                .await?,
        )?;
        match selected {
            Module::SendingTargets => summary.targets = result,
            Module::SendingResponsibilities => summary.responsibilities = result,
            _ => summary.attention = result,
        }
    }
    let mut cards = vec![];
    for p in periods(now)
        .into_iter()
        .filter(|_| includes(Module::ReceivingPeriods))
    {
        let (count,previous):(String,String)=sqlx::query_as("SELECT count(*) FILTER(WHERE cohort_at >= $1 AND cohort_at<$2)::text,count(*) FILTER(WHERE cohort_at >= $3 AND cohort_at<$4)::text FROM stats_card_m")
 .bind(p.start).bind(p.end).bind(p.comparison_start).bind(p.comparison_end).fetch_one(&mut **tx).statistics_stage(match p.key.as_str() { "day" => "cards_day", "week" => "cards_week", "month" => "cards_month", _ => "cards_year" }).await?;
        cards.push(Card {
            key: p.key,
            start: p.start,
            end: p.end,
            comparison_start: p.comparison_start,
            comparison_end: p.comparison_end,
            count,
            previous,
        });
    }
    let trend = if includes(Module::ReceivingTrend) || includes(Module::SendingTrend) {
        let received = if includes(Module::ReceivingTrend) {
            "SELECT date_trunc($3,cohort_at AT TIME ZONE 'Asia/Shanghai') bucket,count(*)::text received FROM stats_m WHERE cohort_at >= $1 AND cohort_at<$2 GROUP BY 1"
        } else {
            "SELECT NULL::timestamp bucket,NULL::text received WHERE false"
        };
        let targets = if includes(Module::SendingTrend) {
            format!(
                "SELECT date_trunc($3,cohort_at AT TIME ZONE 'Asia/Shanghai') bucket,{} counts FROM stats_t WHERE cohort_at >= $1 AND cohort_at<$2 GROUP BY 1",
                counts()
            )
        } else {
            "SELECT NULL::timestamp bucket,NULL::jsonb counts WHERE false".into()
        };
        sqlx::query_scalar::<_,Value>(&format!(r#"WITH buckets AS (
 SELECT generate_series(date_trunc($3,$1::timestamptz AT TIME ZONE 'Asia/Shanghai'),
 date_trunc($3,($2::timestamptz-interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai'),('1 '||$3)::interval) AS bucket),
 r AS ({received}), t AS ({targets})
 SELECT jsonb_build_object('start',b.bucket AT TIME ZONE 'Asia/Shanghai','received',coalesce(r.received,'0'),
 'targets',coalesce(t.counts,'{{"total":"0","sent":"0","failed":"0","unknown":"0","pending":"0"}}'::jsonb))
 FROM buckets b LEFT JOIN r USING(bucket) LEFT JOIN t USING(bucket) ORDER BY b.bucket"#)).bind(start).bind(end).bind(&f.grain).fetch_all(&mut **tx).statistics_stage("trend").await?.into_iter().map(decode).collect::<Result<_>>()?
    } else {
        vec![]
    };
    let mut channels = vec![];
    if includes(Module::SendingChannels) {
        channels = breakdowns(tx, start, end, false).await?;
        for (channel, client) in [
            ("wecom", "wecom"),
            ("mobile", "wecom"),
            ("mobile", "wechat"),
        ] {
            if f.channel.as_deref().is_none_or(|v| v == channel)
                && f.client_kind.as_deref().is_none_or(|v| v == client)
            {
                let key = format!("{channel}:{client}");
                if !channels.iter().any(|g| g.id == key) {
                    channels.push(Breakdown {
                        id: key.clone(),
                        name: key,
                        platform_name: None,
                        received: "0".into(),
                        targets: Counts::zero(),
                        responsibilities: Counts::zero(),
                    });
                }
            }
        }
        channels.sort_by(|a, b| a.id.cmp(&b.id));
        for channel in &mut channels {
            channel.platform_name = None;
        }
    }
    let units = if includes(Module::Units) {
        breakdowns(tx, start, end, true).await?
    } else {
        vec![]
    };
    let failures = if includes(Module::FailureReasons) {
        sqlx::query_scalar::<_,Value>(r#"SELECT jsonb_build_object('object','target','reason_code',coalesce(reason_code,'unclassified'),'count',count(*)::text)
 FROM stats_t WHERE cohort_at >= $1 AND cohort_at<$2 AND outcome IN ('failed','unknown') GROUP BY reason_code
 UNION ALL SELECT jsonb_build_object('object','message','reason_code',coalesce(m.reason_code,'unclassified'),'count',count(*)::text)
 FROM stats_m m WHERE cohort_at >= $1 AND cohort_at<$2 AND processing_terminal AND NOT EXISTS(SELECT 1 FROM stats_target_presence t WHERE t.receipt_id=m.id) GROUP BY reason_code"#)
 .bind(start).bind(end).fetch_all(&mut **tx).statistics_stage("failures").await?.into_iter().map(decode).collect::<Result<_>>()?
    } else {
        vec![]
    };
    let unclassified = if includes(Module::SendingChannels) {
        sqlx::query_scalar("SELECT count(*)::text FROM stats_t WHERE cohort_at >= $1 AND cohort_at<$2 AND client_kind='unclassified'").bind(start).bind(end).fetch_one(&mut **tx).statistics_stage("unclassified").await?
    } else {
        "0".into()
    };
    Ok(Overview {
        id,
        metric_version: METRIC_VERSION.into(),
        generated_at: now,
        expires_at: now + Duration::minutes(30),
        timezone: "Asia/Shanghai".into(),
        basis: "cohort".into(),
        filter: f,
        summary,
        cards,
        trend,
        channels,
        units,
        failures,
        unclassified,
    })
}
async fn breakdowns(
    tx: &mut Tx<'_>,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    units: bool,
) -> Result<Vec<Breakdown>> {
    let key = if units {
        "coalesce(business_unit_id::text,'unassigned')"
    } else {
        "channel||':'||client_kind"
    };
    let name = if units {
        "min(unit_name)"
    } else {
        "channel||':'||client_kind"
    };
    let messages = if units {
        "SELECT business_unit_id::text id,min(unit_name) name,min(platform_name) platform_name,count(*)::text received FROM stats_m WHERE cohort_at >= $1 AND cohort_at<$2 GROUP BY business_unit_id"
    } else {
        "SELECT NULL::text id,NULL::text name,NULL::text platform_name,NULL::text received WHERE false"
    };
    let sql = format!(
        r#"WITH t AS (SELECT {key} id,{name} name,min(platform_name) platform_name,{} targets,{} responsibilities,
 count(DISTINCT receipt_id)::text received FROM stats_t WHERE cohort_at >= $1 AND cohort_at<$2 GROUP BY {key}),
 m AS ({messages})
 SELECT jsonb_build_object('id',coalesce(t.id,m.id),'name',coalesce(t.name,m.name),'platform_name',coalesce(t.platform_name,m.platform_name),
 'received',{},'targets',coalesce(t.targets,'{{"total":"0","sent":"0","failed":"0","unknown":"0","pending":"0"}}'::jsonb),
 'responsibilities',coalesce(t.responsibilities,'{{"total":"0","sent":"0","failed":"0","unknown":"0","pending":"0"}}'::jsonb))
 FROM t FULL JOIN m ON {} WHERE {} ORDER BY coalesce((t.targets->>'total')::bigint,0) DESC,coalesce(t.id,m.id)"#,
        counts(),
        responsibilities(),
        if units {
            "coalesce(m.received,'0')"
        } else {
            "t.received"
        },
        if units { "t.id=m.id" } else { "false" },
        if units { "true" } else { "t.id IS NOT NULL" }
    );
    sqlx::query_scalar::<_, Value>(&sql)
        .bind(start)
        .bind(end)
        .fetch_all(&mut **tx)
        .statistics_stage(if units { "units" } else { "channels" })
        .await?
        .into_iter()
        .map(decode)
        .collect()
}
async fn load(tx: &mut Tx<'_>, actor: &Actor, id: Uuid) -> Result<Snapshot> {
    let row=sqlx::query("SELECT payload,fingerprint,expires_at FROM statistics_query_snapshots WHERE id=$1 AND actor_id=$2").bind(id).bind(actor.id).fetch_optional(&mut **tx).statistics_stage("snapshot_load").await?.ok_or(Error::NotFound)?;
    if row.get::<DateTime<Utc>, _>("expires_at") <= Utc::now() {
        return Err(Error::Policy("statistics_snapshot_expired"));
    }
    if !row
        .get::<String, _>("fingerprint")
        .starts_with(prepare::FINGERPRINT_VERSION)
    {
        return Err(Error::Policy("statistics_snapshot_changed"));
    }
    let data: Snapshot = decode(row.get("payload"))?;
    let hash = prepare(
        tx,
        &data.overview.filter,
        data.overview.generated_at,
        data.module,
    )
    .await?;
    if hash != row.get::<String, _>("fingerprint") {
        return Err(Error::Policy("statistics_snapshot_changed"));
    }
    Ok(data)
}
fn require_scope(module: Option<Module>, filter: &DetailFilter) -> Result<()> {
    crate::business::require(
        module.is_none_or(|module| module.allows_detail(filter)),
        "明细不属于当前统计模块",
    )
}
impl Repository {
    async fn create_snapshot(
        &self,
        actor: &Actor,
        filter: Filter,
        module: Option<Module>,
    ) -> Result<Snapshot> {
        let _permit = permit().await?;
        let mut connection = ManagedConnection::acquire(&self.0).await?;
        let mut tx = begin(&mut connection, actor).await?;
        let now = Utc::now();
        let id = Uuid::now_v7();
        let fingerprint = prepare(&mut tx, &filter, now, module).await?;
        let result = Snapshot {
            overview: aggregate(&mut tx, filter, now, id, module).await?,
            module,
        };
        sqlx::query("DELETE FROM statistics_query_snapshots WHERE id IN (SELECT id FROM statistics_query_snapshots WHERE expires_at<now() ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)")
            .execute(&mut *tx)
            .statistics_stage("snapshot_cleanup")
            .await?;
        sqlx::query("INSERT INTO statistics_query_snapshots(id,actor_id,filter,fingerprint,payload,generated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)")
 .bind(id).bind(actor.id).bind(json!(result.overview.filter)).bind(fingerprint).bind(json!(result)).bind(now).bind(result.overview.expires_at).execute(&mut *tx).statistics_stage("snapshot_save").await?;
        tx.commit().statistics_stage("commit").await?;
        connection.release();
        Ok(result)
    }
}
impl StatisticsStore for Repository {
    async fn create(
        &self,
        actor: &Actor,
        filter: Filter,
        module: Option<Module>,
    ) -> Result<Snapshot> {
        self.create_snapshot(actor, filter, module).await
    }
    async fn overview(&self, actor: &Actor, id: Uuid) -> Result<Snapshot> {
        let _permit = permit().await?;
        let mut connection = ManagedConnection::acquire(&self.0).await?;
        let mut tx = begin(&mut connection, actor).await?;
        let data = load(&mut tx, actor, id).await?;
        tx.commit().statistics_stage("commit").await?;
        connection.release();
        Ok(data)
    }
    async fn details(&self, actor: &Actor, id: Uuid, f: DetailFilter) -> Result<DetailPage> {
        let _permit = permit().await?;
        let mut connection = ManagedConnection::acquire(&self.0).await?;
        let mut tx = begin(&mut connection, actor).await?;
        let data = load(&mut tx, actor, id).await?;
        require_scope(data.module, &f)?;
        let module = data.module;
        let data = data.overview;
        let (start, end) = data.filter.bounds();
        let source = match f.object.as_str() {
            "message" if module == Some(Module::ReceivingTrend) => {
                "SELECT m.id::text,m.id receipt_id,NULL::uuid task_id,NULL::text target_name,m.unit_name,NULL::text channel,NULL::text client_kind,m.cohort_at,'received'::text outcome,NULL::text reason_code,NULL::uuid device_id,false historical_risk,m.business_unit_id FROM stats_m m"
            }
            "message" => {
                r#"SELECT m.id::text,m.id receipt_id,NULL::uuid task_id,NULL::text target_name,m.unit_name,NULL::text channel,NULL::text client_kind,m.cohort_at,
 CASE WHEN m.processing_terminal AND NOT EXISTS(SELECT 1 FROM stats_target_presence t WHERE t.receipt_id=m.id) THEN 'not_dispatched'
 WHEN NOT m.scope_complete THEN 'pending'
 WHEN EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id AND t.outcome='pending') THEN 'pending'
 WHEN EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id AND t.outcome='unknown') THEN 'unknown'
 WHEN m.channel_failure OR EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id AND t.outcome='failed') THEN CASE WHEN EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id AND t.outcome='sent') THEN 'partial_failed' ELSE 'failed' END
 WHEN EXISTS(SELECT 1 FROM stats_t t WHERE t.receipt_id=m.id) THEN 'sent' ELSE 'pending' END outcome,
 m.reason_code,NULL::uuid device_id,false historical_risk,m.business_unit_id FROM stats_m m"#
            }
            "responsibility" => "SELECT * FROM stats_r",
            _ => {
                "SELECT id,receipt_id,task_id,target_name,unit_name,channel,client_kind,cohort_at,outcome,reason_code,NULL::uuid device_id,historical_risk,business_unit_id FROM stats_t"
            }
        };
        let sql = format!(
            r#"SELECT to_jsonb(x)-'business_unit_id' FROM ({source}) x WHERE ($5 OR (cohort_at >= $1 AND cohort_at<$2))
 AND ($3::text IS NULL OR outcome=$3) AND ($4::text IS NULL OR coalesce(reason_code,'unclassified')=$4)
 AND (NOT $5 OR outcome IN ('pending','unknown'))
 AND ($6='' OR ($6='unassigned' AND business_unit_id IS NULL) OR business_unit_id::text=$6)
 AND ($8::timestamptz IS NULL OR date_trunc($9,cohort_at AT TIME ZONE 'Asia/Shanghai')=$8 AT TIME ZONE 'Asia/Shanghai')
 AND (NOT $10 OR outcome IN ('failed','unknown'))
 ORDER BY cohort_at DESC,id LIMIT 31 OFFSET $7"#
        );
        let mut items: Vec<Detail> = sqlx::query_scalar::<_, Value>(&sql)
            .bind(start)
            .bind(end)
            .bind(f.outcome)
            .bind(f.reason_code)
            .bind(f.attention)
            .bind(f.unit)
            .bind((f.page.max(1) - 1) * 30)
            .bind(f.bucket)
            .bind(&data.filter.grain)
            .bind(f.issues)
            .fetch_all(&mut *tx)
            .statistics_stage("details")
            .await?
            .into_iter()
            .map(decode)
            .collect::<Result<_>>()?;
        let has_more = items.len() > 30;
        items.truncate(30);
        tx.commit().statistics_stage("commit").await?;
        connection.release();
        Ok(DetailPage {
            items,
            has_more,
            snapshot_id: id,
        })
    }
    async fn export(&self, actor: &Actor, id: Uuid) -> Result<Export> {
        let _permit = permit().await?;
        let mut connection = ManagedConnection::acquire(&self.0).await?;
        let mut tx = begin(&mut connection, actor).await?;
        let data = load(&mut tx, actor, id).await?;
        let module = data.module;
        let projection = module.map(|_| data.projection()).transpose()?;
        let data = data.overview;
        let mut content = String::from("\u{feff}");
        let mut rows = 0;
        let mut write = |cells: Vec<String>| {
            content.push_str(
                &cells
                    .iter()
                    .map(|v| csv_cell(v))
                    .collect::<Vec<_>>()
                    .join(","),
            );
            content.push_str("\r\n");
            rows += 1;
        };
        write(vec![
            "口径".into(),
            data.metric_version.clone(),
            data.timezone.clone(),
            data.generated_at.to_rfc3339(),
        ]);
        write(vec!["筛选".into(), json!(data.filter).to_string()]);
        if let Some(projection) = projection {
            write(vec![
                "统计模块".into(),
                projection["module"].as_str().unwrap_or_default().into(),
            ]);
            write(vec!["字段".into(), "值".into()]);
            write_projection(&mut write, String::new(), &projection["data"]);
        } else {
            write(vec![
                "观察方式".into(),
                data.basis.clone(),
                "范围未完整消息".into(),
                data.summary.incomplete.clone(),
            ]);
            write(vec![
                "期间接收".into(),
                data.summary.received.clone(),
                "未下发消息".into(),
                data.summary.not_dispatched.clone(),
                "部分通道未下发".into(),
                data.summary.partial_channel_failure.clone(),
            ]);
            write(vec![
                "接收周期".into(),
                "本期（条）".into(),
                "前期同进度（条）".into(),
                "本期开始".into(),
                "本期截止".into(),
            ]);
            for c in &data.cards {
                write(vec![
                    c.key.clone(),
                    c.count.clone(),
                    c.previous.clone(),
                    c.start.to_rfc3339(),
                    c.end.to_rfc3339(),
                ]);
            }
            write(vec![
                "维度".into(),
                "标识".into(),
                "名称".into(),
                "来源平台".into(),
                "接收/涉及来源消息（条）".into(),
                "目标（项）".into(),
                "成功".into(),
                "失败".into(),
                "未知".into(),
                "处理中".into(),
                "应执行责任".into(),
            ]);
            for (kind, groups) in [("发送途径", &data.channels), ("业务单位", &data.units)]
            {
                for g in groups {
                    write(vec![
                        kind.into(),
                        g.id.clone(),
                        match g.name.as_str() {
                            "wecom:wecom" => "企业微信官方通道",
                            "mobile:wecom" => "手机企业微信",
                            "mobile:wechat" => "手机个人微信",
                            "mobile:unclassified" => "手机类型未识别",
                            name => name,
                        }
                        .into(),
                        g.platform_name.clone().unwrap_or_default(),
                        g.received.clone(),
                        g.targets.total.clone(),
                        g.targets.sent.clone(),
                        g.targets.failed.clone(),
                        g.targets.unknown.clone(),
                        g.targets.pending.clone(),
                        g.responsibilities.total.clone(),
                    ]);
                }
            }
            write(vec![
                "周期起点".into(),
                "接收（条）".into(),
                "目标（项）".into(),
                "成功".into(),
                "失败".into(),
                "未知".into(),
                "处理中".into(),
            ]);
            for b in &data.trend {
                write(vec![
                    b.start.to_rfc3339(),
                    b.received.clone(),
                    b.targets.total.clone(),
                    b.targets.sent.clone(),
                    b.targets.failed.clone(),
                    b.targets.unknown.clone(),
                    b.targets.pending.clone(),
                ]);
            }
        }
        crate::audit::south::adapter::postgres::record_raw(
            &mut tx,
            actor,
            "message_statistics.export",
            id,
            json!({"filter":data.filter,"row_count":rows,"metric_version":METRIC_VERSION,"module":module}),
        )
        .statistics_stage("audit")
        .await?;
        tx.commit().statistics_stage("commit").await?;
        connection.release();
        Ok(Export {
            filename: format!(
                "message-statistics-{}.csv",
                data.generated_at.format("%Y%m%d-%H%M%S")
            ),
            content,
            row_count: rows.to_string(),
        })
    }
}

fn write_projection(write: &mut impl FnMut(Vec<String>), field: String, value: &Value) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                let path = if field.is_empty() {
                    key.clone()
                } else {
                    format!("{field}.{key}")
                };
                write_projection(write, path, value);
            }
        }
        Value::Array(records) => {
            for (index, value) in records.iter().enumerate() {
                write_projection(write, format!("{field}[{}]", index + 1), value);
            }
        }
        _ => write(vec![
            field,
            value
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string()),
        ]),
    }
}
