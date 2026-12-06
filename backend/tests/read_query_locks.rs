use serde_json::json;
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;
use wekeeper_api::{
    business::Actor,
    integrations::south::adapter::postgres::Repository as CacheRepository,
    source_access::{
        domain::{Signed, canonical, secret, sign},
        north::local::Service,
        south::adapter::postgres::Repository as SourceRepository,
    },
};

struct Database {
    pool: PgPool,
    admin: PgPool,
    schema: String,
}

impl Database {
    async fn new() -> Self {
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("isolated WEKEEPER_TEST_DATABASE_URL required");
        let admin = PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .unwrap();
        let schema = format!("read_locks_{}", Uuid::new_v4().simple());
        sqlx::query(&format!("CREATE SCHEMA {schema}"))
            .execute(&admin)
            .await
            .unwrap();
        let search_path = format!("SET search_path TO {schema}");
        let pool = PgPoolOptions::new()
            .max_connections(12)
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
        Self {
            pool,
            admin,
            schema,
        }
    }

    async fn close(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.schema))
            .execute(&self.admin)
            .await
            .unwrap();
        self.admin.close().await;
    }
}

async fn wait_for_blocked(pool: &PgPool, blocker: i32, count: i64) {
    timeout(Duration::from_secs(5), async {
        loop {
            let blocked: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))",
            )
            .bind(blocker)
            .fetch_one(pool)
            .await
            .unwrap();
            if blocked >= count {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("expected database lock wait did not appear");
}

async fn fixture(pool: &PgPool) -> (Actor, String, String, Uuid) {
    let account = Uuid::new_v4();
    sqlx::query("INSERT INTO accounts(id,username,display_name,platform_admin) VALUES($1,$2,'lock test',true)")
        .bind(account).bind(account.to_string()).execute(pool).await.unwrap();
    let actor = Actor {
        id: account,
        username: account.to_string(),
        display_name: "lock test".into(),
        platform_admin: true,
        csrf: String::new(),
        session_hash: String::new(),
        request_id: Uuid::new_v4().to_string(),
        browser: false,
        wecom_authenticated: false,
        wecom_binding_revision: 0,
    };
    let created = Service(pool.clone())
        .manage(
            &actor,
            "source-credentials",
            None,
            "POST",
            Some(
                serde_json::from_value(json!({
                    "unit_name":"lock test", "status":"active",
                    "valid_from":chrono::Utc::now()-chrono::Duration::hours(1), "valid_until":null,
                }))
                .unwrap(),
            ),
            1,
            "",
            "",
            None,
        )
        .await
        .unwrap();
    let key = created["id"].as_str().unwrap().to_owned();
    let repo = SourceRepository(pool.clone());
    let source = repo.caller_for_key(&key).await.unwrap();
    let material = repo.deliver(&key, "lock-test").await.unwrap();
    (actor, key, material, source)
}

fn signed(
    key: &str,
    material: &str,
    path: &str,
    nonce: Uuid,
    identity: Uuid,
    body: &[u8],
) -> Signed {
    let timestamp = chrono::Utc::now().timestamp().to_string();
    let method = if path.contains("source-receipts/") {
        "GET"
    } else {
        "POST"
    };
    Signed {
        key_id: key.into(),
        signature: sign(
            &secret(material).unwrap(),
            &canonical(
                key,
                method,
                path,
                &timestamp,
                &nonce.to_string(),
                &identity.to_string(),
                body,
            ),
        ),
        timestamp,
        nonce,
        identity,
        method: method.into(),
        path: path.into(),
        request_id: Uuid::new_v4().to_string(),
    }
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL"]
async fn hot_cache_reads_ignore_refresh_and_expired_row_locks() {
    let db = Database::new().await;
    sqlx::query("INSERT INTO platform_cache(key,value,expires_at) VALUES('hot','valid',now()+interval '1 hour'),('expired','old',now()-interval '1 hour')")
        .execute(&db.pool).await.unwrap();
    let mut locked = db.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('hot'))")
        .execute(&mut *locked)
        .await
        .unwrap();
    sqlx::query("SELECT key FROM platform_cache WHERE key='expired' FOR UPDATE")
        .fetch_one(&mut *locked)
        .await
        .unwrap();
    let value = timeout(
        Duration::from_secs(2),
        CacheRepository(db.pool.clone())
            .cached_or_fetch("hot", || async { panic!("valid cache must not refresh") }),
    )
    .await
    .expect("hot read waited for an unrelated lock")
    .unwrap();
    assert_eq!(value, "valid");
    locked.rollback().await.unwrap();
    db.close().await;
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL"]
async fn concurrent_misses_recheck_under_the_refresh_lock() {
    let db = Database::new().await;
    sqlx::query("INSERT INTO platform_cache(key,value,expires_at) VALUES('refresh','expired',now()-interval '1 hour')")
        .execute(&db.pool).await.unwrap();
    let mut locked = db.pool.begin().await.unwrap();
    let blocker: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *locked)
        .await
        .unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('refresh'))")
        .execute(&mut *locked)
        .await
        .unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let mut readers = Vec::new();
    for _ in 0..6 {
        let repo = CacheRepository(db.pool.clone());
        let calls = calls.clone();
        readers.push(tokio::spawn(async move {
            repo.cached_or_fetch("refresh", || async {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok(("new-token".into(), 60))
            })
            .await
            .unwrap()
        }));
    }
    wait_for_blocked(&db.pool, blocker, 6).await;
    locked.commit().await.unwrap();
    for reader in readers {
        assert_eq!(
            timeout(Duration::from_secs(5), reader)
                .await
                .unwrap()
                .unwrap(),
            "new-token"
        );
    }
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let repo = CacheRepository(db.pool.clone());
    repo.expire_token("refresh", "expired").await.unwrap();
    assert_eq!(
        repo.cached_or_fetch("refresh", || async {
            panic!("wrong token must not invalidate current cache")
        })
        .await
        .unwrap(),
        "new-token"
    );
    repo.expire_token("refresh", "new-token").await.unwrap();
    assert!(
        repo.cached_or_fetch("refresh", || async {
            Err(wekeeper_api::business::Error::Unavailable)
        })
        .await
        .is_err()
    );
    assert_eq!(
        timeout(
            Duration::from_secs(2),
            repo.cached_or_fetch("refresh", || async { Ok(("recovered".into(), 60)) })
        )
        .await
        .unwrap()
        .unwrap(),
        "recovered"
    );
    db.close().await;
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL"]
async fn slow_refresh_does_not_block_other_keys_or_cache_maintenance() {
    let db = Database::new().await;
    sqlx::query("INSERT INTO platform_cache(key,value,expires_at) VALUES('hot','valid',now()+interval '1 hour'),('expired','old',now()-interval '1 hour')")
        .execute(&db.pool).await.unwrap();
    let repo = CacheRepository(db.pool.clone());
    let refresher = repo.clone();
    let (started, ready) = oneshot::channel();
    let (release, released) = oneshot::channel();
    let refresh = tokio::spawn(async move {
        refresher
            .cached_or_fetch("slow", || async {
                started.send(()).unwrap();
                released.await.unwrap();
                Ok(("fresh".into(), 30))
            })
            .await
            .unwrap()
    });
    timeout(Duration::from_secs(2), ready)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        timeout(
            Duration::from_secs(2),
            repo.cached_or_fetch("hot", || async { panic!("unexpected refresh") })
        )
        .await
        .unwrap()
        .unwrap(),
        "valid"
    );
    assert_eq!(
        timeout(Duration::from_secs(2), repo.cleanup_expired_cache())
            .await
            .unwrap()
            .unwrap(),
        1
    );
    release.send(()).unwrap();
    assert_eq!(refresh.await.unwrap(), "fresh");
    db.close().await;
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL"]
async fn cache_maintenance_is_bounded_and_skips_locked_rows() {
    let db = Database::new().await;
    sqlx::query("INSERT INTO platform_cache(key,value,expires_at) SELECT 'expired-'||generate_series,'old',now()-interval '1 hour' FROM generate_series(1,102)")
        .execute(&db.pool).await.unwrap();
    sqlx::query("INSERT INTO platform_cache(key,value,expires_at) VALUES('live','valid',now()+interval '1 hour')")
        .execute(&db.pool).await.unwrap();
    let mut locked = db.pool.begin().await.unwrap();
    sqlx::query("SELECT key FROM platform_cache WHERE key='expired-1' FOR UPDATE")
        .fetch_one(&mut *locked)
        .await
        .unwrap();
    let repo = CacheRepository(db.pool.clone());
    assert_eq!(
        timeout(Duration::from_secs(2), repo.cleanup_expired_cache())
            .await
            .unwrap()
            .unwrap(),
        100
    );
    assert_eq!(repo.cleanup_expired_cache().await.unwrap(), 1);
    assert_eq!(repo.cleanup_expired_cache().await.unwrap(), 0);
    locked.rollback().await.unwrap();
    assert_eq!(repo.cleanup_expired_cache().await.unwrap(), 1);
    let remaining: Vec<String> = sqlx::query_scalar("SELECT key FROM platform_cache")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    assert_eq!(remaining, ["live"]);
    db.close().await;
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL and source encryption key"]
async fn secret_reads_allow_usage_updates_and_keep_control_write_ordering() {
    let db = Database::new().await;
    let (actor, key, material, source) = fixture(&db.pool).await;
    let mut usage = db.pool.begin().await.unwrap();
    sqlx::query("UPDATE source_credentials SET last_used_at=clock_timestamp() WHERE key_id=$1")
        .bind(&key)
        .execute(&mut *usage)
        .await
        .unwrap();
    let mut readers = Vec::new();
    for _ in 0..3 {
        let repo = SourceRepository(db.pool.clone());
        let mut actor = actor.clone();
        actor.request_id = Uuid::new_v4().to_string();
        let key = key.clone();
        readers.push(tokio::spawn(async move {
            repo.reveal_secret(&actor, &key).await.unwrap()
        }));
    }
    for reader in readers {
        assert_eq!(
            timeout(Duration::from_secs(2), reader)
                .await
                .expect("secret read blocked credential usage")
                .unwrap()
                .secret,
            material
        );
    }
    usage.rollback().await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM source_access_audit WHERE key_id=$1 AND action='source.credential.secret_reveal'")
        .bind(&key).fetch_one(&db.pool).await.unwrap();
    assert_eq!(count, 3);
    let mut forbidden = actor.clone();
    forbidden.platform_admin = false;
    assert_eq!(
        SourceRepository(db.pool.clone())
            .reveal_secret(&forbidden, &key)
            .await
            .err()
            .unwrap()
            .0,
        "forbidden"
    );
    let mut deletion = db.pool.begin().await.unwrap();
    let blocker: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *deletion)
        .await
        .unwrap();
    sqlx::query("SELECT source_id FROM source_callers WHERE source_id=$1 FOR UPDATE")
        .bind(source)
        .fetch_one(&mut *deletion)
        .await
        .unwrap();
    let repo = SourceRepository(db.pool.clone());
    let lookup = key.clone();
    let reader = tokio::spawn(async move { repo.reveal_secret(&actor, &lookup).await });
    wait_for_blocked(&db.pool, blocker, 1).await;
    sqlx::query("DELETE FROM source_credentials WHERE key_id=$1")
        .bind(&key)
        .execute(&mut *deletion)
        .await
        .unwrap();
    deletion.commit().await.unwrap();
    assert_eq!(reader.await.unwrap().err().unwrap().0, "not_found");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM source_access_audit WHERE key_id=$1 AND action='source.credential.secret_reveal'")
        .bind(&key).fetch_one(&db.pool).await.unwrap();
    assert_eq!(count, 3);
    db.close().await;
}

#[tokio::test]
#[ignore = "requires isolated WEKEEPER_TEST_DATABASE_URL and source encryption key"]
async fn source_queries_do_not_cleanup_nonces_and_background_cleanup_is_bounded() {
    let db = Database::new().await;
    let (_, key, material, _) = fixture(&db.pool).await;
    let (_, other_key, _, other_source) = fixture(&db.pool).await;
    sqlx::query("INSERT INTO source_request_nonces(key_id,source_id,nonce,expires_at,created_at) SELECT $1,$2,md5(generate_series::text)::uuid,now()-interval '1 hour',now()-interval '2 hours' FROM generate_series(1,1002)")
        .bind(&other_key).bind(other_source).execute(&db.pool).await.unwrap();
    let mut locked = db.pool.begin().await.unwrap();
    sqlx::query("SELECT nonce FROM source_request_nonces WHERE key_id=$1 FOR UPDATE")
        .bind(&other_key)
        .fetch_all(&mut *locked)
        .await
        .unwrap();
    let repo = SourceRepository(db.pool.clone());
    let identity = Uuid::new_v4();
    let nonce = Uuid::new_v4();
    let path = "/api/v2/source-authentications";
    let body = serde_json::to_vec(
        &json!({"data":{"type":"source-authentications","id":identity,"attributes":{}}}),
    )
    .unwrap();
    timeout(
        Duration::from_secs(2),
        repo.machine(
            signed(&key, &material, path, nonce, identity, &body),
            body.clone(),
        ),
    )
    .await
    .expect("authentication blocked on another source's expired nonce cleanup")
    .unwrap();
    assert_eq!(
        repo.machine(
            signed(&key, &material, path, nonce, identity, &body),
            body.clone()
        )
        .await
        .unwrap_err()
        .0,
        "replay_detected"
    );
    let receipt_path = format!("/api/v2/source-receipts/{}", Uuid::new_v4());
    let receipt_nonce = Uuid::new_v4();
    assert_eq!(
        timeout(
            Duration::from_secs(2),
            repo.machine(
                signed(&key, &material, &receipt_path, receipt_nonce, identity, b""),
                vec![]
            )
        )
        .await
        .expect("receipt lookup blocked on nonce cleanup")
        .unwrap_err()
        .0,
        "receipt_not_found"
    );
    assert_eq!(
        repo.machine(
            signed(&key, &material, &receipt_path, receipt_nonce, identity, b""),
            vec![]
        )
        .await
        .unwrap_err()
        .0,
        "replay_detected"
    );
    assert_eq!(repo.cleanup_expired_nonces().await.unwrap(), 0);
    locked.rollback().await.unwrap();
    let mut locked = db.pool.begin().await.unwrap();
    sqlx::query("SELECT nonce FROM source_request_nonces WHERE key_id=$1 AND nonce=md5('1')::uuid FOR UPDATE")
        .bind(&other_key).fetch_one(&mut *locked).await.unwrap();
    assert_eq!(repo.cleanup_expired_nonces().await.unwrap(), 1000);
    assert_eq!(repo.cleanup_expired_nonces().await.unwrap(), 1);
    assert_eq!(repo.cleanup_expired_nonces().await.unwrap(), 0);
    locked.rollback().await.unwrap();
    assert_eq!(repo.cleanup_expired_nonces().await.unwrap(), 1);
    let remaining: i64 =
        sqlx::query_scalar("SELECT count(*) FROM source_request_nonces WHERE key_id=$1")
            .bind(&key)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(remaining, 2);
    db.close().await;
}
