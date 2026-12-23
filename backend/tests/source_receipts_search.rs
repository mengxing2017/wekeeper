//! Requires an isolated WEKEEPER_TEST_DATABASE_URL.
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tower::ServiceExt;
use uuid::Uuid;
use wekeeper_api::{
    business::Actor,
    source_access::{
        domain::{
            Fault,
            projection::{Command, ReceiptQuery, scoped_content_grams},
        },
        north::local::projection::Service,
        south::adapter::postgres::projection::ReceiptsRepository,
    },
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
fn query() -> ReceiptQuery {
    ReceiptQuery {
        search_kind: None,
        search: None,
        processing_stage: None,
        cursor: None,
        page_size: Some(2),
    }
}
async fn receipt(
    pool: &PgPool,
    source: Uuid,
    unit: Uuid,
    route: &str,
    content: &str,
    indexed: bool,
    valid_body: bool,
) -> (Uuid, Uuid) {
    let id = Uuid::now_v7();
    let event = Uuid::now_v7();
    sqlx::query("INSERT INTO source_receipts(receipt_id,source_id,business_unit_id,event_id,route_id,body_sha256,schema_version,source_content_indexed,received_at) VALUES($1,$2,$3,$4,$5,'fixture',2,$6,'2026-01-01T00:00:00Z')").bind(id).bind(source).bind(unit).bind(event).bind(route).bind(indexed).execute(pool).await.unwrap();
    let raw = if valid_body {
        serde_json::to_vec(&json!({"data":{"attributes":{"content":content}}})).unwrap()
    } else {
        vec![255]
    };
    sqlx::query("INSERT INTO source_inbox(receipt_id,request_body,source_content,source_content_grams) VALUES($1,$2,$3,$4)").bind(id).bind(raw).bind(indexed.then_some(content)).bind(indexed.then(||scoped_content_grams(route, content))).execute(pool).await.unwrap();
    (id, event)
}
#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL"]
async fn receipt_search_is_scoped_stable_literal_and_fails_closed() {
    let url = std::env::var("WEKEEPER_TEST_DATABASE_URL").expect("isolated test database required");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&url)
        .await
        .unwrap();
    wekeeper_api::database::migrate(&pool).await.unwrap();
    let id = Uuid::now_v7();
    let source = Uuid::now_v7();
    let unit = Uuid::now_v7();
    let route = Uuid::now_v7().to_string();
    let key = Uuid::now_v7().to_string();
    sqlx::query(
        "INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'test',true)",
    )
    .bind(id)
    .bind(id.to_string())
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO source_callers(source_id) VALUES($1)")
        .bind(source)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO source_credentials(key_id,source_id,unit_name,encryption_version,status,valid_from,created_by) VALUES($1,$2,'示例调用方','v1','active',now(),$3)").bind(&key).bind(source).bind(id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO business_units(id,platform_id,name,created_by,updated_by) VALUES($1,$2,'示例单位',$3,$3)").bind(unit).bind(source).bind(id).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO source_routes(route_id,source_id,business_unit_id,route_name,status) VALUES($1,$2,$3,'示例单位','active')").bind(&route).bind(source).bind(unit).execute(&pool).await.unwrap();
    let first = receipt(&pool, source, unit, &route, "例会通知\n第一行", true, true).await;
    let second = receipt(&pool, source, unit, &route, "明天例会通知", true, true).await;
    let special = receipt(&pool, source, unit, &route, "折扣 100%_真实", true, true).await;
    let (token, session_actor) =
        wekeeper_api::identity::south::adapter::postgres::Repository(pool.clone())
            .session(id, "browser", false)
            .await
            .unwrap();
    let mut application = wekeeper_api::bootstrap::build_application(pool.clone());
    application.options.public_origin = "http://localhost:5173".into();
    let app = wekeeper_api::http::app_router(application);
    let endpoint = format!("/api/v2/admin/source-routes/{route}/receipt-queries");
    let payload=json!({"data":{"type":"source-receipt-queries","attributes":{"search_kind":"content","search":"通知","page_size":30}}}).to_string();
    let denied = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(&endpoint)
                .header("content-type", "application/vnd.api+json")
                .body(Body::from(payload.clone()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(denied.status().as_u16(), 401);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(&endpoint)
                .header("content-type", "application/vnd.api+json")
                .header("origin", "http://localhost:5173")
                .header("x-csrf-token", session_actor.csrf)
                .header("cookie", format!("wekeeper_session={token}"))
                .body(Body::from(payload))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status().as_u16(), 200);
    let document: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1024 * 1024).await.unwrap())
            .unwrap();
    assert_eq!(document["data"]["type"], "source-receipt-lists");
    assert_eq!(
        document["data"]["attributes"]["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let svc = Service(ReceiptsRepository(pool.clone()));
    let a = actor(id);
    let run = |q| {
        svc.execute(
            &a,
            Command::Search {
                route: route.clone(),
                query: q,
            },
        )
    };
    let mut unauthorized = a.clone();
    unauthorized.platform_admin = false;
    assert!(matches!(
        svc.execute(
            &unauthorized,
            Command::Search {
                route: route.clone(),
                query: query()
            }
        )
        .await,
        Err(Fault("forbidden"))
    ));
    sqlx::query("UPDATE source_receipts SET processing_stage='not_dispatched' WHERE receipt_id=$1")
        .bind(special.0)
        .execute(&pool)
        .await
        .unwrap();
    let stage = run(ReceiptQuery {
        processing_stage: Some("not_dispatched".into()),
        ..query()
    })
    .await
    .unwrap();
    assert_eq!(stage["items"].as_array().unwrap().len(), 1);
    assert_eq!(stage["items"][0]["id"], special.0.to_string());
    let mut request = query();
    let page = run(request.clone()).await.unwrap();
    assert_eq!(page["route_name"], "示例单位");
    assert_eq!(page["caller_name"], "示例调用方");
    assert_eq!(page["items"].as_array().unwrap().len(), 2);
    assert_eq!(page["has_more"], true);
    let cursor = page["next_cursor"].as_str().unwrap().to_owned();
    request.cursor = Some(cursor.clone());
    let second_page = run(request.clone()).await.unwrap();
    assert_eq!(second_page["items"].as_array().unwrap().len(), 1);
    assert!(
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|item| item["id"] != second_page["items"][0]["id"])
    );
    request.search_kind = Some("content".into());
    request.search = Some("会".into());
    assert!(matches!(
        run(request.clone()).await,
        Err(Fault("cursor_stale"))
    ));
    request.cursor = None;
    let found = run(request.clone()).await.unwrap();
    assert_eq!(found["items"].as_array().unwrap().len(), 2);
    assert!(
        found["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|item| item["source_content"].as_str().unwrap().contains('会'))
    );
    request.search = Some("%_".into());
    let literal = run(request.clone()).await.unwrap();
    assert_eq!(literal["items"].as_array().unwrap().len(), 1);
    assert_eq!(literal["items"][0]["id"], special.0.to_string());
    request.search_kind = Some("event_id".into());
    request.search = Some(first.1.to_string());
    let exact = run(request.clone()).await.unwrap();
    assert_eq!(exact["items"][0]["id"], first.0.to_string());
    assert_eq!(exact["items"][0]["source_content"], "例会通知\n第一行");
    assert_ne!(first.0, second.0);
    let legacy = receipt(&pool, source, unit, &route, "旧收件原文", false, true).await;
    let unavailable = receipt(&pool, source, unit, &route, "broken", false, false).await;
    let all = run(ReceiptQuery {
        page_size: Some(100),
        ..query()
    })
    .await
    .unwrap();
    let items = all["items"].as_array().unwrap();
    assert!(
        items
            .iter()
            .any(|v| v["id"] == legacy.0.to_string() && v["source_content"] == "旧收件原文")
    );
    assert!(items.iter().any(
        |v| v["id"] == unavailable.0.to_string() && v["source_content_state"] == "unavailable"
    ));
    request.search_kind = Some("content".into());
    request.search = Some("例会".into());
    assert!(matches!(
        run(request).await,
        Err(Fault("source_search_index_incomplete"))
    ));
    // Receipts survive deletion of route metadata and remain readable by ID.
    sqlx::query("DELETE FROM source_routes WHERE route_id=$1")
        .bind(&route)
        .execute(&pool)
        .await
        .unwrap();
    let historical = run(ReceiptQuery {
        search_kind: Some("event_id".into()),
        search: Some(first.1.to_string()),
        ..query()
    })
    .await
    .unwrap();
    assert!(historical["route_name"].is_null());
    assert_eq!(historical["items"][0]["source_content"], "例会通知\n第一行");
    let audit: Vec<Value> = sqlx::query_scalar(
        "SELECT detail FROM audit_events WHERE actor_id=$1 AND action='source.receipts.read'",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(!audit.is_empty());
    assert!(
        audit
            .iter()
            .all(|value| !value.to_string().contains("例会") && !value.to_string().contains("%_"))
    );
}
