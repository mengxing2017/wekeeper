use super::*;

pub(super) fn recoverable(reason: &str) -> bool {
    matches!(
        reason,
        "device_offline" | "device_presence_unknown" | "delivery_connection_unavailable"
    )
}

pub(super) async fn remember(
    tx: &mut Tx<'_>,
    item: Uuid,
    device: Uuid,
    reason: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO mobile_v9_candidate_recoveries(item_id,device_id,completed_rounds,reason)
         SELECT item_id,$2,completed_rounds,$3 FROM mobile_v9_dispatch_state WHERE item_id=$1
         ON CONFLICT(item_id,device_id) DO UPDATE SET reason=EXCLUDED.reason",
    )
    .bind(item)
    .bind(device)
    .bind(reason)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(super) async fn defer(tx: &mut Tx<'_>, item: Uuid, devices: &[Uuid]) -> Result<()> {
    if !devices.is_empty() {
        sqlx::query("UPDATE mobile_v9_candidate_recoveries SET probe_after=clock_timestamp()+interval '15 seconds' WHERE item_id=$1 AND device_id=ANY($2)")
            .bind(item).bind(devices).execute(&mut **tx).await?;
    }
    Ok(())
}

pub(super) async fn back_off(
    tx: &mut Tx<'_>,
    item: Uuid,
) -> Result<Option<chrono::DateTime<chrono::Utc>>> {
    Ok(sqlx::query_scalar(
        "WITH backed_off AS (
            UPDATE mobile_v9_candidate_recoveries
            SET probe_after=greatest(probe_after,statement_timestamp()+interval '15 seconds')
            WHERE item_id=$1 RETURNING probe_after
         ) SELECT min(probe_after) FROM backed_off",
    )
    .bind(item)
    .fetch_one(&mut **tx)
    .await?)
}

pub(super) async fn forget(tx: &mut Tx<'_>, item: Uuid, device: Option<Uuid>) -> Result<()> {
    sqlx::query("DELETE FROM mobile_v9_candidate_recoveries WHERE item_id=$1 AND ($2::uuid IS NULL OR device_id=$2)")
        .bind(item).bind(device).execute(&mut **tx).await?;
    Ok(())
}
