use crate::business::{Error, Result, require};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{MobileClient, shared_send_v2::TaskStatus};

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManualTaskQuery {
    pub cursor: Option<String>,
    pub page_size: Option<i64>,
    pub client_kind: Option<MobileClient>,
    pub status: Option<TaskStatus>,
    pub business_unit_id: Option<Uuid>,
    pub without_unit: Option<bool>,
    pub search: Option<String>,
    pub from: Option<DateTime<Utc>>,
    pub until: Option<DateTime<Utc>>,
    pub draft_id: Option<Uuid>,
}
impl ManualTaskQuery {
    pub fn validate(&self) -> Result<i64> {
        require(
            self.page_size.is_none_or(|size| (1..=100).contains(&size)),
            "每页记录数必须在 1–100 之间",
        )?;
        require(
            self.from
                .zip(self.until)
                .is_none_or(|(from, until)| from <= until),
            "开始时间不能晚于结束时间",
        )?;
        require(
            !(self.business_unit_id.is_some() && self.without_unit == Some(true)),
            "单位筛选不能同时指定无单位",
        )?;
        require(
            self.search
                .as_ref()
                .is_none_or(|value| value.chars().count() <= 200),
            "搜索内容不能超过 200 个字符",
        )?;
        self.position()?;
        Ok(self.page_size.unwrap_or(30))
    }
    pub fn position(&self) -> Result<Option<(DateTime<Utc>, Uuid)>> {
        self.cursor
            .as_ref()
            .map(|cursor| {
                serde_json::from_str(cursor).map_err(|_| Error::Invalid("分页游标无效".into()))
            })
            .transpose()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ManualTaskRow {
    pub id: Uuid,
    pub authorization_kind: String,
    pub client_kind: MobileClient,
    pub business_unit_id: Option<Uuid>,
    pub message_summary: String,
    pub created_at: DateTime<Utc>,
    pub status: TaskStatus,
    pub stopped: bool,
    pub target_count: usize,
    pub completed_count: usize,
    pub historical_risk: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TaskAuthorization {
    pub message: String,
    pub executed_by: Option<String>,
    pub configuration_id: Option<Uuid>,
    pub receipt_id: Option<Uuid>,
    pub message_id: Option<Uuid>,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn query_rejects_invalid_bounds_and_cursors() {
        for input in [
            serde_json::json!({"page_size":101}),
            serde_json::json!({"cursor":"invalid"}),
            serde_json::json!({"from":"2026-12-06T00:00:00Z","until":"2026-12-05T00:00:00Z"}),
        ] {
            assert!(
                serde_json::from_value::<ManualTaskQuery>(input)
                    .unwrap()
                    .validate()
                    .is_err()
            );
        }
    }
    #[test]
    fn manual_list_matches_the_typescript_fixture() {
        let value: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../api-contract/fixtures/manual-mobile-task.json"
        )))
        .unwrap();
        let row: ManualTaskRow = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(row).unwrap(), value);
    }
    #[test]
    fn task_authorization_matches_the_typescript_fixture() {
        let value: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../api-contract/fixtures/mobile-task-authorization.json"
        )))
        .unwrap();
        let authorization: TaskAuthorization = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(authorization).unwrap(), value);
    }
}
