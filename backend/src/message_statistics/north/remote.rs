use crate::message_statistics::execution::{Context, REQUEST_BUDGET};
use crate::{
    bootstrap::Application,
    business::{Actor, Result, require},
    http::jsonapi::{ApiResponse, Input, singleton},
    message_statistics::{
        domain::{DetailFilter, Filter, Module},
        north::local::Statistics,
        south::adapter::postgres::Repository,
    },
};
use axum::{
    Router,
    extract::{Path, Query, Request, State},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use tracing::Instrument;
use uuid::Uuid;

async fn observe(request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let (operation, endpoint) = if path.ends_with("/details") {
        (
            "details",
            "/api/v2/admin/message-statistics/queries/{id}/details",
        )
    } else if path.ends_with("/breakdowns") {
        (
            "breakdowns",
            "/api/v2/admin/message-statistics/queries/{id}/breakdowns",
        )
    } else if path.ends_with("/exports") {
        (
            "export",
            "/api/v2/admin/message-statistics/queries/{id}/exports",
        )
    } else if path.starts_with("/api/v2/admin/message-statistics/modules/") {
        (
            "create",
            "/api/v2/admin/message-statistics/modules/{module}/queries",
        )
    } else {
        ("overview", "/api/v2/admin/message-statistics/queries/{id}")
    };
    let request_id: String = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let span = tracing::info_span!("message_statistics", operation, endpoint, method = %request.method(), request_id, statistics_module = tracing::field::Empty);
    let context = Context::new(REQUEST_BUDGET);
    async {
        let response = context
            .scope(context.run("authenticate", async { Ok(next.run(request).await) }))
            .await
            .unwrap_or_else(IntoResponse::into_response);
        if response.status().is_server_error() {
            tracing::error!(
                statistics_stage = context.stage(),
                status = response.status().as_u16(),
                request_elapsed_ms = context.elapsed_ms(),
                "message statistics request failed"
            );
        } else {
            tracing::debug!(
                status = response.status().as_u16(),
                request_elapsed_ms = context.elapsed_ms(),
                "message statistics request completed"
            );
        }
        response
    }
    .instrument(span)
    .await
}
async fn create(
    State(app): State<Application>,
    actor: Actor,
    Path(module): Path<Module>,
    input: Input,
) -> Result<ApiResponse> {
    tracing::Span::current().record("statistics_module", tracing::field::debug(module));
    let filter: Filter = input.decode("message-statistics-queries")?;
    let result = Statistics(Repository(app.pool))
        .create_snapshot(&actor, filter, Some(module))
        .await?;
    Ok(singleton(
        "message-statistics-queries",
        result.overview.id,
        result.projection()?,
    ))
}
async fn overview(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse> {
    let result = Statistics(Repository(app.pool))
        .snapshot(&actor, id)
        .await?;
    Ok(singleton(
        "message-statistics-queries",
        id,
        result.projection()?,
    ))
}
async fn details(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Query(filter): Query<DetailFilter>,
) -> Result<ApiResponse> {
    Ok(singleton(
        "message-statistics-details",
        id,
        Statistics(Repository(app.pool))
            .details(&actor, id, filter)
            .await?,
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BreakdownFilter {
    dimension: String,
    page: Option<usize>,
}
async fn breakdowns(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Query(filter): Query<BreakdownFilter>,
) -> Result<ApiResponse> {
    require(
        matches!(filter.dimension.as_str(), "unit" | "channel"),
        "分组不合法",
    )?;
    let page = filter.page.unwrap_or(1);
    require((1..=100000).contains(&page), "页码不合法")?;
    let data = Statistics(Repository(app.pool))
        .snapshot(&actor, id)
        .await?;
    require(
        data.module
            == Some(if filter.dimension == "unit" {
                Module::Units
            } else {
                Module::SendingChannels
            }),
        "分组不属于当前统计模块",
    )?;
    let data = data.overview;
    let groups = if filter.dimension == "unit" {
        data.units
    } else {
        data.channels
    };
    let has_more = groups.len() > page * 30;
    Ok(singleton(
        "message-statistics-breakdowns",
        id,
        json!({"items":groups.into_iter().skip((page-1)*30).take(30).collect::<Vec<_>>(),"has_more":has_more}),
    ))
}
async fn export(
    State(app): State<Application>,
    actor: Actor,
    Path(id): Path<Uuid>,
    input: Input,
) -> Result<ApiResponse> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Empty {}
    let _: Empty = input.decode("message-statistics-exports")?;
    Ok(singleton(
        "message-statistics-exports",
        id,
        Statistics(Repository(app.pool)).export(&actor, id).await?,
    ))
}
pub fn router() -> Router<Application> {
    Router::new()
        .route(
            "/api/v2/admin/message-statistics/modules/{module}/queries",
            post(create),
        )
        .route(
            "/api/v2/admin/message-statistics/queries/{id}",
            get(overview),
        )
        .route(
            "/api/v2/admin/message-statistics/queries/{id}/breakdowns",
            get(breakdowns),
        )
        .route(
            "/api/v2/admin/message-statistics/queries/{id}/details",
            get(details),
        )
        .route(
            "/api/v2/admin/message-statistics/queries/{id}/exports",
            post(export),
        )
        .route_layer(middleware::from_fn(observe))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{business::Error, message_statistics::test_support::LogBuffer};
    use tower::ServiceExt;
    use tracing::instrument::WithSubscriber;

    #[tokio::test]
    async fn timeout_has_a_real_jsonapi_contract_and_route_request_context() {
        let logs = LogBuffer::default();
        let response = async {
            Router::new()
                .route(
                    "/api/v2/admin/message-statistics/modules/receiving-trend/queries",
                    post(|| async { Error::StatisticsTimeout }),
                )
                .route_layer(middleware::from_fn(observe))
                .oneshot(
                    Request::builder()
                        .method("POST")
                        .uri("/api/v2/admin/message-statistics/modules/receiving-trend/queries")
                        .header("x-request-id", "statistics-route-request")
                        .body(axum::body::Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap()
        }
        .with_subscriber(logs.dispatch())
        .await;
        assert_eq!(
            response.status(),
            axum::http::StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            response.headers()[axum::http::header::CONTENT_TYPE],
            "application/vnd.api+json"
        );
        let body: serde_json::Value = serde_json::from_slice(
            &axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(body["errors"][0]["status"], "503");
        assert_eq!(body["errors"][0]["code"], "statistics_timeout");
        assert_eq!(body["errors"][0]["detail"], "统计查询超时，请稍后重试");
        let events = logs.events();
        let event = events
            .iter()
            .find(|event| event["fields"]["message"] == "message statistics request failed")
            .unwrap();
        assert_eq!(
            event["span"]["endpoint"],
            "/api/v2/admin/message-statistics/modules/{module}/queries"
        );
        assert_eq!(event["span"]["request_id"], "statistics-route-request");
    }
}
