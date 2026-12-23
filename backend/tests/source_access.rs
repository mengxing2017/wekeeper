//! Run only against WEKEEPER_TEST_DATABASE_URL with WEKEEPER_SOURCE_MASTER_KEY_V1 configured.
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use wekeeper_api::{
    bootstrap::build_application,
    business::Actor,
    http::app_router,
    source_access::{domain::*, north::local::Service, south::adapter::postgres::Repository},
};
fn actor(id: Uuid) -> Actor {
    Actor {
        id,
        username: "test".into(),
        display_name: "test".into(),
        platform_admin: true,

        csrf: String::new(),
        session_hash: String::new(),
        request_id: Uuid::new_v4().to_string(),
        browser: false,
        wecom_authenticated: false,
        wecom_binding_revision: 0,
    }
}
fn signed(
    key: &str,
    material: &str,
    path: &str,
    method: &str,
    id: Uuid,
    nonce: Uuid,
    body: &[u8],
) -> Request<Body> {
    let timestamp = chrono::Utc::now().timestamp().to_string();
    let signature = sign(
        &secret(material).unwrap(),
        &canonical(
            key,
            method,
            path,
            &timestamp,
            &nonce.to_string(),
            &id.to_string(),
            body,
        ),
    );
    Request::builder()
        .method(method)
        .uri(path)
        .header("accept", MEDIA_TYPE)
        .header("content-type", MEDIA_TYPE)
        .header("x-source-version", "2")
        .header("x-source-key-id", key)
        .header("x-source-timestamp", timestamp)
        .header("x-source-nonce", nonce.to_string())
        .header("idempotency-key", id.to_string())
        .header("x-source-signature", signature)
        .body(Body::from(body.to_vec()))
        .unwrap()
}
async fn read(r: axum::response::Response) -> (u16, Value) {
    let status = r.status().as_u16();
    (
        status,
        serde_json::from_slice(&to_bytes(r.into_body(), MAX_BODY).await.unwrap()).unwrap(),
    )
}
#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL and source encryption key"]
async fn two_instances_replay_scope_lifetime_and_deletion() {
    let url = std::env::var("WEKEEPER_TEST_DATABASE_URL").expect("isolated test database required");
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&url)
        .await
        .unwrap();
    wekeeper_api::database::migrate(&pool).await.unwrap();
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'test',true)",
    )
    .bind(id)
    .bind(id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    let a = actor(id);
    let svc = Service(pool.clone());
    let key=svc.manage(&a,"source-credentials",None,"POST",Some(serde_json::from_value(json!({"unit_name":"unit","remark":"credential remark","status":"active","valid_from":chrono::Utc::now()-chrono::Duration::hours(1),"valid_until":null})).unwrap()),1,"","",None).await.unwrap();
    assert!(key.get("source_id").is_none());
    let key = key["id"].as_str().unwrap();
    let source = Repository(pool.clone())
        .caller_for_key(key)
        .await
        .unwrap()
        .to_string();
    // No separate caller/platform creation or host configuration is required.
    assert!(
        svc.manage(&a, "source-platforms", None, "GET", None, 1, "", "", None)
            .await
            .is_err()
    );
    let route=svc.manage(&a,"source-routes",None,"POST",Some(serde_json::from_value(json!({"key_id":key,"business_unit_name":"M1","remark":"route remark","status":"active"})).unwrap()),1,"","",None).await.unwrap();
    let created_unit = Uuid::parse_str(route["business_unit_id"].as_str().unwrap()).unwrap();
    let route = route["id"].as_str().unwrap();
    let listed = svc
        .manage(
            &a,
            "source-routes",
            Some(route),
            "GET",
            None,
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    assert_eq!(listed["items"][0]["business_unit_name"], "M1");
    let (unit_id, platform, unit_name): (Uuid, String, String) = sqlx::query_as(
        "SELECT u.id,u.platform_id::text,u.name FROM business_units u JOIN source_routes r ON r.business_unit_id=u.id WHERE r.route_id=$1",
    )
    .bind(route)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(platform, source);
    assert_eq!(unit_name, "M1");
    assert_eq!(created_unit, unit_id);
    assert_eq!(listed["items"][0]["business_unit_id"], unit_id.to_string());
    assert_ne!(unit_id.to_string(), route);
    let duplicate = sqlx::query("INSERT INTO source_routes(route_id,source_id,business_unit_id,route_name,status) SELECT $1,source_id,business_unit_id,'duplicate','active' FROM source_routes WHERE route_id=$2")
        .bind(Uuid::new_v4().to_string()).bind(route).execute(&pool).await;
    assert!(duplicate.is_err());
    let associations = Repository(pool.clone())
        .associations(&a, key, &wekeeper_api::business::Page::default())
        .await
        .unwrap();
    assert_eq!(associations["items"][0]["route_id"], route);
    assert_eq!(associations["items"][0]["status"], "active");
    let material = Repository(pool.clone())
        .deliver(key, "isolated-test")
        .await
        .unwrap();
    assert!(
        Repository(pool.clone())
            .deliver(key, "isolated-test")
            .await
            .is_err()
    );
    for _ in 0..2 {
        let revealed = Repository(pool.clone())
            .reveal_secret(&a, key)
            .await
            .unwrap();
        assert_eq!(revealed.secret, material);
        assert_eq!(revealed.key_id, key);
    }
    let mut forbidden = a.clone();
    forbidden.platform_admin = false;
    assert_eq!(
        Repository(pool.clone())
            .reveal_secret(&forbidden, key)
            .await
            .err()
            .unwrap()
            .0,
        "forbidden"
    );
    let audit: Vec<Value> = sqlx::query_scalar("SELECT detail FROM source_access_audit WHERE key_id=$1 AND action='source.credential.secret_reveal'").bind(key).fetch_all(&pool).await.unwrap();
    assert_eq!(audit.len(), 2);
    assert!(!serde_json::to_string(&audit).unwrap().contains(&material));
    let one = app_router(build_application(pool.clone()));
    let two = app_router(build_application(pool.clone()));
    let event = Uuid::now_v7();
    let body=serde_json::to_vec(&json!({"data":{"type":"source-events","id":event,"attributes":{"event_id":event,"schema_version":2,"route_id":route,"event_type":"content.upsert","occurred_at":chrono::Utc::now(),"content":"汉".repeat(200)}}})).unwrap();
    let path = "/api/v2/source-events";
    for kind in ["content.withdrawn", "unknown"] {
        let rejected_event = Uuid::new_v4();
        let bytes = serde_json::to_vec(&json!({"data":{"type":"source-events","id":rejected_event,"attributes":{
            "event_id":rejected_event,"schema_version":2,"route_id":route,"event_type":kind,"occurred_at":chrono::Utc::now()
        }}})).unwrap();
        let (status, error) = read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    rejected_event,
                    Uuid::new_v4(),
                    &bytes,
                ))
                .await
                .unwrap(),
        )
        .await;
        assert_eq!(status, 400, "{error}");
        assert_eq!(error["errors"][0]["code"], "unsupported_event_type");
        assert_eq!(
            error["errors"][0]["source"]["pointer"],
            "/data/attributes/event_type"
        );
        assert_eq!(error["errors"][0]["meta"]["retryable"], false);
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM source_receipts WHERE event_id=$1")
                .bind(rejected_event)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count, 0);
    }
    for (content, code, title) in [
        (
            "汉".repeat(201),
            "content_too_long",
            "消息正文不能超过 200 个字符（汉字、标点、空格和换行均计入）",
        ),
        (
            "🌸".repeat(201),
            "content_too_long",
            "消息正文不能超过 200 个字符（汉字、标点、空格和换行均计入）",
        ),
        (
            " \r\n\t".to_owned(),
            "content_empty",
            "消息正文不能为空或全为空白",
        ),
    ] {
        let rejected_event = Uuid::new_v4();
        let mut payload: Value = serde_json::from_slice(&body).unwrap();
        payload["data"]["id"] = json!(rejected_event);
        payload["data"]["attributes"]["event_id"] = json!(rejected_event);
        payload["data"]["attributes"]["content"] = json!(content);
        let bytes = serde_json::to_vec(&payload).unwrap();
        let (status, error) = read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    rejected_event,
                    Uuid::new_v4(),
                    &bytes,
                ))
                .await
                .unwrap(),
        )
        .await;
        assert_eq!(status, 400, "{error}");
        assert_eq!(error["errors"][0]["code"], code);
        assert_eq!(error["errors"][0]["title"], title);
        assert_eq!(
            error["errors"][0]["source"]["pointer"],
            "/data/attributes/content"
        );
        assert_eq!(error["errors"][0]["meta"]["retryable"], false);
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM source_receipts WHERE event_id=$1")
                .bind(rejected_event)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count, 0);
    }
    // Disabled route status is reported as unavailable even if the association is active.
    sqlx::query("UPDATE source_routes SET status='disabled' WHERE route_id=$1")
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    for check_path in [
        "/api/v2/source-authentications",
        "/api/v2/source-route-checks",
    ] {
        let check_id = Uuid::new_v4();
        let kind = check_path.rsplit('/').next().unwrap();
        let bytes = serde_json::to_vec(
            &json!({"data":{"type":kind,"id":check_id,"attributes":{"route_id":route}}}),
        )
        .unwrap();
        let (status, value) = read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    check_path,
                    "POST",
                    check_id,
                    Uuid::new_v4(),
                    &bytes,
                ))
                .await
                .unwrap(),
        )
        .await;
        assert_eq!(status, 200, "{value}");
        assert_eq!(value["data"]["attributes"]["routes"][0]["available"], false);
        assert!(
            value["data"]["attributes"]["routes"][0]
                .get("execution_state")
                .is_none()
        );
    }
    sqlx::query("UPDATE source_routes SET status='active' WHERE route_id=$1")
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let nonce = Uuid::new_v4();
    let (r1, r2) = tokio::join!(
        one.clone()
            .oneshot(signed(key, &material, path, "POST", event, nonce, &body)),
        two.clone()
            .oneshot(signed(key, &material, path, "POST", event, nonce, &body))
    );
    let (s1, v1) = read(r1.unwrap()).await;
    let (s2, v2) = read(r2.unwrap()).await;
    assert!(
        (s1 == 202 && s2 == 409) || (s2 == 202 && s1 == 409),
        "{s1} {v1} {s2} {v2}"
    );
    let receipt = if s1 == 202 {
        v1["data"]["id"].clone()
    } else {
        v2["data"]["id"].clone()
    };
    let indexed: (bool, String, bool) = sqlx::query_as("SELECT r.source_content_indexed,i.source_content,i.source_content_grams @> $2::text[] FROM source_receipts r JOIN source_inbox i USING(receipt_id) WHERE r.event_id=$1")
        .bind(event).bind(wekeeper_api::source_access::domain::projection::scoped_content_grams(route, "汉汉")).fetch_one(&pool).await.unwrap();
    assert_eq!(indexed, (true, "汉".repeat(200), true));
    let pending: i64 = sqlx::query_scalar("SELECT count(*) FROM source_message_handoffs h JOIN source_receipts r USING(receipt_id) WHERE r.event_id=$1 AND h.state='pending'").bind(event).fetch_one(&pool).await.unwrap();
    assert_eq!(pending, 1, "acceptance finishes before the worker runs");
    sqlx::query("UPDATE source_routes SET status='active' WHERE route_id=$1")
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let accepted_unit: Uuid =
        sqlx::query_scalar("SELECT business_unit_id FROM source_receipts WHERE receipt_id=$1")
            .bind(Uuid::parse_str(receipt.as_str().unwrap()).unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(accepted_unit, unit_id);
    let lookup = wekeeper_api::source_access::north::local::AcceptedIdentityService(Repository(
        pool.clone(),
    ));
    let identity = lookup
        .find(
            source.parse().unwrap(),
            Uuid::parse_str(receipt.as_str().unwrap()).unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(identity.platform_id.to_string(), source);
    assert_eq!(identity.unit_id, unit_id);
    let denied = lookup
        .find(
            Uuid::new_v4(),
            Uuid::parse_str(receipt.as_str().unwrap()).unwrap(),
        )
        .await;
    assert!(matches!(denied, Err(Fault("receipt_not_found"))));
    let matcher = wekeeper_api::source_access::north::local::ad_targeting::ScopeMatcher(
        Repository(pool.clone()),
    );
    let platform_id = source.parse::<Uuid>().unwrap();
    let receipt_id = Uuid::parse_str(receipt.as_str().unwrap()).unwrap();
    use wekeeper_api::message_orchestration::{
        domain::EventKind, north::local::MessageIntake,
        south::adapter::postgres::Repository as MessageRepository,
    };
    use wekeeper_api::source_access::north::local::orchestration_intake::{
        AcceptedMessageBridge, BridgeError,
    };
    let bridge = AcceptedMessageBridge {
        receipts: Repository(pool.clone()),
        messages: MessageIntake(MessageRepository(pool.clone())),
    };
    // Ordinary writes cannot alter the accepted bytes or their digest.
    assert!(
        sqlx::query("UPDATE source_inbox SET request_body=$2 WHERE receipt_id=$1")
            .bind(receipt_id)
            .bind(b"tampered".as_slice())
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE source_receipts SET body_sha256=$2 WHERE receipt_id=$1")
            .bind(receipt_id)
            .bind("0".repeat(64))
            .execute(&pool)
            .await
            .is_err()
    );
    // Simulate damaged storage by bypassing just this guard in the isolated test database.
    let mut damaged: Value = serde_json::from_slice(&body).unwrap();
    damaged["data"]["attributes"]["content"] = json!("tampered");
    sqlx::query("ALTER TABLE source_inbox DISABLE TRIGGER source_inbox_body_immutable")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE source_inbox SET request_body=$2 WHERE receipt_id=$1")
        .bind(receipt_id)
        .bind(serde_json::to_vec(&damaged).unwrap())
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("ALTER TABLE source_inbox ENABLE TRIGGER source_inbox_body_immutable")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        bridge.accept(platform_id, receipt_id).await,
        Err(BridgeError::Source(Fault("evidence_mismatch")))
    ));
    let missing: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM orchestration_messages WHERE platform_id=$1 AND evidence_ref=$2",
    )
    .bind(platform_id)
    .bind(receipt_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(missing, 0);
    let damaged_worker =
        wekeeper_api::source_access::north::local::orchestration_intake::HandoffWorker {
            queue: Repository(pool.clone()),
            bridge: AcceptedMessageBridge {
                receipts: Repository(pool.clone()),
                messages: MessageIntake(MessageRepository(pool.clone())),
            },
        };
    damaged_worker.run_once().await.unwrap();
    let failure: (String, Option<String>) =
        sqlx::query_as("SELECT state,last_error FROM source_message_handoffs WHERE receipt_id=$1")
            .bind(receipt_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        failure,
        ("pending".into(), Some("evidence_mismatch".into()))
    );
    sqlx::query("ALTER TABLE source_inbox DISABLE TRIGGER source_inbox_body_immutable")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE source_inbox SET request_body=$2 WHERE receipt_id=$1")
        .bind(receipt_id)
        .bind(&body)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("ALTER TABLE source_inbox ENABLE TRIGGER source_inbox_body_immutable")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE source_message_handoffs SET next_attempt_at=clock_timestamp() WHERE receipt_id=$1",
    )
    .bind(receipt_id)
    .execute(&pool)
    .await
    .unwrap();
    let accepted = bridge.accept(platform_id, receipt_id).await.unwrap();
    assert_eq!(accepted.facts.unit_id, unit_id);
    assert_eq!(accepted.facts.source_event_id, event);
    assert_eq!(accepted.facts.original.event_kind, EventKind::Upsert);
    assert_eq!(accepted.facts.original.content, "汉".repeat(200));
    assert_eq!(
        bridge.accept(platform_id, receipt_id).await.unwrap().id,
        accepted.id
    );
    assert!(matches!(
        bridge.accept(Uuid::new_v4(), receipt_id).await,
        Err(BridgeError::Source(Fault("receipt_not_found")))
    ));
    use wekeeper_api::source_access::north::local::orchestration_intake::HandoffWorker;
    use wekeeper_api::source_access::south::port::MessageHandoffStore;
    let queue = Repository(pool.clone());
    let stale_claim = queue.claim().await.unwrap().unwrap();
    assert_eq!(stale_claim.receipt_id, receipt_id);
    sqlx::query("UPDATE source_message_handoffs SET claim_until=clock_timestamp()-interval '1 second' WHERE receipt_id=$1")
        .bind(receipt_id).execute(&pool).await.unwrap();
    let worker = || HandoffWorker {
        queue: Repository(pool.clone()),
        bridge: AcceptedMessageBridge {
            receipts: Repository(pool.clone()),
            messages: MessageIntake(MessageRepository(pool.clone())),
        },
    };
    let worker_one = worker();
    let worker_two = worker();
    let (first, second) = tokio::join!(worker_one.run_once(), worker_two.run_once());
    first.unwrap();
    second.unwrap();
    queue.complete(&stale_claim, Uuid::new_v4()).await.unwrap();
    let handoff: (String, Uuid, i32) = sqlx::query_as(
        "SELECT state,message_id,attempts FROM source_message_handoffs WHERE receipt_id=$1",
    )
    .bind(receipt_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(handoff.0, "complete");
    assert_eq!(handoff.1, accepted.id);
    assert_eq!(handoff.2, 3);
    use wekeeper_api::advertising::domain::targeting::TargetScope;
    let scopes = [
        TargetScope::Global {},
        TargetScope::Platform { platform_id },
        TargetScope::Unit {
            platform_id,
            unit_id,
        },
        TargetScope::Unit {
            platform_id,
            unit_id: Uuid::new_v4(),
        },
        TargetScope::Platform {
            platform_id: Uuid::new_v4(),
        },
    ];
    assert_eq!(
        matcher
            .matching_indices(platform_id, receipt_id, &scopes)
            .await
            .unwrap(),
        vec![0, 1, 2]
    );
    assert!(matches!(
        matcher
            .matching_indices(Uuid::new_v4(), receipt_id, &scopes)
            .await,
        Err(Fault("receipt_not_found"))
    ));
    // Discovery uses the frozen business identity, while the advertising
    // repository itself does not inspect the source route.
    let ad_material = Uuid::new_v4();
    let material_version = Uuid::new_v4();
    sqlx::query("INSERT INTO ad_materials(id,created_by) VALUES($1,$2)")
        .bind(ad_material)
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO ad_material_versions(id,material_id,version,name,body,created_by) VALUES($1,$2,1,'素材','正文',$3)")
        .bind(material_version).bind(ad_material).bind(id).execute(&pool).await.unwrap();
    sqlx::query("UPDATE ad_materials SET current_version_id=$2 WHERE id=$1")
        .bind(ad_material)
        .bind(material_version)
        .execute(&pool)
        .await
        .unwrap();
    let global_rule = Uuid::new_v4();
    let platform_rule = Uuid::new_v4();
    let unit_rule = Uuid::new_v4();
    sqlx::query("INSERT INTO ad_placements(id,material_id,scope_kind,platform_id,unit_id,enabled,valid_from,created_by,updated_by) VALUES($1,$4,'global',NULL,NULL,true,now()-interval '1 hour',$7,$7),($2,$4,'platform',$5,NULL,true,now()-interval '1 hour',$7,$7),($3,$4,'unit',$5,$6,true,now()-interval '1 hour',$7,$7)")
        .bind(global_rule).bind(platform_rule).bind(unit_rule).bind(ad_material).bind(platform_id).bind(unit_id).bind(id).execute(&pool).await.unwrap();
    let discovery = wekeeper_api::source_access::north::local::ad_targeting::CandidateDiscovery {
        identities: Repository(pool.clone()),
        advertisements: wekeeper_api::advertising::north::local::MatchingAds(
            wekeeper_api::advertising::south::adapter::postgres::Repository(pool.clone()),
        ),
    };
    let matches = discovery
        .page(platform_id, receipt_id, chrono::Utc::now(), None)
        .await
        .unwrap();
    let matched: std::collections::HashSet<_> =
        matches.items.iter().map(|item| item.placement_id).collect();
    assert!(
        [global_rule, platform_rule, unit_rule]
            .iter()
            .all(|id| matched.contains(id))
    );
    assert!(matches!(
        discovery
            .page(Uuid::new_v4(), receipt_id, chrono::Utc::now(), None)
            .await,
        Err(
            wekeeper_api::source_access::north::local::ad_targeting::DiscoveryError::Identity(
                Fault("receipt_not_found")
            )
        )
    ));
    let (status, dup) = read(
        two.clone()
            .oneshot(signed(
                key,
                &material,
                path,
                "POST",
                event,
                Uuid::new_v4(),
                &body,
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(dup["data"]["id"], receipt);
    // Distinct nonces must still converge on one receipt across server instances.
    let concurrent_event = Uuid::now_v7();
    let mut concurrent_body: Value = serde_json::from_slice(&body).unwrap();
    concurrent_body["data"]["id"] = json!(concurrent_event);
    concurrent_body["data"]["attributes"]["event_id"] = json!(concurrent_event);
    let concurrent_body = serde_json::to_vec(&concurrent_body).unwrap();
    let (left, right) = tokio::join!(
        one.clone().oneshot(signed(
            key,
            &material,
            path,
            "POST",
            concurrent_event,
            Uuid::new_v4(),
            &concurrent_body
        )),
        two.clone().oneshot(signed(
            key,
            &material,
            path,
            "POST",
            concurrent_event,
            Uuid::new_v4(),
            &concurrent_body
        ))
    );
    let (left_status, left) = read(left.unwrap()).await;
    let (right_status, right) = read(right.unwrap()).await;
    assert!(
        (left_status == 202 && right_status == 200) || (left_status == 200 && right_status == 202),
        "{left_status} {left} {right_status} {right}"
    );
    assert_eq!(left["data"]["id"], right["data"]["id"]);
    let mut changed: Value = serde_json::from_slice(&body).unwrap();
    changed["data"]["attributes"]["content"] = json!("different");
    let changed = serde_json::to_vec(&changed).unwrap();
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    event,
                    Uuid::new_v4(),
                    &changed
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        409
    );
    // Route status and its credential association change atomically. An already
    // accepted event remains retryable while new events are rejected.
    let revision: i64 = sqlx::query_scalar("SELECT revision FROM source_routes WHERE route_id=$1")
        .bind(route)
        .fetch_one(&pool)
        .await
        .unwrap();
    svc.manage(&a,"source-routes",Some(route),"PATCH",Some(serde_json::from_value(json!({"business_unit_name":"M1","remark":"route remark","status":"disabled","revision":revision})).unwrap()),1,"","",None).await.unwrap();
    let association_status: String =
        sqlx::query_scalar("SELECT status FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
            .bind(key)
            .bind(route)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(association_status, "revoked");
    let (retry_status, retry) = read(
        one.clone()
            .oneshot(signed(
                key,
                &material,
                path,
                "POST",
                event,
                Uuid::new_v4(),
                &body,
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(retry_status, 200);
    assert_eq!(retry["data"]["id"], receipt);
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    event,
                    Uuid::new_v4(),
                    &changed
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        409
    );
    let fresh_event = Uuid::now_v7();
    let mut fresh: Value = serde_json::from_slice(&body).unwrap();
    fresh["data"]["id"] = json!(fresh_event);
    fresh["data"]["attributes"]["event_id"] = json!(fresh_event);
    let fresh_body = serde_json::to_vec(&fresh).unwrap();
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    fresh_event,
                    Uuid::new_v4(),
                    &fresh_body
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        403
    );
    // A missing association fails closed for new messages but does not erase
    // the owning caller's already accepted result.
    sqlx::query("DELETE FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
        .bind(key)
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let (retry_status, retry) = read(
        one.clone()
            .oneshot(signed(
                key,
                &material,
                path,
                "POST",
                event,
                Uuid::new_v4(),
                &body,
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(retry_status, 200);
    assert_eq!(retry["data"]["id"], receipt);
    let revision: i64 = sqlx::query_scalar("SELECT revision FROM source_routes WHERE route_id=$1")
        .bind(route)
        .fetch_one(&pool)
        .await
        .unwrap();
    svc.manage(&a,"source-routes",Some(route),"PATCH",Some(serde_json::from_value(json!({"business_unit_name":"M1","remark":"route remark","status":"active","revision":revision})).unwrap()),1,"","",None).await.unwrap();
    let association_status: String =
        sqlx::query_scalar("SELECT status FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
            .bind(key)
            .bind(route)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(association_status, "active");
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    fresh_event,
                    Uuid::new_v4(),
                    &fresh_body
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        202
    );
    // The shared source lock serializes admission behind an in-flight stop.
    let mut stop = pool.begin().await.unwrap();
    sqlx::query("SELECT source_id FROM source_callers WHERE source_id=$1 FOR UPDATE")
        .bind(source.parse::<Uuid>().unwrap())
        .fetch_one(&mut *stop)
        .await
        .unwrap();
    sqlx::query("UPDATE source_routes SET status='disabled' WHERE route_id=$1")
        .bind(route)
        .execute(&mut *stop)
        .await
        .unwrap();
    sqlx::query("UPDATE source_key_routes SET status='revoked' WHERE key_id=$1 AND route_id=$2")
        .bind(key)
        .bind(route)
        .execute(&mut *stop)
        .await
        .unwrap();
    let during_stop = Uuid::now_v7();
    let mut waiting: Value = serde_json::from_slice(&body).unwrap();
    waiting["data"]["id"] = json!(during_stop);
    waiting["data"]["attributes"]["event_id"] = json!(during_stop);
    let waiting = serde_json::to_vec(&waiting).unwrap();
    let request = signed(
        key,
        &material,
        path,
        "POST",
        during_stop,
        Uuid::new_v4(),
        &waiting,
    );
    let app = one.clone();
    let mut pending = tokio::spawn(async move { app.oneshot(request).await.unwrap() });
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(200), &mut pending)
            .await
            .is_err()
    );
    stop.commit().await.unwrap();
    assert_eq!(read(pending.await.unwrap()).await.0, 403);
    let revision: i64 = sqlx::query_scalar("SELECT revision FROM source_routes WHERE route_id=$1")
        .bind(route)
        .fetch_one(&pool)
        .await
        .unwrap();
    svc.manage(&a,"source-routes",Some(route),"PATCH",Some(serde_json::from_value(json!({"business_unit_name":"M1","remark":"route remark","status":"active","revision":revision})).unwrap()),1,"","",None).await.unwrap();
    // A second independent platform cannot use the first platform's route or receipt.
    let other_source = Uuid::now_v7();
    let other_key = Uuid::now_v7().to_string();
    let other_secret = wekeeper_api::source_access::crypto::random_secret().unwrap();
    sqlx::query("INSERT INTO source_callers(source_id) VALUES($1)")
        .bind(other_source)
        .execute(&pool)
        .await
        .unwrap();
    let cipher = wekeeper_api::source_access::crypto::seal(&other_secret, &other_key).unwrap();
    sqlx::query("INSERT INTO source_credentials(key_id,source_id,unit_name,encrypted_secret,encryption_version,status,valid_from,valid_until,created_by) VALUES($1,$2,'P2',$3,'v1','active',now()-interval '1 hour',now()+interval '1 day',$4)").bind(&other_key).bind(other_source).bind(cipher).bind(id).execute(&pool).await.unwrap();
    assert_eq!(
        read(
            two.clone()
                .oneshot(signed(
                    &other_key,
                    &other_secret,
                    path,
                    "POST",
                    event,
                    Uuid::new_v4(),
                    &body
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        403
    );
    let foreign_get = format!("/api/v2/source-receipts/{}", receipt.as_str().unwrap());
    assert_eq!(
        read(
            two.clone()
                .oneshot(signed(
                    &other_key,
                    &other_secret,
                    &foreign_get,
                    "GET",
                    event,
                    Uuid::new_v4(),
                    b""
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        404
    );
    let get = format!("/api/v2/source-receipts/{}", receipt.as_str().unwrap());
    // A perpetual credential can authenticate and read the receipt.
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    &get,
                    "GET",
                    event,
                    Uuid::new_v4(),
                    b""
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        200
    );
    // Exercise the actual signed POST -> durable inbox -> worker -> signed GET path.
    let handoff = HandoffWorker {
        queue: Repository(pool.clone()),
        bridge: AcceptedMessageBridge {
            receipts: Repository(pool.clone()),
            messages: wekeeper_api::message_orchestration::north::local::MessageIntake(
                wekeeper_api::message_orchestration::south::adapter::postgres::Repository(
                    pool.clone(),
                ),
            ),
        },
    };
    let worker =
        wekeeper_api::message_orchestration::south::adapter::postgres::Repository(pool.clone());
    handoff.run_once().await.unwrap();
    worker.run_once().await.unwrap();
    let (_, state) = read(
        one.clone()
            .oneshot(signed(
                key,
                &material,
                &get,
                "GET",
                event,
                Uuid::new_v4(),
                b"",
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(state["data"]["attributes"]["status"], "received");
    assert_eq!(state["data"]["attributes"].as_object().unwrap().len(), 3);
    let internal: String =
        sqlx::query_scalar("SELECT processing_stage FROM source_receipts WHERE receipt_id=$1")
            .bind(receipt_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(internal, "not_dispatched");
    let conflicts:Value=sqlx::query_scalar("SELECT detail FROM source_access_audit WHERE source_id=$1 AND action='source.event.conflict' LIMIT 1").bind(source.parse::<Uuid>().unwrap()).fetch_one(&pool).await.unwrap();
    assert_ne!(conflicts["first_digest"], conflicts["conflicting_digest"]);
    for (content, expected) in [
        ("中文🌸", "received"),
        ("另一份正文", "received"),
        ("#小程序://Linjian/示例", "received"),
        (" http://example.test/a?q=1#part\r\n正文 ", "received"),
    ] {
        let eid = Uuid::new_v4();
        let mut payload: Value = serde_json::from_slice(&body).unwrap();
        payload["data"]["id"] = json!(eid);
        payload["data"]["attributes"]["event_id"] = json!(eid);
        payload["data"]["attributes"]["content"] = json!(content);
        let bytes = serde_json::to_vec(&payload).unwrap();
        let (status, accepted) = read(
            two.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    eid,
                    Uuid::new_v4(),
                    &bytes,
                ))
                .await
                .unwrap(),
        )
        .await;
        assert_eq!(status, 202, "{accepted}");
        handoff.run_once().await.unwrap();
        worker.run_once().await.unwrap();
        let getpath = format!(
            "/api/v2/source-receipts/{}",
            accepted["data"]["id"].as_str().unwrap()
        );
        let response = one
            .clone()
            .oneshot(signed(
                key,
                &material,
                &getpath,
                "GET",
                eid,
                Uuid::new_v4(),
                b"",
            ))
            .await
            .unwrap();
        assert!(!response.headers().contains_key("x-source-poll-after"));
        let (status, projected) = read(response).await;
        assert_eq!(status, 200);
        assert_eq!(
            projected["data"]["attributes"]["status"], expected,
            "{projected}"
        );
    }
    // PostgreSQL text cannot contain NUL: intake still preserves the raw event
    // and marks its route's text search incomplete instead of rejecting it.
    let nul_event = Uuid::new_v4();
    let mut nul_payload: Value = serde_json::from_slice(&body).unwrap();
    nul_payload["data"]["id"] = json!(nul_event);
    nul_payload["data"]["attributes"]["event_id"] = json!(nul_event);
    nul_payload["data"]["attributes"]["content"] = json!("原文\0内容");
    let nul_body = serde_json::to_vec(&nul_payload).unwrap();
    assert_eq!(
        read(
            one.clone()
                .oneshot(signed(
                    key,
                    &material,
                    path,
                    "POST",
                    nul_event,
                    Uuid::new_v4(),
                    &nul_body
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        202
    );
    let indexed: bool =
        sqlx::query_scalar("SELECT source_content_indexed FROM source_receipts WHERE event_id=$1")
            .bind(nul_event)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!indexed);
    // SQL failure between receipt and inbox insertion must roll back the complete acceptance.
    sqlx::query("CREATE FUNCTION source_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated failure'; END $$").execute(&pool).await.unwrap();
    sqlx::query("CREATE TRIGGER source_test_fail BEFORE INSERT ON source_inbox FOR EACH ROW EXECUTE FUNCTION source_test_fail()").execute(&pool).await.unwrap();
    let failed_event = Uuid::new_v4();
    let mut payload: Value = serde_json::from_slice(&body).unwrap();
    payload["data"]["id"] = json!(failed_event);
    payload["data"]["attributes"]["event_id"] = json!(failed_event);
    let bytes = serde_json::to_vec(&payload).unwrap();
    let (status, _) = read(
        one.clone()
            .oneshot(signed(
                key,
                &material,
                path,
                "POST",
                failed_event,
                Uuid::new_v4(),
                &bytes,
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(status, 503);
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM source_receipts WHERE source_id=$1 AND event_id=$2",
    )
    .bind(source.parse::<Uuid>().unwrap())
    .bind(failed_event)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 0);
    sqlx::query("DROP TRIGGER source_test_fail ON source_inbox")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DROP FUNCTION source_test_fail()")
        .execute(&pool)
        .await
        .unwrap();
    let (status, recovered) = read(
        one.clone()
            .oneshot(signed(
                key,
                &material,
                path,
                "POST",
                failed_event,
                Uuid::new_v4(),
                &bytes,
            ))
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(status, 202, "{recovered}");
    let usage: i64 = sqlx::query_scalar(
        "SELECT sum(queries)::bigint FROM source_query_usage WHERE source_id=$1",
    )
    .bind(source.parse::<Uuid>().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(usage >= 6);
    sqlx::query("UPDATE source_query_usage SET queries=600 WHERE source_id=$1")
        .bind(source.parse::<Uuid>().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    let limited = one
        .clone()
        .oneshot(signed(
            key,
            &material,
            &get,
            "GET",
            event,
            Uuid::new_v4(),
            b"",
        ))
        .await
        .unwrap();
    assert_eq!(limited.status().as_u16(), 429);
    assert_eq!(limited.headers()["retry-after"], "60");

    let list = svc
        .manage(&a, "source-credentials", None, "GET", None, 1, "", "", None)
        .await
        .unwrap();
    assert!(!list.to_string().contains(&material));
    assert!(!list.to_string().contains("encrypted_secret"));
    svc.manage(
        &a,
        "source-credentials",
        Some(key),
        "DELETE",
        Some(serde_json::from_value(json!({})).unwrap()),
        1,
        "",
        "",
        None,
    )
    .await
    .unwrap();
    let remaining: i64 = sqlx::query_scalar("SELECT (SELECT count(*) FROM source_credentials WHERE key_id=$1)+(SELECT count(*) FROM source_key_routes WHERE key_id=$1)+(SELECT count(*) FROM source_routes WHERE route_id=$2)+(SELECT count(*) FROM source_request_nonces WHERE key_id=$1)").bind(key).bind(route).fetch_one(&pool).await.unwrap();
    assert_eq!(remaining, 0);
    assert_eq!(
        Repository(pool.clone())
            .reveal_secret(&a, key)
            .await
            .err()
            .unwrap()
            .0,
        "not_found"
    );
    assert_eq!(
        read(
            two.clone()
                .oneshot(signed(
                    key,
                    &material,
                    &get,
                    "GET",
                    event,
                    Uuid::new_v4(),
                    b""
                ))
                .await
                .unwrap()
        )
        .await
        .0,
        401
    );
    let rows = svc
        .manage(&a, "source-credentials", None, "GET", None, 1, "", "", None)
        .await
        .unwrap();
    assert!(
        !rows["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == key)
    );
    let count:i64=sqlx::query_scalar("SELECT count(*) FROM source_inbox i JOIN source_receipts r USING(receipt_id) WHERE r.source_id=$1 AND r.event_id=$2").bind(source.parse::<Uuid>().unwrap()).bind(event).fetch_one(&pool).await.unwrap();
    assert_eq!(count, 1);
    let mut unauthorized = a.clone();
    unauthorized.platform_admin = false;
    assert!(
        svc.manage(
            &unauthorized,
            "source-credentials",
            None,
            "GET",
            None,
            1,
            "",
            "",
            None
        )
        .await
        .is_err()
    );
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL and source encryption key"]
async fn route_status_synchronizes_association_and_fails_closed() {
    let url = std::env::var("WEKEEPER_TEST_DATABASE_URL").expect("isolated test database required");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&url)
        .await
        .unwrap();
    wekeeper_api::database::migrate(&pool).await.unwrap();
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'test',true)",
    )
    .bind(id)
    .bind(id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    let a = actor(id);
    let svc = Service(pool.clone());
    let credential=svc.manage(&a,"source-credentials",None,"POST",Some(serde_json::from_value(json!({"unit_name":"status-test","status":"active","valid_from":chrono::Utc::now()-chrono::Duration::hours(1)})).unwrap()),1,"","",None).await.unwrap();
    let key = credential["id"].as_str().unwrap();
    let created = svc
        .manage(
            &a,
            "source-routes",
            None,
            "POST",
            Some(
                serde_json::from_value(
                    json!({"key_id":key,"business_unit_name":"disabled-unit","status":"disabled"}),
                )
                .unwrap(),
            ),
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    let route = created["id"].as_str().unwrap();
    let association: String =
        sqlx::query_scalar("SELECT status FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
            .bind(key)
            .bind(route)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(association, "revoked");
    // A stale raw active state cannot override the revoked association.
    sqlx::query("UPDATE source_routes SET status='active' WHERE route_id=$1")
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let listed = svc
        .manage(
            &a,
            "source-routes",
            Some(route),
            "GET",
            None,
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    assert_eq!(listed["items"][0]["status"], "disabled");
    let rev = listed["items"][0]["revision"].as_i64().unwrap();
    svc.manage(
        &a,
        "source-routes",
        Some(route),
        "PATCH",
        Some(
            serde_json::from_value(
                json!({"business_unit_name":"disabled-unit","status":"active","revision":rev}),
            )
            .unwrap(),
        ),
        1,
        "",
        "",
        None,
    )
    .await
    .unwrap();
    let association: String =
        sqlx::query_scalar("SELECT status FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
            .bind(key)
            .bind(route)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(association, "active");
    assert!(matches!(
        svc.manage(
            &a,
            "source-routes",
            Some(route),
            "PATCH",
            Some(
                serde_json::from_value(
                    json!({"business_unit_name":"disabled-unit","status":"disabled","revision":rev})
                )
                .unwrap()
            ),
            1,
            "",
            "",
            None
        )
        .await,
        Err(Fault("revision_conflict"))
    ));
    let status: (String,String)=sqlx::query_as("SELECT r.status,k.status FROM source_routes r JOIN source_key_routes k USING(route_id,source_id) WHERE r.route_id=$1").bind(route).fetch_one(&pool).await.unwrap();
    assert_eq!(status, ("active".to_string(), "active".to_string()));
    sqlx::query("DELETE FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
        .bind(key)
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let missing = svc
        .manage(
            &a,
            "source-routes",
            Some(route),
            "GET",
            None,
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    assert_eq!(missing["items"][0]["status"], "disabled");
    let revision = missing["items"][0]["revision"].as_i64().unwrap();
    svc.manage(
        &a,
        "source-routes",
        Some(route),
        "PATCH",
        Some(
            serde_json::from_value(
                json!({"business_unit_name":"disabled-unit","status":"active","revision":revision}),
            )
            .unwrap(),
        ),
        1,
        "",
        "",
        None,
    )
    .await
    .unwrap();
    let recreated: String =
        sqlx::query_scalar("SELECT status FROM source_key_routes WHERE key_id=$1 AND route_id=$2")
            .bind(key)
            .bind(route)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(recreated, "active");
    sqlx::query("UPDATE source_routes SET status='disabled' WHERE route_id=$1")
        .bind(route)
        .execute(&pool)
        .await
        .unwrap();
    let disabled = svc
        .manage(
            &a,
            "source-routes",
            Some(route),
            "GET",
            None,
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    assert_eq!(disabled["items"][0]["status"], "disabled");
}
