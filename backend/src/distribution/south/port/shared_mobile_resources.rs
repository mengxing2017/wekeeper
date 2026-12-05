use crate::business::{Actor, Page, Result};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone, Copy)]
pub enum Resource {
    Targets,
    Devices,
    PlatformDevices,
    Bindings,
    PlatformBindings,
    PlatformTargets,
}
#[derive(Default)]
pub struct ResourceFilter {
    pub search: String,
    pub device_id: Option<Uuid>,
    pub target_id: Option<Uuid>,
}
pub trait Store: Clone + Send + Sync + 'static {
    fn target(
        &self,
        actor: &Actor,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
    fn list(
        &self,
        actor: &Actor,
        resource: Resource,
        page: Page,
        filter: ResourceFilter,
    ) -> impl std::future::Future<Output = Result<Vec<Value>>> + Send;
    fn write(
        &self,
        actor: &Actor,
        action: &str,
        id: Option<Uuid>,
        key: &str,
        input: Value,
    ) -> impl std::future::Future<Output = Result<Value>> + Send;
}
