//! One grant authorizes one bounded local execution; no mid-execution network lease.
use super::shared_send_v2::require;
use crate::business::Result;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
/// Per-attempt execution observations. Platform receipt times never represent device clocks.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttemptExecutionObservation {
    pub execution_id: Option<Uuid>,
    pub execution_assigned_at: Option<chrono::DateTime<chrono::Utc>>,
    pub execute_before: Option<chrono::DateTime<chrono::Utc>>,
    pub result_deadline_at: Option<chrono::DateTime<chrono::Utc>>,
    pub execution_accepted_at: Option<chrono::DateTime<chrono::Utc>>,
    pub result_received_at: Option<chrono::DateTime<chrono::Utc>>,
    pub device_started_at: Option<chrono::DateTime<chrono::Utc>>,
    pub device_finished_at: Option<chrono::DateTime<chrono::Utc>>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InspectionRequest {
    pub runtime_epoch: Uuid,
    pub inspection_id: Uuid,
}
// Internal signing context, never accepted from device HTTP input.
pub(crate) struct GrantRequest {
    pub runtime_epoch: Uuid,
    pub eligible_attempt_ids: Vec<Uuid>,
    pub inspection_id: Option<Uuid>,
}
pub const DELIVERY_MAX_BYTES: usize = 1_048_576;
pub const DELIVERY_RECEIPT_WAIT_SECONDS: i32 = 60;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ExecutionTimingPolicy {
    pub grant_window_seconds: i32,
    pub local_budget_ms: u64,
    pub result_wait_seconds: i32,
}
impl ExecutionTimingPolicy {
    pub const SEND: Self = Self {
        grant_window_seconds: 600,
        local_budget_ms: 600000,
        result_wait_seconds: 600,
    };
    pub const INSPECTION: Self = Self {
        grant_window_seconds: 210,
        local_budget_ms: 210000,
        result_wait_seconds: 300,
    };
    pub const LEGACY_SEND: Self = Self::INSPECTION;
    pub fn from_signed_budget(kind: &str, local_budget_ms: u64) -> Option<Self> {
        match (kind, local_budget_ms) {
            ("send", 600000) => Some(Self::SEND),
            ("send", 210000) => Some(Self::LEGACY_SEND),
            ("inspection", 210000) => Some(Self::INSPECTION),
            _ => None,
        }
    }
}
pub const SEND_ISSUANCE_POLICY: ExecutionTimingPolicy = ExecutionTimingPolicy::SEND;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutionDelivery {
    pub schema: String,
    pub delivery_id: Uuid,
    pub transmission_id: Uuid,
    pub connection_id: Uuid,
    pub epoch: i64,
    pub delivery: TaskDelivery,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TaskDelivery {
    pub id: Uuid,
    pub schema: String,
    pub state: String,
    pub reason: Option<String>,
    pub verification_key: String,
    pub execution: Option<serde_json::Value>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutionReceipt {
    pub execution_id: Uuid,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Completion {
    pub result_id: Uuid,
    pub execution_id: Uuid,
    pub result_credential: String,
    pub outcome: String,
    pub reason: String,
    pub evidence: String,
    pub consumed: bool,
    pub calling_marked: bool,
    /// Device clocks are observational only; dispatch deadlines use database time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_started_at: Option<chrono::DateTime<chrono::Utc>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_finished_at: Option<chrono::DateTime<chrono::Utc>>,
}
impl Completion {
    pub fn validate(&self) -> Result<()> {
        require(
            self.device_started_at
                .zip(self.device_finished_at)
                .is_none_or(|(a, b)| a <= b),
            "execution_device_time_invalid",
        )?;
        require(
            matches!(
                self.outcome.as_str(),
                "observed_sent"
                    | "not_called"
                    | "failed"
                    | "unknown"
                    | "inspection_passed"
                    | "inspection_failed"
            ),
            "execution_outcome_invalid",
        )?;
        require(
            self.result_credential.len() == 64
                && self.reason.len() <= 200
                && self.evidence.len() <= 2000,
            "execution_result_invalid",
        )?;
        require(
            !self.calling_marked || self.consumed,
            "execution_call_invalid",
        )?;
        require(
            self.outcome != "observed_sent"
                || (self.consumed && self.calling_marked && !self.evidence.is_empty()),
            "execution_observation_required",
        )?;
        require(
            !matches!(self.outcome.as_str(), "not_called" | "failed") || !self.calling_marked,
            "execution_call_unknown",
        )
    }
}
/// Result waiting is independent of control connections and individual request lifetimes.
pub fn replacement_reason(
    online: bool,
    outcome: Option<&str>,
    deadline_reached: bool,
) -> Option<&'static str> {
    if matches!(outcome, Some("observed_sent" | "inspection_passed")) {
        return None;
    }
    if !online {
        Some("device_offline")
    } else if matches!(outcome, Some("not_called" | "failed" | "inspection_failed")) {
        Some("execution_failed")
    } else if deadline_reached {
        Some("result_timeout")
    } else {
        None
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn execution_timing_preserves_inspections_and_old_signed_budgets() {
        assert_eq!(ExecutionTimingPolicy::SEND.grant_window_seconds, 600);
        assert_eq!(ExecutionTimingPolicy::SEND.local_budget_ms, 600000);
        assert_eq!(ExecutionTimingPolicy::SEND.result_wait_seconds, 600);
        assert_eq!(DELIVERY_RECEIPT_WAIT_SECONDS, 60);
        for kind in ["send", "inspection"] {
            let old = ExecutionTimingPolicy::from_signed_budget(kind, 210000).unwrap();
            assert_eq!(old.grant_window_seconds, 210);
            assert_eq!(old.result_wait_seconds, 300);
        }
        assert_eq!(
            ExecutionTimingPolicy::from_signed_budget("send", 600000),
            Some(ExecutionTimingPolicy::SEND)
        );
        for (kind, budget) in [("inspection", 600000), ("send", 0), ("send", 600001)] {
            assert!(ExecutionTimingPolicy::from_signed_budget(kind, budget).is_none());
        }
    }
    #[test]
    fn only_explicit_final_failures_close_the_target_candidate() {
        for outcome in ["not_called", "failed"] {
            assert!(closes_candidate(outcome));
        }
        for outcome in [
            "unknown",
            "observed_sent",
            "inspection_failed",
            "",
            "pending",
        ] {
            assert!(!closes_candidate(outcome));
        }
    }
    #[test]
    fn three_complete_rounds_are_terminal() {
        assert!(!round_exhausted(0));
        assert!(!round_exhausted(1));
        assert!(round_exhausted(2));
        assert!(dispatch_terminal("dispatch_failed"));
        assert!(!dispatch_terminal("waiting_resources"));
    }
    #[test]
    fn dispatch_does_not_wait_for_old_device_or_unknown_review() {
        assert_eq!(
            replacement_reason(false, None, false),
            Some("device_offline")
        );
        assert_eq!(
            replacement_reason(true, Some("failed"), false),
            Some("execution_failed")
        );
        assert_eq!(replacement_reason(true, Some("unknown"), false), None);
        assert_eq!(
            replacement_reason(true, Some("unknown"), true),
            Some("result_timeout")
        );
        assert_eq!(replacement_reason(false, Some("observed_sent"), true), None);
    }
}

pub const MAX_DISPATCH_ROUNDS: i32 = 3;

pub fn closes_candidate(outcome: &str) -> bool {
    matches!(outcome, "not_called" | "failed")
}

pub fn dispatch_terminal(state: &str) -> bool {
    matches!(
        state,
        "completed" | "stopped" | "confirmation_expired" | "dispatch_failed"
    )
}

/// A round is charged only after all candidates (including an outstanding assignment) end.
pub fn round_exhausted(completed_rounds: i32) -> bool {
    completed_rounds + 1 >= MAX_DISPATCH_ROUNDS
}

#[cfg(test)]
mod wire_tests {
    use super::*;
    use ring::signature::{ECDSA_P256_SHA256_ASN1, UnparsedPublicKey};
    use serde_json::Value;
    #[test]
    fn direct_control_frame_preserves_complete_signed_delivery() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../api-contract/fixtures/direct-execution-delivery.json"
        )))
        .unwrap();
        let frame: crate::distribution::domain::device_control::Frame =
            serde_json::from_value(fixture.clone()).unwrap();
        assert_eq!(frame.executions.len(), 1);
        assert_eq!(frame.executions[0].schema, "mobile_execution_delivery/1");
        assert_eq!(
            frame.executions[0].delivery.execution.as_ref().unwrap()["max_calls"],
            1
        );
        assert_eq!(serde_json::to_value(frame).unwrap(), fixture);
        assert!(serde_json::to_vec(&fixture).unwrap().len() < DELIVERY_MAX_BYTES);
    }
    #[test]
    fn optional_device_times_preserve_legacy_payload_and_validate_order() {
        let fixture: Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../api-contract/fixtures/durable-execution.json"
        )))
        .unwrap();
        let legacy: Completion = serde_json::from_value(fixture["completion"].clone()).unwrap();
        assert_eq!(
            serde_json::to_value(&legacy).unwrap(),
            fixture["completion"]
        );
        let mut timed = legacy;
        timed.device_started_at = Some("2020-01-01T00:00:00Z".parse().unwrap());
        timed.device_finished_at = Some("2020-01-01T00:00:01Z".parse().unwrap());
        timed.validate().unwrap();
        let encoded = serde_json::to_value(&timed).unwrap();
        assert_eq!(encoded["device_finished_at"], "2020-01-01T00:00:01Z");
        std::mem::swap(&mut timed.device_started_at, &mut timed.device_finished_at);
        assert!(timed.validate().is_err());
    }
    #[test]
    fn fixture_preserves_result_identity_and_authenticates_the_full_grant() {
        for raw in [
            include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../api-contract/fixtures/durable-execution.json"
            )),
            include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../api-contract/fixtures/durable-execution-600.json"
            )),
        ] {
            let f: Value = serde_json::from_str(raw).unwrap();
            let policy = ExecutionTimingPolicy::from_signed_budget(
                f["grant"]["kind"].as_str().unwrap(),
                f["grant"]["local_budget_ms"].as_u64().unwrap(),
            )
            .unwrap();
            let start: chrono::DateTime<chrono::Utc> =
                serde_json::from_value(f["grant"]["timing"]["server_time"].clone()).unwrap();
            let end: chrono::DateTime<chrono::Utc> =
                serde_json::from_value(f["grant"]["timing"]["execute_before"].clone()).unwrap();
            assert_eq!(
                (end - start).num_seconds(),
                i64::from(policy.grant_window_seconds)
            );
            let delivery: TaskDelivery = serde_json::from_value(f["delivery"].clone()).unwrap();
            assert_eq!(delivery.schema, "task_delivery/1");
            assert_eq!(delivery.execution.as_ref().unwrap(), &f["grant"]);
            assert_eq!(delivery.verification_key, f["verification_key"]);
            assert_eq!(serde_json::to_value(delivery).unwrap(), f["delivery"]);
            let event: Completion = serde_json::from_value(f["completion"].clone()).unwrap();
            event.validate().unwrap();
            assert_eq!(serde_json::to_value(event).unwrap(), f["completion"]);
            let decode = |s: &str| {
                (0..s.len())
                    .step_by(2)
                    .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
                    .collect::<Vec<_>>()
            };
            let key = decode(f["verification_key"].as_str().unwrap());
            let signature = decode(f["grant"]["signature"].as_str().unwrap());
            let mut grant = f["grant"].clone();
            grant.as_object_mut().unwrap().remove("signature");
            grant.as_object_mut().unwrap().remove("key_id");
            let body = super::super::shared_send_v2::canonical(&grant).unwrap();
            UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, &key)
                .verify(body.as_bytes(), &signature)
                .unwrap();
            grant["local_budget_ms"] = serde_json::json!(300000);
            assert!(
                UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, &key)
                    .verify(
                        super::super::shared_send_v2::canonical(&grant)
                            .unwrap()
                            .as_bytes(),
                        &signature
                    )
                    .is_err()
            );
        }
    }
}

#[cfg(test)]
mod unavailable_contract_tests {
    use super::*;
    #[test]
    fn unavailable_is_a_fixed_uncalled_attempt_result() {
        let wire: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../../api-contract/fixtures/device-unavailable-completion.json"
        ))
        .unwrap();
        let result: Completion = serde_json::from_value(wire.clone()).unwrap();
        result.validate().unwrap();
        assert_eq!(serde_json::to_value(&result).unwrap(), wire);
        assert_eq!(
            replacement_reason(true, Some(&result.outcome), false),
            Some("execution_failed")
        );
        let mut invalid = result;
        invalid.calling_marked = true;
        assert!(invalid.validate().is_err());
    }
}

/// Device facts and human evidence are independent; a known success never regresses.
pub fn settled_attempt_state(outcome: &str, review: Option<&str>) -> &'static str {
    if outcome == "observed_sent" {
        "observed_sent"
    } else if review == Some("manually_confirmed_sent") {
        "manually_confirmed_sent"
    } else if review == Some("verified_not_sent") {
        "verified_not_sent"
    } else if outcome == "unknown" {
        "unknown"
    } else {
        "failed_before_call"
    }
}

#[cfg(test)]
mod settlement_tests {
    use super::settled_attempt_state;
    #[test]
    fn immutable_success_and_manual_evidence_survive_late_results() {
        for outcome in ["not_called", "failed", "unknown"] {
            assert_eq!(
                settled_attempt_state(outcome, Some("manually_confirmed_sent")),
                "manually_confirmed_sent"
            );
        }
        assert_eq!(
            settled_attempt_state("observed_sent", Some("verified_not_sent")),
            "observed_sent"
        );
        assert_eq!(
            settled_attempt_state("unknown", Some("verified_not_sent")),
            "verified_not_sent"
        );
        assert_eq!(
            settled_attempt_state("unknown", Some("still_unknown")),
            "unknown"
        );
    }
}
