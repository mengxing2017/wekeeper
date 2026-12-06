CREATE TABLE receiving_dispatch_deliveries (
    id uuid NOT NULL,
    dispatch_target_id uuid NOT NULL,
    device_id uuid,
    "position" integer NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE receiving_dispatch_targets (
    id uuid NOT NULL,
    decision_id uuid NOT NULL,
    message_id uuid NOT NULL,
    channel text NOT NULL,
    target_id uuid NOT NULL,
    target jsonb NOT NULL,
    plan jsonb NOT NULL,
    expected_count integer NOT NULL,
    materialized_count integer DEFAULT 0 NOT NULL,
    stopped boolean DEFAULT false NOT NULL,
    not_before timestamp with time zone NOT NULL,
    CONSTRAINT receiving_dispatch_targets_check CHECK (((materialized_count >= 0) AND (materialized_count <= expected_count))),
    CONSTRAINT receiving_dispatch_targets_expected_count_check CHECK ((expected_count >= 0))
);

CREATE TABLE receiving_dispatch_decisions (
    id uuid NOT NULL,
    message_id uuid NOT NULL,
    configuration_id uuid NOT NULL,
    channel text NOT NULL,
    configuration jsonb NOT NULL,
    plan jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT receiving_dispatch_decisions_channel_check CHECK ((channel = ANY (ARRAY['mobile'::text, 'wecom'::text])))
);

ALTER TABLE ONLY receiving_dispatch_decisions
    ADD CONSTRAINT receiving_dispatch_decisions_message_id_configuration_id_ch_key UNIQUE (message_id, configuration_id, channel);

ALTER TABLE ONLY receiving_dispatch_decisions
    ADD CONSTRAINT receiving_dispatch_decisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY receiving_dispatch_deliveries
    ADD CONSTRAINT receiving_dispatch_deliveries_dispatch_target_id_position_key UNIQUE (dispatch_target_id, "position");

ALTER TABLE ONLY receiving_dispatch_deliveries
    ADD CONSTRAINT receiving_dispatch_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY receiving_dispatch_targets
    ADD CONSTRAINT receiving_dispatch_targets_message_id_channel_target_id_key UNIQUE (message_id, channel, target_id);

ALTER TABLE ONLY receiving_dispatch_targets
    ADD CONSTRAINT receiving_dispatch_targets_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX receiving_delivery_device ON receiving_dispatch_deliveries USING btree (dispatch_target_id, device_id) WHERE (device_id IS NOT NULL);

CREATE UNIQUE INDEX receiving_delivery_pool ON receiving_dispatch_deliveries USING btree (dispatch_target_id) WHERE (device_id IS NULL);

CREATE INDEX receiving_materialization_due ON receiving_dispatch_targets USING btree (message_id, id) WHERE ((channel = 'mobile'::text) AND (materialized_count < expected_count));
