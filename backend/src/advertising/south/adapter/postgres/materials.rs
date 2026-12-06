//! Persistence for independent advertising materials.
use crate::{
    advertising::{
        domain::{
            AdvertisingError, Content, Result,
            targeting::{
                ArchiveMaterial, CreateMaterial, MaterialVersionView, MaterialView, PublishMaterial,
            },
        },
        south::{adapter::postgres::Repository, port::MaterialStore},
    },
    business::Actor,
};
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;

fn unavailable(_: impl std::fmt::Display) -> AdvertisingError {
    tracing::error!("independent advertising material operation failed");
    AdvertisingError("temporarily_unavailable")
}

async fn authorize(tx: &mut sqlx::PgConnection, actor: &Actor) -> Result<()> {
    let id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM accounts WHERE id=$1 AND active AND platform_admin FOR SHARE",
    )
    .bind(actor.id)
    .fetch_optional(tx)
    .await
    .map_err(unavailable)?;
    if id.is_some() {
        Ok(())
    } else {
        Err(AdvertisingError("forbidden"))
    }
}

impl MaterialStore for Repository {
    async fn create_material(&self, actor: &Actor, input: CreateMaterial) -> Result<MaterialView> {
        let id = Uuid::now_v7();
        let version = Uuid::now_v7();
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        sqlx::query("INSERT INTO ad_materials(id,created_by) VALUES($1,$2)")
            .bind(id)
            .bind(actor.id)
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        sqlx::query("INSERT INTO ad_material_versions(id,material_id,version,name,body,link,created_by) VALUES($1,$2,1,$3,$4,$5,$6)")
            .bind(version).bind(id).bind(&input.content.name).bind(&input.content.body).bind(&input.content.link).bind(actor.id)
            .execute(&mut *tx).await.map_err(unavailable)?;
        sqlx::query("UPDATE ad_materials SET current_version_id=$2 WHERE id=$1")
            .bind(id)
            .bind(version)
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        crate::audit::record(
            &mut tx,
            actor,
            "advertising.material.create",
            id,
            json!({"revision":1,"content_version":version}),
        )
        .await
        .map_err(unavailable)?;
        tx.commit().await.map_err(unavailable)?;
        Ok(MaterialView {
            id,
            revision: 1,
            archived: false,
            content_version: version,
            content: input.content,
        })
    }

    async fn material(&self, actor: &Actor, id: Uuid) -> Result<Option<MaterialView>> {
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let row = sqlx::query("SELECT m.id,m.revision,m.archived,v.id AS version_id,v.name,v.body,v.link FROM ad_materials m JOIN ad_material_versions v ON v.material_id=m.id AND v.id=m.current_version_id WHERE m.id=$1")
            .bind(id).fetch_optional(&mut *tx).await.map_err(unavailable)?;
        tx.commit().await.map_err(unavailable)?;
        Ok(row.map(|r| MaterialView {
            id: r.get("id"),
            revision: r.get("revision"),
            archived: r.get("archived"),
            content_version: r.get("version_id"),
            content: Content {
                name: r.get("name"),
                body: r.get("body"),
                link: r.get("link"),
            },
        }))
    }

    async fn materials(
        &self,
        actor: &Actor,
        query: &crate::advertising::domain::management::MaterialQuery,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<crate::advertising::domain::management::MaterialListItem>> {
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let rows = sqlx::query("SELECT m.id,m.revision,m.archived,v.id AS version_id,v.name,v.body,v.link, (SELECT count(*) FROM ad_placements a WHERE a.material_id=m.id) AS placement_count FROM ad_materials m JOIN ad_material_versions v ON v.material_id=m.id AND v.id=m.current_version_id WHERE ($3::boolean IS NULL OR m.archived=$3) AND ($4::text IS NULL OR strpos(lower(v.name || ' ' || v.body),lower($4))>0) ORDER BY m.id LIMIT $1 OFFSET $2")
            .bind(limit).bind(offset).bind(query.archived).bind(query.q.as_deref().map(str::trim).filter(|value| !value.is_empty())).fetch_all(&mut *tx).await.map_err(unavailable)?;
        let items = rows
            .into_iter()
            .map(
                |r| crate::advertising::domain::management::MaterialListItem {
                    placement_count: r.get("placement_count"),
                    material: MaterialView {
                        id: r.get("id"),
                        revision: r.get("revision"),
                        archived: r.get("archived"),
                        content_version: r.get("version_id"),
                        content: Content {
                            name: r.get("name"),
                            body: r.get("body"),
                            link: r.get("link"),
                        },
                    },
                },
            )
            .collect();
        tx.commit().await.map_err(unavailable)?;
        Ok(items)
    }

    async fn material_versions(
        &self,
        actor: &Actor,
        id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Option<Vec<MaterialVersionView>>> {
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ad_materials WHERE id=$1)")
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(unavailable)?;
        if !exists {
            return Ok(None);
        }
        let rows = sqlx::query("SELECT id,material_id,version,name,body,link,created_by,created_at FROM ad_material_versions WHERE material_id=$1 ORDER BY version ASC LIMIT $2 OFFSET $3")
            .bind(id).bind(limit).bind(offset).fetch_all(&mut *tx).await.map_err(unavailable)?;
        let versions = rows
            .into_iter()
            .map(|r| MaterialVersionView {
                id: r.get("id"),
                material_id: r.get("material_id"),
                version: r.get("version"),
                content: Content {
                    name: r.get("name"),
                    body: r.get("body"),
                    link: r.get("link"),
                },
                created_by: r.get("created_by"),
                created_at: r.get("created_at"),
            })
            .collect();
        tx.commit().await.map_err(unavailable)?;
        Ok(Some(versions))
    }

    async fn archive_material(
        &self,
        actor: &Actor,
        id: Uuid,
        input: ArchiveMaterial,
    ) -> Result<MaterialView> {
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let current =
            sqlx::query("SELECT revision,archived FROM ad_materials WHERE id=$1 FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(unavailable)?
                .ok_or(AdvertisingError("not_found"))?;
        let revision: i64 = current.get("revision");
        if revision != input.expected_revision {
            return Err(AdvertisingError("revision_conflict"));
        }
        if current.get::<bool, _>("archived") {
            return Err(AdvertisingError("material_archived"));
        }
        let next = revision
            .checked_add(1)
            .ok_or(AdvertisingError("temporarily_unavailable"))?;
        let row = sqlx::query("UPDATE ad_materials SET archived=true,revision=$2 WHERE id=$1 RETURNING current_version_id")
            .bind(id).bind(next).fetch_one(&mut *tx).await.map_err(unavailable)?;
        let version: Uuid = row.get("current_version_id");
        let content = sqlx::query(
            "SELECT name,body,link FROM ad_material_versions WHERE id=$1 AND material_id=$2",
        )
        .bind(version)
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(unavailable)?;
        crate::audit::record(
            &mut tx,
            actor,
            "advertising.material.archive",
            id,
            json!({"revision":next,"content_version":version}),
        )
        .await
        .map_err(unavailable)?;
        let result = MaterialView {
            id,
            revision: next,
            archived: true,
            content_version: version,
            content: Content {
                name: content.get("name"),
                body: content.get("body"),
                link: content.get("link"),
            },
        };
        tx.commit().await.map_err(unavailable)?;
        Ok(result)
    }

    async fn publish_material(
        &self,
        actor: &Actor,
        id: Uuid,
        input: PublishMaterial,
    ) -> Result<MaterialView> {
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let row = sqlx::query("SELECT revision,archived FROM ad_materials WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(unavailable)?
            .ok_or(AdvertisingError("not_found"))?;
        if row.get::<bool, _>("archived") {
            return Err(AdvertisingError("material_archived"));
        }
        let current: i64 = row.get("revision");
        if current != input.expected_revision {
            return Err(AdvertisingError("revision_conflict"));
        }
        let revision = current
            .checked_add(1)
            .ok_or(AdvertisingError("temporarily_unavailable"))?;
        let version = Uuid::now_v7();
        sqlx::query("INSERT INTO ad_material_versions(id,material_id,version,name,body,link,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)")
            .bind(version).bind(id).bind(revision).bind(&input.content.name).bind(&input.content.body).bind(&input.content.link).bind(actor.id)
            .execute(&mut *tx).await.map_err(unavailable)?;
        sqlx::query("UPDATE ad_materials SET current_version_id=$2,revision=$3 WHERE id=$1")
            .bind(id)
            .bind(version)
            .bind(revision)
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        crate::audit::record(
            &mut tx,
            actor,
            "advertising.material.publish",
            id,
            json!({"revision":revision,"content_version":version}),
        )
        .await
        .map_err(unavailable)?;
        tx.commit().await.map_err(unavailable)?;
        Ok(MaterialView {
            id,
            revision,
            archived: false,
            content_version: version,
            content: input.content,
        })
    }
}

fn scope_parts(
    scope: crate::advertising::domain::targeting::TargetScope,
) -> (&'static str, Option<Uuid>, Option<Uuid>) {
    use crate::advertising::domain::targeting::TargetScope;
    match scope {
        TargetScope::Global {} => ("global", None, None),
        TargetScope::Platform { platform_id } => ("platform", Some(platform_id), None),
        TargetScope::Unit {
            platform_id,
            unit_id,
        } => ("unit", Some(platform_id), Some(unit_id)),
    }
}

fn decode_scope(
    kind: &str,
    platform: Option<Uuid>,
    unit: Option<Uuid>,
) -> Result<crate::advertising::domain::targeting::TargetScope> {
    use crate::advertising::domain::targeting::TargetScope;
    match (kind, platform, unit) {
        ("global", None, None) => Ok(TargetScope::Global {}),
        ("platform", Some(platform_id), None) => Ok(TargetScope::Platform { platform_id }),
        ("unit", Some(platform_id), Some(unit_id)) => Ok(TargetScope::Unit {
            platform_id,
            unit_id,
        }),
        _ => Err(AdvertisingError("temporarily_unavailable")),
    }
}

impl crate::advertising::south::port::AdPlacementStore for Repository {
    async fn create_placement(
        &self,
        actor: &Actor,
        input: crate::advertising::domain::targeting::CreateAdPlacement,
    ) -> Result<crate::advertising::domain::targeting::AdPlacementView> {
        use crate::advertising::domain::targeting::AdPlacementView;
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let material = sqlx::query(
            "SELECT archived,current_version_id FROM ad_materials WHERE id=$1 FOR SHARE",
        )
        .bind(input.material_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(unavailable)?
        .ok_or(AdvertisingError("not_found"))?;
        if material.get::<bool, _>("archived") {
            return Err(AdvertisingError("material_archived"));
        }
        if material
            .get::<Option<Uuid>, _>("current_version_id")
            .is_none()
        {
            return Err(AdvertisingError("material_unpublished"));
        }
        let id = Uuid::now_v7();
        let (kind, platform, unit) = scope_parts(input.scope);
        sqlx::query("INSERT INTO ad_placements(id,material_id,scope_kind,platform_id,unit_id,enabled,valid_from,valid_until,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)")
            .bind(id).bind(input.material_id).bind(kind).bind(platform).bind(unit).bind(input.enabled).bind(input.valid_from).bind(input.valid_until).bind(actor.id)
            .execute(&mut *tx).await.map_err(|error| {
                match error.as_database_error().and_then(|db| db.code()).as_deref() {
                    Some("23503") => AdvertisingError("invalid_ad_scope"),
                    Some("23505") => AdvertisingError("placement_exists"),
                    _ => unavailable(error),
                }
            })?;
        crate::audit::record(
            &mut tx,
            actor,
            "advertising.placement.create",
            id,
            json!({"material_id":input.material_id,"scope":input.scope,"enabled":input.enabled}),
        )
        .await
        .map_err(unavailable)?;
        tx.commit().await.map_err(unavailable)?;
        Ok(AdPlacementView {
            id,
            material_id: input.material_id,
            scope: input.scope,
            enabled: input.enabled,
            valid_from: input.valid_from,
            valid_until: input.valid_until,
            revision: 1,
        })
    }
    async fn placement(
        &self,
        actor: &Actor,
        id: Uuid,
    ) -> Result<Option<crate::advertising::domain::targeting::AdPlacementView>> {
        use crate::advertising::domain::targeting::AdPlacementView;
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let row = sqlx::query("SELECT id,material_id,scope_kind,platform_id,unit_id,enabled,valid_from,valid_until,revision FROM ad_placements WHERE id=$1")
            .bind(id).fetch_optional(&mut *tx).await.map_err(unavailable)?;
        let result = row
            .map(|r| -> Result<AdPlacementView> {
                Ok(AdPlacementView {
                    id: r.get("id"),
                    material_id: r.get("material_id"),
                    scope: decode_scope(
                        r.get::<String, _>("scope_kind").as_str(),
                        r.get("platform_id"),
                        r.get("unit_id"),
                    )?,
                    enabled: r.get("enabled"),
                    valid_from: r.get("valid_from"),
                    valid_until: r.get("valid_until"),
                    revision: r.get("revision"),
                })
            })
            .transpose()?;
        tx.commit().await.map_err(unavailable)?;
        Ok(result)
    }

    async fn placements(
        &self,
        actor: &Actor,
        query: &crate::advertising::domain::management::PlacementQuery,
        observed_at: chrono::DateTime<chrono::Utc>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<crate::advertising::domain::management::PlacementListItem>> {
        use crate::advertising::domain::management::{
            Eligibility, MaterialSummary, PlacementListItem,
        };
        use crate::advertising::domain::targeting::AdPlacementView;
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        if let (Some(platform), Some(unit)) = (query.platform_id, query.unit_id) {
            let valid: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM business_units WHERE id=$1 AND platform_id=$2)",
            )
            .bind(unit)
            .bind(platform)
            .fetch_one(&mut *tx)
            .await
            .map_err(unavailable)?;
            if !valid {
                return Err(AdvertisingError("invalid_ad_scope"));
            }
        }
        let rows = sqlx::query("WITH projected AS (
            SELECT a.*, v.name AS material_name,m.archived,m.current_version_id,
              CASE WHEN a.scope_kind='global' THEN '全局' WHEN a.scope_kind='platform' THEN coalesce(p.unit_name,a.platform_id::text) ELSE coalesce(p.unit_name,a.platform_id::text) || ' / ' || coalesce(u.name,a.unit_id::text) END AS scope_label,
              CASE WHEN m.archived THEN 'material_archived' WHEN NOT a.enabled THEN 'disabled' WHEN a.valid_from>$3 THEN 'scheduled' WHEN a.valid_until<=$3 THEN 'expired' ELSE 'eligible' END AS eligibility
            FROM ad_placements a JOIN ad_materials m ON m.id=a.material_id
            JOIN ad_material_versions v ON v.id=m.current_version_id AND v.material_id=m.id
            LEFT JOIN LATERAL (SELECT unit_name FROM source_credentials WHERE source_id=a.platform_id ORDER BY created_at DESC,key_id LIMIT 1) p ON true LEFT JOIN business_units u ON u.id=a.unit_id
            WHERE ($4::uuid IS NULL OR a.material_id=$4) AND ($5::text IS NULL OR a.scope_kind=$5)
              AND ($6::uuid IS NULL OR a.platform_id=$6) AND ($7::uuid IS NULL OR a.unit_id=$7)
              AND ($8::boolean IS NULL OR a.enabled=$8)
        ) SELECT * FROM projected WHERE ($9::text IS NULL OR eligibility=$9) ORDER BY id LIMIT $1 OFFSET $2")
            .bind(limit).bind(offset).bind(observed_at).bind(query.material_id).bind(query.scope_kind.map(|kind|kind.as_str()))
            .bind(query.platform_id).bind(query.unit_id).bind(query.enabled).bind(query.eligibility.map(|state|state.as_str()))
            .fetch_all(&mut *tx).await.map_err(unavailable)?;
        let items = rows
            .into_iter()
            .map(|r| -> Result<PlacementListItem> {
                Ok(PlacementListItem {
                    material_summary: MaterialSummary {
                        name: r.get("material_name"),
                        archived: r.get("archived"),
                        content_version: r.get("current_version_id"),
                    },
                    scope_label: r.get("scope_label"),
                    eligibility: Eligibility::decode(r.get::<String, _>("eligibility").as_str())?,
                    placement: AdPlacementView {
                        id: r.get("id"),
                        material_id: r.get("material_id"),
                        scope: decode_scope(
                            r.get::<String, _>("scope_kind").as_str(),
                            r.get("platform_id"),
                            r.get("unit_id"),
                        )?,
                        enabled: r.get("enabled"),
                        valid_from: r.get("valid_from"),
                        valid_until: r.get("valid_until"),
                        revision: r.get("revision"),
                    },
                })
            })
            .collect::<Result<Vec<_>>>()?;
        tx.commit().await.map_err(unavailable)?;
        Ok(items)
    }

    async fn set_placement_state(
        &self,
        actor: &Actor,
        id: Uuid,
        input: crate::advertising::domain::targeting::SetPlacementState,
    ) -> Result<crate::advertising::domain::targeting::AdPlacementView> {
        use crate::advertising::domain::targeting::AdPlacementView;
        let mut tx = self.0.begin().await.map_err(unavailable)?;
        authorize(&mut tx, actor).await?;
        let current = sqlx::query(
            "SELECT revision,enabled,material_id FROM ad_placements WHERE id=$1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(unavailable)?
        .ok_or(AdvertisingError("not_found"))?;
        let revision: i64 = current.get("revision");
        if revision != input.expected_revision {
            return Err(AdvertisingError("revision_conflict"));
        }
        if input.enabled {
            let material = sqlx::query(
                "SELECT archived,current_version_id FROM ad_materials WHERE id=$1 FOR SHARE",
            )
            .bind(current.get::<Uuid, _>("material_id"))
            .fetch_one(&mut *tx)
            .await
            .map_err(unavailable)?;
            if material.get::<bool, _>("archived") {
                return Err(AdvertisingError("material_archived"));
            }
            if material
                .get::<Option<Uuid>, _>("current_version_id")
                .is_none()
            {
                return Err(AdvertisingError("material_unpublished"));
            }
        }
        let next = revision
            .checked_add(1)
            .ok_or(AdvertisingError("temporarily_unavailable"))?;
        let row = sqlx::query("UPDATE ad_placements SET enabled=$2,revision=$3,updated_by=$4,updated_at=now() WHERE id=$1 RETURNING id,material_id,scope_kind,platform_id,unit_id,enabled,valid_from,valid_until,revision")
            .bind(id).bind(input.enabled).bind(next).bind(actor.id).fetch_one(&mut *tx).await.map_err(unavailable)?;
        let result = AdPlacementView {
            id: row.get("id"),
            material_id: row.get("material_id"),
            scope: decode_scope(
                row.get::<String, _>("scope_kind").as_str(),
                row.get("platform_id"),
                row.get("unit_id"),
            )?,
            enabled: row.get("enabled"),
            valid_from: row.get("valid_from"),
            valid_until: row.get("valid_until"),
            revision: row.get("revision"),
        };
        crate::audit::record(&mut tx, actor, "advertising.placement.state", id,
            json!({"previous_enabled":current.get::<bool,_>("enabled"),"enabled":input.enabled,"revision":next})).await.map_err(unavailable)?;
        tx.commit().await.map_err(unavailable)?;
        Ok(result)
    }
}
