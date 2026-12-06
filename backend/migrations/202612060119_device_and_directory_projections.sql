CREATE VIEW device_control_presence AS
 SELECT d.id,
        CASE
            WHEN (NOT d.enabled) THEN 'disabled'::text
            WHEN (NOT (EXISTS ( SELECT 1
               FROM device_credentials c
              WHERE ((c.device_id = d.id) AND (c.generation = d.credential_generation) AND (c.revoked_at IS NULL) AND (c.expires_at > clock_timestamp()))))) THEN 'unauthorized'::text
            WHEN ((s.device_id IS NULL) OR (s.credential_generation IS DISTINCT FROM d.credential_generation)) THEN 'offline'::text
            WHEN (COALESCE(s.last_heartbeat_at, s.presence_started_at) <= (clock_timestamp() - make_interval(secs => (p.offline_after_seconds)::double precision))) THEN 'offline'::text
            WHEN (s.last_heartbeat_at IS NULL) THEN 'connecting'::text
            WHEN (s.last_heartbeat_at <= (clock_timestamp() - make_interval(secs => (p.suspect_after_seconds)::double precision))) THEN 'suspect'::text
            ELSE 'online'::text
        END AS state,
    s.last_heartbeat_at AS last_control_heartbeat_at,
    s.transport,
    s.connected_at,
    s.last_disconnected_at,
    s.disconnect_reason,
    p.heartbeat_interval_seconds,
    p.suspect_after_seconds,
    p.offline_after_seconds,
    clock_timestamp() AS server_time,
    ( SELECT max(c.expires_at) AS max
           FROM device_credentials c
          WHERE ((c.device_id = d.id) AND (c.generation = d.credential_generation) AND (c.revoked_at IS NULL) AND (c.expires_at > clock_timestamp()))) AS credential_expires_at,
    COALESCE(s.connected, false) AS transport_connected
   FROM ((execution_devices d
     LEFT JOIN device_control_sessions s ON ((s.device_id = d.id)))
     CROSS JOIN device_control_policy p);

CREATE VIEW wecom_group_directory AS
 SELECT id,
    kind,
    corp_id,
    key,
    parent_key,
    member_key,
    member_type,
    data,
    last_seen_run_id,
    checked_at,
    credential_generation,
    visibility,
    verification,
    source
   FROM wecom_asset_objects
  WHERE (kind = 'groups'::text);

CREATE VIEW wecom_group_directory_members AS
 SELECT o.id,
    o.kind,
    o.corp_id,
    o.key,
    o.parent_key,
    o.member_key,
    o.member_type,
    o.data,
    o.last_seen_run_id,
    o.checked_at,
    o.credential_generation,
    o.visibility,
    o.verification,
    o.source,
    g.id AS directory_group_id,
    m.id AS member_id
   FROM ((wecom_asset_objects o
     LEFT JOIN wecom_asset_objects g ON (((g.kind = 'groups'::text) AND (g.corp_id = o.corp_id) AND (g.key = o.parent_key))))
     LEFT JOIN wecom_members m ON (((o.member_type = 1) AND (m.userid_key = o.member_key))))
  WHERE (o.kind = 'members'::text);
