CREATE TABLE mobile_business_scheme_versions (
    id uuid NOT NULL,
    business_unit_id uuid,
    revision bigint NOT NULL,
    action text NOT NULL,
    body jsonb NOT NULL,
    created_by uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT mobile_business_scheme_versions_action_check CHECK ((action = ANY (ARRAY['save'::text, 'inherit'::text]))),
    CONSTRAINT mobile_business_scheme_versions_check CHECK ((((action = 'save'::text) AND (jsonb_typeof(body) = 'object'::text)) OR ((action = 'inherit'::text) AND (business_unit_id IS NOT NULL) AND (body = 'null'::jsonb)))),
    CONSTRAINT mobile_business_scheme_versions_reason_check CHECK (((length(TRIM(BOTH FROM reason)) >= 1) AND (length(TRIM(BOTH FROM reason)) <= 2000))),
    CONSTRAINT mobile_business_scheme_versions_revision_check CHECK ((revision > 0))
);

ALTER TABLE ONLY mobile_business_scheme_versions
    ADD CONSTRAINT mobile_business_scheme_versions_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX mobile_scheme_default_revision ON mobile_business_scheme_versions USING btree (revision) WHERE (business_unit_id IS NULL);

CREATE UNIQUE INDEX mobile_scheme_unit_revision ON mobile_business_scheme_versions USING btree (business_unit_id, revision) WHERE (business_unit_id IS NOT NULL);
