CREATE FUNCTION mobile_binding_budget_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.budget_root IS DISTINCT FROM OLD.budget_root OR NEW.device_id IS DISTINCT FROM OLD.device_id OR NEW.target_id IS DISTINCT FROM OLD.target_id THEN
  RAISE EXCEPTION 'mobile resource budget identity is immutable';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION mobile_capability_evidence_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'mobile capability evidence is immutable'; END $$;

CREATE TABLE mobile_device_environments (
    device_id uuid NOT NULL,
    credential_generation bigint NOT NULL,
    observation_id uuid NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    observation jsonb NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT mobile_device_environments_check CHECK (((observation ->> 'observation_id'::text) = (observation_id)::text)),
    CONSTRAINT mobile_device_environments_check1 CHECK ((((observation ->> 'observed_at'::text))::timestamp with time zone = observed_at)),
    CONSTRAINT mobile_device_environments_credential_generation_check CHECK ((credential_generation > 0)),
    CONSTRAINT mobile_device_environments_observation_check CHECK ((jsonb_typeof(observation) = 'object'::text)),
    CONSTRAINT mobile_device_environments_observation_check1 CHECK ((NOT jsonb_path_exists(observation, '$.*?(@ == null)'::jsonpath))),
    CONSTRAINT mobile_device_environments_observation_check4 CHECK (((observation ->> 'interactive'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_device_environments_observation_check5 CHECK (((observation ->> 'keyguard_locked'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_device_environments_observation_check6 CHECK (((observation ->> 'device_locked'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_device_environments_observation_check7 CHECK (((observation ->> 'keyguard_secure'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_device_environments_observation_check8 CHECK (((observation ->> 'accessibility'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_device_environments_observation_check9 CHECK (((observation ->> 'notification'::text) = ANY (ARRAY['yes'::text, 'no'::text, 'unknown'::text]))),
    CONSTRAINT mobile_environment_applications CHECK (((jsonb_typeof((observation -> 'applications'::text)) = 'object'::text) AND ((observation -> 'applications'::text) ?& ARRAY['wecom'::text, 'wechat'::text]) AND (((observation -> 'applications'::text) - ARRAY['wecom'::text, 'wechat'::text]) = '{}'::jsonb) AND (((observation -> 'applications'::text) ->> 'wecom'::text) IS NOT NULL) AND (((observation -> 'applications'::text) ->> 'wechat'::text) IS NOT NULL) AND (((observation -> 'applications'::text) ->> 'wecom'::text) = ANY (ARRAY['logged_in'::text, 'login_required'::text, 'unknown'::text])) AND (((observation -> 'applications'::text) ->> 'wechat'::text) = ANY (ARRAY['logged_in'::text, 'login_required'::text, 'unknown'::text])))),
    CONSTRAINT mobile_environment_v2_fields CHECK (((observation ?& ARRAY['schema'::text, 'observation_id'::text, 'observed_at'::text, 'interactive'::text, 'keyguard_locked'::text, 'device_locked'::text, 'keyguard_secure'::text, 'accessibility'::text, 'notification'::text, 'applications'::text]) AND ((observation - ARRAY['schema'::text, 'observation_id'::text, 'observed_at'::text, 'interactive'::text, 'keyguard_locked'::text, 'device_locked'::text, 'keyguard_secure'::text, 'accessibility'::text, 'notification'::text, 'applications'::text]) = '{}'::jsonb))),
    CONSTRAINT mobile_environment_v2_schema CHECK (((observation ->> 'schema'::text) = 'device_environment/2'::text))
);

CREATE TABLE mobile_device_target_bindings (
    id uuid NOT NULL,
    device_id uuid NOT NULL,
    target_id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    locator_revision bigint DEFAULT 1 NOT NULL,
    max_calls bigint,
    valid_until timestamp with time zone,
    budget_root uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT mobile_device_target_bindings_locator_revision_check CHECK ((locator_revision > 0)),
    CONSTRAINT mobile_device_target_bindings_max_calls_check CHECK ((max_calls > 0))
);

CREATE TABLE mobile_targets (
    id uuid NOT NULL,
    search_text text NOT NULL,
    remark text DEFAULT ''::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    archived_at timestamp with time zone,
    metadata_revision bigint DEFAULT 1 NOT NULL,
    locator_revision bigint DEFAULT 1 NOT NULL,
    created_by uuid NOT NULL,
    updated_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    client_kind text NOT NULL,
    CONSTRAINT mobile_targets_client_kind_check CHECK ((client_kind = ANY (ARRAY['wecom'::text, 'wechat'::text]))),
    CONSTRAINT mobile_targets_remark_check CHECK ((length(remark) <= 2000)),
    CONSTRAINT mobile_targets_search_text_check CHECK (((length(search_text) >= 1) AND (length(search_text) <= 256) AND (octet_length(search_text) <= 1024)))
);

CREATE TABLE shared_mobile_resource_events (
    id uuid NOT NULL,
    resource_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    detail jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE shared_mobile_resource_operations (
    actor_id uuid NOT NULL,
    scope text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_binding_device_target_unique UNIQUE (device_id, target_id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_binding_scope_identity UNIQUE (device_id, target_id, id);

ALTER TABLE ONLY mobile_device_environments
    ADD CONSTRAINT mobile_device_environments_pkey PRIMARY KEY (device_id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_device_id_target_id_key UNIQUE (device_id, target_id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_id_key UNIQUE (id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY shared_mobile_resource_events
    ADD CONSTRAINT mobile_execution_audit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY shared_mobile_resource_operations
    ADD CONSTRAINT mobile_execution_operations_pkey PRIMARY KEY (actor_id, scope, idempotency_key);

ALTER TABLE ONLY mobile_targets
    ADD CONSTRAINT mobile_targets_id_key UNIQUE (id);

ALTER TABLE ONLY mobile_targets
    ADD CONSTRAINT mobile_targets_pkey PRIMARY KEY (id);

CREATE INDEX mobile_binding_target_candidates ON mobile_device_target_bindings USING btree (target_id, device_id) WHERE enabled;

CREATE INDEX mobile_targets_client ON mobile_targets USING btree (client_kind, created_at, id) WHERE (archived_at IS NULL);

CREATE INDEX mobile_targets_page ON mobile_targets USING btree (created_at, id) WHERE (archived_at IS NULL);
