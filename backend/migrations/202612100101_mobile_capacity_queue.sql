ALTER TABLE mobile_v9_dispatch_state
    ADD COLUMN round_chargeable_ms bigint NOT NULL DEFAULT 0 CHECK (round_chargeable_ms >= 0),
    ADD COLUMN round_charge_started_at timestamptz,
    ADD COLUMN deferred_candidate_ids uuid[] NOT NULL DEFAULT '{}';

CREATE INDEX mobile_execution_device_send_history
    ON mobile_execution_grants (device_id, assigned_at DESC)
    WHERE kind = 'send';

CREATE OR REPLACE VIEW mobile_dispatch_record_view AS
 SELECT i.id,
    i.source_kind,
    i.message_id,
    i.receipt_id,
    i.configuration_id,
    i.target_id,
    i.target_name,
    i.task_id,
    i.item_id,
    i.created_at,
    i.creation_state,
    "left"(i.content, 80) AS content_summary,
    p.device_id,
    device.name AS device_name,
    a.id AS attempt_id,
    a.attempt_no,
    g.id AS execution_id,
    g.assigned_at AS generated_at,
    g.accepted_at AS received_at,
    g.result_deadline_at,
    CASE WHEN ds.round_charge_started_at IS NOT NULL THEN ds.round_charge_started_at + make_interval(secs => greatest(0, 300000 - ds.round_chargeable_ms)::double precision / 1000) END AS round_deadline_at,
    ds.completed_rounds,
    ds.max_rounds,
        CASE
            WHEN (i.creation_state = ANY (ARRAY['registered'::text, 'processing'::text, 'retrying'::text])) THEN i.next_retry_at
            ELSE ds.next_retry_at
        END AS next_evaluation_at,
        CASE
            WHEN history.sent THEN 'sent'::text
            WHEN (i.creation_state = 'rejected'::text) THEN 'failed'::text
            WHEN (i.creation_state <> 'created'::text) THEN 'pending'::text
            WHEN mt.stopped THEN 'failed'::text
            ELSE COALESCE(v.outcome,
            CASE
                WHEN (ds.state = 'completed'::text) THEN 'sent'::text
                WHEN (ds.state = ANY (ARRAY['stopped'::text, 'confirmation_expired'::text, 'dispatch_failed'::text])) THEN 'failed'::text
                WHEN (ds.state = 'needs_review'::text) THEN 'unknown'::text
                ELSE 'pending'::text
            END)
        END AS outcome,
        CASE
            WHEN history.sent THEN 'sent'::text
            WHEN (i.creation_state <> 'created'::text) THEN i.creation_state
            WHEN mt.stopped THEN 'stopped'::text
            WHEN (ds.state = 'waiting_resources'::text) THEN 'round_wait'::text
            WHEN (COALESCE(v.outcome, 'pending'::text) <> 'pending'::text) THEN v.outcome
            WHEN (ds.state = ANY (ARRAY['completed'::text, 'stopped'::text, 'confirmation_expired'::text, 'dispatch_failed'::text, 'needs_review'::text])) THEN ds.state
            WHEN ((g.state = 'active'::text) AND (g.accepted_at IS NOT NULL)) THEN 'executing'::text
            WHEN (g.state = 'active'::text) THEN 'awaiting_receipt'::text
            ELSE 'awaiting_dispatch'::text
        END AS stage,
        CASE
            WHEN (i.creation_state <> 'created'::text) THEN COALESCE(i.reason_code, 'intake_registered'::text)
            WHEN (ds.state = 'waiting_resources'::text) THEN ds.reason
            ELSE COALESCE(v.reason_code, ds.reason, 'awaiting_dispatch'::text)
        END AS reason_code,
    GREATEST(i.updated_at, ds.progress_at, a.progress_at, g.assigned_at, g.accepted_at, g.result_received_at) AS last_progress_at,
    ( SELECT max(o.finished_at) AS max
           FROM mobile_dispatch_operations o
          WHERE ((o.intake_id = i.id) AND (o.kind = 'evaluate'::text))) AS last_checked_at,
    (COALESCE(v.historical_risk, false) OR COALESCE(history.risk, false)) AS historical_risk,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('device_id', c.device_id, 'device_name', d.name, 'reason_code', c.reason_code, 'checked_at', c.created_at) ORDER BY c.created_at, c.id) AS jsonb_agg
           FROM (mobile_dispatch_checks c
             LEFT JOIN execution_devices d ON ((d.id = c.device_id)))
          WHERE ((c.operation_id = ( SELECT o.id
                   FROM mobile_dispatch_operations o
                  WHERE ((o.intake_id = i.id) AND (o.kind = 'evaluate'::text))
                  ORDER BY o.started_at DESC, o.id DESC
                 LIMIT 1)) AND (c.decision <> 'passed'::text))), '[]'::jsonb) AS candidate_reasons,
    md5(concat_ws('|'::text, i.creation_state, i.reason_code, i.updated_at, ds.progress_at, a.id, g.id, g.state, g.accepted_at, g.result_id, ds.next_retry_at)) AS version,
    g.receipt_deadline_at
   FROM ((((((((mobile_dispatch_intakes i
     LEFT JOIN mobile_v9_tasks mt ON ((mt.id = i.task_id)))
     LEFT JOIN LATERAL ( SELECT bool_or(((a_1.state = ANY (ARRAY['observed_sent'::text, 'manually_confirmed_sent'::text])) OR ((g_1.result_body ->> 'outcome'::text) = 'observed_sent'::text))) AS sent,
            bool_or(((NOT a_1.current) AND ((a_1.state = 'unknown'::text) OR ((g_1.result_body ->> 'outcome'::text) = 'unknown'::text)))) AS risk
           FROM (mobile_v9_attempts a_1
             LEFT JOIN mobile_execution_grants g_1 ON ((g_1.attempt_id = a_1.id)))
          WHERE (a_1.item_id = i.item_id)) history ON (true))
     LEFT JOIN mobile_v9_dispatch_state ds ON ((ds.item_id = i.item_id)))
     LEFT JOIN mobile_v9_attempts a ON (((a.item_id = i.item_id) AND a.current)))
     LEFT JOIN mobile_v9_plans p ON ((p.id = a.plan_id)))
     LEFT JOIN execution_devices device ON ((device.id = p.device_id)))
     LEFT JOIN mobile_execution_grants g ON ((g.attempt_id = a.id)))
     LEFT JOIN receiving_task_progress v ON (((v.message_id = i.message_id) AND (v.channel = 'mobile'::text) AND (v.target_id = i.target_id) AND (v.task_id = i.task_id))));
