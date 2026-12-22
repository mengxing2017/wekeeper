//! Transport-neutral control messages. A command ACK never authorizes sending.
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone)]
pub struct Credential {
    pub device_id: Uuid,
    pub generation: i64,
    pub token_hash: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CommandKind {
    CancelExecution,
    ConfigurationChanged,
    RequestStatus,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommandInput {
    pub kind: CommandKind,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub id: Uuid,
    pub state: ReceiptState,
    pub result_code: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptState {
    Accepted,
    Completed,
    Rejected,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ControlCapability {
    ExecutionBusyFeedbackV1,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionRejectionReason {
    DeviceBusy,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutionRejection {
    pub execution_id: Uuid,
    pub transmission_id: Uuid,
    pub reason: ExecutionRejectionReason,
    pub blocking_execution_id: Uuid,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionRejectionStatus {
    CapacityRequeued,
    LateIgnored,
    Conflict,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExecutionRejectionAck {
    pub execution_id: Uuid,
    pub status: ExecutionRejectionStatus,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutionSlotRelease {
    pub blocking_execution_id: Uuid,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionSlotReleaseStatus {
    Released,
    Conflict,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExecutionSlotReleaseAck {
    pub blocking_execution_id: Uuid,
    pub status: ExecutionSlotReleaseStatus,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pulse {
    pub protocol_version: u8,
    pub connection_id: Uuid,
    pub epoch: i64,
    pub runtime_epoch: Uuid,
    pub execution_receipts: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub execution_rejections: Vec<ExecutionRejection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub execution_slot_releases: Vec<ExecutionSlotRelease>,
    #[serde(default)]
    pub heartbeat_id: Option<Uuid>,
    /// Increasing within a connection; zero denotes a command receipt, not a heartbeat.
    #[serde(default)]
    pub heartbeat_sequence: i64,
    #[serde(default)]
    pub probe_id: Option<Uuid>,
    #[serde(default)]
    pub receipts: Vec<Receipt>,
}
impl Pulse {
    pub fn has_execution_feedback(&self) -> bool {
        !self.execution_rejections.is_empty() || !self.execution_slot_releases.is_empty()
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Command {
    pub id: Uuid,
    pub sequence: i64,
    pub kind: CommandKind,
    pub state: String,
    pub resource_id: Option<Uuid>,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Frame {
    #[serde(skip)]
    pub heartbeat_fresh: bool,
    pub id: Uuid,
    pub connection_id: Uuid,
    pub epoch: i64,
    pub protocol_version: u8,
    pub heartbeat_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub probe_id: Option<Uuid>,
    pub heartbeat_interval_seconds: u16,
    pub offline_after_seconds: u16,
    pub server_time: chrono::DateTime<chrono::Utc>,
    pub commands: Vec<Command>,
    pub executions: Vec<super::shared_mobile::execution::ExecutionDelivery>,
    pub execution_receipts: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub control_capabilities: Vec<ControlCapability>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub execution_rejection_acks: Vec<ExecutionRejectionAck>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub execution_slot_release_acks: Vec<ExecutionSlotReleaseAck>,
    pub credential_expires_at: chrono::DateTime<chrono::Utc>,
}
pub enum Operation {
    Renew {
        candidate_hash: String,
    },
    Activate,
    Open {
        transport: String,
    },
    Pulse(Pulse),
    ConfirmHeartbeat {
        connection_id: Uuid,
        epoch: i64,
        heartbeat_id: Uuid,
    },
    Poll {
        connection_id: Uuid,
        epoch: i64,
    },
    Close {
        connection_id: Uuid,
        epoch: i64,
    },
}

/// The persisted singleton policy is shared by every presence projection.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HeartbeatPolicy {
    pub heartbeat_interval_seconds: u16,
    pub suspect_after_seconds: u16,
    pub offline_after_seconds: u16,
}
impl HeartbeatPolicy {
    pub fn valid(&self) -> bool {
        (60..=300).contains(&self.heartbeat_interval_seconds)
            && self.suspect_after_seconds >= 2 * self.heartbeat_interval_seconds + 10
            && self.offline_after_seconds > self.suspect_after_seconds
            && self.offline_after_seconds >= 3 * self.heartbeat_interval_seconds + 10
            && self.offline_after_seconds <= 1810
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PresenceState {
    Connecting,
    Online,
    Suspect,
    Offline,
    Disabled,
    Unauthorized,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Presence {
    pub id: Uuid,
    pub state: PresenceState,
    pub last_control_heartbeat_at: Option<chrono::DateTime<chrono::Utc>>,
    pub transport: Option<String>,
    pub credential_expires_at: Option<chrono::DateTime<chrono::Utc>>,
    pub connected_at: Option<chrono::DateTime<chrono::Utc>>,
    pub last_disconnected_at: Option<chrono::DateTime<chrono::Utc>>,
    pub disconnect_reason: Option<String>,
    pub server_time: chrono::DateTime<chrono::Utc>,
    pub transport_connected: bool,
    #[serde(flatten)]
    pub policy: HeartbeatPolicy,
}
