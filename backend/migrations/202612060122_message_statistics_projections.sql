CREATE VIEW statistics_messages AS
 SELECT r.receipt_id AS id,
    r.event_id,
    r.source_id AS platform_id,
    r.business_unit_id,
    r.route_id,
    r.received_at AS cohort_at,
    COALESCE(u.name, (r.business_unit_id)::text) AS unit_name,
    COALESCE(c.unit_name, (r.source_id)::text) AS platform_name,
    COALESCE(d.reason_code, r.reason_code) AS reason_code,
    COALESCE(d.state, 'handoff'::text) AS processing_state,
    ((COALESCE(d.state, 'pending'::text) = ANY (ARRAY['failed'::text, 'historical'::text])) OR (r.processing_stage = 'not_dispatched'::text)) AS processing_terminal,
    ((r.processing_stage = 'not_dispatched'::text) OR (COALESCE(d.state, 'pending'::text) = ANY (ARRAY['delegated'::text, 'failed'::text, 'historical'::text]))) AS scope_complete,
    (EXISTS ( SELECT 1
           FROM orchestration_delegates x
          WHERE ((x.message_id = m.id) AND (x.state = 'failed'::text)))) AS channel_failure,
    COALESCE(m.id, h.message_id) AS message_id
   FROM (((((source_receipts r
     LEFT JOIN business_units u ON ((u.id = r.business_unit_id)))
     LEFT JOIN source_credentials c ON ((c.source_id = r.source_id)))
     LEFT JOIN orchestration_messages m ON (((m.evidence_ref = r.receipt_id) AND (m.platform_id = r.source_id))))
     LEFT JOIN source_message_handoffs h ON ((h.receipt_id = r.receipt_id)))
     LEFT JOIN orchestration_dispatches d ON ((d.message_id = m.id)));

CREATE VIEW statistics_targets AS
 WITH automatic AS (
         SELECT COALESCE(p.message_id, t.message_id) AS message_id,
            COALESCE(p.channel, t.channel) AS channel,
            COALESCE(p.target_id, t.target_id) AS target_id,
            COALESCE(p.target_name, (t.target ->> 'name'::text)) AS target_name,
            COALESCE(p.task_id, ( SELECT i.task_id
                   FROM mobile_dispatch_intakes i
                  WHERE (i.delivery_id IN ( SELECT receiving_dispatch_deliveries.id
                           FROM receiving_dispatch_deliveries
                          WHERE (receiving_dispatch_deliveries.dispatch_target_id = t.id)))
                  ORDER BY i.id
                 LIMIT 1)) AS task_id,
            COALESCE(p.target, t.target) AS target,
            t.id AS dispatch_target_id,
            COALESCE(rr.outcome, p.outcome, 'pending'::text) AS outcome,
            COALESCE(p.reason_code,
                CASE
                    WHEN t.stopped THEN 'task_stopped'::text
                    ELSE 'creating_tasks'::text
                END) AS reason_code,
            COALESCE(rr.historical_risk, p.historical_risk, false) AS historical_risk,
            (COALESCE(rr.expected_count, 1))::bigint AS expected,
            COALESCE(rr.sent, (
                CASE
                    WHEN (p.outcome = 'sent'::text) THEN 1
                    ELSE 0
                END)::bigint) AS sent,
            COALESCE(rr.failed, (
                CASE
                    WHEN (p.outcome = 'failed'::text) THEN 1
                    ELSE 0
                END)::bigint) AS failed,
            COALESCE(rr.unknown, (
                CASE
                    WHEN (p.outcome = 'unknown'::text) THEN 1
                    ELSE 0
                END)::bigint) AS unknown,
            COALESCE(rr.pending, (
                CASE
                    WHEN (COALESCE(p.outcome, 'pending'::text) = 'pending'::text) THEN 1
                    ELSE 0
                END)::bigint) AS pending
           FROM ((orchestration_delivery_progress p
             FULL JOIN receiving_dispatch_targets t ON (((p.message_id = t.message_id) AND (p.channel = t.channel) AND (p.target_id = t.target_id))))
             LEFT JOIN receiving_target_results rr ON ((rr.id = t.id)))
        ), manual_mobile AS (
         SELECT i.id,
            i.task_id,
            i.target_id,
            t.business_unit_id,
            t.created_at,
            COALESCE(v.target_name, (plan.plan ->> 'target_name'::text), (i.target_id)::text) AS target_name,
            COALESCE((plan.plan ->> 'client_kind'::text), 'unclassified'::text) AS client_kind,
                CASE
                    WHEN history.sent THEN 'sent'::text
                    WHEN ((t.stopped OR (ds.state = ANY (ARRAY['stopped'::text, 'confirmation_expired'::text, 'dispatch_failed'::text]))) AND history.unresolved) THEN 'unknown'::text
                    WHEN t.stopped THEN 'failed'::text
                    ELSE COALESCE(v.outcome,
                    CASE
                        WHEN (ds.state = 'completed'::text) THEN 'sent'::text
                        WHEN (ds.state = 'needs_review'::text) THEN 'unknown'::text
                        WHEN (ds.state = ANY (ARRAY['stopped'::text, 'confirmation_expired'::text, 'dispatch_failed'::text])) THEN 'failed'::text
                        ELSE 'pending'::text
                    END)
                END AS outcome,
            COALESCE(v.reason_code, ds.reason, 'awaiting_dispatch'::text) AS reason_code,
            COALESCE(history.risk, false) AS historical_risk
           FROM (((((mobile_v9_task_items i
             JOIN mobile_v9_tasks t ON ((t.id = i.task_id)))
             LEFT JOIN mobile_dispatch_record_view v ON (((v.item_id = i.id) AND (v.source_kind = 'manual'::text))))
             LEFT JOIN mobile_v9_dispatch_state ds ON ((ds.item_id = i.id)))
             LEFT JOIN LATERAL ( SELECT p.plan
                   FROM mobile_v9_plans p
                  WHERE (p.item_id = i.id)
                  ORDER BY p.id
                 LIMIT 1) plan ON (true))
             LEFT JOIN LATERAL ( SELECT bool_or(((a.state = ANY (ARRAY['observed_sent'::text, 'manually_confirmed_sent'::text])) OR ((g.result_body ->> 'outcome'::text) = 'observed_sent'::text))) AS sent,
                    bool_or(((NOT a.current) AND ((a.state = 'unknown'::text) OR ((g.result_body ->> 'outcome'::text) = 'unknown'::text)))) AS risk,
                    bool_or(((a.state = 'unknown'::text) OR ((g.result_body ->> 'outcome'::text) = 'unknown'::text) OR ((g.id IS NOT NULL) AND (g.result_id IS NULL) AND (a.state <> ALL (ARRAY['verified_not_sent'::text, 'failed_before_call'::text, 'observed_sent'::text, 'manually_confirmed_sent'::text]))))) AS unresolved
                   FROM (mobile_v9_attempts a
                     LEFT JOIN mobile_execution_grants g ON ((g.attempt_id = a.id)))
                  WHERE (a.item_id = i.id)) history ON (true))
          WHERE ((t.authorization_kind = 'manual'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM mobile_dispatch_intakes x
                  WHERE ((x.item_id = i.id) AND (x.source_kind = 'source_route'::text))))))
        ), manual_official AS (
         SELECT x.id,
            x.task_id,
            x.group_id AS target_id,
            x.group_name AS target_name,
            t.confirmed_at AS created_at,
                CASE
                    WHEN ((x.official_status = 1) OR (b.reconciliation = 'sent'::text)) THEN 'sent'::text
                    WHEN ((b.state = 'unknown'::text) OR (b.stop_state = 'unknown'::text) OR (x.official_status <> ALL (ARRAY[0, 1, 2, 3]))) THEN 'unknown'::text
                    WHEN (x.rejected OR (x.official_status = ANY (ARRAY[2, 3])) OR (b.state = ANY (ARRAY['rejected'::text, 'cancelled'::text])) OR (b.stop_state = 'stopped'::text)) THEN 'failed'::text
                    ELSE 'pending'::text
                END AS outcome,
            COALESCE(b.error_code,
                CASE
                    WHEN (b.stop_state = 'stopped'::text) THEN 'task_stopped'::text
                    ELSE b.state
                END) AS reason_code
           FROM ((broadcast_targets x
             JOIN broadcast_tasks t ON ((t.id = x.task_id)))
             JOIN broadcast_batches b ON ((b.id = x.batch_id)))
          WHERE ((t.state = 'confirmed'::text) AND (t.authorization_kind = 'manual'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM orchestration_delegates d
                  WHERE ((d.task_id = t.id) AND (d.channel = 'wecom'::text))))))
        ), facts AS (
         SELECT concat('source:', a.message_id, ':', a.channel, ':', a.target_id) AS id,
            'source_route'::text AS source_kind,
            r.receipt_id,
            a.message_id,
            r.source_id AS platform_id,
            r.business_unit_id,
            r.route_id,
            r.received_at AS cohort_at,
            a.channel,
                CASE
                    WHEN (a.channel = 'wecom'::text) THEN 'wecom'::text
                    ELSE COALESCE((a.target ->> 'client_kind'::text), (a.target #>> '{identity,client_kind}'::text[]), 'unclassified'::text)
                END AS client_kind,
            a.target_id,
            a.target_name,
            a.task_id,
            a.dispatch_target_id,
            a.outcome,
            a.reason_code,
            a.historical_risk,
            a.expected,
            a.sent,
            a.failed,
            a.unknown,
            a.pending
           FROM ((automatic a
             JOIN orchestration_messages m ON ((m.id = a.message_id)))
             JOIN source_receipts r ON ((r.receipt_id = m.evidence_ref)))
        UNION ALL
         SELECT ('manual:mobile:'::text || m.id),
            'manual'::text,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            u_1.platform_id,
            m.business_unit_id,
            NULL::text AS text,
            m.created_at,
            'mobile'::text,
            m.client_kind,
            m.target_id,
            m.target_name,
            m.task_id,
            NULL::uuid AS uuid,
            m.outcome,
            m.reason_code,
            m.historical_risk,
            1,
                CASE
                    WHEN (m.outcome = 'sent'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'failed'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'unknown'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'pending'::text) THEN 1
                    ELSE 0
                END AS "case"
           FROM (manual_mobile m
             LEFT JOIN business_units u_1 ON ((u_1.id = m.business_unit_id)))
        UNION ALL
         SELECT ('manual:wecom:'::text || m.id),
            'manual'::text,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            NULL::uuid AS uuid,
            NULL::text AS text,
            m.created_at,
            'wecom'::text,
            'wecom'::text,
            m.target_id,
            m.target_name,
            m.task_id,
            NULL::uuid AS uuid,
            m.outcome,
            m.reason_code,
            false,
            1,
                CASE
                    WHEN (m.outcome = 'sent'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'failed'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'unknown'::text) THEN 1
                    ELSE 0
                END AS "case",
                CASE
                    WHEN (m.outcome = 'pending'::text) THEN 1
                    ELSE 0
                END AS "case"
           FROM manual_official m
        )
 SELECT f.id,
    f.source_kind,
    f.receipt_id,
    f.message_id,
    f.platform_id,
    f.business_unit_id,
    f.route_id,
    f.cohort_at,
    f.channel,
    f.client_kind,
    f.target_id,
    f.target_name,
    f.task_id,
    f.dispatch_target_id,
    f.outcome,
    f.reason_code,
    f.historical_risk,
    f.expected,
    f.sent,
    f.failed,
    f.unknown,
    f.pending,
    COALESCE(u.name,
        CASE
            WHEN (f.business_unit_id IS NULL) THEN '未关联业务单位（手动任务）'::text
            ELSE (f.business_unit_id)::text
        END) AS unit_name,
    COALESCE(c.unit_name, (f.platform_id)::text, '未关联来源平台'::text) AS platform_name
   FROM ((facts f
     LEFT JOIN business_units u ON ((u.id = f.business_unit_id)))
     LEFT JOIN source_credentials c ON ((c.source_id = f.platform_id)));
