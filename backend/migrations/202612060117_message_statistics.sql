CREATE TABLE statistics_query_snapshots (
    id uuid NOT NULL,
    actor_id uuid NOT NULL,
    filter jsonb NOT NULL,
    fingerprint text NOT NULL,
    payload jsonb NOT NULL,
    generated_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY statistics_query_snapshots
    ADD CONSTRAINT statistics_query_snapshots_pkey PRIMARY KEY (id);

CREATE INDEX statistics_snapshot_expiry ON statistics_query_snapshots USING btree (expires_at);
