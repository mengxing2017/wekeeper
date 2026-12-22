use super::diagnostics::StatisticsQuery;
use crate::business::Result;
use sqlx::{
    Connection, PgConnection, PgPool, Postgres, pool::PoolConnection, postgres::PgConnectOptions,
};
use std::{
    ops::{Deref, DerefMut},
    sync::Arc,
    time::Duration,
};
use tracing::Instrument;

pub(crate) struct ManagedConnection {
    connection: Option<PoolConnection<Postgres>>,
    options: Arc<PgConnectOptions>,
    pid: Option<i32>,
}

impl ManagedConnection {
    pub(crate) async fn acquire(pool: &PgPool) -> Result<Self> {
        let connection = pool.acquire().statistics_stage("pool_acquire").await?;
        let mut managed = Self {
            connection: Some(connection),
            options: pool.connect_options(),
            pid: None,
        };
        managed.pid = Some(
            sqlx::query_scalar("SELECT pg_backend_pid()")
                .fetch_one(&mut *managed)
                .statistics_stage("backend_identity")
                .await?,
        );
        Ok(managed)
    }

    pub(crate) fn release(mut self) {
        self.connection.take();
    }
}

impl Deref for ManagedConnection {
    type Target = PgConnection;
    fn deref(&self) -> &Self::Target {
        self.connection.as_ref().unwrap()
    }
}

impl DerefMut for ManagedConnection {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.connection.as_mut().unwrap()
    }
}

impl Drop for ManagedConnection {
    fn drop(&mut self) {
        let Some(connection) = self.connection.take() else {
            return;
        };
        let options = self.options.clone();
        let pid = self.pid;
        tokio::spawn(
            async move {
                let cleanup = async {
                    if let Some(pid) = pid {
                        let mut cancel = PgConnection::connect_with(&options).await?;
                        sqlx::query("SELECT pg_cancel_backend($1)")
                            .bind(pid)
                            .execute(&mut cancel)
                            .await?;
                        cancel.close().await?;
                    }
                    Ok::<_, sqlx::Error>(())
                };
                match tokio::time::timeout(Duration::from_secs(2), cleanup).await {
                    Ok(Ok(())) => {
                        tracing::debug!("message statistics canceled connection discarded")
                    }
                    _ => tracing::error!(
                        statistics_stage = "cleanup",
                        error_kind = "cancel_failed",
                        "message statistics connection cancellation did not complete"
                    ),
                }
                drop(connection.detach());
            }
            .in_current_span(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{business::Error, message_statistics::execution::Context};
    use sqlx::postgres::PgPoolOptions;

    #[tokio::test]
    #[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
    async fn deadline_cancels_the_backend_and_releases_a_single_connection_pool() {
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated test database required");
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        let observer = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        let mut pid = 0;
        let context = Context::new(Duration::from_millis(150));
        let result = context
            .scope(async {
                let mut connection = ManagedConnection::acquire(&pool).await?;
                pid = connection.pid.unwrap();
                sqlx::query("SELECT pg_sleep(30)")
                    .execute(&mut *connection)
                    .statistics_stage("controlled_slow_query")
                    .await?;
                connection.release();
                Ok::<_, Error>(())
            })
            .await;
        assert!(matches!(result, Err(Error::StatisticsTimeout)));
        let cleaned=tokio::time::timeout(Duration::from_secs(3),async {
            loop {
                let active:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND state='active' AND query LIKE '%pg_sleep%')").bind(pid).fetch_one(&observer).await.unwrap();
                if !active {break;}
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }).await;
        assert!(cleaned.is_ok(), "canceled statistics SQL remained active");
        let value: i32 = tokio::time::timeout(
            Duration::from_secs(3),
            sqlx::query_scalar("SELECT 1").fetch_one(&pool),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(value, 1);
        pool.close().await;
        observer.close().await;
    }

    #[tokio::test]
    #[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
    async fn statistics_jit_setting_is_local_to_the_transaction() {
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated test database required");
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        sqlx::query("SET jit = on").execute(&pool).await.unwrap();

        for commit in [true, false] {
            let mut transaction = pool.begin().await.unwrap();
            super::super::diagnostics::configure_limits(&mut transaction, "set_limits")
                .await
                .unwrap();
            let inside: String = sqlx::query_scalar("SHOW jit")
                .fetch_one(&mut *transaction)
                .await
                .unwrap();
            assert_eq!(inside, "off");
            if commit {
                transaction.commit().await.unwrap();
            } else {
                transaction.rollback().await.unwrap();
            }
            let outside: String = sqlx::query_scalar("SHOW jit")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(outside, "on");
        }
        pool.close().await;
    }

    #[tokio::test]
    #[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
    async fn server_statement_timeout_is_classified_and_local_settings_do_not_leak() {
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated test database required");
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        let context = Context::new(Duration::from_secs(2));
        context
            .scope(async {
                let before: String = sqlx::query_scalar("SHOW statement_timeout")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
                let mut connection = ManagedConnection::acquire(&pool).await.unwrap();
                let mut transaction = connection.begin().await.unwrap();
                sqlx::query("SET LOCAL statement_timeout='25ms'")
                    .execute(&mut *transaction)
                    .await
                    .unwrap();
                transaction
                    .commit()
                    .statistics_stage("commit")
                    .await
                    .unwrap();
                connection.release();
                let after: String = sqlx::query_scalar("SHOW statement_timeout")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
                assert_eq!(before, after);
                let mut connection = ManagedConnection::acquire(&pool).await.unwrap();
                let mut transaction = connection.begin().await.unwrap();
                sqlx::query("SET LOCAL statement_timeout='25ms'")
                    .execute(&mut *transaction)
                    .await
                    .unwrap();
                let result = sqlx::query("SELECT pg_sleep(1)")
                    .execute(&mut *transaction)
                    .statistics_stage("controlled_server_timeout")
                    .await;
                assert!(matches!(result, Err(Error::StatisticsTimeout)));
            })
            .await;
        pool.close().await;
    }

    #[tokio::test]
    #[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
    async fn server_lock_timeout_records_its_distinct_sqlstate_and_stage() {
        use crate::message_statistics::test_support::LogBuffer;
        use tracing::instrument::WithSubscriber;
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated test database required");
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .unwrap();
        let mut holder = pool.begin().await.unwrap();
        let key = uuid::Uuid::new_v4().as_u128() as i64;
        sqlx::query("SELECT pg_advisory_xact_lock($1)")
            .bind(key)
            .execute(&mut *holder)
            .await
            .unwrap();
        let context = Context::new(Duration::from_secs(2));
        let logs = LogBuffer::default();
        let result = context
            .scope(async {
                let mut connection = ManagedConnection::acquire(&pool).await?;
                let mut transaction = connection.begin().await?;
                sqlx::query("SET LOCAL lock_timeout='25ms'")
                    .execute(&mut *transaction)
                    .await?;
                sqlx::query("SELECT pg_advisory_xact_lock($1)")
                    .bind(key)
                    .execute(&mut *transaction)
                    .statistics_stage("controlled_lock_wait")
                    .await
            })
            .with_subscriber(logs.dispatch())
            .await;
        assert!(matches!(result, Err(Error::StatisticsTimeout)));
        assert!(
            logs.events()
                .iter()
                .any(|event| event["fields"]["sqlstate"] == "55P03"
                    && event["fields"]["error_kind"] == "lock_timeout"
                    && event["fields"]["statement_label"] == "controlled_lock_wait")
        );
        holder.rollback().await.unwrap();
        pool.close().await;
    }

    #[tokio::test]
    #[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
    async fn directory_validation_during_statistics_authentication_uses_the_same_deadline() {
        use crate::integrations::south::{
            adapter::directory_postgres::Repository, port::DirectoryStore,
        };
        use crate::message_statistics::test_support::LogBuffer;
        use tracing::instrument::WithSubscriber;
        let url = std::env::var("WEKEEPER_TEST_DATABASE_URL")
            .expect("explicit isolated test database required");
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .unwrap();
        crate::database::migrate(&pool).await.unwrap();
        let mut holder = pool.begin().await.unwrap();
        sqlx::query("LOCK TABLE wecom_directory_state IN ACCESS EXCLUSIVE MODE")
            .execute(&mut *holder)
            .await
            .unwrap();
        let context = Context::new(Duration::from_millis(150));
        let logs = LogBuffer::default();
        let result = context
            .scope(
                Repository(pool.clone()).configure("statistics-test-corp", "statistics-test-scope"),
            )
            .with_subscriber(logs.dispatch())
            .await;
        assert!(matches!(result, Err(Error::StatisticsTimeout)));
        assert_eq!(context.stage(), "authenticate_directory_initialize");
        assert!(
            logs.events()
                .iter()
                .any(|event| event["fields"]["statement_label"]
                    == "authenticate_directory_initialize")
        );
        holder.rollback().await.unwrap();
        pool.close().await;
    }
}
