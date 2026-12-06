CREATE VIEW receiving_delivery_progress AS
 SELECT d.id,
    d.dispatch_target_id,
    d.device_id,
    d."position",
    t.message_id,
    t.target_id,
    (t.target ->> 'name'::text) AS target_name,
    COALESCE(device.name, (d.device_id)::text) AS device_name,
    i.id AS intake_id,
    i.task_id,
    i.item_id,
        CASE
            WHEN (COALESCE(v.outcome, 'pending'::text) = 'sent'::text) THEN 'sent'::text
            WHEN (i.creation_state = 'rejected'::text) THEN 'failed'::text
            WHEN (t.stopped AND (i.task_id IS NULL)) THEN 'failed'::text
            WHEN ((ds.state = ANY (ARRAY['completed'::text, 'stopped'::text, 'confirmation_expired'::text, 'dispatch_failed'::text])) AND risk.unknown) THEN 'unknown'::text
            ELSE COALESCE(v.outcome, 'pending'::text)
        END AS outcome,
    COALESCE(v.stage,
        CASE
            WHEN t.stopped THEN 'stopped'::text
            ELSE 'creating_tasks'::text
        END) AS stage,
    COALESCE(v.reason_code,
        CASE
            WHEN t.stopped THEN 'task_stopped'::text
            ELSE 'intake_registered'::text
        END) AS reason_code,
    (COALESCE(v.historical_risk, false) OR COALESCE(risk.unknown, false)) AS historical_risk,
    COALESCE(v.last_progress_at, d.created_at) AS last_progress_at
   FROM ((((((receiving_dispatch_deliveries d
     JOIN receiving_dispatch_targets t ON ((t.id = d.dispatch_target_id)))
     LEFT JOIN execution_devices device ON ((device.id = d.device_id)))
     LEFT JOIN mobile_dispatch_intakes i ON ((i.delivery_id = d.id)))
     LEFT JOIN mobile_dispatch_record_view v ON ((v.id = i.id)))
     LEFT JOIN mobile_v9_dispatch_state ds ON ((ds.item_id = i.item_id)))
     LEFT JOIN LATERAL ( SELECT bool_or(((a.state <> ALL (ARRAY['verified_not_sent'::text, 'failed_before_call'::text, 'observed_sent'::text, 'manually_confirmed_sent'::text])) AND ((a.state = 'unknown'::text) OR ((g.result_body ->> 'outcome'::text) = 'unknown'::text) OR ((g.result_id IS NULL) AND (g.id IS NOT NULL))))) AS unknown
           FROM (mobile_v9_attempts a
             LEFT JOIN mobile_execution_grants g ON ((g.attempt_id = a.id)))
          WHERE (a.item_id = i.item_id)) risk ON (true));

CREATE VIEW receiving_target_results AS
 SELECT t.id,
    t.message_id,
    t.channel,
    t.target_id,
    t.expected_count,
    t.materialized_count,
    t.stopped,
    max(d.last_progress_at) AS last_progress_at,
    bool_or(d.historical_risk) AS historical_risk,
    count(d.id) FILTER (WHERE (d.outcome = 'sent'::text)) AS sent,
    (count(d.id) FILTER (WHERE (d.outcome = 'failed'::text)) +
        CASE
            WHEN t.stopped THEN (t.expected_count - count(d.id))
            ELSE (0)::bigint
        END) AS failed,
    count(d.id) FILTER (WHERE (d.outcome = 'unknown'::text)) AS unknown,
    (
        CASE
            WHEN t.stopped THEN (0)::bigint
            ELSE (t.expected_count - count(d.id))
        END + count(d.id) FILTER (WHERE (d.outcome = 'pending'::text))) AS pending,
        CASE
            WHEN (t.expected_count = 0) THEN 'failed'::text
            WHEN ((NOT t.stopped) AND ((t.materialized_count < t.expected_count) OR (count(d.id) FILTER (WHERE (d.outcome = 'pending'::text)) > 0))) THEN 'pending'::text
            WHEN (count(d.id) FILTER (WHERE (d.outcome = 'sent'::text)) = t.expected_count) THEN 'sent'::text
            WHEN (count(d.id) FILTER (WHERE (d.outcome = 'unknown'::text)) > 0) THEN 'unknown'::text
            ELSE 'failed'::text
        END AS outcome
   FROM (receiving_dispatch_targets t
     LEFT JOIN receiving_delivery_progress d ON ((d.dispatch_target_id = t.id)))
  WHERE (t.channel = 'mobile'::text)
  GROUP BY t.id;

CREATE VIEW orchestration_delivery_progress AS
 SELECT r.message_id,
    r.channel,
    r.target_id,
    r.target_name,
    r.delegate_id,
    r.task_id,
    r.delegate_state,
    r.delegate_reason,
    r.created_at,
    r.process_retry_at,
    r.process_error,
    r.target,
    r.item_id,
    r.dispatch_state,
    r.dispatch_reason,
    r.next_retry_at,
    r.attempt_id,
    r.attempt_state,
    r.attempt_no,
    r.device_id,
    r.device_presence,
    r.device_enabled,
    r.device_busy,
    r.assigned_at,
    r.accepted_at,
    r.result_deadline_at,
    r.grant_state,
    r.mobile_stopped,
    r.sent,
    (r.historical_risk OR COALESCE(parent.historical_risk, false)) AS historical_risk,
    r.official_target_id,
    r.official_status,
    r.rejected,
    r.batch_state,
    r.stop_state,
    r.error_code,
    r.sync_error,
    r.claimed_at,
    r.last_synced_at,
    r.next_sync_at,
    r.sender,
    GREATEST(r.last_progress_at, parent.last_progress_at) AS last_progress_at,
    COALESCE(parent.outcome, r.outcome) AS outcome,
        CASE
            WHEN ((parent.outcome = 'pending'::text) AND (r.outcome <> 'pending'::text)) THEN 'scheduling'::text
            WHEN (parent.outcome = 'pending'::text) THEN r.stage
            WHEN (parent.outcome IS NOT NULL) THEN parent.outcome
            ELSE r.stage
        END AS stage,
        CASE
            WHEN ((parent.outcome = 'pending'::text) AND (r.outcome <> 'pending'::text)) THEN 'awaiting_phone_responsibilities'::text
            WHEN ((parent.outcome IS NOT NULL) AND (parent.outcome <> r.outcome)) THEN parent.outcome
            ELSE r.reason_code
        END AS reason_code,
        CASE
            WHEN ((parent.outcome = 'pending'::text) AND (r.outcome <> 'pending'::text)) THEN 'normal'::text
            WHEN (parent.outcome = 'unknown'::text) THEN 'attention'::text
            WHEN (parent.outcome = ANY (ARRAY['sent'::text, 'failed'::text])) THEN 'terminal'::text
            ELSE r.severity
        END AS severity
   FROM (( SELECT DISTINCT ON (receiving_task_progress.message_id, receiving_task_progress.channel, receiving_task_progress.target_id) receiving_task_progress.message_id,
            receiving_task_progress.channel,
            receiving_task_progress.target_id,
            receiving_task_progress.target_name,
            receiving_task_progress.delegate_id,
            receiving_task_progress.task_id,
            receiving_task_progress.delegate_state,
            receiving_task_progress.delegate_reason,
            receiving_task_progress.created_at,
            receiving_task_progress.process_retry_at,
            receiving_task_progress.process_error,
            receiving_task_progress.target,
            receiving_task_progress.item_id,
            receiving_task_progress.dispatch_state,
            receiving_task_progress.dispatch_reason,
            receiving_task_progress.next_retry_at,
            receiving_task_progress.attempt_id,
            receiving_task_progress.attempt_state,
            receiving_task_progress.attempt_no,
            receiving_task_progress.device_id,
            receiving_task_progress.device_presence,
            receiving_task_progress.device_enabled,
            receiving_task_progress.device_busy,
            receiving_task_progress.assigned_at,
            receiving_task_progress.accepted_at,
            receiving_task_progress.result_deadline_at,
            receiving_task_progress.grant_state,
            receiving_task_progress.mobile_stopped,
            receiving_task_progress.sent,
            receiving_task_progress.historical_risk,
            receiving_task_progress.official_target_id,
            receiving_task_progress.official_status,
            receiving_task_progress.rejected,
            receiving_task_progress.batch_state,
            receiving_task_progress.stop_state,
            receiving_task_progress.error_code,
            receiving_task_progress.sync_error,
            receiving_task_progress.claimed_at,
            receiving_task_progress.last_synced_at,
            receiving_task_progress.next_sync_at,
            receiving_task_progress.sender,
            receiving_task_progress.last_progress_at,
            receiving_task_progress.outcome,
            receiving_task_progress.stage,
            receiving_task_progress.reason_code,
            receiving_task_progress.severity
           FROM receiving_task_progress
          ORDER BY receiving_task_progress.message_id, receiving_task_progress.channel, receiving_task_progress.target_id,
                CASE receiving_task_progress.delegate_state
                    WHEN 'delegated'::text THEN 0
                    WHEN 'failed'::text THEN 1
                    ELSE 2
                END, receiving_task_progress.created_at, receiving_task_progress.delegate_id) r
     LEFT JOIN receiving_target_results parent ON (((parent.message_id = r.message_id) AND (parent.channel = r.channel) AND (parent.target_id = r.target_id))));
