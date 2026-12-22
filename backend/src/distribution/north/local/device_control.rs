use crate::{
    business::{Error, Result, text},
    distribution::{
        domain::device_control::*,
        south::{adapter::postgres::device_control::Repository, port::device_control::Store},
    },
};
use uuid::Uuid;
#[derive(Clone)]
pub struct Service<R = Repository>(pub R);
impl<R: Store> Service<R> {
    pub async fn device(&self, c: &Credential, op: Operation) -> Result<Frame> {
        if let Operation::Pulse(p) = &op {
            if p.heartbeat_id.is_none() {
                return Err(Error::Invalid("缺少心跳标识".into()));
            }
            if p.heartbeat_sequence < 0
                || (p.heartbeat_sequence == 0
                    && p.receipts.is_empty()
                    && p.execution_receipts.is_empty()
                    && !p.has_execution_feedback())
                || (p.heartbeat_sequence == 0 && p.probe_id.is_some())
            {
                return Err(Error::Invalid("心跳序号必须递增；零序号仅用于回执".into()));
            }
            if p.protocol_version != 2 {
                return Err(Error::Policy("control_protocol_unsupported"));
            }
            if p.receipts.len() > 100
                || p.execution_receipts.len()
                    + p.execution_rejections.len()
                    + p.execution_slot_releases.len()
                    > 100
            {
                return Err(Error::Invalid("回执数量超限".into()));
            }
            let mut execution_ids = p
                .execution_receipts
                .iter()
                .copied()
                .collect::<std::collections::HashSet<_>>();
            let mut release_ids = std::collections::HashSet::new();
            if p.execution_rejections.iter().any(|rejection| {
                rejection.execution_id.is_nil()
                    || rejection.transmission_id.is_nil()
                    || rejection.blocking_execution_id.is_nil()
                    || rejection.execution_id == rejection.blocking_execution_id
                    || !execution_ids.insert(rejection.execution_id)
            }) || p.execution_slot_releases.iter().any(|release| {
                release.blocking_execution_id.is_nil()
                    || !release_ids.insert(release.blocking_execution_id)
            }) {
                return Err(Error::Invalid("执行回执标识重复或无效".into()));
            }
            for r in &p.receipts {
                if let Some(code) = &r.result_code
                    && !matches!(
                        code.as_str(),
                        "applied"
                            | "status_reported"
                            | "execution_cancelled"
                            | "execution_not_found"
                            | "already_finished"
                            | "unsupported"
                            | "protocol_error"
                    )
                {
                    return Err(Error::Invalid("控制回执原因不合法".into()));
                }
            }
        }
        self.0.device(c, op).await
    }
    pub async fn presence(&self, actor: Uuid, device: Uuid) -> Result<serde_json::Value> {
        self.0.presence(actor, device).await
    }
    pub async fn enqueue(
        &self,
        actor: Uuid,
        device: Uuid,
        key: &str,
        input: CommandInput,
    ) -> Result<serde_json::Value> {
        let key = text(key, 1, 128)?;
        self.0.enqueue(actor, device, &key, input).await
    }
}
impl crate::bootstrap::Application {
    pub fn device_control(&self) -> Service {
        Service(Repository(self.pool.clone()))
    }
    pub async fn control_credential(&self, token: &str) -> Result<Credential> {
        self.device_control().0.authenticate(token).await
    }
}
