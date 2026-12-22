//! Exercises real PostgreSQL aggregation and HTTP serialization against an isolated database.
use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::{PgPool, postgres::PgPoolOptions};
use uuid::Uuid;
use wekeeper_api::{
    business::Actor,
    message_statistics::{
        domain::{DetailFilter, Filter, Module},
        north::local::Statistics,
        south::adapter::postgres::Repository,
    },
};

async fn isolated_pool() -> (PgPool, PgPool, String) {
    let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
        .expect("explicit isolated test database required");
    let admin = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .unwrap();
    let schema = format!("statistics_{}", Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&admin)
        .await
        .unwrap();
    let search_path = format!("SET search_path TO {schema}, public");
    let pool = PgPoolOptions::new()
        .max_connections(4)
        .after_connect(move |connection, _| {
            let search_path = search_path.clone();
            Box::pin(async move {
                sqlx::query(&search_path).execute(connection).await?;
                Ok(())
            })
        })
        .connect(&url)
        .await
        .unwrap();
    wekeeper_api::database::migrate(&pool).await.unwrap();
    (pool, admin, schema)
}

async fn cleanup_pool(pool: PgPool, admin: PgPool, schema: String) {
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}
fn actor(id: Uuid) -> Actor {
    Actor {
        id,
        username: id.to_string(),
        display_name: "统计测试".into(),
        platform_admin: true,
        csrf: String::new(),
        session_hash: String::new(),
        request_id: Uuid::now_v7().to_string(),
        browser: false,
        wecom_authenticated: false,
        wecom_binding_revision: 0,
    }
}
async fn seed_mobile_target(pool: &PgPool, actor: &Actor, state: &str, age_days: i64) -> Uuid {
    let task = Uuid::now_v7();
    let item = Uuid::now_v7();
    let target = Uuid::now_v7();
    let snapshot = Uuid::now_v7();
    let device = Uuid::now_v7();
    sqlx::query("INSERT INTO mobile_targets(id,search_text,created_by,updated_by,client_kind) VALUES($1,'冻结群名',$2,$2,'wechat')")
        .bind(target).bind(actor.id).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO execution_devices(id,name) VALUES($1,'statistics device')")
        .bind(device)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO distribution_message_snapshots(id,channel,content,content_hash) VALUES($1,'mobile','test','test')")
        .bind(snapshot).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_task_drafts(id,intent_id,actor_id,target_ids,message,content_digest,between_targets_seconds,client_kind) VALUES($1,$1,$2,$3,'test','test',1,'wechat')")
        .bind(task).bind(actor.id).bind(vec![target]).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_previews(id,draft_id,draft_revision,plan,digest) VALUES($1,$1,1,'{}','test')")
        .bind(task).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_tasks(id,draft_id,intent_id,preview_id,confirmed_by,created_at,confirmed_until,scheme_snapshot) VALUES($1,$1,$1,$1,$2,$3,now()+interval '1 hour','{}')")
        .bind(task).bind(actor.id).bind(Utc::now() - Duration::days(age_days)).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_task_items(id,task_id,intent_id,target_id,position) VALUES($1,$2,$2,$3,0)")
        .bind(item).bind(task).bind(target).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_plans(id,item_id,target_id,device_id,snapshot_id,plan,digest,content_digest) VALUES($1,$2,$3,$4,$5,$6,'test','test')")
        .bind(Uuid::now_v7()).bind(item).bind(target).bind(device).bind(snapshot).bind(json!({"client_kind":"wechat", "target_name":"计划群名"})).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_dispatch_intakes(id,source_kind,target_id,target_name,snapshot_id,plan,content,payload_hash,task_id,item_id,creation_state) VALUES($1,'manual',$2,'冻结群名',$3,'{}','test','test',$4,$5,'created')")
        .bind(Uuid::now_v7()).bind(target).bind(snapshot).bind(task).bind(item).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_dispatch_scopes(item_id,candidates) VALUES($1,$2)")
        .bind(item)
        .bind(json!([device]))
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO mobile_v9_dispatch_state(item_id,state,reason) VALUES($1,$2,'test_reason')",
    )
    .bind(item)
    .bind(state)
    .execute(pool)
    .await
    .unwrap();
    item
}

async fn seed(pool: &PgPool, a: &Actor) -> (Uuid, Uuid, Uuid) {
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'统计测试',true)").bind(a.id).bind(a.id.to_string()).execute(pool).await.unwrap();
    let source = Uuid::now_v7();
    sqlx::query("INSERT INTO source_callers(source_id) VALUES($1)")
        .bind(source)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO source_credentials(key_id,source_id,unit_name,encryption_version,status,valid_from,created_by) VALUES($1,$2,'统计来源','v1','active',now(),$3)").bind(source.to_string()).bind(source).bind(a.id).execute(pool).await.unwrap();
    let route=wekeeper_api::source_access::north::local::Service(pool.clone()).manage(a,"source-routes",None,"POST",Some(serde_json::from_value(json!({"key_id":source.to_string(),"business_unit_name":"统计单位","status":"active"})).unwrap()),1,"","",None).await.unwrap();
    let route = route["id"].as_str().unwrap();
    let unit: Uuid =
        sqlx::query_scalar("SELECT business_unit_id FROM source_routes WHERE route_id=$1")
            .bind(route)
            .fetch_one(pool)
            .await
            .unwrap();
    let receipt = Uuid::now_v7();
    sqlx::query("INSERT INTO source_receipts(receipt_id,source_id,event_id,route_id,body_sha256,schema_version,business_unit_id) VALUES($1,$2,$3,$4,'test',2,$5)").bind(receipt).bind(source).bind(Uuid::now_v7()).bind(route).bind(unit).execute(pool).await.unwrap();
    (source, unit, receipt)
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn module_snapshots_isolate_receiving_and_keep_attention_outside_the_period() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    let (_, _, receipt) = seed(&pool, &actor).await;
    seed_mobile_target(&pool, &actor, "waiting_resources", 45).await;
    let service = Statistics(Repository(pool.clone()));
    let mut lock = pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE receiving_dispatch_targets IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *lock)
        .await
        .unwrap();
    let mut receiving_ids = vec![];
    for (module, field) in [
        (Module::ReceivingTrend, "trend"),
        (Module::ReceivingPeriods, "cards"),
    ] {
        let snapshot = service
            .create_snapshot(&actor, Filter::default(), Some(module))
            .await
            .unwrap();
        let projected = snapshot.projection().unwrap();
        assert_eq!(projected["data"].as_object().unwrap().len(), 1);
        assert!(
            projected["data"][field]
                .as_array()
                .is_some_and(|entries| !entries.is_empty())
        );
        receiving_ids.push(snapshot.overview.id);
    }
    assert_ne!(receiving_ids[0], receiving_ids[1]);
    let items = service
        .details(
            &actor,
            receiving_ids[0],
            DetailFilter {
                object: "message".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .items;
    assert_eq!(items[0].receipt_id, Some(receipt));
    assert_eq!(items[0].outcome, "received");
    assert!(
        service
            .details(
                &actor,
                receiving_ids[0],
                DetailFilter {
                    object: "target".into(),
                    ..Default::default()
                }
            )
            .await
            .is_err()
    );
    assert!(
        service
            .export(&actor, receiving_ids[1])
            .await
            .unwrap()
            .content
            .contains("receiving-periods")
    );
    lock.rollback().await.unwrap();

    for module in [
        Module::Overview,
        Module::SendingChannels,
        Module::SendingTargets,
        Module::SendingResponsibilities,
        Module::SendingTrend,
        Module::FailureReasons,
        Module::FailureSummary,
        Module::Units,
        Module::Attention,
    ] {
        let snapshot = service
            .create_snapshot(&actor, Filter::default(), Some(module))
            .await
            .unwrap();
        let reloaded = service
            .snapshot(&actor, snapshot.overview.id)
            .await
            .unwrap();
        assert_eq!(
            reloaded.projection().unwrap(),
            snapshot.projection().unwrap()
        );
        match module {
            Module::Attention => assert_eq!(snapshot.overview.summary.attention.pending, "1"),
            Module::Overview | Module::SendingTargets => {
                assert_eq!(snapshot.overview.summary.targets.total, "0")
            }
            _ => (),
        }
    }
    cleanup_pool(pool, admin, schema).await;
}
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn aggregation_responsibilities_snapshot_export_and_authorization() {
    let (pool, admin, schema) = isolated_pool().await;
    let a = actor(Uuid::now_v7());
    let (source, unit, receipt) = seed(&pool, &a).await;
    let service = Statistics(Repository(pool.clone()));
    let filter = Filter {
        platform_id: Some(source),
        ..Default::default()
    };
    let first = service.create(&a, filter.clone()).await.unwrap();
    assert_eq!(first.summary.received, "1");
    assert_eq!(first.summary.incomplete, "1");
    assert_eq!(first.summary.targets.total, "0");
    assert_eq!(
        first
            .trend
            .iter()
            .map(|x| x.received.parse::<i64>().unwrap())
            .sum::<i64>(),
        1
    );
    assert_eq!(first.cards[0].count, "1");
    let details = service
        .details(
            &a,
            first.id,
            DetailFilter {
                object: "message".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(details.items[0].receipt_id, Some(receipt));
    sqlx::query("UPDATE source_receipts SET processing_stage='not_dispatched' WHERE receipt_id=$1")
        .bind(receipt)
        .execute(&pool)
        .await
        .unwrap();
    let blocked = service.create(&a, filter.clone()).await.unwrap();
    assert_eq!(blocked.summary.not_dispatched, "1");
    assert_eq!(blocked.summary.incomplete, "0");
    assert_eq!(blocked.summary.processing, "0");
    sqlx::query("UPDATE source_receipts SET processing_stage='received' WHERE receipt_id=$1")
        .bind(receipt)
        .execute(&pool)
        .await
        .unwrap();
    let message = Uuid::now_v7();
    let configuration = Uuid::now_v7();
    let decision = Uuid::now_v7();
    let target = Uuid::now_v7();
    sqlx::query("INSERT INTO orchestration_messages(id,platform_id,unit_id,source_event_id,evidence_ref,original) SELECT $1,source_id,business_unit_id,event_id,receipt_id,'{}'::jsonb FROM source_receipts WHERE receipt_id=$2").bind(message).bind(receipt).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO orchestration_dispatches(message_id,content,decision,plans,state,content_frozen_at) VALUES($1,'hello',jsonb_build_object('content','hello','reason','no_available_ad','selected_ad',null,'selection_count',null),'[]','delegated',clock_timestamp())").bind(message).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO channel_receiving_configurations(id,business_unit_id,channel,configuration,authorized_by) VALUES($1,$2,'mobile','{}',$3)").bind(configuration).bind(unit).bind(a.id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO receiving_dispatch_decisions(id,message_id,configuration_id,channel,configuration,plan) VALUES($1,$2,$3,'mobile','{}','{}')").bind(decision).bind(message).bind(configuration).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO receiving_dispatch_targets(id,decision_id,message_id,channel,target_id,target,plan,expected_count,not_before) VALUES($1,$2,$3,'mobile',$4,$5,'{}',3,now())").bind(target).bind(decision).bind(message).bind(Uuid::now_v7()).bind(json!({"name":"统计群","client_kind":"wechat"})).execute(&pool).await.unwrap();
    assert!(service.overview(&a, first.id).await.is_err());
    let second = service.create(&a, filter.clone()).await.unwrap();
    assert_eq!(second.summary.targets.total, "1");
    assert_eq!(second.summary.targets.pending, "1");
    assert_eq!(second.summary.responsibilities.total, "3");
    assert_eq!(second.summary.responsibilities.pending, "3");
    let scoped = service
        .create_snapshot(&a, filter.clone(), Some(Module::SendingResponsibilities))
        .await
        .unwrap();
    assert_eq!(
        scoped.projection().unwrap()["data"]["responsibilities"]["pending"],
        "3"
    );
    let scoped_details = service
        .details(
            &a,
            scoped.overview.id,
            DetailFilter {
                object: "responsibility".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(scoped_details.items.len(), 3);
    assert!(
        second
            .channels
            .iter()
            .any(|c| c.id == "mobile:wechat" && c.targets.total == "1")
    );
    let detail = service
        .details(
            &a,
            second.id,
            DetailFilter {
                object: "responsibility".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(detail.items.len(), 3);
    let exported = service.export(&a, second.id).await.unwrap();
    assert!(exported.content.contains("统计单位"));
    assert!(exported.content.contains("Asia/Shanghai"));
    let audit:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM audit_events WHERE object_id=$1 AND action='message_statistics.export')").bind(second.id).fetch_one(&pool).await.unwrap();
    assert!(audit);
    let device = Uuid::now_v7();
    let delivery = Uuid::now_v7();
    let intake = Uuid::now_v7();
    sqlx::query("INSERT INTO receiving_dispatch_deliveries(id,dispatch_target_id,device_id,position) VALUES($1,$2,$3,0)").bind(delivery).bind(target).bind(device).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_dispatch_intakes(id,source_kind,message_id,receipt_id,target_id,target_name,snapshot_id,plan,content,payload_hash,creation_state,reason_code,delivery_id) SELECT $1,'source_route',message_id,$2,target_id,'统计群',$3,'{}','hello','hash','rejected','no_resource',$4 FROM receiving_dispatch_targets WHERE id=$5").bind(intake).bind(receipt).bind(Uuid::now_v7()).bind(delivery).bind(target).execute(&pool).await.unwrap();
    sqlx::query("UPDATE receiving_dispatch_targets SET materialized_count=1 WHERE id=$1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    let partial = service.create(&a, filter.clone()).await.unwrap();
    assert_eq!(partial.summary.targets.pending, "1");
    assert_eq!(partial.summary.responsibilities.failed, "1");
    assert_eq!(partial.summary.responsibilities.pending, "2");
    let bucket = partial
        .trend
        .iter()
        .find(|b| b.received == "1")
        .unwrap()
        .start;
    let bucket_details = service
        .details(
            &a,
            partial.id,
            DetailFilter {
                object: "message".into(),
                bucket: Some(bucket),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(bucket_details.items.len(), 1);
    // Stopping an unmaterialized responsibility settles only that responsibility, not the source receipt.
    sqlx::query("UPDATE receiving_dispatch_targets SET stopped=true WHERE id=$1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    let stopped = service.create(&a, filter.clone()).await.unwrap();
    assert_eq!(stopped.summary.targets.failed, "1");
    assert_eq!(stopped.summary.responsibilities.failed, "3");
    assert_eq!(stopped.summary.received, "1");
    let channel_filtered = service
        .create(
            &a,
            Filter {
                channel: Some("wecom".into()),
                ..filter.clone()
            },
        )
        .await
        .unwrap();
    assert_eq!(channel_filtered.cards[0].count, "1");
    assert_eq!(channel_filtered.summary.targets.total, "0");
    let other = actor(Uuid::now_v7());
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'other',true)",
    )
    .bind(other.id)
    .bind(other.id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    assert!(service.overview(&other, stopped.id).await.is_err());
    sqlx::query("UPDATE statistics_query_snapshots SET expires_at=$2 WHERE id=$1")
        .bind(stopped.id)
        .bind(Utc::now() - Duration::seconds(1))
        .execute(&pool)
        .await
        .unwrap();
    assert!(service.export(&a, stopped.id).await.is_err());
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(a.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(service.create(&a, filter).await.is_err());
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn official_acceptance_is_not_sent_and_manual_tasks_do_not_create_receipts() {
    let (pool, admin, schema) = isolated_pool().await;
    let a = actor(Uuid::now_v7());
    seed(&pool, &a).await;
    let task = Uuid::now_v7();
    let batch = Uuid::now_v7();
    let target = Uuid::now_v7();
    let group = Uuid::now_v7();
    sqlx::query("INSERT INTO wecom_groups(id,corp_id,chat_id,name) VALUES($1,$2,$3,'同名群')")
        .bind(group)
        .bind(group.to_string())
        .bind(group.to_string())
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO broadcast_tasks(id,creator_id,content,content_hash,state,corp_id,generation,confirmed_by,confirmed_at,draft_input) VALUES($1,$2,'hello','hash','confirmed','corp',1,$2,now(),'{}')").bind(task).bind(a.id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO broadcast_batches(id,task_id,ordinal,sender,sender_account,binding_revision,state,corp_id) VALUES($1,$2,1,'official',$3,1,'created','corp')").bind(batch).bind(task).bind(a.id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO broadcast_targets(id,task_id,batch_id,group_id,chat_id,group_name,group_revision) VALUES($1,$2,$3,$4,'chat','冻结群名',1)").bind(target).bind(task).bind(batch).bind(group).execute(&pool).await.unwrap();
    let service = Statistics(Repository(pool.clone()));
    let f = Filter {
        source_kind: "manual".into(),
        channel: Some("wecom".into()),
        ..Default::default()
    };
    let first = service.create(&a, f.clone()).await.unwrap();
    assert_eq!(first.summary.received, "0");
    assert_eq!(first.summary.targets.pending, "1");
    assert_eq!(first.summary.targets.sent, "0");
    let outside = service
        .create(
            &a,
            Filter {
                start: Some("2005-01-01".parse().unwrap()),
                end: Some("2005-01-01".parse().unwrap()),
                ..f.clone()
            },
        )
        .await
        .unwrap();
    assert_eq!(outside.summary.targets.total, "0");
    assert_eq!(outside.summary.attention.pending, "1");
    assert_eq!(first.units[0].id, "unassigned");
    assert_eq!(first.units[0].received, "0");
    let details = service
        .details(
            &a,
            first.id,
            DetailFilter {
                object: "target".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(details.items[0].task_id, Some(task));
    assert_eq!(details.items[0].target_name.as_deref(), Some("冻结群名"));
    sqlx::query("UPDATE broadcast_targets SET official_status=1 WHERE id=$1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    assert!(service.export(&a, first.id).await.is_err());
    let second = service.create(&a, f).await.unwrap();
    assert_eq!(second.summary.targets.sent, "1");
    assert_eq!(second.summary.responsibilities.sent, "1");
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn mobile_statistics_preserves_dispatch_and_historical_result_semantics() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'mobile',true)",
    )
    .bind(actor.id)
    .bind(actor.id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    let mut expected = std::collections::BTreeMap::new();
    for (state, outcome) in [
        ("scheduling", "pending"),
        ("assigned", "pending"),
        ("waiting_resources", "pending"),
        ("executing", "pending"),
        ("completed", "sent"),
        ("needs_review", "unknown"),
        ("stopped", "failed"),
        ("confirmation_expired", "failed"),
        ("dispatch_failed", "failed"),
    ] {
        let item = seed_mobile_target(&pool, &actor, state, 1).await;
        expected.insert(
            format!("manual:mobile:{item}"),
            (outcome.to_owned(), "test_reason".to_owned(), false),
        );
    }
    for (state, stopped, creation, attempt_state, current, result, outcome, risk) in [
        (
            "scheduling",
            false,
            "registered",
            "queued",
            true,
            None,
            "pending",
            false,
        ),
        (
            "completed",
            false,
            "processing",
            "queued",
            true,
            None,
            "pending",
            false,
        ),
        (
            "completed",
            false,
            "retrying",
            "queued",
            true,
            None,
            "pending",
            false,
        ),
        (
            "scheduling",
            false,
            "rejected",
            "queued",
            true,
            None,
            "failed",
            false,
        ),
        (
            "scheduling",
            true,
            "created",
            "queued",
            true,
            None,
            "failed",
            false,
        ),
        (
            "stopped", true, "created", "unknown", true, None, "unknown", false,
        ),
        (
            "dispatch_failed",
            false,
            "created",
            "unknown",
            false,
            None,
            "unknown",
            true,
        ),
        (
            "confirmation_expired",
            false,
            "created",
            "queued",
            true,
            Some("unknown"),
            "unknown",
            false,
        ),
        (
            "stopped",
            true,
            "created",
            "observed_sent",
            true,
            None,
            "sent",
            false,
        ),
        (
            "stopped",
            true,
            "created",
            "manually_confirmed_sent",
            true,
            None,
            "sent",
            false,
        ),
        (
            "stopped",
            true,
            "created",
            "queued",
            true,
            Some("observed_sent"),
            "sent",
            false,
        ),
        (
            "scheduling",
            false,
            "created",
            "unknown",
            false,
            None,
            "pending",
            true,
        ),
    ] {
        let item = seed_mobile_target(&pool, &actor, state, 1).await;
        sqlx::query("UPDATE mobile_dispatch_intakes SET creation_state=$2 WHERE item_id=$1")
            .bind(item)
            .bind(creation)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("UPDATE mobile_v9_tasks SET stopped=$2 WHERE id=(SELECT task_id FROM mobile_v9_task_items WHERE id=$1)")
            .bind(item).bind(stopped).execute(&pool).await.unwrap();
        let attempt = Uuid::now_v7();
        sqlx::query("INSERT INTO mobile_v9_attempts(id,item_id,plan_id,confirmed_by,attempt_no,state,current) SELECT $1,$2,id,$3,1,$4,$5 FROM mobile_v9_plans WHERE item_id=$2")
            .bind(attempt).bind(item).bind(actor.id).bind(attempt_state).bind(current).execute(&pool).await.unwrap();
        if let Some(outcome) = result {
            sqlx::query("INSERT INTO mobile_execution_grants(id,attempt_id,device_id,credential_generation,kind,result_credential_hash,envelope,result_id,result_body) SELECT $1,$2,p.device_id,1,'send','test',$3,$4,$5 FROM mobile_v9_plans p WHERE item_id=$6")
                .bind(Uuid::now_v7()).bind(attempt).bind(Vec::<u8>::new()).bind(Uuid::now_v7()).bind(json!({"outcome":outcome})).bind(item).execute(&pool).await.unwrap();
        }
        let reason = if creation == "created" {
            "test_reason"
        } else {
            "intake_registered"
        };
        expected.insert(
            format!("manual:mobile:{item}"),
            (outcome.to_owned(), reason.to_owned(), risk),
        );
    }
    let mut transaction = pool.begin().await.unwrap();
    sqlx::query("CREATE TEMP TABLE stats_target_keys ON COMMIT DROP AS SELECT 'manual_mobile'::text AS source_kind,id AS item_id FROM mobile_v9_task_items")
        .execute(&mut *transaction).await.unwrap();
    let query = format!(
        "SELECT id,outcome,reason_code,historical_risk FROM ({}) facts",
        include_str!("../src/message_statistics/south/adapter/postgres/targets_mobile.sql")
    );
    let actual: Vec<(String, String, String, bool)> = sqlx::query_as(&query)
        .fetch_all(&mut *transaction)
        .await
        .unwrap();
    assert_eq!(actual.len(), expected.len());
    for (id, outcome, reason, risk) in actual {
        assert_eq!(&(outcome, reason, risk), expected.get(&id).unwrap(), "{id}");
    }
    transaction.rollback().await.unwrap();
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn empty_period_with_mobile_history_does_not_expand_dispatch_views() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'mobile',true)",
    )
    .bind(actor.id)
    .bind(actor.id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    seed_mobile_target(&pool, &actor, "completed", 90).await;
    let service = Statistics(Repository(pool.clone()));
    let mut unrelated_lock = pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE device_control_sessions IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *unrelated_lock)
        .await
        .unwrap();
    let unlocked = service.create(&actor, Filter::default()).await.unwrap();
    assert_eq!(unlocked.summary.targets.total, "0");
    unrelated_lock.rollback().await.unwrap();
    sqlx::raw_sql("DROP VIEW receiving_task_progress CASCADE")
        .execute(&pool)
        .await
        .unwrap();
    let empty = service.create(&actor, Filter::default()).await.unwrap();
    assert_eq!(empty.summary.received, "0");
    assert_eq!(empty.summary.targets.total, "0");
    assert_eq!(empty.summary.attention.total, "0");
    service.overview(&actor, empty.id).await.unwrap();
    assert!(
        service
            .details(&actor, empty.id, DetailFilter::default())
            .await
            .unwrap()
            .items
            .is_empty()
    );
    service.export(&actor, empty.id).await.unwrap();

    seed_mobile_target(&pool, &actor, "waiting_resources", 90).await;
    seed_mobile_target(&pool, &actor, "needs_review", 90).await;
    seed_mobile_target(&pool, &actor, "completed", 1).await;
    let overview = service.create(&actor, Filter::default()).await.unwrap();
    assert_eq!(overview.summary.received, "0");
    assert_eq!(overview.summary.targets.total, "1");
    assert_eq!(overview.summary.targets.sent, "1");
    assert_eq!(overview.summary.attention.pending, "1");
    assert_eq!(overview.summary.attention.unknown, "1");
    let details = service
        .details(
            &actor,
            overview.id,
            DetailFilter {
                object: "target".into(),
                attention: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(details.items.len(), 2);
    assert!(
        details
            .items
            .iter()
            .all(|item| item.target_name.as_deref() == Some("冻结群名")
                && item.reason_code.as_deref() == Some("test_reason"))
    );
    service.export(&actor, overview.id).await.unwrap();
    let filtered = service
        .create(
            &actor,
            Filter {
                client_kind: Some("wecom".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(filtered.summary.targets.total, "0");
    assert_eq!(filtered.summary.attention.total, "0");
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn empty_database_skips_heavy_views_and_preserves_snapshot_contract() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'empty',true)",
    )
    .bind(actor.id)
    .bind(actor.id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql("DROP VIEW statistics_targets; DROP VIEW receiving_delivery_progress CASCADE;")
        .execute(&pool)
        .await
        .unwrap();
    let service = Statistics(Repository(pool.clone()));
    let first = service.create(&actor, Filter::default()).await.unwrap();
    assert_eq!(first.summary.received, "0");
    assert_eq!(first.summary.targets.total, "0");
    assert_eq!(first.summary.responsibilities.total, "0");
    assert_eq!(first.trend.len(), 30);
    assert_eq!(first.channels.len(), 3);
    assert!(
        first
            .cards
            .iter()
            .all(|card| card.count == "0" && card.previous == "0")
    );
    service.overview(&actor, first.id).await.unwrap();
    assert!(
        service
            .details(&actor, first.id, DetailFilter::default())
            .await
            .unwrap()
            .items
            .is_empty()
    );
    assert!(
        service
            .export(&actor, first.id)
            .await
            .unwrap()
            .content
            .contains("Asia/Shanghai")
    );
    sqlx::query("UPDATE statistics_query_snapshots SET fingerprint='legacy-hash' WHERE id=$1")
        .bind(first.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        service.overview(&actor, first.id).await,
        Err(wekeeper_api::business::Error::Policy(
            "statistics_snapshot_changed"
        ))
    ));
    let refreshed = service.create(&actor, Filter::default()).await.unwrap();
    assert_ne!(first.id, refreshed.id);
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(actor.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        service.create(&actor, Filter::default()).await,
        Err(wekeeper_api::business::Error::Forbidden)
    ));
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn undispatched_presence_is_cross_channel_and_includes_frozen_plans() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    let (source, unit, receipt) = seed(&pool, &actor).await;
    let message = Uuid::now_v7();
    sqlx::query("INSERT INTO orchestration_messages(id,platform_id,source_event_id,evidence_ref,unit_id,original) VALUES($1,$2,$3,$4,$5,'{}')").bind(message).bind(source).bind(Uuid::now_v7()).bind(receipt).bind(unit).execute(&pool).await.unwrap();
    let plans = json!([{"id":Uuid::now_v7(),"channel":"wecom","targets":[{"id":Uuid::now_v7(),"name":"其他通道目标"}]}]);
    sqlx::query(
        "INSERT INTO orchestration_dispatches(message_id,content,decision,plans,state,content_frozen_at) VALUES($1,'hello',jsonb_build_object('content','hello','reason','no_available_ad','selected_ad',null,'selection_count',null),$2,'failed',clock_timestamp())",
    )
    .bind(message)
    .bind(plans)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE source_receipts SET processing_stage='not_dispatched' WHERE receipt_id=$1")
        .bind(receipt)
        .execute(&pool)
        .await
        .unwrap();
    let service = Statistics(Repository(pool.clone()));
    let filtered = service
        .create(
            &actor,
            Filter {
                platform_id: Some(source),
                channel: Some("mobile".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(filtered.summary.received, "1");
    assert_eq!(filtered.summary.targets.total, "0");
    assert_eq!(filtered.summary.not_dispatched, "0");
    let details = service
        .details(
            &actor,
            filtered.id,
            DetailFilter {
                object: "message".into(),
                outcome: Some("not_dispatched".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(details.items.is_empty());
    sqlx::query("INSERT INTO source_receipts(receipt_id,source_id,event_id,route_id,body_sha256,schema_version,business_unit_id,received_at,processing_stage) SELECT $2,source_id,$3,route_id,body_sha256,schema_version,business_unit_id,received_at,processing_stage FROM source_receipts WHERE receipt_id=$1")
        .bind(receipt)
        .bind(Uuid::now_v7())
        .bind(Uuid::now_v7())
        .execute(&pool)
        .await
        .unwrap();
    assert!(service.overview(&actor, filtered.id).await.is_err());
    let absent = service
        .create(
            &actor,
            Filter {
                platform_id: Some(source),
                channel: Some("mobile".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(absent.summary.not_dispatched, "1");
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn cards_and_cross_period_attention_survive_bounded_history_fingerprints() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    let (source, unit, receipt) = seed(&pool, &actor).await;
    let service = Statistics(Repository(pool.clone()));
    let filter = Filter {
        platform_id: Some(source),
        start: Some("2005-01-01".parse().unwrap()),
        end: Some("2005-01-01".parse().unwrap()),
        ..Default::default()
    };
    let first = service.create(&actor, filter.clone()).await.unwrap();
    assert_eq!(first.summary.received, "0");
    assert_eq!(first.cards[0].count, "1");
    sqlx::query("INSERT INTO source_receipts(receipt_id,source_id,event_id,route_id,body_sha256,schema_version,business_unit_id,received_at) SELECT gen_random_uuid(),source_id,gen_random_uuid(),route_id,'historical',2,business_unit_id,'2001-01-01'::timestamptz FROM source_receipts CROSS JOIN generate_series(1,10000) WHERE receipt_id=$1").bind(receipt).execute(&pool).await.unwrap();
    service.overview(&actor, first.id).await.unwrap();
    sqlx::query("UPDATE source_receipts SET processing_stage='not_dispatched' WHERE received_at<'2002-01-01'").execute(&pool).await.unwrap();
    service.overview(&actor, first.id).await.unwrap();
    let old_receipt: Uuid = sqlx::query_scalar(
        "SELECT receipt_id FROM source_receipts WHERE received_at<'2002-01-01' LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let message = Uuid::now_v7();
    let configuration = Uuid::now_v7();
    let decision = Uuid::now_v7();
    let target = Uuid::now_v7();
    sqlx::query("INSERT INTO orchestration_messages(id,platform_id,source_event_id,evidence_ref,unit_id,original) VALUES($1,$2,$3,$4,$5,'{}')").bind(message).bind(source).bind(Uuid::now_v7()).bind(old_receipt).bind(unit).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO channel_receiving_configurations(id,business_unit_id,channel,configuration,authorized_by) VALUES($1,$2,'mobile','{}',$3)").bind(configuration).bind(unit).bind(actor.id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO receiving_dispatch_decisions(id,message_id,configuration_id,channel,configuration,plan) VALUES($1,$2,$3,'mobile','{}','{}')").bind(decision).bind(message).bind(configuration).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO receiving_dispatch_targets(id,decision_id,message_id,channel,target_id,target,plan,expected_count,not_before) VALUES($1,$2,$3,'mobile',$4,$5,'{}',2,now())").bind(target).bind(decision).bind(message).bind(Uuid::now_v7()).bind(json!({"name":"跨期关注","client_kind":"wechat"})).execute(&pool).await.unwrap();
    assert!(service.overview(&actor, first.id).await.is_err());
    let attention = service.create(&actor, filter).await.unwrap();
    assert_eq!(attention.cards[0].count, "1");
    assert_eq!(attention.summary.targets.total, "0");
    assert_eq!(attention.summary.attention.pending, "1");
    let details = service
        .details(
            &actor,
            attention.id,
            DetailFilter {
                object: "responsibility".into(),
                attention: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(details.items.len(), 2);
    sqlx::query("UPDATE receiving_dispatch_targets SET stopped=true WHERE id=$1")
        .bind(target)
        .execute(&pool)
        .await
        .unwrap();
    assert!(service.overview(&actor, attention.id).await.is_err());
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn http_authentication_wait_is_bounded_before_statistics_handler_entry() {
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    seed(&pool, &actor).await;
    let token = "statistics-test-token";
    sqlx::query("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind) VALUES($1,$2,'statistics-test-csrf',now()+interval '1 hour','browser')").bind(wekeeper_api::business::hash(token)).bind(actor.id).execute(&pool).await.unwrap();
    let mut application = wekeeper_api::bootstrap::build_application(pool.clone());
    application.options.public_origin = "http://statistics.test".into();
    let router = wekeeper_api::http::app_router(application.clone());
    let unauthenticated = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v2/admin/message-statistics/modules/overview/queries")
                .header("Content-Type", "application/vnd.api+json")
                .body(Body::from(
                    r#"{"data":{"type":"message-statistics-queries","attributes":{}}}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauthenticated.status(), StatusCode::UNAUTHORIZED);
    let mut lock = pool.begin().await.unwrap();
    sqlx::query("UPDATE sessions SET last_seen_at=now() WHERE account_id=$1")
        .bind(actor.id)
        .execute(&mut *lock)
        .await
        .unwrap();
    let started = std::time::Instant::now();
    let response = router
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v2/admin/message-statistics/modules/overview/queries")
                .header("Content-Type", "application/vnd.api+json")
                .header("Origin", "http://statistics.test")
                .header("Cookie", format!("wekeeper_session={token}"))
                .header("x-csrf-token", "statistics-test-csrf")
                .header("x-request-id", "statistics-auth-timeout")
                .body(Body::from(
                    r#"{"data":{"type":"message-statistics-queries","attributes":{}}}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        response.headers()["x-request-id"],
        "statistics-auth-timeout"
    );
    let body: serde_json::Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(body["errors"][0]["code"], "statistics_timeout");
    assert!(started.elapsed() < std::time::Duration::from_secs(8));
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let waiting:i64=sqlx::query_scalar("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE sessions%'").fetch_one(&admin).await.unwrap();
    assert_eq!(waiting, 0);
    lock.rollback().await.unwrap();
    application
        .identity
        .authenticate(token, "browser")
        .await
        .unwrap();
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn settled_official_history_is_not_materialized_or_fingerprinted() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'history',true)").bind(actor.id).bind(actor.id.to_string()).execute(&pool).await.unwrap();
    let service = Statistics(Repository(pool.clone()));
    let filter = Filter {
        start: Some("2005-01-01".parse().unwrap()),
        end: Some("2005-01-01".parse().unwrap()),
        ..Default::default()
    };
    let first = service.create(&actor, filter.clone()).await.unwrap();
    let group = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO wecom_groups(id,corp_id,chat_id,name) VALUES($1,'history','history','历史群')",
    )
    .bind(group)
    .execute(&pool)
    .await
    .unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("CREATE TEMP TABLE history_seed ON COMMIT DROP AS SELECT gen_random_uuid() task_id,gen_random_uuid() batch_id FROM generate_series(1,5000)").execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO broadcast_tasks(id,creator_id,content,content_hash,state,corp_id,generation,confirmed_by,confirmed_at,draft_input) SELECT task_id,$1,'history','history','confirmed','history',1,$1,'2001-01-01','{}' FROM history_seed").bind(actor.id).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO broadcast_batches(id,task_id,ordinal,sender,sender_account,binding_revision,state,corp_id) SELECT batch_id,task_id,1,'official',$1,1,'created','history' FROM history_seed").bind(actor.id).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO broadcast_targets(id,task_id,batch_id,group_id,chat_id,group_name,group_revision,official_status) SELECT gen_random_uuid(),task_id,batch_id,$1,'history','历史群',1,1 FROM history_seed").bind(group).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    sqlx::raw_sql("DROP VIEW receiving_delivery_progress CASCADE;")
        .execute(&pool)
        .await
        .unwrap();
    service.overview(&actor, first.id).await.unwrap();
    let next = service.create(&actor, filter).await.unwrap();
    assert_eq!(next.summary.targets.total, "0");
    assert_eq!(next.summary.attention.total, "0");
    cleanup_pool(pool, admin, schema).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn profile_empty_statistics_queries_and_two_way_concurrency() {
    let (pool, admin, schema) = isolated_pool().await;
    let actor = actor(Uuid::now_v7());
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'profile',true)").bind(actor.id).bind(actor.id.to_string()).execute(&pool).await.unwrap();
    let service = Statistics(Repository(pool.clone()));
    let version: String = sqlx::query_scalar("SELECT version()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let jit_available: bool = sqlx::query_scalar("SELECT pg_jit_available()")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut samples = Vec::new();
    for _ in 0..30 {
        let started = std::time::Instant::now();
        let result = service.create(&actor, Filter::default()).await.unwrap();
        assert_eq!(result.summary.targets.total, "0");
        samples.push(started.elapsed().as_secs_f64() * 1000.0);
    }
    let cold_ms = samples[0];
    samples.sort_by(f64::total_cmp);
    let started = std::time::Instant::now();
    let (first, second) = tokio::join!(
        service.create(&actor, Filter::default()),
        service.create(&actor, Filter::default())
    );
    first.unwrap();
    second.unwrap();
    println!(
        "STATISTICS_PROFILE {}",
        json!({"postgres":version,"jit_available":jit_available,"samples":samples.len(),"cold_ms":cold_ms,"p50_ms":samples[14],"p95_ms":samples[28],"two_concurrent_total_ms":started.elapsed().as_secs_f64()*1000.0,"scope":"repository operation, excludes HTTP authentication and network"})
    );
    cleanup_pool(pool, admin, schema).await;
}
