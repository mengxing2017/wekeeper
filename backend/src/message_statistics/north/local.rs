use crate::{
    business::{Actor, Result},
    message_statistics::{domain::*, south::port::StatisticsStore},
};
use uuid::Uuid;
pub struct Statistics<S>(pub S);
impl<S: StatisticsStore> Statistics<S> {
    pub async fn create(&self, actor: &Actor, filter: Filter) -> Result<Overview> {
        crate::message_statistics::execution::within("create", &actor.request_id, async {
            actor.platform()?;
            self.0
                .create(actor, filter.normalize(chrono::Utc::now())?)
                .await
        })
        .await
    }
    pub async fn overview(&self, actor: &Actor, id: Uuid) -> Result<Overview> {
        crate::message_statistics::execution::within("overview", &actor.request_id, async {
            actor.platform()?;
            self.0.overview(actor, id).await
        })
        .await
    }
    pub async fn details(
        &self,
        actor: &Actor,
        id: Uuid,
        filter: DetailFilter,
    ) -> Result<DetailPage> {
        crate::message_statistics::execution::within("details", &actor.request_id, async {
            actor.platform()?;
            filter.validate()?;
            self.0.details(actor, id, filter).await
        })
        .await
    }
    pub async fn export(&self, actor: &Actor, id: Uuid) -> Result<Export> {
        crate::message_statistics::execution::within("export", &actor.request_id, async {
            actor.platform()?;
            self.0.export(actor, id).await
        })
        .await
    }
}
