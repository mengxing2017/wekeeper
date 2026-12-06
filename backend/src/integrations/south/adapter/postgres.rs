use crate::business::{Error, Result, hash, secret};
use sqlx::PgPool;
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool);
impl Repository {
    pub async fn oauth_state(&self, return_path: &str) -> Result<String> {
        let state = secret();
        sqlx::query("DELETE FROM oauth_states WHERE expires_at<now()")
            .execute(&self.0)
            .await?;
        sqlx::query("INSERT INTO oauth_states(state_hash,session_hash,return_path,expires_at) VALUES($1,$2,$3,now()+interval '5 minutes')").bind(hash(&state)).bind(hash(&state)).bind(return_path).execute(&self.0).await?;
        Ok(state)
    }
    pub async fn consume(&self, state: &str) -> Result<String> {
        let row=sqlx::query_scalar("DELETE FROM oauth_states WHERE state_hash=$1 AND expires_at>now() RETURNING return_path").bind(hash(state)).fetch_optional(&self.0).await?;
        row.ok_or(Error::Forbidden)
    }
    pub async fn member(&self, userid: &str) -> Result<Uuid> {
        sqlx::query_scalar("SELECT a.id FROM accounts a JOIN wecom_members m ON m.id=a.wecom_member_id WHERE m.userid_key=lower($1 COLLATE \"C\") AND a.active AND m.verification='verified' AND m.status=1")
            .bind(userid)
            .fetch_optional(&self.0)
            .await?
            .ok_or(Error::Forbidden)
    }
    pub async fn userid(&self, id: Uuid) -> Result<String> {
        sqlx::query_scalar::<_, String>(
            "SELECT m.userid FROM accounts a JOIN wecom_members m ON m.id=a.wecom_member_id WHERE a.id=$1 AND a.active AND m.verification='verified' AND m.status=1",
        )
        .bind(id)
        .fetch_optional(&self.0)
        .await?
        .ok_or(Error::Forbidden)
    }
    pub async fn cached_or_fetch<F, Fut>(&self, key: &str, fetch: F) -> Result<String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<(String, i64)>>,
    {
        if let Some(value) = sqlx::query_scalar(
            "SELECT value FROM platform_cache WHERE key=$1 AND expires_at>clock_timestamp()",
        )
        .bind(key)
        .fetch_optional(&self.0)
        .await?
        {
            return Ok(value);
        }
        let mut tx = self.0.begin().await?;
        sqlx::query("SET LOCAL lock_timeout = '10s'")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(key)
            .execute(&mut *tx)
            .await?;
        if let Some(value) = sqlx::query_scalar(
            "SELECT value FROM platform_cache WHERE key=$1 AND expires_at>clock_timestamp()",
        )
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?
        {
            tx.commit().await?;
            return Ok(value);
        }
        let (value, ttl) = fetch().await?;
        sqlx::query("INSERT INTO platform_cache(key,value,expires_at) VALUES($1,$2,clock_timestamp()+$3*interval '1 second') ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at").bind(key).bind(&value).bind(ttl.clamp(30,7000)).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(value)
    }

    pub async fn cleanup_expired_cache(&self) -> Result<u64> {
        let mut tx = self.0.begin().await?;
        sqlx::query(
            "SELECT set_config('lock_timeout','1s',true),set_config('statement_timeout','2s',true)",
        )
        .execute(&mut *tx)
        .await?;
        let deleted = sqlx::query("WITH expired AS (SELECT key FROM platform_cache WHERE expires_at<=statement_timestamp() ORDER BY expires_at,key LIMIT 100 FOR UPDATE SKIP LOCKED) DELETE FROM platform_cache cache USING expired WHERE cache.key=expired.key")
            .execute(&mut *tx)
            .await?
            .rows_affected();
        tx.commit().await?;
        Ok(deleted)
    }
}

impl Repository {
    pub async fn directory_throttle(&self) -> Result<()> {
        let delay:f64=sqlx::query_scalar("UPDATE wecom_directory_state SET next_call_at=greatest(next_call_at,clock_timestamp())+interval '200 milliseconds' RETURNING greatest(0,extract(epoch FROM next_call_at-clock_timestamp()))::float8").fetch_one(&self.0).await?;
        tokio::time::sleep(std::time::Duration::from_secs_f64(delay)).await;
        Ok(())
    }
    pub async fn expire_token(&self, key: &str, token: &str) -> Result<()> {
        sqlx::query("DELETE FROM platform_cache WHERE key=$1 AND value=$2")
            .bind(key)
            .bind(token)
            .execute(&self.0)
            .await?;
        Ok(())
    }
}

impl Repository {
    pub async fn session_member_matches(
        &self,
        id: Uuid,
        revision: i64,
        userid: &str,
        generation: i64,
    ) -> Result<bool> {
        Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN wecom_members m ON m.id=a.wecom_member_id WHERE a.id=$1 AND a.wecom_binding_revision=$2 AND m.userid_key=$3 AND (SELECT credential_generation FROM wecom_directory_state)=$4)").bind(id).bind(revision).bind(crate::integrations::domain::directory::userid_key(userid)?).bind(generation).fetch_one(&self.0).await?)
    }
}
