use crate::business::{Error, Result};
use std::{
    future::Future,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::time::Instant;

pub(crate) const REQUEST_BUDGET: Duration = Duration::from_secs(10);
pub(crate) const STATEMENT_BUDGET: Duration = Duration::from_secs(5);

tokio::task_local! {
    static CURRENT: Context;
}

#[derive(Clone)]
pub(crate) struct Context {
    started: Instant,
    deadline: Instant,
    stage: Arc<Mutex<&'static str>>,
}

impl Context {
    pub(crate) fn new(budget: Duration) -> Self {
        let started = Instant::now();
        Self {
            started,
            deadline: started + budget,
            stage: Arc::new(Mutex::new("authenticate")),
        }
    }

    pub(crate) fn current() -> Option<Self> {
        CURRENT.try_with(Clone::clone).ok()
    }

    pub(crate) fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    pub(crate) fn stage(&self) -> &'static str {
        *self.stage.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn remaining(&self) -> Duration {
        self.deadline.saturating_duration_since(Instant::now())
    }

    pub(crate) async fn scope<T>(&self, future: impl Future<Output = T>) -> T {
        CURRENT.scope(self.clone(), future).await
    }

    pub(crate) async fn run<T>(
        &self,
        stage: &'static str,
        future: impl Future<Output = Result<T>>,
    ) -> Result<T> {
        *self.stage.lock().unwrap_or_else(|error| error.into_inner()) = stage;
        let started = Instant::now();
        tracing::debug!(statistics_stage = stage, "message statistics stage started");
        match tokio::time::timeout_at(self.deadline, future).await {
            Ok(result) => {
                if result.is_err() {
                    tracing::error!(
                        statistics_stage = stage,
                        statement_label = stage,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        request_elapsed_ms = self.elapsed_ms(),
                        "message statistics stage failed"
                    );
                } else {
                    tracing::debug!(
                        statistics_stage = stage,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        request_elapsed_ms = self.elapsed_ms(),
                        "message statistics stage completed"
                    );
                }
                result
            }
            Err(_) => {
                let stage = self.stage();
                tracing::error!(
                    statistics_stage = stage,
                    statement_label = stage,
                    elapsed_ms = started.elapsed().as_millis() as u64,
                    request_elapsed_ms = self.elapsed_ms(),
                    error_kind = "deadline",
                    "message statistics deadline exceeded"
                );
                Err(Error::StatisticsTimeout)
            }
        }
    }
}

pub(crate) async fn within<T>(
    operation: &'static str,
    request_id: &str,
    future: impl Future<Output = Result<T>>,
) -> Result<T> {
    use tracing::Instrument;
    let context = Context::current().unwrap_or_else(|| Context::new(REQUEST_BUDGET));
    let span = tracing::info_span!("message_statistics_operation", operation, request_id);
    context.scope(future.instrument(span)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stages_share_one_deadline_instead_of_restarting_the_budget() {
        let context = Context::new(Duration::from_millis(70));
        let result = context
            .scope(async {
                context
                    .run("first", async {
                        tokio::time::sleep(Duration::from_millis(40)).await;
                        Ok(())
                    })
                    .await?;
                context
                    .run("second", async {
                        tokio::time::sleep(Duration::from_millis(40)).await;
                        Ok(())
                    })
                    .await
            })
            .await;
        assert!(matches!(result, Err(Error::StatisticsTimeout)));
        assert_eq!(context.stage(), "second");
    }
}
