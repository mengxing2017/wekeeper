use crate::{
    business::{Error, Result},
    message_statistics::execution::{Context, REQUEST_BUDGET, STATEMENT_BUDGET},
};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::{future::Future, time::Instant};

pub(crate) trait StatisticsQuery<T>:
    Future<Output = std::result::Result<T, sqlx::Error>> + Send + Sized
{
    fn statistics_stage(self, stage: &'static str) -> impl Future<Output = Result<T>> + Send {
        query(stage, self)
    }
}

impl<T, Query> StatisticsQuery<T> for Query where
    Query: Future<Output = std::result::Result<T, sqlx::Error>> + Send
{
}

pub(crate) async fn configure_limits(
    connection: &mut sqlx::PgConnection,
    stage: &'static str,
) -> Result<()> {
    let remaining = Context::current()
        .map(|context| context.remaining())
        .unwrap_or(REQUEST_BUDGET);
    let statement_ms = remaining.min(STATEMENT_BUDGET).as_millis().max(1);
    sqlx::query(
        "SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true), \
         set_config('jit','off',true)",
    )
    .bind(format!("{statement_ms}ms"))
    .bind(format!("{}ms", remaining.as_millis().clamp(1, 1000)))
    .execute(connection)
    .statistics_stage(stage)
    .await?;
    Ok(())
}

async fn query<T>(
    stage: &'static str,
    query: impl Future<Output = std::result::Result<T, sqlx::Error>> + Send,
) -> Result<T> {
    let context = Context::current().unwrap_or_else(|| Context::new(REQUEST_BUDGET));
    let started = Instant::now();
    context
        .run(stage, async {
            match tokio::time::timeout(context.remaining().min(STATEMENT_BUDGET), query).await {
                Ok(Ok(value)) => Ok(value),
                Ok(Err(error)) => {
                    let database = error.as_database_error();
                    let sqlstate = database.and_then(|error| error.code());
                    let timeout = database.is_some_and(|error| {
                        matches!(sqlstate.as_deref(), Some("57014" | "55P03"))
                            && (error.message().contains("statement timeout")
                                || error.message().contains("lock timeout"))
                    });
                    let error_kind = match &error {
                        sqlx::Error::Database(_)
                            if timeout && sqlstate.as_deref() == Some("55P03") =>
                        {
                            "lock_timeout"
                        }
                        sqlx::Error::Database(_) if timeout => "statement_timeout",
                        sqlx::Error::Database(_) => "database",
                        sqlx::Error::PoolTimedOut => "pool_timeout",
                        sqlx::Error::PoolClosed => "pool_closed",
                        sqlx::Error::Io(_) | sqlx::Error::Tls(_) => "connection",
                        sqlx::Error::Decode(_) | sqlx::Error::ColumnDecode { .. } => "decode",
                        _ => "driver",
                    };
                    tracing::error!(
                        statistics_stage = stage,
                        statement_label = stage,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        request_elapsed_ms = context.elapsed_ms(),
                        sqlstate = sqlstate.as_deref().unwrap_or(""),
                        error_kind,
                        "message statistics database stage failed"
                    );
                    if timeout {
                        Err(Error::StatisticsTimeout)
                    } else {
                        Err(error.into())
                    }
                }
                Err(_) => {
                    tracing::error!(
                        statistics_stage = stage,
                        statement_label = stage,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        request_elapsed_ms = context.elapsed_ms(),
                        error_kind = "statement_budget",
                        "message statistics database stage exceeded budget"
                    );
                    Err(Error::StatisticsTimeout)
                }
            }
        })
        .await
}

pub(super) fn decode<T: DeserializeOwned>(value: Value) -> Result<T> {
    let started = Instant::now();
    let context = Context::current();
    serde_json::from_value(value).map_err(|error| {
        let stage = context.as_ref().map(|context| context.stage()).unwrap_or("decode");
        tracing::error!(statistics_stage = stage, statement_label = stage, elapsed_ms = started.elapsed().as_millis() as u64, request_elapsed_ms = context.as_ref().map(Context::elapsed_ms), output_type = std::any::type_name::<T>(), error_kind = "json_decode", error_category = ?error.classify(), "message statistics result decoding failed");
        Error::Database(format!("message statistics result decoding failed: {}", std::any::type_name::<T>()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::message_statistics::test_support::LogBuffer;
    use std::borrow::Cow;
    use tracing::{Instrument, instrument::WithSubscriber};

    #[derive(Debug)]
    struct CanceledQuery(&'static str);

    impl std::fmt::Display for CanceledQuery {
        fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str(self.0)
        }
    }
    impl std::error::Error for CanceledQuery {}
    impl sqlx::error::DatabaseError for CanceledQuery {
        fn message(&self) -> &str {
            self.0
        }
        fn code(&self) -> Option<Cow<'_, str>> {
            Some(Cow::Borrowed("57014"))
        }
        fn as_error(&self) -> &(dyn std::error::Error + Send + Sync + 'static) {
            self
        }
        fn as_error_mut(&mut self) -> &mut (dyn std::error::Error + Send + Sync + 'static) {
            self
        }
        fn into_error(self: Box<Self>) -> Box<dyn std::error::Error + Send + Sync + 'static> {
            self
        }
        fn kind(&self) -> sqlx::error::ErrorKind {
            sqlx::error::ErrorKind::Other
        }
    }

    #[tokio::test]
    async fn timeout_records_stage_sqlstate_request_and_timings_without_values() {
        let logs = LogBuffer::default();
        let result = async {
            let span = tracing::info_span!(
                "message_statistics",
                operation = "create",
                endpoint = "/api/v2/admin/message-statistics/queries",
                request_id = "statistics-timeout-request"
            );
            async {
                Err::<(), _>(sqlx::Error::Database(Box::new(CanceledQuery(
                    "canceling statement due to statement timeout; private-query-value",
                ))))
            }
            .statistics_stage("prepare_stats_t")
            .instrument(span)
            .await
        }
        .with_subscriber(logs.dispatch())
        .await;
        assert!(matches!(result, Err(Error::StatisticsTimeout)));
        let events = logs.events();
        let event = events
            .iter()
            .find(|event| event["fields"]["message"] == "message statistics database stage failed")
            .unwrap();
        assert_eq!(event["fields"]["statement_label"], "prepare_stats_t");
        assert_eq!(event["fields"]["statistics_stage"], "prepare_stats_t");
        assert_eq!(event["fields"]["sqlstate"], "57014");
        assert!(event["fields"]["elapsed_ms"].is_u64());
        assert!(event["fields"]["request_elapsed_ms"].is_u64());
        assert_eq!(
            event["span"]["endpoint"],
            "/api/v2/admin/message-statistics/queries"
        );
        assert_eq!(event["span"]["request_id"], "statistics-timeout-request");
        assert!(
            !events
                .iter()
                .any(|event| event.to_string().contains("private-query-value"))
        );
    }

    #[tokio::test]
    async fn manual_cancellation_and_pool_errors_are_not_classified_as_statement_timeouts() {
        let logs = LogBuffer::default();
        async {
            let manual = async {
                Err::<(), _>(sqlx::Error::Database(Box::new(CanceledQuery(
                    "canceling statement due to user request",
                ))))
            }
            .statistics_stage("summary")
            .await;
            assert!(matches!(manual, Err(Error::Database(_))));
            let pool = async { Err::<(), _>(sqlx::Error::PoolTimedOut) }
                .statistics_stage("pool_acquire")
                .await;
            assert!(matches!(pool, Err(Error::Database(_))));
        }
        .with_subscriber(logs.dispatch())
        .await;
        assert!(
            logs.events()
                .iter()
                .any(|event| event["fields"]["error_kind"] == "pool_timeout")
        );
    }

    #[tokio::test]
    async fn decoding_failure_keeps_query_stage_without_logging_result_values() {
        use axum::response::IntoResponse;
        let logs = LogBuffer::default();
        let context = Context::new(REQUEST_BUDGET);
        let result = context
            .scope(async {
                async { Ok::<_, sqlx::Error>(()) }
                    .statistics_stage("summary")
                    .await?;
                decode::<u64>(Value::String("private-result-value".into()))
            })
            .with_subscriber(logs.dispatch())
            .await;
        assert!(matches!(&result, Err(Error::Database(_))));
        async { result.unwrap_err().into_response() }
            .with_subscriber(logs.dispatch())
            .await;
        let events = logs.events();
        let event = events
            .iter()
            .find(|event| event["fields"]["error_kind"] == "json_decode")
            .unwrap();
        assert_eq!(event["fields"]["statistics_stage"], "summary");
        assert!(
            !events
                .iter()
                .any(|event| event.to_string().contains("private-result-value"))
        );
    }
}
