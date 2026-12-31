//! Synthetic records in a unique schema, never production acceptance evidence.
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use uuid::Uuid;
use wekeeper_api::{
    business::Actor,
    database,
    distribution::{
        domain::shared_mobile::{dispatch_records::DeviceQueueQuery, shared_send_v2::*},
        south::{adapter::postgres::shared_send_v2::Repository, port::shared_send_v2::*},
    },
};

struct Fixture {
    pool: PgPool,
    base: PgPool,
    schema: String,
    actor: Actor,
    device: Uuid,
    targets: Vec<Uuid>,
}
impl Fixture {
    async fn new() -> Self {
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated database required");
        let base = PgPool::connect(&url).await.unwrap();
        let schema = format!("shared_v9_{}", Uuid::new_v4().simple());
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&base)
            .await
            .unwrap();
        let search = format!("SET search_path TO {schema},public");
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .after_connect(move |c, _| {
                let search = search.clone();
                Box::pin(async move {
                    sqlx::query(&search).execute(c).await?;
                    Ok(())
                })
            })
            .connect(&url)
            .await
            .unwrap();
        database::migrate(&pool).await.unwrap();
        let actor_id = Uuid::new_v4();
        let device = Uuid::new_v4();
        sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,'v9-admin','Admin',true)").bind(actor_id).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO execution_devices(id,name,enabled,credential_generation) VALUES($1,'Offline phone',true,1)").bind(device).execute(&pool).await.unwrap();
        let targets = vec![Uuid::new_v4(), Uuid::new_v4()];
        for target in &targets {
            sqlx::query("INSERT INTO mobile_targets(client_kind,id,search_text,created_by,updated_by) VALUES('wecom',$1,'测试群',$2,$2)").bind(target).bind(actor_id).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO mobile_device_target_bindings(id,device_id,target_id,created_by,updated_by) VALUES($1,$2,$3,$4,$4)").bind(Uuid::new_v4()).bind(device).bind(target).bind(actor_id).execute(&pool).await.unwrap();
        }
        let actor=serde_json::from_value(json!({"id":actor_id,"username":"v9-admin","display_name":"Admin","platform_admin":true,"wecom_authenticated":false})).unwrap();
        Self {
            pool,
            base,
            schema,
            actor,
            device,
            targets,
        }
    }
    async fn close(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .execute(&self.base)
            .await
            .unwrap();
        self.base.close().await;
    }
    fn repo(&self) -> Repository {
        Repository(self.pool.clone())
    }
}

struct ObjectLimits;

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn c2_readiness_distinguishes_disabled_resources_without_offline_gates() {
    let fixture = Fixture::new().await;
    let resources = wekeeper_api::distribution::north::local::shared_mobile_resources::Service(
        wekeeper_api::distribution::south::adapter::postgres::shared_mobile_resources::Repository(
            fixture.pool.clone(),
        ),
    );
    let original: Value = sqlx::query_scalar(
        "SELECT to_jsonb(b) FROM mobile_device_target_bindings b WHERE target_id=$1",
    )
    .bind(fixture.targets[0])
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    for key in ["repeat-enabled-1", "repeat-enabled-2"] {
        let result = resources
            .write(
                &fixture.actor,
                "bind",
                None,
                key,
                json!({"target_id":fixture.targets[0],"device_ids":[fixture.device]}),
            )
            .await
            .unwrap();
        assert_eq!(result["bindings"][0], original);
    }
    for (binding_enabled, device_enabled, target_enabled, archived, code) in [
        (false, true, true, false, "binding_disabled"),
        (true, false, true, false, "device_disabled"),
        (true, true, false, false, "target_disabled"),
        (true, true, false, true, "target_archived"),
        (true, true, true, false, ""),
    ] {
        sqlx::query("UPDATE mobile_device_target_bindings SET enabled=$2 WHERE target_id=$1")
            .bind(fixture.targets[0])
            .bind(binding_enabled)
            .execute(&fixture.pool)
            .await
            .unwrap();
        sqlx::query("UPDATE execution_devices SET enabled=$2 WHERE id=$1")
            .bind(fixture.device)
            .bind(device_enabled)
            .execute(&fixture.pool)
            .await
            .unwrap();
        sqlx::query("UPDATE mobile_targets SET enabled=$2,archived_at=CASE WHEN $3 THEN clock_timestamp() ELSE NULL END WHERE id=$1").bind(fixture.targets[0]).bind(target_enabled).bind(archived).execute(&fixture.pool).await.unwrap();
        let status = fixture
            .repo()
            .task_read(&fixture.actor, None)
            .await
            .unwrap();
        let row = status["readiness"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["target_id"] == json!(fixture.targets[0]))
            .unwrap();
        if code.is_empty() {
            assert_eq!(row["plan_selectable"], true);
            assert_eq!(row["confirmable"], true);
            assert_eq!(row["blockers"], json!([]));
            assert_eq!(row["online"], false);
        } else {
            assert_eq!(row["plan_selectable"], false);
            assert_eq!(row["state"], code);
            assert_eq!(row["blockers"][0]["code"], code);
            assert!(
                !row["blockers"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|blocker| blocker["code"] == "resource_unavailable")
            );
        }
    }
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn target_binding_queries_isolate_same_names_before_pagination_and_serialize_actual_rows() {
    use axum::{body::to_bytes, response::IntoResponse};
    use wekeeper_api::{
        business::{Error, Page},
        distribution::{
            north::local::shared_mobile_resources::Service,
            south::{
                adapter::postgres::shared_mobile_resources::Repository as Resources,
                port::shared_mobile_resources::{Resource, ResourceFilter},
            },
        },
        http::jsonapi::collection,
    };
    let fixture = Fixture::new().await;
    let service = Service(Resources(fixture.pool.clone()));
    for index in 0..64 {
        let device = Uuid::new_v4();
        sqlx::query("INSERT INTO execution_devices(id,name,enabled) VALUES($1,$2,true)")
            .bind(device)
            .bind(format!("Candidate {index}"))
            .execute(&fixture.pool)
            .await
            .unwrap();
        service
            .write(
                &fixture.actor,
                "bind",
                None,
                &format!("binding-{index}"),
                json!({"target_id":fixture.targets[index % 2],"device_ids":[device]}),
            )
            .await
            .unwrap();
    }
    let mut seen = std::collections::BTreeSet::new();
    for number in [1, 2] {
        let page = Page {
            page: Some(number),
            ..Page::default()
        };
        let rows = service
            .list(
                &fixture.actor,
                Resource::PlatformBindings,
                page.clone(),
                ResourceFilter {
                    search: "测试群".into(),
                    target_id: Some(fixture.targets[0]),
                    ..ResourceFilter::default()
                },
            )
            .await
            .unwrap();
        let response = collection("mobile-target-bindings", rows, &page).into_response();
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        assert_eq!(document["meta"]["page"]["has_more"], number == 1);
        let items = document["data"].as_array().unwrap();
        assert_eq!(items.len(), if number == 1 { 30 } else { 3 });
        for row in items {
            assert_eq!(row["type"], "mobile-target-bindings");
            assert!(seen.insert(row["id"].as_str().unwrap().to_owned()));
            let attributes = &row["attributes"];
            assert_eq!(attributes["target_id"], json!(fixture.targets[0]));
            assert_eq!(attributes["client_kind"], "wecom");
            assert_eq!(attributes["used_calls"], 0);
            assert!(attributes["max_calls"].is_null());
            assert!(attributes["valid_until"].is_null());
            assert!(attributes["revision"].is_i64());
            assert!(attributes["device_name"].is_string());
            assert!(attributes["available"].is_boolean());
        }
    }
    let rows = service
        .list(
            &fixture.actor,
            Resource::PlatformBindings,
            Page::default(),
            ResourceFilter {
                target_id: Some(fixture.targets[0]),
                device_id: Some(fixture.device),
                search: "Offline".into(),
            },
        )
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    let original = rows[0].clone();
    let binding_id = serde_json::from_value(original["id"].clone()).unwrap();
    let updated = service.write(&fixture.actor, "update-binding", Some(binding_id), "edit-constraints", json!({
        "expected_revision":original["revision"],"enabled":false,"max_calls":40,"valid_until":null
    })).await.unwrap();
    assert_eq!(updated["max_calls"], 40);
    assert_eq!(updated["budget_root"], original["budget_root"]);
    assert!(updated.get("client_kind").is_none());
    assert!(updated.get("used_calls").is_none());
    service
        .write(
            &fixture.actor,
            "bind",
            None,
            "reenable-relation",
            json!({"target_id":fixture.targets[0],"device_ids":[fixture.device]}),
        )
        .await
        .unwrap();
    let refreshed = service
        .list(
            &fixture.actor,
            Resource::PlatformBindings,
            Page::default(),
            ResourceFilter {
                target_id: Some(fixture.targets[0]),
                device_id: Some(fixture.device),
                ..ResourceFilter::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(refreshed[0]["id"], original["id"]);
    assert_eq!(refreshed[0]["budget_root"], original["budget_root"]);
    assert_eq!(refreshed[0]["max_calls"], 40);
    assert_eq!(refreshed[0]["used_calls"], original["used_calls"]);
    assert_eq!(refreshed[0]["enabled"], false);
    for field in [
        "revision",
        "locator_revision",
        "updated_at",
        "updated_by",
        "valid_until",
    ] {
        assert_eq!(refreshed[0][field], updated[field]);
    }
    let restored = service.write(&fixture.actor, "update-binding", Some(binding_id), "explicitly-enable-relation", json!({
        "expected_revision":updated["revision"],"enabled":true,"max_calls":40,"valid_until":null
    })).await.unwrap();
    assert_eq!(restored["enabled"], true);
    assert_eq!(restored["budget_root"], original["budget_root"]);
    assert!(
        service
            .list(
                &fixture.actor,
                Resource::PlatformBindings,
                Page::default(),
                ResourceFilter {
                    target_id: Some(Uuid::new_v4()),
                    ..ResourceFilter::default()
                }
            )
            .await
            .unwrap()
            .is_empty()
    );
    let mut operator = fixture.actor.clone();
    operator.platform_admin = false;
    assert!(matches!(
        service
            .list(
                &operator,
                Resource::PlatformBindings,
                Page::default(),
                ResourceFilter::default()
            )
            .await,
        Err(Error::Forbidden)
    ));
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(fixture.actor.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(matches!(
        service
            .list(
                &fixture.actor,
                Resource::PlatformBindings,
                Page::default(),
                ResourceFilter::default()
            )
            .await,
        Err(Error::Forbidden)
    ));
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn manual_task_pages_filter_before_pagination_and_preserve_source_identity() {
    use wekeeper_api::distribution::domain::shared_mobile::task_queries::ManualTaskQuery;
    let fixture = Fixture::new().await;
    let seed = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    let seed_id: Uuid = serde_json::from_value(seed["id"].clone()).unwrap();
    let mut expected = std::collections::BTreeSet::new();
    for index in 0..226 {
        let draft = Uuid::now_v7();
        let intent = Uuid::now_v7();
        let preview = Uuid::now_v7();
        let task = Uuid::now_v7();
        sqlx::query("INSERT INTO mobile_v9_task_drafts SELECT (jsonb_populate_record(NULL::mobile_v9_task_drafts,to_jsonb(d)||jsonb_build_object('id',$1::uuid,'intent_id',$2::uuid,'message','分页检索通知'))).* FROM mobile_v9_task_drafts d WHERE d.id=(SELECT draft_id FROM mobile_v9_tasks WHERE id=$3)").bind(draft).bind(intent).bind(seed_id).execute(&fixture.pool).await.unwrap();
        sqlx::query("INSERT INTO mobile_v9_previews SELECT (jsonb_populate_record(NULL::mobile_v9_previews,to_jsonb(p)||jsonb_build_object('id',$1::uuid,'draft_id',$2::uuid))).* FROM mobile_v9_previews p WHERE p.id=(SELECT preview_id FROM mobile_v9_tasks WHERE id=$3)").bind(preview).bind(draft).bind(seed_id).execute(&fixture.pool).await.unwrap();
        let source = if index % 2 == 0 {
            "manual"
        } else {
            "source_route"
        };
        sqlx::query("INSERT INTO mobile_v9_tasks SELECT (jsonb_populate_record(NULL::mobile_v9_tasks,to_jsonb(t)||jsonb_build_object('id',$1::uuid,'draft_id',$2::uuid,'intent_id',$3::uuid,'preview_id',$4::uuid,'authorization_kind',$5::text,'stopped',$7::boolean,'created_at','2026-12-05T00:00:00Z'))).* FROM mobile_v9_tasks t WHERE t.id=$6").bind(task).bind(draft).bind(intent).bind(preview).bind(source).bind(seed_id).bind(index>=6).execute(&fixture.pool).await.unwrap();
        if source == "manual" && index >= 6 {
            expected.insert(task);
        }
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut cursor = None;
    loop {
        let query: ManualTaskQuery = serde_json::from_value(json!({"cursor":cursor,"page_size":13,"search":"分页检索","status":"stopped","without_unit":true,"client_kind":"wecom"})).unwrap();
        let page = fixture
            .repo()
            .manual_tasks(&fixture.actor, query, false)
            .await
            .unwrap();
        for row in page["items"].as_array().unwrap() {
            assert_eq!(row["authorization_kind"], "manual");
            let id = serde_json::from_value::<Uuid>(row["id"].clone()).unwrap();
            assert!(seen.insert(id), "cursor repeated a task");
        }
        if page["has_more"] == false {
            break;
        }
        cursor = page["next_cursor"].as_str().map(str::to_owned);
    }
    assert_eq!(seen, expected);
    assert_eq!(seen.len(), 110);
    let detail = fixture
        .repo()
        .task_read(&fixture.actor, Some(seed_id))
        .await
        .unwrap();
    assert_eq!(detail["authorization_kind"], "manual");
    assert_eq!(detail["authorization"]["message"], "自动调度通知");
    let drafts = fixture
        .repo()
        .manual_tasks(&fixture.actor, ManualTaskQuery::default(), true)
        .await
        .unwrap();
    assert_eq!(drafts["items"], json!([]));
    let manual_draft = Uuid::now_v7();
    let automatic_draft = Uuid::now_v7();
    for draft in [manual_draft, automatic_draft] {
        sqlx::query("INSERT INTO mobile_v9_task_drafts SELECT (jsonb_populate_record(NULL::mobile_v9_task_drafts,to_jsonb(d)||jsonb_build_object('id',$1::uuid,'intent_id',$2::uuid))).* FROM mobile_v9_task_drafts d WHERE d.id=(SELECT draft_id FROM mobile_v9_tasks WHERE id=$3)").bind(draft).bind(Uuid::now_v7()).bind(seed_id).execute(&fixture.pool).await.unwrap();
    }
    sqlx::query("INSERT INTO mobile_v9_previews SELECT (jsonb_populate_record(NULL::mobile_v9_previews,to_jsonb(p)||jsonb_build_object('id',$1::uuid,'draft_id',$2::uuid,'plan',p.plan||jsonb_build_object('authorization_kind','source_route')))).* FROM mobile_v9_previews p WHERE p.id=(SELECT preview_id FROM mobile_v9_tasks WHERE id=$3)").bind(Uuid::now_v7()).bind(automatic_draft).bind(seed_id).execute(&fixture.pool).await.unwrap();
    let drafts = fixture
        .repo()
        .manual_tasks(&fixture.actor, ManualTaskQuery::default(), true)
        .await
        .unwrap();
    assert_eq!(drafts["items"].as_array().unwrap().len(), 1);
    assert_eq!(drafts["items"][0]["id"], json!(manual_draft));
    let hidden = ManualTaskQuery {
        draft_id: Some(automatic_draft),
        ..Default::default()
    };
    assert_eq!(
        fixture
            .repo()
            .manual_tasks(&fixture.actor, hidden, true)
            .await
            .unwrap()["items"],
        json!([])
    );
    sqlx::query("UPDATE accounts SET active=false WHERE id=$1")
        .bind(fixture.actor.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(
        fixture
            .repo()
            .manual_tasks(&fixture.actor, ManualTaskQuery::default(), false)
            .await
            .is_err()
    );
    sqlx::query("UPDATE accounts SET active=true,platform_admin=false WHERE id=$1")
        .bind(fixture.actor.id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    assert!(
        fixture
            .repo()
            .manual_tasks(&fixture.actor, ManualTaskQuery::default(), true)
            .await
            .is_err()
    );
    fixture.close().await;
}

impl ObjectLimits {
    fn value() -> Value {
        let l = json!({"interval_seconds":60,"window_seconds":3600,"max_calls":10,"daily_max_calls":20});
        json!({"total":l,"device":l,"target":l})
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn business_configuration_does_not_require_technical_delivery() {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::*;
    let f = Fixture::new().await;
    let r = f.repo();
    let options = r.scheme_read(&f.actor, None).await.unwrap();
    assert!(options.get("delivery").is_none());
    assert_eq!(options["source"], "builtin");
    let result = r
        .preview_task(
            &f.actor,
            "blocked-preview",
            TaskPreviewInput {
                client_kind: wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                business_unit_id: None,
                draft_id: None,
                expected_revision: None,
                target_ids: vec![f.targets[0]],
                message: "保存但不发送".into(),
                between_targets_seconds: 30,
                selections: vec![],
            },
        )
        .await
        .unwrap();
    assert!(!result["draft"]["id"].is_null());
    assert_eq!(
        result["preview"]["plan"]["sending_status"]["can_confirm"],
        true
    );
    assert_eq!(
        result["preview"]["plan"]["items"][0]["blocker"],
        Value::Null
    );
    assert!(
        result["preview"]["plan"]["items"][0]["selected"]
            .get("scope_id")
            .is_none()
    );
    let p = &result["preview"];
    let task = r
        .task_write(
            &f.actor,
            "binding-only-confirm",
            TaskCommand::Confirm(Confirmation {
                preview_id: Uuid::parse_str(p["id"].as_str().unwrap()).unwrap(),
                preview_digest: p["digest"].as_str().unwrap().into(),
                confirmed: true,
            }),
        )
        .await;
    let task = task.unwrap();
    // Acceptance is independent of phone readiness; the first round still waits five minutes.
    assert_eq!(task["items"][0]["dispatch"]["state"], "waiting_resources");
    assert_eq!(task["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(task["items"][0]["attempts"][0]["state"], "invalidated");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='mobile_v9_scope_grants'")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        0
    );
    let mut input: BusinessSchemeInput = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/mobile-business-scheme.json"
    ))
    .unwrap();
    save_policy(
        &r,
        &f.actor,
        "closed-scheme",
        input.clone().policy().unwrap(),
    )
    .await
    .unwrap();
    assert!(
        save_policy(
            &r,
            &f.actor,
            "stale-scheme",
            input.clone().policy().unwrap()
        )
        .await
        .is_err()
    );
    input.expected_revision = 1;
    input.enabled = true;
    input.allowed_windows = serde_json::from_value(
        json!([{"weekdays":[1,2,3,4,5,6,7],"start_minute":0,"end_minute":1440}]),
    )
    .unwrap();
    save_policy(&r, &f.actor, "open-no-delivery", input.policy().unwrap())
        .await
        .unwrap();
    let token = "wk_device_device-owned-regression";
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')").bind(wekeeper_api::business::hash(token)).bind(f.device).execute(&f.pool).await.unwrap();
    let c = r.credential(token).await.unwrap();
    let epoch = Uuid::new_v4();
    sqlx::query("INSERT INTO device_control_sessions(device_id,connection_id,transport,credential_generation,last_heartbeat_at,runtime_epoch) VALUES($1,$2,'wss',1,clock_timestamp(),$3)").bind(f.device).bind(Uuid::new_v4()).bind(epoch).execute(&f.pool).await.unwrap();
    pool_expire_round(&f).await;
    pool_tick(&f).await;
    let current_task = pool_detail(&f, &task).await;
    let aid: Uuid =
        serde_json::from_value(pool_current(&current_task["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &c, epoch, aid).await;
    assert_eq!(grant["state"], "granted", "{grant}");
    assert_eq!(grant["plan"]["execution"]["contract"], "device_owned/2");
    assert!(grant["plan"].get("flow").is_none());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname='mobile_v9_invocations'")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        0
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn optional_environment_observation_ignores_global_housekeeping_and_is_idempotent() {
    let f = Fixture::new().await;
    let token = "wk_device_environment-observation-test";
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')")
        .bind(wekeeper_api::business::hash(token)).bind(f.device).execute(&f.pool).await.unwrap();
    let r = f.repo();
    let c = r.credential(token).await.unwrap();
    let report: EnvironmentObservation = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/device-environment.json"
    ))
    .unwrap();
    let mut held = f.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(78234610243)")
        .execute(&mut *held)
        .await
        .unwrap();
    let first = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        r.device_write(
            &c,
            "environment",
            DeviceCommand::Environment(report.clone()),
        ),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        first,
        r.device_write(&c, "environment", DeviceCommand::Environment(report))
            .await
            .unwrap()
    );
    held.rollback().await.unwrap();
    let context = r.device_read(&c).await.unwrap();
    assert!(context.get("delegation").is_none());
    sqlx::query("UPDATE device_credentials SET revoked_at=clock_timestamp() WHERE device_id=$1")
        .bind(f.device)
        .execute(&f.pool)
        .await
        .unwrap();
    assert!(r.credential(token).await.is_err());
    assert!(r.device_read(&c).await.is_err());
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn reconciliation_never_schedules_downstream_ui_checks() {
    let f = Fixture::new().await;
    let r = f.repo();
    let token = "wk_device_synthetic-check-isolation";
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')").bind(wekeeper_api::business::hash(token)).bind(f.device).execute(&f.pool).await.unwrap();
    assert!(r.credential(token).await.is_ok());
    let _ = r.task_read(&f.actor, None).await.unwrap();
    r.task_read(&f.actor, None).await.unwrap();
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants WHERE kind='inspection'")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(count, 0, "reads must never schedule downstream UI checks");
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn task_preview_and_resources_need_no_ui_configuration() {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::*;
    let f = Fixture::new().await;
    let preview = f
        .repo()
        .preview_task(
            &f.actor,
            "runtime-only-preview",
            TaskPreviewInput {
                client_kind: wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                business_unit_id: None,
                draft_id: None,
                expected_revision: None,
                target_ids: vec![f.targets[0]],
                message: "Synthetic no send".into(),
                between_targets_seconds: 30,
                selections: vec![],
            },
        )
        .await
        .unwrap();
    assert!(preview["preview"]["plan"]["items"][0]["blocker"].is_null());
    assert_eq!(
        preview["preview"]["plan"]["items"][0]["selected"]["execution"]["contract"],
        "device_owned/2"
    );
    assert_eq!(preview["preview"]["plan"]["configuration"], Value::Null);
    sqlx::query("UPDATE execution_devices SET enabled=false WHERE id=$1")
        .bind(f.device)
        .execute(&f.pool)
        .await
        .unwrap();
    let overview = f.repo().task_read(&f.actor, None).await.unwrap();
    assert!(overview.get("configuration").is_none());
    for row in overview["readiness"].as_array().unwrap() {
        assert!(row["configuration_issue"].is_null());
        assert!(
            row["blockers"]
                .as_array()
                .unwrap()
                .iter()
                .any(|blocker| blocker["code"] == "device_disabled")
        );
        assert!(
            !row["blockers"]
                .as_array()
                .unwrap()
                .iter()
                .any(|b| b["code"] == "shared_send_execution_configuration_invalid")
        );
    }
    f.close().await;
}

async fn pool_phone(f: &Fixture, name: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO execution_devices(id,name,enabled,credential_generation) VALUES($1,$2,true,1)",
    )
    .bind(id)
    .bind(name)
    .execute(&f.pool)
    .await
    .unwrap();
    for target in &f.targets {
        sqlx::query("INSERT INTO mobile_device_target_bindings(id,device_id,target_id,created_by,updated_by) VALUES($1,$2,$3,$4,$4)").bind(Uuid::new_v4()).bind(id).bind(target).bind(f.actor.id).execute(&f.pool).await.unwrap();
    }
    id
}
async fn pool_ready(
    f: &Fixture,
    device: Uuid,
) -> (
    wekeeper_api::distribution::domain::device_control::Credential,
    Uuid,
) {
    let token = format!("wk_device_{}", Uuid::new_v4());
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')").bind(wekeeper_api::business::hash(&token)).bind(device).execute(&f.pool).await.unwrap();
    let r = f.repo();
    let c = r.credential(&token).await.unwrap();
    let epoch = Uuid::new_v4();
    sqlx::query("INSERT INTO device_control_sessions(device_id,connection_id,transport,credential_generation,last_heartbeat_at,runtime_epoch) VALUES($1,$2,'wss',1,clock_timestamp(),$3) ON CONFLICT(device_id) DO UPDATE SET connected=true,last_heartbeat_at=clock_timestamp(),runtime_epoch=$3").bind(device).bind(Uuid::new_v4()).bind(epoch).execute(&f.pool).await.unwrap();
    (c, epoch)
}
async fn pool_confirm(f: &Fixture, targets: Vec<Uuid>) -> Value {
    pool_confirm_keyed(f, targets, "pool").await
}
async fn pool_confirm_keyed(f: &Fixture, targets: Vec<Uuid>, key: &str) -> Value {
    pool_confirm_on(f, targets, key, f.device).await
}
async fn pool_confirm_on(fixture: &Fixture, targets: Vec<Uuid>, key: &str, device: Uuid) -> Value {
    pool_confirm_with_interval(fixture, targets, key, device, 1).await
}
async fn pool_confirm_with_interval(
    fixture: &Fixture,
    targets: Vec<Uuid>,
    key: &str,
    device: Uuid,
    between_targets_seconds: i64,
) -> Value {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::*;
    let repository = fixture.repo();
    let p = repository
        .preview_task(
            &fixture.actor,
            &format!("{key}-preview"),
            TaskPreviewInput {
                client_kind: wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                business_unit_id: None,
                draft_id: None,
                expected_revision: None,
                selections: targets
                    .iter()
                    .map(|t| Selection {
                        target_id: *t,
                        device_id: device,
                    })
                    .collect(),
                target_ids: targets,
                message: "自动调度通知".into(),
                between_targets_seconds,
            },
        )
        .await
        .unwrap();
    repository
        .task_write(
            &fixture.actor,
            &format!("{key}-confirm"),
            TaskCommand::Confirm(Confirmation {
                preview_id: serde_json::from_value(p["preview"]["id"].clone()).unwrap(),
                preview_digest: p["preview"]["digest"].as_str().unwrap().into(),
                confirmed: true,
            }),
        )
        .await
        .unwrap()
}
async fn pool_tick(f: &Fixture) {
    sqlx::query(
        "UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()-interval '1 second' WHERE state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    // Advisory locks span schemas, so another parallel fixture can make a
    // nonblocking scan skip this fixture. Wait for its due work to be evaluated.
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            f.repo().reconcile_dispatch().await.unwrap();
            let due: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_v9_dispatch_state WHERE next_retry_at<=clock_timestamp() AND state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed'))")
                .fetch_one(&f.pool).await.unwrap();
            if !due {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("fixture dispatch work remained due after repeated scans");
}
// Advance persisted round time explicitly; pool_tick itself never advances time.
async fn pool_expire_round(f: &Fixture) {
    sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=clock_timestamp()-interval '5 minutes 1 second',round_charge_started_at=clock_timestamp()-interval '5 minutes 1 second' WHERE state NOT IN ('completed','stopped','confirmation_expired','dispatch_failed')")
        .execute(&f.pool).await.unwrap();
    // Advancing five minutes also advances the task's business interval.
    pool_business_due(f).await;
    pool_tick(f).await;
}
async fn pool_business_due(f: &Fixture) {
    sqlx::query(
        "UPDATE mobile_v9_tasks SET next_eligible_at=clock_timestamp()-interval '1 second'",
    )
    .execute(&f.pool)
    .await
    .unwrap();
}
async fn pool_detail(f: &Fixture, t: &Value) -> Value {
    f.repo()
        .task_read(
            &f.actor,
            Some(serde_json::from_value(t["id"].clone()).unwrap()),
        )
        .await
        .unwrap()
}
fn pool_current(item: &Value) -> &Value {
    item["attempts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["current"] == true)
        .unwrap()
}
async fn pool_delivery(
    f: &Fixture,
    c: &wekeeper_api::distribution::domain::device_control::Credential,
    _epoch: Uuid,
    aid: Uuid,
) -> Value {
    let (connection, epoch): (Uuid, i64) = sqlx::query_as(
        "SELECT connection_id,epoch FROM device_control_sessions WHERE device_id=$1",
    )
    .bind(c.device_id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    let deliveries = f
        .repo()
        .pending_deliveries(c, connection, epoch)
        .await
        .unwrap();
    let grant = deliveries
        .into_iter()
        .map(|v| v.delivery.execution.unwrap())
        .find(|v| v["attempt_id"] == json!(aid))
        .expect("dispatcher must prepare the selected attempt before delivery");
    assert_eq!(grant["local_budget_ms"], 600000);
    assert_eq!(grant["max_calls"], 1);
    grant
}

// Internal scheduler columns must not enter the strict public DispatchSnapshot.
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn task_confirmation_and_read_exclude_internal_dispatch_cursor() {
    let f = Fixture::new().await;
    // An offline phone must not prevent task acceptance or require an extra opening step.
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let dispatch = &task["items"][0]["dispatch"];
    assert_eq!(dispatch["state"], "waiting_resources");
    assert!(dispatch.get("candidate_cursor").is_none());
    serde_json::from_value::<DispatchSnapshot>(dispatch.clone()).unwrap();
    let item: Uuid = serde_json::from_value(task["items"][0]["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET candidate_cursor=7 WHERE item_id=$1")
        .bind(item)
        .execute(&f.pool)
        .await
        .unwrap();
    let detail = pool_detail(&f, &task).await;
    assert_eq!(detail["items"][0]["dispatch"], *dispatch);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_tasks")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(count, 1, "confirmation must commit the accepted task");
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn offline_preference_dispatches_authorized_phone_and_never_expands_scope() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (_cb, _eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    assert_eq!(
        pool_current(&task["items"][0])["plan"]["device_id"],
        json!(b)
    );
    assert_eq!(
        pool_current(&task["items"][0])["plan"]["target"]["search_query"],
        "测试群"
    );
    assert_eq!(
        task["items"][0]["dispatch"]["candidates"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        task["items"][0]["dispatch"]["assignments"][0]["source"],
        "automatic"
    );
    let outsider = pool_phone(&f, "C").await;
    pool_ready(&f, outsider).await;
    sqlx::query("UPDATE device_control_sessions SET connected=false,last_heartbeat_at=clock_timestamp()-interval '191 seconds' WHERE device_id=$1")
        .bind(b)
        .execute(&f.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second'").execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "waiting_resources");
    assert_ne!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(outsider)
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_attempts")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    pool_tick(&f).await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM mobile_v9_attempts")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        count
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn unknown_waits_only_until_result_deadline_then_switches_phone() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (ca, ea) = pool_ready(&f, f.device).await;
    let (_cb, _eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &ca, ea, aid).await;
    assert_eq!(grant["state"], "granted", "{grant}");

    let completion = completion(&grant, "unknown");
    f.repo().complete_execution(completion).await.unwrap();
    pool_tick(&f).await;
    let before = pool_detail(&f, &task).await;
    assert_eq!(pool_current(&before["items"][0])["id"], json!(aid));
    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let after = pool_detail(&f, &task).await;
    assert_eq!(
        pool_current(&after["items"][0])["plan"]["device_id"],
        json!(b)
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn explicit_failure_switches_on_next_scan_without_five_minute_wait() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (ca, ea) = pool_ready(&f, f.device).await;
    let (_cb, _eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &ca, ea, aid).await;
    assert_eq!(grant["state"], "granted", "{grant}");

    let mut failed = completion(&grant, "not_called");
    failed.reason = "device_unavailable".into();
    let first = f.repo().complete_execution(failed.clone()).await.unwrap();
    assert_eq!(first, f.repo().complete_execution(failed).await.unwrap());
    pool_tick(&f).await;
    let after = pool_detail(&f, &task).await;
    assert_eq!(
        pool_current(&after["items"][0])["plan"]["device_id"],
        json!(b)
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated database"]
async fn late_success_keeps_successor_identity_and_completes_target() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (ca, ea) = pool_ready(&f, f.device).await;
    let (cb, _eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &ca, ea, aid).await;
    assert_eq!(grant["state"], "granted", "{grant}");

    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let before = pool_detail(&f, &task).await;
    let next = pool_current(&before["items"][0])["id"].clone();
    assert_ne!(next, json!(aid));
    f.repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    // A persisted success fences grants before its asynchronous projection is refreshed.
    let (connection, connection_epoch): (Uuid, i64) = sqlx::query_as(
        "SELECT connection_id,epoch FROM device_control_sessions WHERE device_id=$1",
    )
    .bind(cb.device_id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert!(
        f.repo()
            .pending_deliveries(&cb, connection, connection_epoch)
            .await
            .unwrap()
            .is_empty()
    );
    pool_tick(&f).await;
    let after = pool_detail(&f, &task).await;
    assert_eq!(after["items"][0]["dispatch"]["state"], "completed");
    assert_eq!(pool_current(&after["items"][0])["id"], next);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated database"]
async fn concurrent_scanners_create_one_current_successor() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (ca, ea) = pool_ready(&f, f.device).await;
    let (_cb, _eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &ca, ea, aid).await;
    assert_eq!(grant["state"], "granted", "{grant}");

    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
    let r = f.repo();
    let (a, b_result) = tokio::join!(r.reconcile_dispatch(), r.reconcile_dispatch());
    a.unwrap();
    b_result.unwrap();
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM mobile_v9_attempts WHERE item_id=(SELECT item_id FROM mobile_v9_attempts WHERE id=$1) AND current").bind(aid).fetch_one(&f.pool).await.unwrap(),1);
    f.close().await;
}

fn completion(
    grant: &Value,
    outcome: &str,
) -> wekeeper_api::distribution::domain::shared_mobile::execution::Completion {
    wekeeper_api::distribution::domain::shared_mobile::execution::Completion {
        result_id: Uuid::new_v4(),
        execution_id: serde_json::from_value(grant["execution_id"].clone()).unwrap(),
        result_credential: grant["result_credential"].as_str().unwrap().into(),
        outcome: outcome.into(),
        reason: if outcome == "not_called" {
            "device_unavailable"
        } else {
            "synthetic"
        }
        .into(),
        evidence: "synthetic evidence".into(),
        consumed: matches!(outcome, "observed_sent" | "unknown"),
        calling_marked: matches!(outcome, "observed_sent" | "unknown"),
        device_started_at: None,
        device_finished_at: None,
    }
}

// Budget must survive fresh repository instances and terminal rows must stay off the queue.

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn final_login_failure_survives_scans_and_does_not_block_a_new_task() {
    for outcome in ["not_called", "failed"] {
        let fixture = Fixture::new().await;
        let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
        let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
        let attempt =
            serde_json::from_value(pool_current(&task["items"][0])["id"].clone()).unwrap();
        let grant = pool_delivery(&fixture, &credential, epoch, attempt).await;
        acknowledge_execution(
            &fixture,
            &credential,
            serde_json::from_value(grant["id"].clone()).unwrap(),
        )
        .await;
        let mut result = completion(&grant, outcome);
        result.reason = "wecom_not_logged_in".into();
        let receipt = fixture
            .repo()
            .complete_execution(result.clone())
            .await
            .unwrap();
        assert_eq!(
            receipt,
            fixture.repo().complete_execution(result).await.unwrap()
        );
        let repository = fixture.repo();
        let (first, second) = tokio::join!(
            repository.reconcile_dispatch(),
            repository.reconcile_dispatch()
        );
        first.unwrap();
        second.unwrap();
        for _ in 0..4 {
            pool_expire_round(&fixture).await;
            pool_tick(&fixture).await;
        }
        let detail = pool_detail(&fixture, &task).await;
        assert_eq!(detail["items"][0]["dispatch"]["state"], "dispatch_failed");
        assert_eq!(
            detail["items"][0]["dispatch"]["reason"],
            "authorized_candidates_failed"
        );
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        assert!(detail["items"][0]["dispatch"]["next_retry_at"].is_null());
        assert!(!detail["items"][0]["dispatch"]["finished_at"].is_null());
        assert_eq!(detail["items"][0]["attempts"].as_array().unwrap().len(), 1);
        assert_eq!(
            pool_current(&detail["items"][0])["execution_status"]["conditions"][0]["code"],
            "authorized_candidates_failed"
        );
        assert_eq!(
            pool_current(&detail["items"][0])["result_reason"],
            "wecom_not_logged_in"
        );
        let events: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_events WHERE kind='candidate_execution_finished'").fetch_one(&fixture.pool).await.unwrap();
        assert_eq!(events, 1);
        let stored: String = sqlx::query_scalar(
            "SELECT result_body->>'reason' FROM mobile_execution_grants WHERE attempt_id=$1",
        )
        .bind(attempt)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(stored, "wecom_not_logged_in");
        pool_business_due(&fixture).await;
        let next = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "new-intent").await;
        assert_ne!(next["id"], task["id"]);
        assert_eq!(next["items"][0]["dispatch"]["state"], "executing");
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn historical_failure_closes_an_unissued_new_plan_after_credential_rotation() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    let current = pool_current(&task["items"][0]);
    let original = serde_json::from_value(current["id"].clone()).unwrap();
    let grant = pool_delivery(&fixture, &credential, epoch, original).await;
    let next = Uuid::now_v7();
    let mut plan = current["plan"].clone();
    plan["attempt_id"] = json!(next);
    plan["credential_generation"] = json!(2);
    let plan_id = Uuid::now_v7();
    sqlx::query("UPDATE mobile_v9_attempts SET current=false WHERE id=$1")
        .bind(original)
        .execute(&fixture.pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO mobile_v9_plans(id,item_id,target_id,device_id,snapshot_id,plan,digest,content_digest) SELECT $1,p.item_id,p.target_id,p.device_id,p.snapshot_id,$2,$3,p.content_digest FROM mobile_v9_plans p JOIN mobile_v9_attempts a ON a.plan_id=p.id WHERE a.id=$4")
        .bind(plan_id).bind(&plan).bind(digest(&plan).unwrap()).bind(original).execute(&fixture.pool).await.unwrap();
    sqlx::query("INSERT INTO mobile_v9_attempts(id,item_id,plan_id,confirmed_by,attempt_no) SELECT $1,item_id,$2,confirmed_by,2 FROM mobile_v9_attempts WHERE id=$3")
        .bind(next).bind(plan_id).bind(original).execute(&fixture.pool).await.unwrap();
    sqlx::query("UPDATE execution_devices SET credential_generation=2 WHERE id=$1")
        .bind(fixture.device)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let mut result = completion(&grant, "not_called");
    result.reason = "wecom_not_logged_in".into();
    fixture.repo().complete_execution(result).await.unwrap();
    let unapplied: bool =
        sqlx::query_scalar("SELECT NOT applied FROM mobile_execution_grants WHERE attempt_id=$1")
            .bind(original)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(unapplied);
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(
        detail["items"][0]["dispatch"]["reason"],
        "authorized_candidates_failed"
    );
    assert_eq!(
        detail["items"][0]["dispatch"]["last_failed_attempt_id"],
        json!(original)
    );
    assert_eq!(pool_current(&detail["items"][0])["id"], json!(next));
    let grants: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(grants, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn final_failure_is_not_retried_when_an_offline_successor_recovers() {
    let fixture = Fixture::new().await;
    let successor = pool_phone(&fixture, "successor").await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    let attempt = serde_json::from_value(pool_current(&task["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&fixture, &credential, epoch, attempt).await;
    let mut result = completion(&grant, "not_called");
    result.reason = "wecom_not_logged_in".into();
    fixture.repo().complete_execution(result).await.unwrap();
    pool_business_due(&fixture).await;
    pool_tick(&fixture).await;
    let waiting = pool_detail(&fixture, &task).await;
    assert_eq!(
        waiting["items"][0]["dispatch"]["state"],
        "waiting_resources"
    );
    assert_eq!(waiting["items"][0]["dispatch"]["completed_rounds"], 0);
    let rejected = fixture
        .repo()
        .task_write(
            &fixture.actor,
            "same-phone-reassign",
            TaskCommand::Reassign(
                attempt,
                Reassignment {
                    expected_revision: pool_current(&waiting["items"][0])["revision"]
                        .as_i64()
                        .unwrap(),
                    device_id: fixture.device,
                    reason: "must not reopen final failure".into(),
                },
            ),
        )
        .await;
    assert!(matches!(
        rejected,
        Err(wekeeper_api::business::Error::Policy(
            "candidate_execution_finished"
        ))
    ));
    pool_expire_round(&fixture).await;
    let (next_credential, next_epoch) = pool_ready(&fixture, successor).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    let current = pool_current(&detail["items"][0]);
    assert_eq!(current["plan"]["device_id"], json!(successor));
    let packet = pool_delivery(
        &fixture,
        &next_credential,
        next_epoch,
        serde_json::from_value(current["id"].clone()).unwrap(),
    )
    .await;
    fixture
        .repo()
        .complete_execution(completion(&packet, "observed_sent"))
        .await
        .unwrap();
    pool_tick(&fixture).await;
    assert_eq!(
        pool_detail(&fixture, &task).await["items"][0]["dispatch"]["state"],
        "completed"
    );
    let original_count: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_attempts a JOIN mobile_v9_plans p ON p.id=a.plan_id WHERE p.device_id=$1").bind(fixture.device).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(original_count, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn dispatch_final_failures_visit_each_candidate_once() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let c = pool_phone(&f, "C").await;
    let mut phones = Vec::new();
    for device in [f.device, b, c] {
        let (credential, runtime) = pool_ready(&f, device).await;
        phones.push((device, credential, runtime));
    }
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let mut seen = Vec::new();
    for _ in 0..3 {
        let detail = pool_detail(&f, &task).await;
        let current = pool_current(&detail["items"][0]);
        assert_eq!(current["state"], "leased");
        seen.push(current["plan"]["device_id"].clone());
        let device: Uuid = serde_json::from_value(current["plan"]["device_id"].clone()).unwrap();
        let (_, credential, runtime) = phones.iter().find(|(id, _, _)| *id == device).unwrap();
        let grant = pool_delivery(
            &f,
            credential,
            *runtime,
            serde_json::from_value(current["id"].clone()).unwrap(),
        )
        .await;
        f.repo()
            .complete_execution(completion(&grant, "not_called"))
            .await
            .unwrap();
        pool_business_due(&f).await;
        pool_tick(&f).await;
    }
    let detail = pool_detail(&f, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "dispatch_failed");
    assert_eq!(
        detail["items"][0]["dispatch"]["reason"],
        "authorized_candidates_failed"
    );
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    assert!(detail["items"][0]["dispatch"]["next_retry_at"].is_null());
    for device in [f.device, b, c] {
        assert_eq!(seen.iter().filter(|d| **d == json!(device)).count(), 1);
    }
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn dispatch_receipt_timeout_and_business_interval_do_not_refresh_budget() {
    let f = Fixture::new().await;
    pool_ready(&f, f.device).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let initial = pool_current(&task["items"][0])["id"].clone();
    pool_tick(&f).await;
    assert_eq!(
        pool_detail(&f, &task).await["items"][0]["dispatch"]["completed_rounds"],
        0
    );
    sqlx::query(
        "UPDATE mobile_v9_tasks SET next_eligible_at=clock_timestamp()+interval '10 minutes'",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE mobile_v9_dispatch_state SET assigned_at=clock_timestamp()-interval '10 minutes'",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    pool_tick(&f).await;
    let waiting = pool_detail(&f, &task).await;
    assert_eq!(waiting["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(pool_current(&waiting["items"][0])["id"], initial);
    let timer: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT assigned_at FROM mobile_v9_dispatch_state")
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert!(
        timer.is_some(),
        "an issued execution retains its delivery timer across the business interval"
    );
    sqlx::query(
        "UPDATE mobile_v9_tasks SET next_eligible_at=clock_timestamp()-interval '1 second'",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    pool_tick(&f).await;
    sqlx::query(
        "UPDATE mobile_v9_dispatch_state SET assigned_at=clock_timestamp()-interval '6 minutes',round_started_at=clock_timestamp()-interval '6 minutes',round_charge_started_at=clock_timestamp()-interval '6 minutes'",
    )
    .execute(&f.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second'").execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let after = pool_detail(&f, &task).await;
    assert_eq!(after["items"][0]["dispatch"]["completed_rounds"], 1);
    assert_eq!(
        pool_current(&after["items"][0])["termination_reason"],
        "receipt_timeout"
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn device_queue_projects_send_time_separately_from_recheck_time() {
    let fixture = Fixture::new().await;
    pool_ready(&fixture, fixture.device).await;
    let task = pool_confirm_with_interval(
        &fixture,
        fixture.targets[..2].to_vec(),
        "queue-interval",
        fixture.device,
        30,
    )
    .await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    let waiting = &detail["items"][1];
    assert_eq!(waiting["dispatch"]["reason"], "business_interval");
    let item_id = serde_json::from_value(waiting["id"].clone()).unwrap();
    let queue = fixture
        .repo()
        .device_queue(
            &fixture.actor,
            DeviceQueueQuery {
                item_id: Some(item_id),
                device_id: Some(fixture.device),
                all_waiting: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let row = &queue["waiting"][0];
    let expected: Value = serde_json::from_str(include_str!(
        "../../api-contract/fixtures/mobile-device-queue-interval.json"
    ))
    .unwrap();
    assert_eq!(row, &queue["devices"][0]["waiting"][0]);
    assert_eq!(row["interval_source"], expected["interval_source"]);
    let timestamp = |value: &Value| {
        value
            .as_str()
            .unwrap()
            .parse::<chrono::DateTime<chrono::Utc>>()
            .unwrap()
    };
    assert_eq!(
        timestamp(&row["eligible_after"]),
        timestamp(&detail["next_eligible_at"])
    );
    assert_ne!(
        timestamp(&row["eligible_after"]),
        timestamp(&row["next_retry_at"])
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn dispatch_third_round_success_completes_without_failure() {
    let f = Fixture::new().await;
    let (credential, epoch) = pool_ready(&f, f.device).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    for _ in 0..2 {
        let detail = pool_detail(&f, &task).await;
        let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
        let grant = pool_delivery(&f, &credential, epoch, aid).await;
        assert_eq!(grant["state"], "granted");
        sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second',execute_before=clock_timestamp()-interval '1 second' WHERE attempt_id=$1")
            .bind(aid).execute(&f.pool).await.unwrap();
        sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '10 minutes'")
            .execute(&f.pool).await.unwrap();
        pool_expire_round(&f).await;
        pool_tick(&f).await;
    }
    let before = pool_detail(&f, &task).await;
    assert_eq!(before["items"][0]["dispatch"]["completed_rounds"], 2);
    let aid = serde_json::from_value(pool_current(&before["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &credential, epoch, aid).await;
    assert_eq!(grant["state"], "granted");
    f.repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_tick(&f).await;
    let after = pool_detail(&f, &task).await;
    assert_eq!(after["items"][0]["dispatch"]["state"], "completed");
    assert_eq!(after["items"][0]["dispatch"]["completed_rounds"], 2);
    assert!(after["items"][0]["dispatch"]["next_retry_at"].is_null());
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn dispatch_exhausted_target_does_not_block_other_targets() {
    let f = Fixture::new().await;
    let (credential, epoch) = pool_ready(&f, f.device).await;
    let task = pool_confirm(&f, f.targets.clone()).await;
    let first = serde_json::from_value::<Uuid>(task["items"][0]["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET completed_rounds=2,round_started_at=clock_timestamp()-interval '5 minutes 1 second',round_charge_started_at=clock_timestamp()-interval '5 minutes 1 second' WHERE item_id=$1")
        .bind(first)
        .execute(&f.pool)
        .await
        .unwrap();
    let attempt = serde_json::from_value(pool_current(&task["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &credential, epoch, attempt).await;
    f.repo()
        .complete_execution(completion(&grant, "not_called"))
        .await
        .unwrap();
    pool_business_due(&f).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "dispatch_failed");
    assert_eq!(detail["items"][1]["dispatch"]["state"], "executing");
    assert_eq!(detail["items"][1]["dispatch"]["completed_rounds"], 0);
    f.close().await;
}

// A delivered singleton must get three independent five-minute result windows,
// even if its control channel disconnects while it executes locally.

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn delivered_phone_heartbeat_freshness_does_not_cancel_execution() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (credential, epoch) = pool_ready(&f, f.device).await;
    pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let aid = serde_json::from_value(pool_current(&task["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &credential, epoch, aid).await;
    assert_eq!(grant["state"], "granted");
    acknowledge_execution(
        &f,
        &credential,
        serde_json::from_value(grant["id"].clone()).unwrap(),
    )
    .await;
    // Old dispatch used a hard-coded 30-second heartbeat cutoff, independently
    // of the shared heartbeat presence policy and the five-minute result wait.
    for age in [35, 60, 130, 180] {
        sqlx::query("UPDATE device_control_sessions SET last_heartbeat_at=clock_timestamp()-make_interval(secs=>$2::double precision) WHERE device_id=$1")
            .bind(f.device).bind(age as f64).execute(&f.pool).await.unwrap();
        pool_tick(&f).await;
        let detail = pool_detail(&f, &task).await;
        assert_eq!(pool_current(&detail["items"][0])["id"], json!(aid));
        assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    }
    f.repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_tick(&f).await;
    assert_eq!(
        pool_detail(&f, &task).await["items"][0]["dispatch"]["state"],
        "completed"
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn offline_scans_cannot_consume_a_five_minute_round() {
    let f = Fixture::new().await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    for round in 0..3 {
        for _ in 0..3 {
            pool_tick(&f).await;
        }
        sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=clock_timestamp()-interval '4 minutes 50 seconds',round_charge_started_at=clock_timestamp()-interval '4 minutes 50 seconds'")
            .execute(&f.pool).await.unwrap();
        pool_tick(&f).await;
        let before = pool_detail(&f, &task).await;
        assert_eq!(before["items"][0]["dispatch"]["completed_rounds"], round);
        assert_ne!(before["items"][0]["dispatch"]["state"], "dispatch_failed");
        pool_expire_round(&f).await;
        assert_eq!(
            pool_detail(&f, &task).await["items"][0]["dispatch"]["completed_rounds"],
            round + 1
        );
    }
    let failed = pool_detail(&f, &task).await;
    assert_eq!(failed["items"][0]["dispatch"]["state"], "dispatch_failed");
    assert!(failed["items"][0]["dispatch"]["next_retry_at"].is_null());
    f.close().await;
}

async fn pool_capacity_due(fixture: &Fixture) {
    sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '2 minutes'")
        .execute(&fixture.pool).await.unwrap();
    pool_business_due(fixture).await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn recovered_singleton_joins_same_round_before_the_deadline_and_keeps_priority() {
    let fixture = Fixture::new().await;
    let older = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "recovery-older").await;
    let older_item: Uuid = serde_json::from_value(older["items"][0]["id"].clone()).unwrap();
    let (reason, deadline): (String, chrono::DateTime<chrono::Utc>) = sqlx::query_as(
        "UPDATE mobile_v9_dispatch_state SET round_chargeable_ms=40000 WHERE item_id=$1 RETURNING reason,next_retry_at",
    )
    .bind(older_item)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(reason, "awaiting_round_deadline");
    assert!(deadline > chrono::Utc::now() + chrono::Duration::minutes(4));

    pool_ready(&fixture, fixture.device).await;
    let younger = pool_confirm_keyed(&fixture, vec![fixture.targets[1]], "recovery-younger").await;
    assert_eq!(
        younger["items"][0]["dispatch"]["reason"],
        "fairness_queue_wait"
    );

    let first = fixture.repo();
    let second = fixture.repo();
    let (left, right) = tokio::join!(first.reconcile_dispatch(), second.reconcile_dispatch());
    left.unwrap();
    right.unwrap();
    fixture.repo().reconcile_dispatch().await.unwrap();

    let (state, rounds, charged): (String, i32, i64) = sqlx::query_as(
        "SELECT state,completed_rounds,round_chargeable_ms FROM mobile_v9_dispatch_state WHERE item_id=$1",
    )
    .bind(older_item)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!((state.as_str(), rounds, charged), ("executing", 0, 40000));
    let grants: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(grants, 1);
    assert!(chrono::Utc::now() < deadline);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn recovered_singleton_does_not_block_a_younger_target_while_the_older_is_not_due() {
    let fixture = Fixture::new().await;
    let older = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "interval-older").await;
    let older_item: Uuid = serde_json::from_value(older["items"][0]["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_tasks SET next_eligible_at=clock_timestamp()+interval '2 minutes' WHERE id=(SELECT task_id FROM mobile_v9_task_items WHERE id=$1)")
        .bind(older_item).execute(&fixture.pool).await.unwrap();

    pool_ready(&fixture, fixture.device).await;
    let younger = pool_confirm_keyed(&fixture, vec![fixture.targets[1]], "interval-younger").await;
    fixture.repo().reconcile_dispatch().await.unwrap();
    let detail = pool_detail(&fixture, &younger).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
    let older_grants: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1")
        .bind(older_item).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(older_grants, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn failed_execution_waiting_for_another_phone_keeps_its_place_ahead_of_new_confirmations() {
    let fixture = Fixture::new().await;
    let replacement = pool_phone(&fixture, "Busy replacement").await;
    let (first_credential, first_epoch) = pool_ready(&fixture, fixture.device).await;
    let (replacement_credential, replacement_epoch) = pool_ready(&fixture, replacement).await;
    let owner = pool_confirm_on(
        &fixture,
        vec![fixture.targets[1]],
        "failover-owner",
        replacement,
    )
    .await;
    let owner_grant =
        pool_task_delivery(&fixture, &owner, &replacement_credential, replacement_epoch).await;
    pool_capacity_due(&fixture).await;
    let older = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "failover-older").await;
    let failed_grant = pool_task_delivery(&fixture, &older, &first_credential, first_epoch).await;
    fixture
        .repo()
        .complete_execution(completion(&failed_grant, "not_called"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    let waiting = pool_detail(&fixture, &older).await;
    assert_eq!(
        waiting["items"][0]["dispatch"]["reason"],
        "device_capacity_wait"
    );
    assert_eq!(
        pool_current(&waiting["items"][0])["id"],
        failed_grant["attempt_id"]
    );
    sqlx::query("UPDATE mobile_device_target_bindings SET enabled=false WHERE device_id=$1 AND target_id=$2")
        .bind(fixture.device).bind(fixture.targets[0]).execute(&fixture.pool).await.unwrap();
    fixture
        .repo()
        .complete_execution(completion(&owner_grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    let newer = pool_confirm_on(
        &fixture,
        vec![fixture.targets[0]],
        "failover-newer",
        replacement,
    )
    .await;
    assert_eq!(
        newer["items"][0]["dispatch"]["reason"],
        "fairness_queue_wait"
    );
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &older).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(replacement)
    );
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    let later = pool_detail(&fixture, &newer).await;
    assert_eq!(later["items"][0]["dispatch"]["state"], "waiting_resources");
    assert_eq!(later["items"][0]["dispatch"]["completed_rounds"], 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn fair_selection_preserves_earlier_unissued_candidates_for_failover() {
    let fixture = Fixture::new().await;
    let second = pool_phone(&fixture, "Previously used phone").await;
    let third = pool_phone(&fixture, "Unused phone").await;
    let (first_credential, first_epoch) = pool_ready(&fixture, fixture.device).await;
    let (second_credential, second_epoch) = pool_ready(&fixture, second).await;
    let (third_credential, third_epoch) = pool_ready(&fixture, third).await;
    let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[1]], "deferred-owner").await;
    pool_task_delivery(&fixture, &owner, &first_credential, first_epoch).await;
    pool_capacity_due(&fixture).await;
    let warmup = pool_confirm_on(
        &fixture,
        vec![fixture.targets[1]],
        "deferred-warmup",
        second,
    )
    .await;
    let warmup_grant =
        pool_task_delivery(&fixture, &warmup, &second_credential, second_epoch).await;
    fixture
        .repo()
        .complete_execution(completion(&warmup_grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "deferred-task").await;
    assert_eq!(
        pool_current(&task["items"][0])["plan"]["device_id"],
        json!(third)
    );
    let grant = pool_task_delivery(&fixture, &task, &third_credential, third_epoch).await;
    fixture
        .repo()
        .complete_execution(completion(&grant, "not_called"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(second)
    );
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn capacity_queue_covers_more_than_one_scan_batch_without_losing_older_messages() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "batch-owner").await;
    let owner_grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    pool_capacity_due(&fixture).await;
    let mut oldest = None;
    for position in 0..105 {
        let queued = pool_confirm_keyed(
            &fixture,
            vec![fixture.targets[0]],
            &format!("batch-{position}"),
        )
        .await;
        assert_eq!(
            queued["items"][0]["dispatch"]["reason"],
            "device_capacity_wait"
        );
        oldest.get_or_insert(queued);
    }
    let evaluated_after: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()-interval '1 second' WHERE state='waiting_resources'")
        .execute(&fixture.pool).await.unwrap();
    for _ in 0..3 {
        fixture.repo().reconcile_dispatch().await.unwrap();
    }
    let covered: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_state ds WHERE state='waiting_resources' AND completed_rounds=0 AND round_charge_started_at IS NULL AND EXISTS(SELECT 1 FROM mobile_dispatch_operations o JOIN mobile_dispatch_intakes i ON i.id=o.intake_id WHERE i.item_id=ds.item_id AND o.started_at>=$1 AND o.kind='evaluate' AND o.result<>'started')")
        .bind(evaluated_after).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(covered, 105);
    fixture
        .repo()
        .complete_execution(completion(&owner_grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    sqlx::query("UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()-interval '1 second' WHERE state='waiting_resources'")
        .execute(&fixture.pool).await.unwrap();
    for _ in 0..3 {
        fixture.repo().reconcile_dispatch().await.unwrap();
    }
    let oldest = pool_detail(&fixture, &oldest.unwrap()).await;
    assert_eq!(oldest["items"][0]["dispatch"]["state"], "executing");
    let grants: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants")
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(grants, 2);
    fixture.close().await;
}

async fn pool_task_delivery(
    fixture: &Fixture,
    task: &Value,
    credential: &wekeeper_api::distribution::domain::device_control::Credential,
    epoch: Uuid,
) -> Value {
    let detail = pool_detail(fixture, task).await;
    let attempt = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(fixture, credential, epoch, attempt).await;
    acknowledge_execution(
        fixture,
        credential,
        serde_json::from_value(grant["id"].clone()).unwrap(),
    )
    .await;
    grant
}

async fn pool_capacity_counts(fixture: &Fixture) -> Value {
    sqlx::query_scalar("SELECT jsonb_build_object('attempts',(SELECT count(*) FROM mobile_v9_attempts),'grants',(SELECT count(*) FROM mobile_execution_grants),'outbox',(SELECT count(*) FROM mobile_execution_delivery_outbox),'quota',(SELECT count(*) FROM mobile_v9_quota_reservations),'charges',(SELECT count(*) FROM mobile_execution_resource_charges))")
        .fetch_one(&fixture.pool).await.unwrap()
}

async fn pool_assert_capacity_wait(fixture: &Fixture, task: &Value, busy: Uuid, rounds: i64) {
    pool_capacity_due(fixture).await;
    pool_tick(fixture).await;
    let detail = pool_detail(fixture, task).await;
    let item = &detail["items"][0];
    assert_eq!(item["dispatch"]["state"], "waiting_resources");
    assert_eq!(item["dispatch"]["reason"], "device_capacity_wait");
    assert_eq!(item["dispatch"]["completed_rounds"], rounds);
    assert!(!item["dispatch"]["next_retry_at"].is_null());
    let item_id: Uuid = serde_json::from_value(item["id"].clone()).unwrap();
    let (paused, deferred): (bool, Vec<Uuid>) = sqlx::query_as("SELECT round_charge_started_at IS NULL,deferred_candidate_ids FROM mobile_v9_dispatch_state WHERE item_id=$1")
        .bind(item_id).fetch_one(&fixture.pool).await.unwrap();
    assert!(paused, "capacity waiting must pause the fault clock");
    assert!(
        deferred.contains(&busy),
        "the busy phone must remain eligible"
    );
    let grants: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1")
        .bind(item_id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(
        grants, 0,
        "queued work must not reserve an execution package"
    );
    let failures: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_events WHERE item_id=$1 AND kind IN ('round_exhausted','assignment_failed','candidate_execution_finished','dispatch_failed')")
        .bind(item_id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(
        failures, 0,
        "capacity contention is not an execution failure"
    );
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn singleton_busy_queue_preserves_rounds_and_executes_as_soon_as_capacity_returns() {
    for wait_cycles in [0, 4] {
        let fixture = Fixture::new().await;
        let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
        let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "capacity-owner").await;
        let owner_grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
        pool_capacity_due(&fixture).await;
        let first = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "capacity-first").await;
        let second =
            pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "capacity-second").await;
        pool_assert_capacity_wait(&fixture, &first, fixture.device, 0).await;
        pool_assert_capacity_wait(&fixture, &second, fixture.device, 0).await;
        let queue = fixture
            .repo()
            .device_queue(&fixture.actor, Default::default())
            .await
            .unwrap();
        assert_eq!(queue["waiting_targets"], 2);
        assert_eq!(queue["occupied_devices"], 1);
        assert_eq!(
            queue["summary"],
            json!({"in_progress":1,"capacity_waiting":2,"business_waiting":0})
        );
        assert_eq!(
            queue["devices"][0]["occupancy"]["execution_id"],
            owner_grant["execution_id"]
        );
        assert_eq!(
            queue["devices"][0]["waiting"][0]["item_id"],
            first["items"][0]["id"]
        );
        assert_eq!(queue["devices"][0]["waiting"][0]["completed_rounds"], 0);
        assert_eq!(
            queue["devices"][0]["waiting"][0]["eligible_after"],
            Value::Null
        );
        assert_eq!(
            queue["devices"][0]["waiting"][0]["interval_source"],
            Value::Null
        );
        assert!(
            queue["devices"][0]["waiting"][0]
                .get("eligible_after")
                .is_some()
        );
        assert!(
            queue["devices"][0]["waiting"][0]
                .get("interval_source")
                .is_some()
        );
        assert_eq!(queue["devices"][0]["occupancy"]["task_id"], owner["id"]);
        assert_eq!(
            queue["devices"][0]["occupancy"]["authorization_kind"],
            "manual"
        );
        let automatic = fixture.repo().device_queue(&fixture.actor,
            wekeeper_api::distribution::domain::shared_mobile::dispatch_records::DeviceQueueQuery {
                source_kind: Some("source_route".into()), ..Default::default()
            }).await.unwrap();
        assert_eq!(
            automatic["summary"],
            json!({"in_progress":0,"capacity_waiting":0,"business_waiting":0})
        );
        assert_eq!(
            automatic["devices"][0]["occupancy"]["matches_filter"],
            false
        );
        assert_eq!(automatic["occupied_devices"], 1);
        let all_waiting = fixture
            .repo()
            .device_queue(
                &fixture.actor,
                wekeeper_api::distribution::domain::shared_mobile::dispatch_records::DeviceQueueQuery {
                    all_waiting: Some(true),
                    device_search: Some(fixture.device.to_string()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(all_waiting["device_count"], 1);
        assert_eq!(all_waiting["waiting"].as_array().unwrap().len(), 2);
        assert_eq!(
            all_waiting["waiting"][0]["item_id"],
            first["items"][0]["id"]
        );
        assert_eq!(all_waiting["waiting"][0]["completed_rounds"], 0);
        let initial_attempt = pool_current(&first["items"][0])["id"].clone();
        let counts = pool_capacity_counts(&fixture).await;
        for _ in 0..wait_cycles {
            sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=round_started_at-interval '5 minutes 1 second',round_charge_started_at=round_charge_started_at-interval '5 minutes 1 second',assigned_at=assigned_at-interval '5 minutes 1 second' WHERE item_id IN ($1,$2)")
            .bind(serde_json::from_value::<Uuid>(first["items"][0]["id"].clone()).unwrap())
            .bind(serde_json::from_value::<Uuid>(second["items"][0]["id"].clone()).unwrap())
            .execute(&fixture.pool).await.unwrap();
            pool_tick(&fixture).await;
            pool_assert_capacity_wait(&fixture, &first, fixture.device, 0).await;
            pool_assert_capacity_wait(&fixture, &second, fixture.device, 0).await;
            assert_eq!(pool_capacity_counts(&fixture).await, counts);
            assert_eq!(
                pool_current(&pool_detail(&fixture, &first).await["items"][0])["id"],
                initial_attempt
            );
            assert_eq!(
                pool_current(&pool_detail(&fixture, &owner).await["items"][0])["id"],
                owner_grant["attempt_id"]
            );
        }
        sqlx::query("UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()+interval '2 minutes' WHERE reason='device_capacity_wait'")
            .execute(&fixture.pool).await.unwrap();
        fixture
            .repo()
            .complete_execution(completion(&owner_grant, "observed_sent"))
            .await
            .unwrap();
        let due: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_state WHERE reason='device_capacity_wait' AND next_retry_at<=clock_timestamp()")
            .fetch_one(&fixture.pool).await.unwrap();
        assert_eq!(due, 2);
        pool_capacity_due(&fixture).await;
        pool_tick(&fixture).await;
        let detail = pool_detail(&fixture, &first).await;
        assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        pool_assert_capacity_wait(&fixture, &second, fixture.device, 0).await;
        let grant = pool_task_delivery(&fixture, &first, &credential, epoch).await;
        fixture
            .repo()
            .complete_execution(completion(&grant, "observed_sent"))
            .await
            .unwrap();
        pool_capacity_due(&fixture).await;
        pool_tick(&fixture).await;
        let detail = pool_detail(&fixture, &second).await;
        assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        let grant = pool_task_delivery(&fixture, &second, &credential, epoch).await;
        fixture
            .repo()
            .complete_execution(completion(&grant, "observed_sent"))
            .await
            .unwrap();
        pool_tick(&fixture).await;
        assert_eq!(
            pool_detail(&fixture, &second).await["items"][0]["dispatch"]["state"],
            "completed"
        );
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn busy_preference_uses_next_authorized_phone_without_charging_a_round() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let owner =
        pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "busy-preference-owner").await;
    let owner_grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    let next = pool_phone(&fixture, "Next authorized phone").await;
    let (next_credential, next_epoch) = pool_ready(&fixture, next).await;
    pool_capacity_due(&fixture).await;
    let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "busy-preference-next").await;
    assert_eq!(task["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(task["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(
        pool_current(&task["items"][0])["plan"]["device_id"],
        json!(next)
    );
    assert_eq!(
        task["items"][0]["dispatch"]["candidates"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let grant = pool_task_delivery(&fixture, &task, &next_credential, next_epoch).await;
    assert_ne!(grant["execution_id"], owner_grant["execution_id"]);
    let outsider = pool_phone(&fixture, "Not in the frozen scope").await;
    pool_ready(&fixture, outsider).await;
    fixture
        .repo()
        .complete_execution(completion(&owner_grant, "observed_sent"))
        .await
        .unwrap();
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(pool_current(&detail["items"][0])["id"], grant["attempt_id"]);
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(
        detail["items"][0]["dispatch"]["candidates"],
        task["items"][0]["dispatch"]["candidates"]
    );
    let failures: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_events WHERE item_id=$1 AND kind IN ('round_exhausted','assignment_failed','candidate_execution_finished')")
        .bind(serde_json::from_value::<Uuid>(task["items"][0]["id"].clone()).unwrap())
        .fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(failures, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn offline_and_busy_candidates_wait_without_exhausting_the_target_budget() {
    let fixture = Fixture::new().await;
    pool_ready(&fixture, fixture.device).await;
    sqlx::query("UPDATE device_control_sessions SET connected=false,last_heartbeat_at=clock_timestamp()-interval '191 seconds' WHERE device_id=$1")
        .bind(fixture.device).execute(&fixture.pool).await.unwrap();
    let busy = pool_phone(&fixture, "Busy authorized phone").await;
    let (credential, epoch) = pool_ready(&fixture, busy).await;
    let owner = pool_confirm_on(&fixture, vec![fixture.targets[0]], "mixed-owner", busy).await;
    let grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    pool_capacity_due(&fixture).await;
    let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "mixed-queue").await;
    let item: Uuid = serde_json::from_value(task["items"][0]["id"].clone()).unwrap();
    for _ in 0..4 {
        sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=round_started_at-interval '5 minutes 1 second',round_charge_started_at=round_charge_started_at-interval '5 minutes 1 second' WHERE item_id=$1")
            .bind(item).execute(&fixture.pool).await.unwrap();
        pool_tick(&fixture).await;
        pool_assert_capacity_wait(&fixture, &task, busy, 0).await;
    }
    for (device, reason) in [(fixture.device, "device_offline"), (busy, "device_busy")] {
        let evidence: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mobile_dispatch_checks c JOIN mobile_dispatch_intakes i ON i.id=c.intake_id WHERE i.item_id=$1 AND c.device_id=$2 AND c.reason_code=$3)")
            .bind(item).bind(device).bind(reason).fetch_one(&fixture.pool).await.unwrap();
        assert!(evidence, "candidate evidence must retain {reason}");
    }
    fixture
        .repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(busy)
    );
    pool_task_delivery(&fixture, &task, &credential, epoch).await;
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn capacity_queue_survives_new_connections_reconnect_and_duplicate_scans() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "restart-owner").await;
    let grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    pool_capacity_due(&fixture).await;
    let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "restart-queue").await;
    let later = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "restart-later").await;
    let item: Uuid = serde_json::from_value(task["items"][0]["id"].clone()).unwrap();
    pool_assert_capacity_wait(&fixture, &task, fixture.device, 0).await;
    sqlx::query("UPDATE mobile_v9_dispatch_state SET completed_rounds=1,round_chargeable_ms=42000 WHERE item_id=$1")
        .bind(item).execute(&fixture.pool).await.unwrap();
    let counts = pool_capacity_counts(&fixture).await;
    let search = format!("SET search_path TO {},public", fixture.schema);
    let restarted_pool = PgPoolOptions::new()
        .max_connections(2)
        .after_connect(move |connection, _| {
            let search = search.clone();
            Box::pin(async move {
                sqlx::query(&search).execute(connection).await?;
                Ok(())
            })
        })
        .connect(&std::env::var("WEKEEPER_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    for _ in 0..4 {
        let first = Repository(restarted_pool.clone());
        let second = fixture.repo();
        let (left, right) = tokio::join!(first.reconcile_dispatch(), second.reconcile_dispatch());
        left.unwrap();
        right.unwrap();
        pool_tick(&fixture).await;
        pool_assert_capacity_wait(&fixture, &task, fixture.device, 1).await;
        pool_assert_capacity_wait(&fixture, &later, fixture.device, 0).await;
        let charged: i64 = sqlx::query_scalar(
            "SELECT round_chargeable_ms FROM mobile_v9_dispatch_state WHERE item_id=$1",
        )
        .bind(item)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(charged, 42000);
        assert_eq!(pool_capacity_counts(&fixture).await, counts);
    }
    sqlx::query("UPDATE device_control_sessions SET connected=false WHERE device_id=$1")
        .bind(fixture.device)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let (reconnected, reconnected_epoch) = pool_ready(&fixture, fixture.device).await;
    pool_tick(&fixture).await;
    assert_eq!(pool_capacity_counts(&fixture).await, counts);
    fixture
        .repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 1);
    pool_assert_capacity_wait(&fixture, &later, fixture.device, 0).await;
    let delivered = pool_task_delivery(&fixture, &task, &reconnected, reconnected_epoch).await;
    let after_delivery = pool_capacity_counts(&fixture).await;
    let (connection, session_epoch): (Uuid, i64) = sqlx::query_as(
        "SELECT connection_id,epoch FROM device_control_sessions WHERE device_id=$1",
    )
    .bind(fixture.device)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    for _ in 0..3 {
        pool_tick(&fixture).await;
        let pending = fixture
            .repo()
            .pending_deliveries(&reconnected, connection, session_epoch)
            .await
            .unwrap();
        assert!(
            pending.is_empty(),
            "a received package must not be delivered again"
        );
        assert_eq!(
            pool_current(&pool_detail(&fixture, &task).await["items"][0])["id"],
            delivered["attempt_id"]
        );
        assert_eq!(pool_capacity_counts(&fixture).await, after_delivery);
    }
    let issued: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1")
        .bind(item).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(issued, 1);
    restarted_pool.close().await;
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn capacity_wait_preserves_spent_round_and_resumes_only_remaining_fault_seconds() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "paused-clock-owner").await;
    let grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "paused-clock-queue").await;
    pool_assert_capacity_wait(&fixture, &task, fixture.device, 0).await;
    let item: Uuid = serde_json::from_value(task["items"][0]["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET completed_rounds=1,round_chargeable_ms=290000,round_charge_started_at=NULL,round_started_at=clock_timestamp()-interval '20 minutes' WHERE item_id=$1")
        .bind(item).execute(&fixture.pool).await.unwrap();
    let counts = pool_capacity_counts(&fixture).await;
    for _ in 0..3 {
        pool_assert_capacity_wait(&fixture, &task, fixture.device, 1).await;
        let charged: i64 = sqlx::query_scalar(
            "SELECT round_chargeable_ms FROM mobile_v9_dispatch_state WHERE item_id=$1",
        )
        .bind(item)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(charged, 290000);
        assert_eq!(pool_capacity_counts(&fixture).await, counts);
    }
    sqlx::query("UPDATE device_control_sessions SET connected=false,last_heartbeat_at=clock_timestamp()-interval '191 seconds' WHERE device_id=$1")
        .bind(fixture.device).execute(&fixture.pool).await.unwrap();
    fixture
        .repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "waiting_resources");
    assert_eq!(
        detail["items"][0]["dispatch"]["reason"],
        "awaiting_round_deadline"
    );
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 1);
    let (charged, resumed, remaining): (i64, bool, i64) = sqlx::query_as("SELECT round_chargeable_ms,round_charge_started_at IS NOT NULL,floor(extract(epoch FROM next_retry_at-round_charge_started_at)*1000)::bigint FROM mobile_v9_dispatch_state WHERE item_id=$1")
        .bind(item).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(charged, 290000);
    assert!(resumed);
    assert!(
        (9000..=11000).contains(&remaining),
        "expected about ten seconds, got {remaining}ms"
    );
    sqlx::query("UPDATE mobile_v9_dispatch_state SET round_started_at=round_started_at-interval '11 seconds',round_charge_started_at=round_charge_started_at-interval '11 seconds' WHERE item_id=$1")
        .bind(item).execute(&fixture.pool).await.unwrap();
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 2);
    assert_ne!(detail["items"][0]["dispatch"]["state"], "dispatch_failed");
    let charged: i64 = sqlx::query_scalar(
        "SELECT round_chargeable_ms FROM mobile_v9_dispatch_state WHERE item_id=$1",
    )
    .bind(item)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(charged, 0);
    pool_expire_round(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 3);
    assert_eq!(detail["items"][0]["dispatch"]["state"], "dispatch_failed");
    assert_eq!(
        detail["items"][0]["dispatch"]["reason"],
        "dispatch_round_limit_exceeded"
    );
    let issued: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1")
        .bind(item).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(issued, 0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn stopped_or_expired_capacity_wait_never_issues_after_the_phone_is_released() {
    for terminal in ["stopped", "confirmation_expired"] {
        let fixture = Fixture::new().await;
        let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
        let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "terminal-owner").await;
        let grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
        let task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "terminal-queue").await;
        pool_assert_capacity_wait(&fixture, &task, fixture.device, 0).await;
        let task_id: Uuid = serde_json::from_value(task["id"].clone()).unwrap();
        let item: Uuid = serde_json::from_value(task["items"][0]["id"].clone()).unwrap();
        if terminal == "stopped" {
            let detail = pool_detail(&fixture, &task).await;
            fixture
                .repo()
                .task_write(
                    &fixture.actor,
                    "stop-capacity-wait",
                    TaskCommand::Stop(
                        task_id,
                        Mutation {
                            expected_revision: detail["revision"].as_i64().unwrap(),
                            reason: "停止尚未签发的排队任务".into(),
                        },
                    ),
                )
                .await
                .unwrap();
        } else {
            sqlx::query("UPDATE mobile_v9_tasks SET confirmed_until=clock_timestamp()-interval '1 second' WHERE id=$1")
                .bind(task_id).execute(&fixture.pool).await.unwrap();
        }
        pool_tick(&fixture).await;
        let detail = pool_detail(&fixture, &task).await;
        assert_eq!(detail["items"][0]["dispatch"]["state"], terminal);
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        assert!(detail["items"][0]["dispatch"]["next_retry_at"].is_null());
        fixture
            .repo()
            .complete_execution(completion(&grant, "observed_sent"))
            .await
            .unwrap();
        pool_capacity_due(&fixture).await;
        let counts = pool_capacity_counts(&fixture).await;
        for _ in 0..3 {
            pool_tick(&fixture).await;
            let detail = pool_detail(&fixture, &task).await;
            assert_eq!(detail["items"][0]["dispatch"]["state"], terminal);
            assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
            assert_eq!(pool_capacity_counts(&fixture).await, counts);
        }
        let effects: (i64, i64, i64) = sqlx::query_as("SELECT (SELECT count(*) FROM mobile_execution_grants g JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1),(SELECT count(*) FROM mobile_execution_delivery_outbox o JOIN mobile_execution_grants g ON g.id=o.execution_id JOIN mobile_v9_attempts a ON a.id=g.attempt_id WHERE a.item_id=$1),(SELECT count(*) FROM mobile_v9_quota_reservations q JOIN mobile_v9_attempts a ON a.id=q.attempt_id WHERE a.item_id=$1)")
            .bind(item).fetch_one(&fixture.pool).await.unwrap();
        assert_eq!(effects, (0, 0, 0));
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn comparable_phones_follow_persisted_send_fairness_instead_of_fixed_order() {
    let fixture = Fixture::new().await;
    let first = pool_phone(&fixture, "A comparable phone").await;
    let second = pool_phone(&fixture, "B comparable phone").await;
    let (first_credential, first_epoch) = pool_ready(&fixture, first).await;
    let (second_credential, second_epoch) = pool_ready(&fixture, second).await;
    let older = pool_confirm_on(&fixture, vec![fixture.targets[0]], "fairness-older", second).await;
    let older_grant = pool_task_delivery(&fixture, &older, &second_credential, second_epoch).await;
    pool_capacity_due(&fixture).await;
    let newer = pool_confirm_on(&fixture, vec![fixture.targets[0]], "fairness-newer", first).await;
    let newer_grant = pool_task_delivery(&fixture, &newer, &first_credential, first_epoch).await;
    pool_capacity_due(&fixture).await;
    let mut task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "fairness-queued").await;
    pool_assert_capacity_wait(&fixture, &task, first, 0).await;
    pool_assert_capacity_wait(&fixture, &task, second, 0).await;
    for grant in [&older_grant, &newer_grant] {
        fixture
            .repo()
            .complete_execution(completion(grant, "observed_sent"))
            .await
            .unwrap();
    }
    for index in 0..6 {
        pool_capacity_due(&fixture).await;
        if index > 0 {
            task = pool_confirm_keyed(
                &fixture,
                vec![fixture.targets[0]],
                &format!("fairness-{index}"),
            )
            .await;
        }
        pool_tick(&fixture).await;
        let detail = pool_detail(&fixture, &task).await;
        let (expected, credential, epoch) = if index % 2 == 0 {
            (second, &second_credential, second_epoch)
        } else {
            (first, &first_credential, first_epoch)
        };
        assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        assert_eq!(
            pool_current(&detail["items"][0])["plan"]["device_id"],
            json!(expected),
            "the least recently issued comparable phone must win"
        );
        let grant = pool_task_delivery(&fixture, &task, credential, epoch).await;
        fixture
            .repo()
            .complete_execution(completion(&grant, "observed_sent"))
            .await
            .unwrap();
    }
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn capacity_queue_avoids_head_of_line_blocking_and_new_confirmation_cannot_overtake() {
    let fixture = Fixture::new().await;
    let other = pool_phone(&fixture, "Independent phone").await;
    sqlx::query("UPDATE mobile_device_target_bindings SET enabled=false WHERE device_id=$1 AND target_id=$2")
        .bind(other).bind(fixture.targets[0]).execute(&fixture.pool).await.unwrap();
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let (other_credential, other_epoch) = pool_ready(&fixture, other).await;
    let owner = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "ordering-owner").await;
    let owner_grant = pool_task_delivery(&fixture, &owner, &credential, epoch).await;
    pool_capacity_due(&fixture).await;
    let older = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "ordering-older").await;
    pool_assert_capacity_wait(&fixture, &older, fixture.device, 0).await;
    let independent =
        pool_confirm_keyed(&fixture, vec![fixture.targets[1]], "ordering-independent").await;
    assert_eq!(independent["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(
        pool_current(&independent["items"][0])["plan"]["device_id"],
        json!(other)
    );
    pool_task_delivery(&fixture, &independent, &other_credential, other_epoch).await;
    pool_assert_capacity_wait(&fixture, &older, fixture.device, 0).await;
    fixture
        .repo()
        .complete_execution(completion(&owner_grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    sqlx::query("UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()+interval '4 seconds' WHERE item_id=$1")
        .bind(serde_json::from_value::<Uuid>(older["items"][0]["id"].clone()).unwrap())
        .execute(&fixture.pool).await.unwrap();
    let newest = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "ordering-newest").await;
    assert_eq!(newest["items"][0]["dispatch"]["state"], "waiting_resources");
    assert_eq!(
        newest["items"][0]["dispatch"]["reason"],
        "fairness_queue_wait"
    );
    assert_eq!(newest["items"][0]["dispatch"]["completed_rounds"], 0);
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &older).await;
    assert_eq!(detail["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
    pool_assert_capacity_wait(&fixture, &newest, fixture.device, 0).await;
    let grant = pool_task_delivery(&fixture, &older, &credential, epoch).await;
    fixture
        .repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    pool_capacity_due(&fixture).await;
    pool_tick(&fixture).await;
    assert_eq!(
        pool_detail(&fixture, &newest).await["items"][0]["dispatch"]["state"],
        "executing"
    );
    pool_task_delivery(&fixture, &newest, &credential, epoch).await;
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn task_list_status_matches_detail_and_completion_survives_manual_stop() {
    let f = Fixture::new().await;
    let (credential, epoch) = pool_ready(&f, f.device).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let task_id = serde_json::from_value::<Uuid>(task["id"].clone()).unwrap();
    async fn check(f: &Fixture, task: &Value, expected: &str) {
        let overview = f.repo().task_read(&f.actor, None).await.unwrap();
        let listed = overview["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == task["id"])
            .unwrap();
        assert!(
            listed.get("items").is_none(),
            "list status must not require full details"
        );
        assert_eq!(listed["status"], expected);
        assert_eq!(pool_detail(f, task).await["status"], expected);
        serde_json::from_value::<TaskStatus>(listed["status"].clone()).unwrap();
    }
    let aid = serde_json::from_value(pool_current(&task["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &credential, epoch, aid).await;
    assert_eq!(grant["state"], "granted");
    check(&f, &task, "dispatching").await;
    sqlx::query("UPDATE mobile_v9_dispatch_state SET state='dispatch_failed',completed_rounds=3,next_retry_at=NULL")
        .execute(&f.pool).await.unwrap();
    check(&f, &task, "dispatch_failed").await;
    // A late persisted success is authoritative before asynchronous projection.
    f.repo()
        .complete_execution(completion(&grant, "observed_sent"))
        .await
        .unwrap();
    check(&f, &task, "completed").await;
    let stopped = f
        .repo()
        .task_write(
            &f.actor,
            "stop-completed-task",
            TaskCommand::Stop(
                task_id,
                Mutation {
                    expected_revision: task["revision"].as_i64().unwrap(),
                    reason: "stop must preserve completed results".into(),
                },
            ),
        )
        .await
        .unwrap();
    assert_eq!(stopped["stopped"], true);
    assert_eq!(stopped["status"], "completed");
    check(&f, &task, "completed").await;
    let other = pool_confirm_keyed(&f, vec![f.targets[1]], "other-status").await;
    let other_id = serde_json::from_value::<Uuid>(other["id"].clone()).unwrap();
    let stopped = f
        .repo()
        .task_write(
            &f.actor,
            "stop-running-task",
            TaskCommand::Stop(
                other_id,
                Mutation {
                    expected_revision: other["revision"].as_i64().unwrap(),
                    reason: "operator stops remaining work".into(),
                },
            ),
        )
        .await
        .unwrap();
    assert_eq!(stopped["status"], "stopped");
    check(&f, &other, "stopped").await;
    check(&f, &task, "completed").await;
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn candidate_retains_assignment_through_two_lost_cycles_and_transport_repair() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    pool_ready(&f, f.device).await;
    pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    let original = pool_current(&task["items"][0])["id"].clone();
    assert_eq!(
        pool_current(&task["items"][0])["plan"]["device_id"],
        json!(f.device)
    );
    for age in [35, 70, 131, 181] {
        sqlx::query("UPDATE device_control_sessions SET connected=false,last_heartbeat_at=clock_timestamp()-make_interval(secs=>$2::double precision) WHERE device_id=$1")
            .bind(f.device).bind(age as f64).execute(&f.pool).await.unwrap();
        pool_tick(&f).await;
        let detail = pool_detail(&f, &task).await;
        assert_eq!(
            pool_current(&detail["items"][0])["id"],
            original,
            "premature replacement at {age}s: {detail}"
        );
    }
    sqlx::query("UPDATE device_control_sessions SET last_heartbeat_at=clock_timestamp()-interval '191 seconds' WHERE device_id=$1")
        .bind(f.device).execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    assert_eq!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(b)
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn offline_binding_is_selectable_and_confirmable_without_environment_or_consent() {
    let f = Fixture::new().await;
    let r = f.repo();
    let policy:PolicyInput=serde_json::from_value(json!({"expected_revision":0,"mode":"enabled","confirmation_seconds":600,"timezone":"Asia/Shanghai","allowed_windows":[{"weekdays":[1,2,3,4,5,6,7],"start_minute":0,"end_minute":1440}],"limits":ObjectLimits::value(),"reason":"Synthetic test"})).unwrap();
    save_policy(&r, &f.actor, "policy", policy).await.unwrap();

    let status = r.task_read(&f.actor, None).await.unwrap();
    assert_eq!(status["readiness"][0]["plan_selectable"], true);
    assert_eq!(status["readiness"][0]["confirmable"], true);
    assert_eq!(status["readiness"][0]["execution_ready"], false);
    let input = DraftInput {
        client_kind: wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
        target_ids: f.targets.clone(),
        message: "  测试\n🙂  ".into(),
        content_type: "text/plain".into(),
        expected_revision: None,
        between_targets_seconds: 30,
    };
    let draft = r
        .task_write(&f.actor, "draft", TaskCommand::Draft(None, input))
        .await
        .unwrap();
    let preview = r
        .task_write(
            &f.actor,
            "preview",
            TaskCommand::Preview(PreviewInput {
                draft_id: serde_json::from_value(draft["id"].clone()).unwrap(),
                expected_revision: 1,
                selections: vec![],
            }),
        )
        .await
        .unwrap();
    assert!(
        preview["plan"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|i| i["blocker"].is_null() && i["candidates"].as_array().unwrap().len() == 1)
    );
    assert!(
        preview["plan"]["items"][0]["selected"]
            .get("environment_snapshot_id")
            .is_none()
    );
    let confirm = Confirmation {
        preview_id: serde_json::from_value(preview["id"].clone()).unwrap(),
        preview_digest: preview["digest"].as_str().unwrap().into(),
        confirmed: true,
    };
    let task = r
        .task_write(&f.actor, "confirm", TaskCommand::Confirm(confirm.clone()))
        .await
        .unwrap();
    let id: Uuid = serde_json::from_value(task["id"].clone()).unwrap();
    // The inbox must include future groups without consent, runtime or a control connection.
    let token_hash = wekeeper_api::business::hash("wk_device_inbox-synthetic");
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')").bind(&token_hash).bind(f.device).execute(&f.pool).await.unwrap();
    let credential = wekeeper_api::distribution::domain::device_control::Credential {
        device_id: f.device,
        generation: 1,
        token_hash,
    };
    let inbox = r
        .inbox_read(
            &credential,
            InboxQuery {
                limit: Some(1),
                cursor: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(inbox["items"].as_array().unwrap().len(), 1);
    assert_eq!(inbox["items"][0]["target_name"], "测试群");
    assert_eq!(inbox["items"][0]["total"], 2);
    assert!(inbox["items"][0].get("message").is_none());
    let page2 = r
        .inbox_read(
            &credential,
            InboxQuery {
                limit: Some(1),
                cursor: Some(inbox["page"]["next_cursor"].as_str().unwrap().into()),
            },
        )
        .await
        .unwrap();
    assert_ne!(
        inbox["items"][0]["attempt_id"],
        page2["items"][0]["attempt_id"]
    );
    assert_eq!(page2["page"]["has_more"], false);
    let aid: Uuid = serde_json::from_value(inbox["items"][0]["attempt_id"].clone()).unwrap();
    let observed = InboxReceipt {
        receipt_id: Uuid::new_v4(),
        queue_revision: inbox["queue_revision"].as_i64().unwrap(),
        items: vec![
            InboxReceiptItem {
                attempt_id: aid,
                assignment_revision: 1,
            },
            InboxReceiptItem {
                attempt_id: Uuid::new_v4(),
                assignment_revision: 1,
            },
        ],
    };
    let receipt = r
        .inbox_receipt(&credential, "inbox-receipt", observed.clone())
        .await
        .unwrap();
    assert_eq!(receipt["accepted"].as_array().unwrap().len(), 1);
    assert_eq!(receipt["rejected"].as_array().unwrap().len(), 1);
    assert_eq!(
        receipt,
        r.inbox_receipt(&credential, "inbox-receipt", observed.clone())
            .await
            .unwrap()
    );
    let mut changed = observed;
    changed.queue_revision += 1;
    assert!(
        r.inbox_receipt(&credential, "inbox-receipt", changed)
            .await
            .is_err()
    );
    let after_receipt = r
        .inbox_read(&credential, InboxQuery::default())
        .await
        .unwrap();
    assert_eq!(after_receipt["queue_revision"], inbox["queue_revision"]);
    assert!(
        after_receipt["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|i| i["attempt_state"] == "invalidated")
    );
    let receipt_detail = r.task_read(&f.actor, Some(id)).await.unwrap();
    assert!(
        receipt_detail["items"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|i| i["attempts"].as_array().unwrap())
            .any(|a| a["id"] == json!(aid) && a["inbox_received_at"].is_string())
    );
    // A rolled-back state change cannot leak a wake or change the page version.
    let mut rolled = f.pool.begin().await.unwrap();
    sqlx::query("UPDATE mobile_v9_attempts SET state='cancelled' WHERE id=$1")
        .bind(aid)
        .execute(&mut *rolled)
        .await
        .unwrap();
    rolled.rollback().await.unwrap();
    let stable = r
        .inbox_read(&credential, InboxQuery::default())
        .await
        .unwrap();
    assert_eq!(stable["queue_revision"], inbox["queue_revision"]);
    let mut held = f.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(78234610243)")
        .execute(&mut *held)
        .await
        .unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        r.inbox_read(&credential, InboxQuery::default()),
    )
    .await
    .expect("read must not wait for execution recovery")
    .unwrap();
    held.rollback().await.unwrap();

    let detail = r.task_read(&f.actor, Some(id)).await.unwrap();
    let status = &detail["items"][0]["attempts"][0]["execution_status"];
    assert_eq!(
        status["phase"], "blocked",
        "the retired offline attempt cannot execute; its target retains the remaining round budget"
    );
    assert_eq!(status["conditions"][0]["code"], "awaiting_round_deadline");
    assert_eq!(status["conditions"][0]["scope_type"], "device");
    assert_eq!(status["conditions"].as_array().unwrap().len(), 1);
    assert!(status["device_state_observed_at"].is_null());
    let reservations: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_quota_reservations")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert_eq!(
        reservations, 0,
        "reading live waiting status must never reserve quota"
    );
    assert!(task.get("cursor_position").is_none());
    assert_eq!(task["items"].as_array().unwrap().len(), 2);
    assert_eq!(
        task["items"][0]["attempts"][0]["plan"]["message"],
        "  测试\n🙂  "
    );
    assert_eq!(
        r.task_write(&f.actor, "confirm", TaskCommand::Confirm(confirm))
            .await
            .unwrap(),
        task
    );
    f.close().await;
}

async fn acknowledge_execution(
    f: &Fixture,
    c: &wekeeper_api::distribution::domain::device_control::Credential,
    id: Uuid,
) -> Value {
    use wekeeper_api::distribution::{
        domain::device_control::{Operation, Pulse},
        south::port::device_control::Store as _,
    };
    let (connection, epoch, runtime_epoch): (Uuid, i64, Uuid) = sqlx::query_as(
        "SELECT connection_id,epoch,runtime_epoch FROM device_control_sessions WHERE device_id=$1",
    )
    .bind(c.device_id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    let frame = wekeeper_api::distribution::south::adapter::postgres::device_control::Repository(
        f.pool.clone(),
    )
    .device(
        c,
        Operation::Pulse(Pulse {
            protocol_version: 2,
            connection_id: connection,
            epoch,
            runtime_epoch,
            execution_receipts: vec![id],
            execution_rejections: vec![],
            execution_slot_releases: vec![],
            heartbeat_id: Some(Uuid::new_v4()),
            heartbeat_sequence: 0,
            probe_id: None,
            receipts: vec![],
        }),
    )
    .await
    .unwrap();
    assert_eq!(frame.execution_receipts, vec![id]);
    sqlx::query_scalar("SELECT to_jsonb(g)-'envelope' FROM mobile_execution_grants g WHERE id=$1")
        .bind(id)
        .fetch_one(&f.pool)
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn direct_delivery_signs_before_transport_and_reconnect_reuses_one_capability() {
    let f = Fixture::new().await;
    let (c, runtime) = pool_ready(&f, f.device).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let attempt = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &c, runtime, attempt).await;
    assert_eq!(grant["max_calls"], 1);
    assert_eq!(grant["plan"]["execution"]["contract"], "device_owned/2");
    assert!(grant["plan"].get("flow").is_none());
    let connection = Uuid::new_v4();
    sqlx::query(
        "UPDATE device_control_sessions SET connection_id=$2,epoch=epoch+1 WHERE device_id=$1",
    )
    .bind(f.device)
    .bind(connection)
    .execute(&f.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE mobile_execution_delivery_outbox SET next_send_at=clock_timestamp()")
        .execute(&f.pool)
        .await
        .unwrap();
    let second = f
        .repo()
        .pending_deliveries(&c, connection, 2)
        .await
        .unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].delivery.execution.as_ref().unwrap(), &grant);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM mobile_execution_grants WHERE attempt_id=$1"
        )
        .bind(attempt)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        1
    );
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(x) FROM mobile_delivery_exchanges x ORDER BY created_at,id",
    )
    .fetch_all(&f.pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1]["replay_of"], rows[0]["id"]);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn direct_timeouts_and_late_receipt_preserve_original_attempt_facts() {
    let f = Fixture::new().await;
    let b = pool_phone(&f, "B").await;
    let (c, e) = pool_ready(&f, f.device).await;
    let (cb, eb) = pool_ready(&f, b).await;
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let detail = pool_detail(&f, &task).await;
    let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&f, &c, e, aid).await;
    let id: Uuid = serde_json::from_value(grant["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1").bind(id).execute(&f.pool).await.unwrap();
    // Advance both frozen business interval and quota cooldown while forcing
    // the receipt deadline; an outstanding reservation still counts daily.
    pool_business_due(&f).await;
    sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '31 seconds'")
        .execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let old: Value = sqlx::query_scalar(
        "SELECT to_jsonb(g)-'envelope' FROM mobile_execution_grants g WHERE id=$1",
    )
    .bind(id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(old["superseded_reason"], "receipt_timeout");
    let detail = pool_detail(&f, &task).await;
    let aid2 = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let next = pool_delivery(&f, &cb, eb, aid2).await;
    let next_id: Uuid = serde_json::from_value(next["id"].clone()).unwrap();
    let accepted = acknowledge_execution(&f, &cb, next_id).await;
    let accepted_at: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(accepted["accepted_at"].clone()).unwrap();
    let deadline: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(accepted["result_deadline_at"].clone()).unwrap();
    assert_eq!((deadline - accepted_at).num_milliseconds(), 600000);
    let duplicate = acknowledge_execution(&f, &cb, next_id).await;
    assert_eq!(
        accepted["result_deadline_at"],
        duplicate["result_deadline_at"]
    );
    let late = acknowledge_execution(&f, &c, id).await;
    assert_eq!(late["state"], "superseded");
    assert_eq!(late["result_deadline_at"], old["result_deadline_at"]);
    sqlx::query("UPDATE mobile_execution_grants SET result_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1").bind(next_id).execute(&f.pool).await.unwrap();
    pool_tick(&f).await;
    let reasons:Vec<String>=sqlx::query_scalar("SELECT superseded_reason FROM mobile_execution_grants WHERE id=ANY($1) ORDER BY assigned_at").bind(vec![id,next_id]).fetch_all(&f.pool).await.unwrap();
    assert_eq!(reasons, vec!["receipt_timeout", "result_timeout"]);
    let projection: Value = sqlx::query_scalar(
        "SELECT to_jsonb(v) FROM mobile_delivery_exchange_view v WHERE execution_id=$1 LIMIT 1",
    )
    .bind(id)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(projection["reception_state"], "receipt_timeout");
    assert!(projection["accepted_at"].is_string());
    f.repo()
        .complete_execution(completion(&grant, "not_called"))
        .await
        .unwrap();
    let detail = pool_detail(&f, &task).await;
    let attempts = detail["items"][0]["attempts"].as_array().unwrap();
    let first = attempts.iter().find(|a| a["id"] == json!(aid)).unwrap();
    let second = attempts.iter().find(|a| a["id"] == json!(aid2)).unwrap();
    assert_eq!(first["execution_id"], json!(id));
    assert_eq!(second["execution_id"], json!(next_id));
    assert!(first["result_received_at"].is_string());
    assert!(second["result_received_at"].is_null());
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn send_grants_and_first_receipts_share_the_ten_minute_policy() {
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    let attempt = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&fixture, &credential, epoch, attempt).await;
    assert_eq!(grant["local_budget_ms"], 600000);
    assert_eq!(grant["max_calls"], 1);
    let signed_at: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["server_time"].clone()).unwrap();
    let execute_before: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["execute_before"].clone()).unwrap();
    assert_eq!((execute_before - signed_at).num_milliseconds(), 600000);
    let id: Uuid = serde_json::from_value(grant["id"].clone()).unwrap();
    let durations: (f64, f64) = sqlx::query_as("SELECT extract(epoch FROM result_deadline_at-assigned_at)::float8,extract(epoch FROM receipt_deadline_at-assigned_at)::float8 FROM mobile_execution_grants WHERE id=$1")
        .bind(id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(durations, (600.0, 60.0));
    let accepted = acknowledge_execution(&fixture, &credential, id).await;
    let duplicate = acknowledge_execution(&fixture, &credential, id).await;
    assert_eq!(accepted["accepted_at"], duplicate["accepted_at"]);
    assert_eq!(
        accepted["result_deadline_at"],
        duplicate["result_deadline_at"]
    );
    let durations: f64 = sqlx::query_scalar("SELECT extract(epoch FROM result_deadline_at-accepted_at)::float8 FROM mobile_execution_grants WHERE id=$1")
        .bind(id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(durations, 600.0);
    let detail = pool_detail(&fixture, &task).await;
    let observed = pool_current(&detail["items"][0]);
    assert_eq!(observed["execute_before"], json!(execute_before));
    let observed_deadline: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(observed["result_deadline_at"].clone()).unwrap();
    let accepted_deadline: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(accepted["result_deadline_at"].clone()).unwrap();
    assert_eq!(observed_deadline, accepted_deadline);
    assert!(!observed["execution_assigned_at"].is_null());
    let exchanges = fixture
        .repo()
        .records_read(
            &fixture.actor,
            "exchanges",
            None,
            serde_json::from_value(json!({"execution_id":id})).unwrap(),
        )
        .await
        .unwrap();
    let exchange_execute_before: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(exchanges["items"][0]["execute_before"].clone()).unwrap();
    assert_eq!(exchange_execute_before, execute_before);
    assert_eq!(
        exchanges["items"][0]["result_deadline_at"],
        accepted["result_deadline_at"]
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn five_minute_round_never_preempts_an_accepted_ten_minute_execution() {
    let fixture = Fixture::new().await;
    let next_device = pool_phone(&fixture, "next").await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    pool_ready(&fixture, next_device).await;
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    let attempt: Uuid =
        serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&fixture, &credential, epoch, attempt).await;
    let id: Uuid = serde_json::from_value(grant["id"].clone()).unwrap();
    acknowledge_execution(&fixture, &credential, id).await;
    for elapsed in [300, 599] {
        sqlx::query("WITH clock AS MATERIALIZED (SELECT clock_timestamp()-make_interval(secs=>$2::int) AS accepted) UPDATE mobile_execution_grants SET accepted_at=clock.accepted,result_deadline_at=clock.accepted+interval '600 seconds' FROM clock WHERE id=$1")
            .bind(id).bind(elapsed).execute(&fixture.pool).await.unwrap();
        pool_expire_round(&fixture).await;
        let detail = pool_detail(&fixture, &task).await;
        assert_eq!(pool_current(&detail["items"][0])["id"], json!(attempt));
        assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        assert_eq!(detail["items"][0]["dispatch"]["reason"], "awaiting_result");
    }
    sqlx::query(
        "UPDATE mobile_execution_grants SET result_deadline_at=clock_timestamp() WHERE id=$1",
    )
    .bind(id)
    .execute(&fixture.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '31 seconds'")
        .execute(&fixture.pool).await.unwrap();
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    assert_ne!(pool_current(&detail["items"][0])["id"], json!(attempt));
    assert_eq!(
        pool_current(&detail["items"][0])["plan"]["device_id"],
        json!(next_device)
    );
    let reason: String =
        sqlx::query_scalar("SELECT superseded_reason FROM mobile_execution_grants WHERE id=$1")
            .bind(id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(reason, "result_timeout");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn send_credential_protection_does_not_extend_inspection_timing() {
    use wekeeper_api::distribution::domain::shared_mobile::execution::InspectionRequest;
    let fixture = Fixture::new().await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    sqlx::query("UPDATE device_credentials SET expires_at=clock_timestamp()+interval '400 seconds' WHERE device_id=$1")
        .bind(fixture.device).execute(&fixture.pool).await.unwrap();
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    pool_tick(&fixture).await;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM mobile_execution_grants WHERE kind='send'")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(count, 0);
    let binding: Uuid = sqlx::query_scalar(
        "SELECT id FROM mobile_device_target_bindings WHERE device_id=$1 AND target_id=$2",
    )
    .bind(fixture.device)
    .bind(fixture.targets[0])
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    let result = fixture
        .repo()
        .inspection_execution(
            &credential,
            "inspection-timing",
            InspectionRequest {
                runtime_epoch: epoch,
                inspection_id: binding,
            },
        )
        .await
        .unwrap();
    let grant = &result["execution"];
    assert_eq!(grant["kind"], "inspection");
    assert_eq!(grant["max_calls"], 0);
    assert_eq!(grant["local_budget_ms"], 210000);
    let start: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["server_time"].clone()).unwrap();
    let end: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["execute_before"].clone()).unwrap();
    assert_eq!((end - start).num_seconds(), 210);
    let id: Uuid = serde_json::from_value(grant["id"].clone()).unwrap();
    acknowledge_execution(&fixture, &credential, id).await;
    let seconds: f64 = sqlx::query_scalar("SELECT extract(epoch FROM result_deadline_at-accepted_at)::float8 FROM mobile_execution_grants WHERE id=$1")
        .bind(id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(seconds, 300.0);
    assert_eq!(pool_detail(&fixture, &task).await["id"], task["id"]);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn short_business_expiry_preserves_the_send_result_wait() {
    let fixture = Fixture::new().await;
    let task = pool_confirm(&fixture, vec![fixture.targets[0]]).await;
    let task_id: Uuid = serde_json::from_value(task["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_tasks SET confirmed_until=clock_timestamp()+interval '120 seconds' WHERE id=$1")
        .bind(task_id).execute(&fixture.pool).await.unwrap();
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    pool_expire_round(&fixture).await;
    pool_tick(&fixture).await;
    let detail = pool_detail(&fixture, &task).await;
    let attempt = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
    let grant = pool_delivery(&fixture, &credential, epoch, attempt).await;
    let start: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["server_time"].clone()).unwrap();
    let end: chrono::DateTime<chrono::Utc> =
        serde_json::from_value(grant["timing"]["execute_before"].clone()).unwrap();
    assert!((end - start).num_seconds() <= 120);
    assert!(end > start);
    let id: Uuid = serde_json::from_value(grant["id"].clone()).unwrap();
    acknowledge_execution(&fixture, &credential, id).await;
    let seconds: f64 = sqlx::query_scalar("SELECT extract(epoch FROM result_deadline_at-accepted_at)::float8 FROM mobile_execution_grants WHERE id=$1")
        .bind(id).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(seconds, 600.0);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn result_before_receipt_fences_redelivery_without_a_false_receipt_timeout() {
    for outcome in ["observed_sent", "not_called", "failed"] {
        let f = Fixture::new().await;
        let (c, e) = pool_ready(&f, f.device).await;
        let task = pool_confirm(&f, vec![f.targets[0]]).await;
        pool_tick(&f).await;
        let detail = pool_detail(&f, &task).await;
        let aid = serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
        let grant = pool_delivery(&f, &c, e, aid).await;
        let mut result = completion(&grant, outcome);
        if outcome != "observed_sent" {
            result.reason = "wecom_not_logged_in".into();
        }
        let receipt = f.repo().complete_execution(result.clone()).await.unwrap();
        assert_eq!(receipt, f.repo().complete_execution(result).await.unwrap());
        sqlx::query("UPDATE mobile_execution_delivery_outbox SET next_send_at=clock_timestamp()")
            .execute(&f.pool)
            .await
            .unwrap();
        let (connection, epoch): (Uuid, i64) = sqlx::query_as(
            "SELECT connection_id,epoch FROM device_control_sessions WHERE device_id=$1",
        )
        .bind(c.device_id)
        .fetch_one(&f.pool)
        .await
        .unwrap();
        assert!(
            f.repo()
                .pending_deliveries(&c, connection, epoch)
                .await
                .unwrap()
                .is_empty()
        );
        pool_tick(&f).await;
        let value: Value = sqlx::query_scalar(
            "SELECT to_jsonb(g)-'envelope' FROM mobile_execution_grants g WHERE attempt_id=$1",
        )
        .bind(aid)
        .fetch_one(&f.pool)
        .await
        .unwrap();
        assert!(value["accepted_at"].is_null());
        assert_ne!(value["superseded_reason"], "receipt_timeout");
        let detail = pool_detail(&f, &task).await;
        let attempt = detail["items"][0]["attempts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == json!(aid))
            .unwrap();
        assert_eq!(attempt["execution_id"], grant["execution_id"]);
        assert!(attempt["execution_accepted_at"].is_null());
        assert_eq!(
            serde_json::from_value::<chrono::DateTime<chrono::Utc>>(
                attempt["result_received_at"].clone()
            )
            .unwrap(),
            serde_json::from_value::<chrono::DateTime<chrono::Utc>>(
                value["result_received_at"].clone()
            )
            .unwrap()
        );
        assert!(attempt.get("device_received_at").is_none());
        f.close().await;
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn real_websocket_directly_delivers_signed_execution_and_old_routes_are_absent() {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
    let f = Fixture::new().await;
    let (c, runtime) = pool_ready(&f, f.device).await;
    let token = format!("wk_device_{}", Uuid::new_v4());
    sqlx::query("INSERT INTO device_credentials(token_hash,device_id,generation,expires_at) VALUES($1,$2,1,clock_timestamp()+interval '1 hour')").bind(wekeeper_api::business::hash(&token)).bind(c.device_id).execute(&f.pool).await.unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app =
        wekeeper_api::http::app_router(wekeeper_api::bootstrap::build_application(f.pool.clone()));
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let mut request = format!("ws://{address}/api/v1/device-control/channel")
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("Authorization", format!("Bearer {token}").parse().unwrap());
    let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let frame: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(
        frame["control_capabilities"],
        json!(["execution_busy_feedback_v1"])
    );
    let mut pulse = json!({"connection_id":frame["connection_id"],"epoch":frame["epoch"],"runtime_epoch":runtime,"execution_receipts":[],"heartbeat_id":Uuid::new_v4(),"heartbeat_sequence":1,"probe_id":null,"protocol_version":2,"receipts":[]});
    socket
        .send(Message::Text(pulse.to_string().into()))
        .await
        .unwrap();
    socket.next().await.unwrap().unwrap();
    let task = pool_confirm(&f, vec![f.targets[0]]).await;
    pool_tick(&f).await;
    let delivered = tokio::time::timeout(std::time::Duration::from_secs(12), async {
        loop {
            let v: Value =
                serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap())
                    .unwrap();
            if !v["executions"].as_array().unwrap().is_empty() {
                break v;
            }
        }
    })
    .await
    .unwrap();
    let envelope = &delivered["executions"][0];
    assert_eq!(envelope["schema"], "mobile_execution_delivery/1");
    assert_eq!(envelope["delivery"]["execution"]["task_id"], task["id"]);
    assert!(envelope["delivery"]["execution"]["signature"].is_string());
    pulse["heartbeat_id"] = json!(Uuid::new_v4());
    pulse["heartbeat_sequence"] = json!(2);
    pulse["execution_receipts"] = json!([envelope["delivery_id"]]);
    socket
        .send(Message::Text(pulse.to_string().into()))
        .await
        .unwrap();
    let reply: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(reply["execution_receipts"], pulse["execution_receipts"]);
    let blocker: Uuid = serde_json::from_value(envelope["delivery_id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_execution_grants SET execute_before=clock_timestamp()-interval '1 second' WHERE id=$1")
        .bind(blocker).execute(&f.pool).await.unwrap();
    pool_capacity_due(&f).await;
    pool_tick(&f).await;
    let next_task = pool_confirm_keyed(&f, vec![f.targets[1]], "following").await;
    let next = tokio::time::timeout(std::time::Duration::from_secs(12), async {
        loop {
            let value: Value =
                serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap())
                    .unwrap();
            if !value["executions"].as_array().unwrap().is_empty() {
                break value;
            }
        }
    })
    .await
    .unwrap();
    let delivery = &next["executions"][0];
    assert_eq!(
        delivery["delivery"]["execution"]["task_id"],
        next_task["id"]
    );
    pulse["heartbeat_id"] = json!(Uuid::new_v4());
    pulse["heartbeat_sequence"] = json!(0);
    pulse["execution_receipts"] = json!([]);
    pulse["execution_rejections"] = json!([{
        "execution_id": delivery["delivery_id"], "transmission_id": delivery["transmission_id"],
        "blocking_execution_id": blocker, "reason": "device_busy",
    }]);
    socket
        .send(Message::Text(pulse.to_string().into()))
        .await
        .unwrap();
    let ack = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let value: Value =
                serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap())
                    .unwrap();
            if value.get("execution_rejection_acks").is_some() {
                break value;
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(
        ack["execution_rejection_acks"],
        json!([{
            "execution_id": delivery["delivery_id"], "status": "capacity_requeued",
        }])
    );
    assert_eq!(ack["execution_receipts"], json!([]));
    assert_eq!(
        pool_detail(&f, &next_task).await["items"][0]["dispatch"]["reason"],
        "device_capacity_wait"
    );
    for route in ["task-deliveries", "execution-grants", "execution-receipts"] {
        let response = reqwest::Client::new()
            .post(format!("http://{address}/api/v10/device-execution/{route}"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 404);
    }
    socket.close(None).await.unwrap();
    server.abort();
    let _ = server.await;
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn busy_feedback_fences_the_old_delivery_and_reuses_singleton_capacity() {
    use wekeeper_api::distribution::domain::device_control::{
        ExecutionRejection, ExecutionRejectionReason, ExecutionRejectionStatus,
        ExecutionSlotRelease, ExecutionSlotReleaseStatus, Operation, Pulse,
    };
    for exit in [
        "released",
        "expired",
        "release_first",
        "receipt_first",
        "result_first",
        "blocker_result_first",
        "blocker_result_after_busy",
        "contradictory_result",
        "contradictory_receipt",
        "timeout_first",
        "other_phone",
    ] {
        let fixture = Fixture::new().await;
        let (credential, runtime_epoch) = pool_ready(&fixture, fixture.device).await;
        let other_phone = if exit == "other_phone" {
            Some(pool_phone(&fixture, "Second phone").await)
        } else {
            None
        };
        let blocker_task = pool_confirm_keyed(&fixture, vec![fixture.targets[0]], "blocker").await;
        let blocker = pool_task_delivery(&fixture, &blocker_task, &credential, runtime_epoch).await;
        let blocker_id: Uuid = serde_json::from_value(blocker["id"].clone()).unwrap();
        let blocker_attempt: Uuid = serde_json::from_value(blocker["attempt_id"].clone()).unwrap();
        sqlx::query("UPDATE mobile_execution_grants SET execute_before=clock_timestamp()-interval '1 second' WHERE id=$1")
            .bind(blocker_id).execute(&fixture.pool).await.unwrap();
        sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '2 minutes' WHERE attempt_id=$1")
            .bind(blocker_attempt).execute(&fixture.pool).await.unwrap();
        pool_tick(&fixture).await;
        sqlx::query("UPDATE mobile_device_target_bindings SET max_calls=1 WHERE target_id=$1")
            .bind(fixture.targets[1])
            .execute(&fixture.pool)
            .await
            .unwrap();
        let task = pool_confirm_with_interval(
            &fixture,
            vec![fixture.targets[1]],
            "contender",
            fixture.device,
            30,
        )
        .await;
        let (connection_id, epoch): (Uuid, i64) = sqlx::query_as(
            "SELECT connection_id,epoch FROM device_control_sessions WHERE device_id=$1",
        )
        .bind(fixture.device)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
        let delivery = fixture
            .repo()
            .pending_deliveries(&credential, connection_id, epoch)
            .await
            .unwrap()
            .pop()
            .unwrap();
        fixture
            .repo()
            .delivery_written(delivery.transmission_id, true)
            .await
            .unwrap();
        let original = delivery.delivery.execution.unwrap();
        let execution_id = delivery.delivery_id;
        let attempt_id: Uuid = serde_json::from_value(original["attempt_id"].clone()).unwrap();
        let task_id: Uuid = serde_json::from_value(task["id"].clone()).unwrap();
        let interval = || async {
            sqlx::query_scalar::<_, bool>("SELECT task.next_eligible_at=g.task_interval_until AND g.task_interval_until>clock_timestamp() FROM mobile_v9_tasks task CROSS JOIN mobile_execution_grants g WHERE task.id=$1 AND g.id=$2")
                .bind(task_id).bind(execution_id).fetch_one(&fixture.pool).await.unwrap()
        };
        assert!(interval().await);
        if exit == "released" {
            sqlx::query("UPDATE mobile_execution_grants SET assigned_at=clock_timestamp()-interval '30 seconds' WHERE id=$1")
                .bind(execution_id).execute(&fixture.pool).await.unwrap();
            sqlx::query("UPDATE mobile_v9_dispatch_state ds SET round_chargeable_ms=12345,round_charge_started_at=g.assigned_at FROM mobile_v9_attempts a JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE ds.item_id=a.item_id AND g.id=$1")
                .bind(execution_id).execute(&fixture.pool).await.unwrap();
        }
        let control =
            wekeeper_api::bootstrap::build_application(fixture.pool.clone()).device_control();
        let rejection = ExecutionRejection {
            execution_id,
            transmission_id: delivery.transmission_id,
            reason: ExecutionRejectionReason::DeviceBusy,
            blocking_execution_id: blocker_id,
        };
        let release = ExecutionSlotRelease {
            blocking_execution_id: blocker_id,
        };
        let mut pulse = Pulse {
            protocol_version: 2,
            connection_id,
            epoch,
            runtime_epoch,
            execution_receipts: vec![],
            execution_rejections: vec![rejection],
            execution_slot_releases: vec![],
            heartbeat_id: Some(Uuid::new_v4()),
            heartbeat_sequence: 0,
            probe_id: None,
            receipts: vec![],
        };

        let mut unrelated = pulse.clone();
        unrelated.execution_rejections[0].transmission_id = Uuid::new_v4();
        let invalid = control
            .device(&credential, Operation::Pulse(unrelated))
            .await
            .unwrap();
        assert_eq!(
            invalid.execution_rejection_acks[0].status,
            ExecutionRejectionStatus::Conflict
        );

        if exit == "receipt_first" {
            acknowledge_execution(&fixture, &credential, execution_id).await;
        } else if exit == "result_first" {
            fixture
                .repo()
                .complete_execution(completion(&original, "observed_sent"))
                .await
                .unwrap();
        } else if exit == "timeout_first" {
            sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1")
                .bind(execution_id).execute(&fixture.pool).await.unwrap();
            pool_tick(&fixture).await;
        } else if exit == "release_first" {
            pulse.execution_slot_releases.push(release);
        }
        let record_blocker_result = || async {
            fixture
                .repo()
                .complete_execution(completion(&blocker, "observed_sent"))
                .await
                .unwrap();
        };
        if exit == "blocker_result_first" {
            record_blocker_result().await;
        }
        let ack = control
            .device(&credential, Operation::Pulse(pulse.clone()))
            .await
            .unwrap();
        let expected = match exit {
            "receipt_first" | "result_first" => ExecutionRejectionStatus::Conflict,
            "timeout_first" => ExecutionRejectionStatus::LateIgnored,
            _ => ExecutionRejectionStatus::CapacityRequeued,
        };
        assert_eq!(ack.execution_rejection_acks[0].status, expected);
        if expected != ExecutionRejectionStatus::CapacityRequeued {
            assert!(interval().await);
            let reason: Option<String> = sqlx::query_scalar(
                "SELECT superseded_reason FROM mobile_execution_grants WHERE id=$1",
            )
            .bind(execution_id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
            assert_eq!(
                reason.as_deref(),
                if exit == "timeout_first" {
                    Some("receipt_timeout")
                } else {
                    None
                }
            );
            fixture.close().await;
            continue;
        }
        assert!(ack.execution_receipts.is_empty());
        if exit == "blocker_result_after_busy" {
            record_blocker_result().await;
        }
        let waiting_queue = || async {
            fixture
                .repo()
                .device_queue(
                    &fixture.actor,
                    DeviceQueueQuery {
                        device_id: Some(fixture.device),
                        all_waiting: Some(true),
                        ..Default::default()
                    },
                )
                .await
                .unwrap()
        };
        let before_recheck = waiting_queue().await;
        if exit == "release_first" {
            assert_eq!(before_recheck["devices"][0]["occupancy"], Value::Null);
            assert_eq!(
                before_recheck["waiting"][0]["capacity_recheck_pending"],
                true
            );
        } else {
            assert_eq!(
                before_recheck["devices"][0]["occupancy"]["execution_id"],
                json!(blocker_id)
            );
            assert_eq!(
                before_recheck["devices"][0]["occupancy"]["reported_busy"],
                true
            );
            assert_eq!(
                before_recheck["waiting"][0]["capacity_recheck_pending"],
                false
            );
        }
        let row = &before_recheck["waiting"][0];
        assert_eq!(row, &before_recheck["devices"][0]["waiting"][0]);
        let timestamp = |key: &str| {
            row[key]
                .as_str()
                .unwrap()
                .parse::<chrono::DateTime<chrono::Utc>>()
                .unwrap()
        };
        assert!(
            timestamp("evaluated_at") < timestamp("state_updated_at"),
            "{exit}"
        );
        assert!(sqlx::query_scalar::<_, bool>("SELECT task.next_eligible_at=task.initial_eligible_at AND task.next_eligible_at<=clock_timestamp() AND g.task_interval_until>clock_timestamp() FROM mobile_v9_tasks task CROSS JOIN mobile_execution_grants g WHERE task.id=$1 AND g.id=$2")
            .bind(task_id).bind(execution_id).fetch_one(&fixture.pool).await.unwrap());
        if matches!(exit, "contradictory_result" | "contradictory_receipt") {
            if exit == "contradictory_receipt" {
                pulse.execution_rejections.clear();
                pulse.execution_receipts.push(execution_id);
                let response = control
                    .device(&credential, Operation::Pulse(pulse))
                    .await
                    .unwrap();
                assert!(response.execution_receipts.is_empty());
            } else {
                assert!(
                    fixture
                        .repo()
                        .complete_execution(completion(&original, "observed_sent"))
                        .await
                        .is_err()
                );
            }
            assert!(interval().await);
            assert!(sqlx::query_scalar::<_, bool>("SELECT bool_and(state='risk_held') FROM mobile_v9_quota_reservations WHERE attempt_id=$1")
                .bind(attempt_id).fetch_one(&fixture.pool).await.unwrap());
            fixture.close().await;
            continue;
        }
        if exit == "released" {
            let chargeable: i64 = sqlx::query_scalar("SELECT ds.round_chargeable_ms FROM mobile_v9_dispatch_state ds JOIN mobile_v9_attempts a ON a.item_id=ds.item_id WHERE a.id=$1")
                .bind(attempt_id).fetch_one(&fixture.pool).await.unwrap();
            assert_eq!(chargeable, 12345);
        }
        fixture
            .repo()
            .delivery_written(delivery.transmission_id, false)
            .await
            .unwrap();
        let old_closed: bool = sqlx::query_scalar("SELECT g.accepted_at IS NULL AND g.session_closed AND g.result_id IS NULL AND g.superseded_reason='device_busy' AND o.finished_at IS NOT NULL FROM mobile_execution_grants g JOIN mobile_execution_delivery_outbox o ON o.execution_id=g.id WHERE g.id=$1")
            .bind(execution_id).fetch_one(&fixture.pool).await.unwrap();
        assert!(old_closed);
        assert!(sqlx::query_scalar::<_, bool>("SELECT bool_and(state='released') FROM mobile_v9_quota_reservations WHERE attempt_id=$1")
            .bind(attempt_id).fetch_one(&fixture.pool).await.unwrap());
        assert!(
            fixture
                .repo()
                .pending_deliveries(&credential, connection_id, epoch)
                .await
                .unwrap()
                .is_empty()
        );

        let replacement_connection = control
            .device(
                &credential,
                Operation::Open {
                    transport: "wss".into(),
                },
            )
            .await
            .unwrap();
        assert!(
            control
                .device(&credential, Operation::Pulse(pulse.clone()))
                .await
                .is_err()
        );
        pulse.connection_id = replacement_connection.connection_id;
        pulse.epoch = replacement_connection.epoch;
        pulse.execution_slot_releases.clear();
        let replay = control
            .device(&credential, Operation::Pulse(pulse.clone()))
            .await
            .unwrap();
        assert_eq!(replay.execution_rejection_acks[0].status, expected);
        sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1")
            .bind(execution_id).execute(&fixture.pool).await.unwrap();
        let replacement = if let Some(device) = other_phone {
            Some(pool_ready(&fixture, device).await)
        } else {
            None
        };
        if !matches!(exit, "release_first" | "other_phone") {
            pool_tick(&fixture).await;
            let detail = pool_detail(&fixture, &task).await;
            assert_eq!(
                detail["items"][0]["dispatch"]["reason"],
                "device_capacity_wait"
            );
            assert_eq!(detail["items"][0]["dispatch"]["completed_rounds"], 0);
        }
        match exit {
            "released" | "blocker_result_first" | "blocker_result_after_busy" => {
                pulse.execution_rejections.clear();
                pulse.execution_slot_releases.push(release);
                let ack = control
                    .device(&credential, Operation::Pulse(pulse))
                    .await
                    .unwrap();
                assert_eq!(
                    ack.execution_slot_release_acks[0].status,
                    ExecutionSlotReleaseStatus::Released
                );
                let queue = waiting_queue().await;
                assert_eq!(queue["devices"][0]["occupancy"], Value::Null);
                assert_eq!(queue["waiting"][0]["capacity_recheck_pending"], true);
                fixture.repo().reconcile_dispatch().await.unwrap();
                assert_eq!(
                    pool_detail(&fixture, &task).await["items"][0]["dispatch"]["reason"],
                    "awaiting_receipt",
                    "{exit}: handback must schedule the next pass without editing retry times"
                );
            }
            "expired" => {
                sqlx::query("UPDATE mobile_execution_slot_feedback SET blocked_until=clock_timestamp()-interval '1 second' WHERE execution_id=$1")
                    .bind(blocker_id).execute(&fixture.pool).await.unwrap();
            }
            _ => {}
        }
        pool_tick(&fixture).await;
        let current = pool_detail(&fixture, &task).await;
        assert_eq!(
            current["items"][0]["dispatch"]["reason"],
            "awaiting_receipt"
        );
        let next_attempt: Uuid =
            serde_json::from_value(pool_current(&current["items"][0])["id"].clone()).unwrap();
        assert_ne!(next_attempt, attempt_id);
        let (next_credential, next_runtime) = replacement
            .as_ref()
            .map_or((&credential, runtime_epoch), |(credential, runtime)| {
                (credential, *runtime)
            });
        let next = pool_delivery(&fixture, next_credential, next_runtime, next_attempt).await;
        assert_ne!(next["id"], json!(execution_id));
        assert_eq!(next["device_id"], json!(next_credential.device_id));
        assert!(sqlx::query_scalar::<_, bool>("SELECT next_grant.assigned_at<old_grant.task_interval_until FROM mobile_execution_grants next_grant CROSS JOIN mobile_execution_grants old_grant WHERE next_grant.attempt_id=$1 AND old_grant.id=$2")
            .bind(next_attempt).bind(execution_id).fetch_one(&fixture.pool).await.unwrap());
        let blocker_untouched: bool = sqlx::query_scalar("SELECT accepted_at IS NOT NULL AND (result_id IS NOT NULL)=$2 AND superseded_reason IS NULL FROM mobile_execution_grants WHERE id=$1")
            .bind(blocker_id).bind(matches!(exit,"blocker_result_first" | "blocker_result_after_busy")).fetch_one(&fixture.pool).await.unwrap();
        assert!(blocker_untouched);
        if exit == "expired" {
            assert!(sqlx::query_scalar::<_, bool>("SELECT expired_at IS NOT NULL AND blocked_until IS NULL AND released_at IS NULL FROM mobile_execution_slot_feedback WHERE execution_id=$1")
                .bind(blocker_id).fetch_one(&fixture.pool).await.unwrap());
        }
        let failures: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_dispatch_events WHERE attempt_id=$1 AND kind IN ('assignment_failed','candidate_execution_finished','round_exhausted','delivery_failed')")
            .bind(attempt_id).fetch_one(&fixture.pool).await.unwrap();
        assert_eq!(failures, 0);
        assert!(
            fixture
                .repo()
                .complete_execution(completion(&original, "observed_sent"))
                .await
                .is_err()
        );
        let contradictory_result: bool = sqlx::query_scalar("SELECT contradictory_result_at IS NOT NULL FROM mobile_execution_rejections WHERE execution_id=$1")
            .bind(execution_id).fetch_one(&fixture.pool).await.unwrap();
        assert!(contradictory_result);
        assert!(sqlx::query_scalar::<_, bool>("SELECT task.next_eligible_at=g.task_interval_until FROM mobile_v9_tasks task CROSS JOIN mobile_execution_grants g WHERE task.id=$1 AND g.attempt_id=$2")
            .bind(task_id).bind(next_attempt).fetch_one(&fixture.pool).await.unwrap());
        fixture.close().await;
    }
}

async fn save_policy(
    r: &Repository,
    actor: &Actor,
    key: &str,
    p: PolicyInput,
) -> wekeeper_api::business::Result<Value> {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::{
        BusinessSchemeInput, SchemeMutation,
    };
    let input = BusinessSchemeInput {
        expected_revision: p.expected_revision,
        enabled: p.mode == "enabled",
        confirmed: true,
        timezone: p.timezone,
        allowed_windows: p.allowed_windows,
        limits: p.limits,
        reason: p.reason,
    };
    let mutation = SchemeMutation {
        expected_revision: input.expected_revision,
        reason: input.reason.clone(),
        confirmed: true,
    };
    r.scheme_write(actor, key, None, Some(input), mutation)
        .await
}

async fn scheme_unit(f: &Fixture) -> Uuid {
    let unit = Uuid::new_v4();
    let platform = Uuid::new_v4();
    sqlx::query("INSERT INTO source_callers(source_id) VALUES($1)")
        .bind(platform)
        .execute(&f.pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO business_units(id,platform_id,name,created_by,updated_by) VALUES($1,$2,'单位',$3,$3)").bind(unit).bind(platform).bind(f.actor.id).execute(&f.pool).await.unwrap();
    unit
}
fn scheme_input(
    enabled: bool,
    revision: i64,
) -> wekeeper_api::distribution::domain::shared_mobile::business_scheme::BusinessSchemeInput {
    let mut v:wekeeper_api::distribution::domain::shared_mobile::business_scheme::BusinessSchemeInput=serde_json::from_str(include_str!("../../api-contract/fixtures/mobile-business-scheme.json")).unwrap();
    v.enabled = enabled;
    v.expected_revision = revision;
    v.allowed_windows = serde_json::from_value(
        json!([{"weekdays":[1,2,3,4,5,6,7],"start_minute":0,"end_minute":1440}]),
    )
    .unwrap();
    for l in [
        &mut v.limits.total,
        &mut v.limits.device,
        &mut v.limits.target,
    ] {
        l.interval_seconds = 1;
        l.max_calls = 1000;
        l.daily_max_calls = 1000;
    }
    v
}
async fn scheme_save(
    f: &Fixture,
    unit: Option<Uuid>,
    input: wekeeper_api::distribution::domain::shared_mobile::business_scheme::BusinessSchemeInput,
    key: &str,
) -> wekeeper_api::business::Result<Value> {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::SchemeMutation;
    let mutation = SchemeMutation {
        expected_revision: input.expected_revision,
        reason: input.reason.clone(),
        confirmed: input.confirmed,
    };
    f.repo()
        .scheme_write(&f.actor, key, unit, Some(input), mutation)
        .await
}
async fn unit_preview(f: &Fixture, unit: Option<Uuid>, device: Uuid, key: &str) -> Value {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::TaskPreviewInput;
    f.repo()
        .preview_task(
            &f.actor,
            key,
            TaskPreviewInput {
                client_kind: wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                business_unit_id: unit,
                draft_id: None,
                expected_revision: None,
                target_ids: vec![f.targets[0]],
                message: "单位消息".into(),
                between_targets_seconds: 1,
                selections: vec![Selection {
                    target_id: f.targets[0],
                    device_id: device,
                }],
            },
        )
        .await
        .unwrap()["preview"]
        .clone()
}
async fn confirm_preview(
    f: &Fixture,
    p: &Value,
    key: &str,
) -> wekeeper_api::business::Result<Value> {
    f.repo()
        .task_write(
            &f.actor,
            key,
            TaskCommand::Confirm(Confirmation {
                preview_id: serde_json::from_value(p["id"].clone()).unwrap(),
                preview_digest: p["digest"].as_str().unwrap().into(),
                confirmed: true,
            }),
        )
        .await
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn unit_schemes_resolve_defaults_independently_and_restore_with_audit() {
    use wekeeper_api::distribution::domain::shared_mobile::business_scheme::SchemeMutation;
    let f = Fixture::new().await;
    let a = scheme_unit(&f).await;
    let b = scheme_unit(&f).await;
    // Exercise the HTTP boundary: repository reads alone do not catch null JSON:API IDs.
    use axum::{
        body::{Body, to_bytes},
        http::Request,
    };
    use tower::ServiceExt;
    let token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO sessions(token_hash,account_id,csrf,expires_at,kind) VALUES($1,$2,'test',now()+interval '1 hour','browser')")
        .bind(wekeeper_api::business::hash(&token)).bind(f.actor.id).execute(&f.pool).await.unwrap();
    let app =
        wekeeper_api::http::app_router(wekeeper_api::bootstrap::build_application(f.pool.clone()));
    for (path, id) in [
        ("default".to_owned(), "builtin:default".to_owned()),
        (format!("units/{a}"), format!("builtin:{a}")),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/mobile-execution/business-schemes/{path}"))
                    .header("cookie", format!("wekeeper_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let document: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        assert_eq!(document["data"]["id"], id);
        assert_eq!(document["data"]["attributes"]["source"], "builtin");
    }
    assert_eq!(
        f.repo().scheme_read(&f.actor, Some(a)).await.unwrap()["source"],
        "builtin"
    );
    let default = scheme_save(&f, None, scheme_input(false, 0), "same-key")
        .await
        .unwrap();
    let own = scheme_save(&f, Some(a), scheme_input(true, 0), "same-key")
        .await
        .unwrap();
    assert_ne!(own["id"], default["id"]);
    assert_eq!(
        f.repo().scheme_read(&f.actor, Some(b)).await.unwrap()["mode"],
        "disabled"
    );
    let (left, right) = tokio::join!(
        scheme_save(&f, Some(a), scheme_input(true, 1), "left"),
        scheme_save(&f, Some(a), scheme_input(false, 1), "right")
    );
    assert_ne!(left.is_ok(), right.is_ok());
    let restored = f
        .repo()
        .scheme_write(
            &f.actor,
            "inherit",
            Some(a),
            None,
            SchemeMutation {
                expected_revision: 2,
                reason: "恢复默认".into(),
                confirmed: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(restored["source"], "default");
    assert_eq!(restored["scope_revision"], 3);
    assert_eq!(restored["id"], default["id"]);
    assert_eq!(
        f.repo().scheme_read(&f.actor, Some(b)).await.unwrap()["scope_revision"],
        0
    );
    assert!(
        f.repo()
            .scheme_read(&f.actor, Some(Uuid::new_v4()))
            .await
            .is_err()
    );
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action='mobile.business_scheme'",
    )
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(audits, 4);
    let obsolete:i64=sqlx::query_scalar("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('mobile_usages','mobile_usage_scopes','mobile_v9_scope_grants','mobile_execution_usage_budgets','mobile_v9_send_policy_versions')").fetch_one(&f.pool).await.unwrap();
    assert_eq!(obsolete, 0);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn unit_scheme_changes_invalidate_only_affected_previews_and_pause_without_spending_rounds() {
    let f = Fixture::new().await;
    let unit = scheme_unit(&f).await;
    scheme_save(&f, Some(unit), scheme_input(false, 0), "unit")
        .await
        .unwrap();
    let p = unit_preview(&f, Some(unit), f.device, "own-preview").await;
    scheme_save(&f, None, scheme_input(true, 0), "default")
        .await
        .unwrap();
    let t = confirm_preview(&f, &p, "confirm-paused").await.unwrap();
    assert_eq!(t["business_unit_id"], json!(unit));
    assert_eq!(t["scheme_snapshot"]["source"], "unit");
    for _ in 0..4 {
        pool_expire_round(&f).await;
        pool_tick(&f).await;
    }
    let t = pool_detail(&f, &t).await;
    assert_eq!(t["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(t["items"][0]["dispatch"]["reason"], "business_scheme_wait");
    let (c, epoch) = pool_ready(&f, f.device).await;
    scheme_save(&f, Some(unit), scheme_input(true, 1), "open")
        .await
        .unwrap();
    pool_tick(&f).await;
    let t = pool_detail(&f, &t).await;
    let aid = serde_json::from_value(pool_current(&t["items"][0])["id"].clone()).unwrap();
    let packet = pool_delivery(&f, &c, epoch, aid).await;
    assert_eq!(
        packet["plan"]["policy_id"],
        p["plan"]["scheme_snapshot"]["id"]
    );
    assert!(packet["plan"].get("business_unit_id").is_none());
    assert!(packet["plan"].get("scheme_snapshot").is_none());
    assert_eq!(packet["schema"], "durable_execution/1");
    assert_eq!(packet["protocol_version"], 10);
    let inherited = unit_preview(&f, None, f.device, "inherited").await;
    scheme_save(&f, None, scheme_input(false, 1), "new-default")
        .await
        .unwrap();
    assert!(matches!(
        confirm_preview(&f, &inherited, "stale").await,
        Err(wekeeper_api::business::Error::Policy(
            "business_scheme_changed"
        ))
    ));
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn inherited_unit_quotas_are_independent_and_version_changes_do_not_reset_usage() {
    let f = Fixture::new().await;
    let a = scheme_unit(&f).await;
    let b = scheme_unit(&f).await;
    let phone_b = pool_phone(&f, "Phone B").await;
    pool_ready(&f, f.device).await;
    pool_ready(&f, phone_b).await;
    let mut input = scheme_input(true, 0);
    input.limits.total.daily_max_calls = 1;
    scheme_save(&f, None, input, "default-quota").await.unwrap();
    let first = unit_preview(&f, Some(a), f.device, "a1").await;
    let ta = confirm_preview(&f, &first, "ca1").await.unwrap();
    assert_eq!(ta["items"][0]["dispatch"]["state"], "executing");
    let second = unit_preview(&f, Some(a), phone_b, "a2").await;
    let waiting = confirm_preview(&f, &second, "ca2").await.unwrap();
    assert_eq!(
        waiting["items"][0]["dispatch"]["reason"],
        "business_scheme_wait"
    );
    let third = unit_preview(&f, Some(b), phone_b, "b1").await;
    let tb = confirm_preview(&f, &third, "cb1").await.unwrap();
    assert_eq!(tb["items"][0]["dispatch"]["state"], "executing");
    let mut own = scheme_input(true, 0);
    own.limits.total.daily_max_calls = 1;
    scheme_save(&f, Some(a), own, "own").await.unwrap();
    pool_tick(&f).await;
    let waiting = pool_detail(&f, &waiting).await;
    assert_eq!(waiting["items"][0]["dispatch"]["completed_rounds"], 0);
    let keys:Vec<String>=sqlx::query_scalar("SELECT dimension_key FROM mobile_v9_quota_reservations WHERE dimension_key LIKE '%:total' ORDER BY dimension_key").fetch_all(&f.pool).await.unwrap();
    assert_eq!(keys.len(), 2);
    assert!(keys.contains(&format!("unit:{a}:total")));
    assert!(keys.contains(&format!("unit:{b}:total")));
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn resource_budget_is_shared_across_units_and_uncalled_results_release_it() {
    let f = Fixture::new().await;
    let a = scheme_unit(&f).await;
    let b = scheme_unit(&f).await;
    scheme_save(&f, None, scheme_input(true, 0), "default")
        .await
        .unwrap();
    let phone_b = pool_phone(&f, "Phone B").await;
    let (c, epoch) = pool_ready(&f, f.device).await;
    pool_ready(&f, phone_b).await;
    let root:Uuid=sqlx::query_scalar("UPDATE mobile_device_target_bindings SET max_calls=1 WHERE device_id=$1 AND target_id=$2 RETURNING budget_root").bind(f.device).bind(f.targets[0]).fetch_one(&f.pool).await.unwrap();
    let preview = unit_preview(&f, Some(a), f.device, "a").await;
    let first = confirm_preview(&f, &preview, "ca").await.unwrap();
    let aid = serde_json::from_value(pool_current(&first["items"][0])["id"].clone()).unwrap();
    let packet = pool_delivery(&f, &c, epoch, aid).await;
    // Re-enabling or editing a real binding never creates a fresh budget identity.
    sqlx::query("UPDATE mobile_device_target_bindings SET enabled=false WHERE device_id=$1 AND target_id=$2").bind(f.device).bind(f.targets[0]).execute(&f.pool).await.unwrap();
    sqlx::query("UPDATE mobile_device_target_bindings SET enabled=true,valid_until=clock_timestamp()+interval '1 day' WHERE device_id=$1 AND target_id=$2").bind(f.device).bind(f.targets[0]).execute(&f.pool).await.unwrap();
    let preview = unit_preview(&f, Some(b), f.device, "b").await;
    let second = confirm_preview(&f, &preview, "cb").await.unwrap();
    assert_eq!(
        pool_current(&second["items"][0])["plan"]["device_id"],
        json!(phone_b)
    );
    let consumed: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM mobile_execution_resource_charges WHERE budget_root=$1",
    )
    .bind(root)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(consumed, 1);
    f.repo()
        .complete_execution(completion(&packet, "not_called"))
        .await
        .unwrap();
    // A definitive uncalled result frees the cumulative allowance, even for another unit.
    let third_unit = scheme_unit(&f).await;
    let preview = unit_preview(&f, Some(third_unit), f.device, "b-again").await;
    let third = confirm_preview(&f, &preview, "cb-again").await.unwrap();
    assert_eq!(third["items"][0]["dispatch"]["state"], "executing");
    assert_eq!(
        pool_current(&third["items"][0])["plan"]["device_id"],
        json!(f.device)
    );
    let consumed:i64=sqlx::query_scalar("SELECT count(*) FROM mobile_execution_resource_charges c JOIN mobile_execution_grants g ON g.id=c.execution_id WHERE c.budget_root=$1 AND coalesce(g.result_body->>'outcome','pending') NOT IN ('not_called','failed')").bind(root).fetch_one(&f.pool).await.unwrap();
    assert_eq!(consumed, 1);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn definitively_unused_binding_budget_wakes_a_waiting_target_in_another_unit() {
    let fixture = Fixture::new().await;
    let first_unit = scheme_unit(&fixture).await;
    let waiting_unit = scheme_unit(&fixture).await;
    let (credential, epoch) = pool_ready(&fixture, fixture.device).await;
    sqlx::query(
        "UPDATE mobile_device_target_bindings SET max_calls=1 WHERE device_id=$1 AND target_id=$2",
    )
    .bind(fixture.device)
    .bind(fixture.targets[0])
    .execute(&fixture.pool)
    .await
    .unwrap();
    let preview = unit_preview(&fixture, Some(first_unit), fixture.device, "first-charge").await;
    let first = confirm_preview(&fixture, &preview, "charge").await.unwrap();
    let attempt = serde_json::from_value(pool_current(&first["items"][0])["id"].clone()).unwrap();
    let packet = pool_delivery(&fixture, &credential, epoch, attempt).await;
    let preview = unit_preview(
        &fixture,
        Some(waiting_unit),
        fixture.device,
        "wait-for-charge",
    )
    .await;
    let waiting = confirm_preview(&fixture, &preview, "wait").await.unwrap();
    assert_eq!(waiting["items"][0]["dispatch"]["reason"], "quota_wait");
    let item: Uuid = serde_json::from_value(waiting["items"][0]["id"].clone()).unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET next_retry_at=clock_timestamp()+interval '1 minute' WHERE item_id=$1")
        .bind(item).execute(&fixture.pool).await.unwrap();
    fixture
        .repo()
        .complete_execution(completion(&packet, "not_called"))
        .await
        .unwrap();
    fixture.repo().reconcile_dispatch().await.unwrap();
    let waiting = pool_detail(&fixture, &waiting).await;
    assert_eq!(
        waiting["items"][0]["dispatch"]["reason"],
        "awaiting_receipt"
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn singleton_phone_quota_wait_does_not_exhaust_dispatch_rounds() {
    let f = Fixture::new().await;
    let unit = scheme_unit(&f).await;
    let mut input = scheme_input(true, 0);
    input.limits.device.daily_max_calls = 1;
    scheme_save(&f, Some(unit), input, "device-limit")
        .await
        .unwrap();
    let (c, epoch) = pool_ready(&f, f.device).await;
    let p = unit_preview(&f, Some(unit), f.device, "first").await;
    let first = confirm_preview(&f, &p, "confirm-first").await.unwrap();
    let aid = serde_json::from_value(pool_current(&first["items"][0])["id"].clone()).unwrap();
    let packet = pool_delivery(&f, &c, epoch, aid).await;
    f.repo()
        .complete_execution(completion(&packet, "observed_sent"))
        .await
        .unwrap();
    sqlx::query("UPDATE mobile_v9_quota_reservations SET recorded_at=clock_timestamp()-interval '2 seconds'").execute(&f.pool).await.unwrap();
    // Only the device dimension is exhausted: total and target remain available.
    let p = unit_preview(&f, Some(unit), f.device, "second").await;
    let task = confirm_preview(&f, &p, "confirm-second").await.unwrap();
    for _ in 0..4 {
        pool_expire_round(&f).await;
        pool_tick(&f).await;
    }
    let task = pool_detail(&f, &task).await;
    assert_eq!(task["items"][0]["dispatch"]["completed_rounds"], 0);
    assert_eq!(task["items"][0]["dispatch"]["reason"], "quota_wait");
    let queue = f
        .repo()
        .device_queue(
            &f.actor,
            DeviceQueueQuery {
                all_waiting: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let detail = &queue["waiting"][0]["wait_detail"];
    assert_eq!(detail["reason"], "quota_daily_exhausted");
    assert_eq!(detail["scope"], "device");
    assert_eq!(detail["policy"], "frozen");
    assert!(detail["eligible_after"].is_string());
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn dual_client_same_phone_preserves_kind_and_rejects_mixed_targets() {
    use wekeeper_api::distribution::domain::shared_mobile::{
        MobileClient, business_scheme::TaskPreviewInput,
    };
    let f = Fixture::new().await;
    // Same display name, same physical device, separate application identities.
    sqlx::query("UPDATE mobile_targets SET client_kind='wechat' WHERE id=$1")
        .bind(f.targets[1])
        .execute(&f.pool)
        .await
        .unwrap();
    let request = |kind, targets| TaskPreviewInput {
        client_kind: kind,
        business_unit_id: None,
        draft_id: None,
        expected_revision: None,
        target_ids: targets,
        message: "双客户端通知".into(),
        between_targets_seconds: 30,
        selections: vec![],
    };
    let repo = f.repo();
    for (position, kind) in [MobileClient::Wecom, MobileClient::Wechat]
        .into_iter()
        .enumerate()
    {
        let result = repo
            .preview_task(
                &f.actor,
                &format!("client-{position}"),
                request(kind, vec![f.targets[position]]),
            )
            .await
            .unwrap();
        assert_eq!(result["draft"]["client_kind"], kind.as_str());
        let item = &result["preview"]["plan"]["items"][0];
        assert_eq!(item["target"]["client_kind"], kind.as_str());
        assert_eq!(
            item["candidates"][0]["execution"]["capability"],
            kind.capability()
        );
        assert_eq!(item["candidates"][0]["device_id"], json!(f.device));
    }
    assert!(
        repo.preview_task(
            &f.actor,
            "mixed",
            request(MobileClient::Wechat, f.targets.clone())
        )
        .await
        .is_err()
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn human_review_and_late_results_share_original_grant_projection() {
    for (decision, outcome, expected) in [
        ("still_unknown", "unknown", "unknown"),
        (
            "manually_confirmed_sent",
            "unknown",
            "manually_confirmed_sent",
        ),
        (
            "manually_confirmed_sent",
            "not_called",
            "manually_confirmed_sent",
        ),
        ("manually_confirmed_sent", "observed_sent", "observed_sent"),
        ("verified_not_sent", "not_called", "verified_not_sent"),
        ("verified_not_sent", "observed_sent", "observed_sent"),
    ] {
        let f = Fixture::new().await;
        let b = pool_phone(&f, "B").await;
        let (ca, ea) = pool_ready(&f, f.device).await;
        let (_cb, _eb) = pool_ready(&f, b).await;
        let task = pool_confirm(&f, vec![f.targets[0]]).await;
        let detail = pool_detail(&f, &task).await;
        let aid: Uuid =
            serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
        let grant = pool_delivery(&f, &ca, ea, aid).await;
        assert_eq!(grant["state"], "granted");
        // Receipt timeout permits B while A's original local authorization is still valid.
        sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
        pool_tick(&f).await;
        let detail = pool_detail(&f, &task).await;
        let successor = pool_current(&detail["items"][0])["id"].clone();
        assert_ne!(successor, json!(aid));
        let old = detail["items"][0]["attempts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == json!(aid))
            .unwrap();
        let review = Review {
            expected_revision: old["revision"].as_i64().unwrap(),
            decision: decision.into(),
            evidence: "人工检查原尝试记录".into(),
        };
        if decision == "verified_not_sent" {
            assert!(
                f.repo()
                    .task_write(
                        &f.actor,
                        "premature-review",
                        TaskCommand::Review(aid, review.clone())
                    )
                    .await
                    .is_err()
            );
            sqlx::query("UPDATE mobile_execution_grants SET execute_before=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
        }
        let result = f
            .repo()
            .task_write(&f.actor, "review", TaskCommand::Review(aid, review.clone()))
            .await
            .unwrap();
        assert_eq!(
            result,
            f.repo()
                .task_write(&f.actor, "review", TaskCommand::Review(aid, review))
                .await
                .unwrap()
        );
        // Review is human evidence, never a fabricated device result or physical unlock.
        let fact: (Option<Uuid>, bool) = sqlx::query_as(
            "SELECT result_id,session_closed FROM mobile_execution_grants WHERE attempt_id=$1",
        )
        .bind(aid)
        .fetch_one(&f.pool)
        .await
        .unwrap();
        assert_eq!(fact, (None, false));
        let final_result = completion(&grant, outcome);
        let receipt = f
            .repo()
            .complete_execution(final_result.clone())
            .await
            .unwrap();
        assert_eq!(
            receipt,
            f.repo().complete_execution(final_result).await.unwrap()
        );
        pool_tick(&f).await;
        pool_tick(&f).await;
        let detail = pool_detail(&f, &task).await;
        let original = detail["items"][0]["attempts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == json!(aid))
            .unwrap();
        assert_eq!(original["state"], expected, "{decision} + {outcome}");
        assert_eq!(
            original["evidence"]["normalized_result"],
            match expected {
                "observed_sent" | "manually_confirmed_sent" => "sent",
                "verified_not_sent" => "failed",
                _ => "unknown",
            }
        );
        assert_eq!(pool_current(&detail["items"][0])["id"], successor);
        if matches!(expected, "observed_sent" | "manually_confirmed_sent") {
            assert_eq!(detail["items"][0]["dispatch"]["state"], "completed");
        }
        let count:i64=sqlx::query_scalar("SELECT count(*) FROM mobile_v9_reviews r JOIN mobile_execution_grants g ON g.id=r.execution_id AND g.attempt_id=r.attempt_id WHERE r.attempt_id=$1").bind(aid).fetch_one(&f.pool).await.unwrap();
        assert_eq!(count, 1);
        let states: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT state FROM mobile_v9_quota_reservations WHERE attempt_id=$1",
        )
        .bind(aid)
        .fetch_all(&f.pool)
        .await
        .unwrap();
        assert_eq!(
            states,
            vec![match expected {
                "observed_sent" | "manually_confirmed_sent" => "consumed",
                "unknown" => "risk_held",
                _ => "released",
            }]
        );
        f.close().await;
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn persisted_result_and_concurrent_review_settle_once_without_rewriting_device_facts() {
    for concurrent in [false, true] {
        let f = Fixture::new().await;
        let (c, epoch) = pool_ready(&f, f.device).await;
        let task = pool_confirm(&f, vec![f.targets[0]]).await;
        let detail = pool_detail(&f, &task).await;
        let aid: Uuid =
            serde_json::from_value(pool_current(&detail["items"][0])["id"].clone()).unwrap();
        let grant = pool_delivery(&f, &c, epoch, aid).await;
        sqlx::query("UPDATE mobile_execution_grants SET receipt_deadline_at=clock_timestamp()-interval '1 second',result_deadline_at=clock_timestamp()-interval '1 second' WHERE attempt_id=$1").bind(aid).execute(&f.pool).await.unwrap();
        pool_tick(&f).await;
        let revision: i64 =
            sqlx::query_scalar("SELECT revision FROM mobile_v9_attempts WHERE id=$1")
                .bind(aid)
                .fetch_one(&f.pool)
                .await
                .unwrap();
        let review = TaskCommand::Review(
            aid,
            Review {
                expected_revision: revision,
                decision: "manually_confirmed_sent".into(),
                evidence: "独立人工证据".into(),
            },
        );
        let completed = completion(&grant, "observed_sent");
        let repo = f.repo();
        if concurrent {
            let (fact, _review) = tokio::join!(
                repo.complete_execution(completed.clone()),
                repo.task_write(&f.actor, "review", review)
            );
            fact.unwrap();
        } else {
            repo.complete_execution(completed.clone()).await.unwrap();
            assert!(repo.task_write(&f.actor, "review", review).await.is_err());
        }
        pool_tick(&f).await;
        pool_tick(&f).await;
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT state FROM mobile_v9_attempts WHERE id=$1")
                .bind(aid)
                .fetch_one(&f.pool)
                .await
                .unwrap(),
            "observed_sent"
        );
        assert_eq!(
            pool_detail(&f, &task).await["items"][0]["dispatch"]["state"],
            "completed"
        );
        let stored: Uuid = sqlx::query_scalar(
            "SELECT result_id FROM mobile_execution_grants WHERE attempt_id=$1 AND applied",
        )
        .bind(aid)
        .fetch_one(&f.pool)
        .await
        .unwrap();
        assert_eq!(stored, completed.result_id);
        let review_count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM mobile_v9_reviews WHERE attempt_id=$1")
                .bind(aid)
                .fetch_one(&f.pool)
                .await
                .unwrap();
        if concurrent {
            assert!(review_count <= 1);
        } else {
            assert_eq!(review_count, 0);
        }

        f.close().await;
    }
}
