use super::{
    AdvertisingError, Result,
    targeting::{AdPlacementView, MaterialView},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MaterialQuery {
    #[serde(rename = "page[number]")]
    pub number: Option<i64>,
    #[serde(rename = "page[size]")]
    pub size: Option<i64>,
    pub q: Option<String>,
    pub archived: Option<bool>,
}

impl MaterialQuery {
    pub fn bounds(&self) -> Result<(i64, i64)> {
        if self
            .q
            .as_ref()
            .is_some_and(|value| value.chars().count() > 200)
        {
            return Err(AdvertisingError("invalid_request"));
        }
        bounds(self.number, self.size)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Eligibility {
    MaterialArchived,
    Disabled,
    Scheduled,
    Expired,
    Eligible,
}

impl Eligibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::MaterialArchived => "material_archived",
            Self::Disabled => "disabled",
            Self::Scheduled => "scheduled",
            Self::Expired => "expired",
            Self::Eligible => "eligible",
        }
    }
    pub fn decode(value: &str) -> Result<Self> {
        match value {
            "material_archived" => Ok(Self::MaterialArchived),
            "disabled" => Ok(Self::Disabled),
            "scheduled" => Ok(Self::Scheduled),
            "expired" => Ok(Self::Expired),
            "eligible" => Ok(Self::Eligible),
            _ => Err(AdvertisingError("temporarily_unavailable")),
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScopeKind {
    Global,
    Platform,
    Unit,
}

impl ScopeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Global => "global",
            Self::Platform => "platform",
            Self::Unit => "unit",
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlacementQuery {
    #[serde(rename = "page[number]")]
    pub number: Option<i64>,
    #[serde(rename = "page[size]")]
    pub size: Option<i64>,
    pub material_id: Option<Uuid>,
    pub scope_kind: Option<ScopeKind>,
    pub platform_id: Option<Uuid>,
    pub unit_id: Option<Uuid>,
    pub enabled: Option<bool>,
    pub eligibility: Option<Eligibility>,
}

impl PlacementQuery {
    pub fn bounds(&self) -> Result<(i64, i64)> {
        if [self.material_id, self.platform_id, self.unit_id]
            .into_iter()
            .flatten()
            .any(|id| id.is_nil())
            || (self.unit_id.is_some() && self.platform_id.is_none())
        {
            return Err(AdvertisingError("invalid_ad_scope"));
        }
        bounds(self.number, self.size)
    }
}

fn bounds(number: Option<i64>, size: Option<i64>) -> Result<(i64, i64)> {
    crate::business::Page {
        page: number,
        page_size: size,
        ..Default::default()
    }
    .fetch_bounds()
    .map_err(|_| AdvertisingError("invalid_page"))
}

#[derive(Clone, Debug, Serialize)]
pub struct MaterialListItem {
    #[serde(flatten)]
    pub material: MaterialView,
    pub placement_count: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct MaterialSummary {
    pub name: String,
    pub archived: bool,
    pub content_version: Uuid,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlacementListItem {
    #[serde(flatten)]
    pub placement: AdPlacementView,
    pub material_summary: MaterialSummary,
    pub scope_label: String,
    pub eligibility: Eligibility,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlacementPage {
    pub items: Vec<PlacementListItem>,
    pub has_more: bool,
    pub observed_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn management_serialization_matches_shared_contract() {
        use super::super::{
            Content,
            targeting::{ManagementPage, TargetScope},
        };
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../api-contract/fixtures/advertising-management.json"
        ))
        .unwrap();
        let material_id = "11111111-1111-4111-8111-111111111111".parse().unwrap();
        let version = "22222222-2222-4222-8222-222222222222".parse().unwrap();
        let materials = ManagementPage {
            items: vec![MaterialListItem {
                material: MaterialView {
                    id: material_id,
                    revision: 2,
                    archived: false,
                    content_version: version,
                    content: Content {
                        name: "素材甲".into(),
                        body: "广告正文".into(),
                        link: None,
                    },
                },
                placement_count: 3,
            }],
            has_more: true,
        };
        assert_eq!(
            serde_json::to_value(materials).unwrap(),
            fixture["materials"]
        );
        let placements = PlacementPage {
            items: vec![PlacementListItem {
                placement: AdPlacementView {
                    id: "33333333-3333-4333-8333-333333333333".parse().unwrap(),
                    material_id,
                    scope: TargetScope::Global {},
                    enabled: true,
                    valid_from: "2026-12-01T00:00:00Z".parse().unwrap(),
                    valid_until: None,
                    revision: 1,
                },
                material_summary: MaterialSummary {
                    name: "素材甲".into(),
                    archived: false,
                    content_version: version,
                },
                scope_label: "全局".into(),
                eligibility: Eligibility::Eligible,
            }],
            has_more: false,
            observed_at: "2026-12-06T00:00:00Z".parse().unwrap(),
        };
        assert_eq!(
            serde_json::to_value(placements).unwrap(),
            fixture["placements"]
        );
    }
    #[test]
    fn rejects_invalid_bounds_scope_and_filters() {
        assert!(
            MaterialQuery {
                size: Some(101),
                ..Default::default()
            }
            .bounds()
            .is_err()
        );
        assert!(
            MaterialQuery {
                q: Some("字".repeat(201)),
                ..Default::default()
            }
            .bounds()
            .is_err()
        );
        assert!(
            PlacementQuery {
                unit_id: Some(Uuid::new_v4()),
                ..Default::default()
            }
            .bounds()
            .is_err()
        );
        assert!(
            serde_json::from_value::<PlacementQuery>(serde_json::json!({"eligibility":"sending"}))
                .is_err()
        );
        assert!(
            serde_json::from_value::<MaterialQuery>(serde_json::json!({"workspace_id":"one"}))
                .is_err()
        );
        for value in [
            Eligibility::MaterialArchived,
            Eligibility::Disabled,
            Eligibility::Scheduled,
            Eligibility::Expired,
            Eligibility::Eligible,
        ] {
            assert_eq!(Eligibility::decode(value.as_str()).unwrap(), value);
        }
    }
}
