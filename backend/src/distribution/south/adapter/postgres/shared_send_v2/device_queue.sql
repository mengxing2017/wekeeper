WITH matching_devices AS MATERIALIZED (
    SELECT device.id, device.name, coalesce(presence.state, 'offline') AS presence
    FROM execution_devices device
    LEFT JOIN device_control_presence presence ON presence.id = device.id
    WHERE ($1::uuid IS NULL OR device.id = $1)
      AND ($10::text IS NULL OR strpos(lower(device.name), lower($10)) > 0
           OR strpos(device.id::text, lower($10)) > 0)
), idle_devices AS MATERIALIZED (
    SELECT device.id FROM matching_devices device WHERE device.presence = 'online'
      AND NOT EXISTS (SELECT 1 FROM mobile_device_execution_occupancy occupancy WHERE occupancy.device_id = device.id)
), pending AS MATERIALIZED (
    SELECT ds.item_id, task.id AS task_id, task.created_at AS accepted_at, item.position,
           task.business_unit_id, unit.name AS business_unit_name, task.authorization_kind, target.search_text AS target_name,
           target.client_kind, ds.reason, ds.next_retry_at, ds.evaluated_at, ds.updated_at AS state_updated_at,
           CASE WHEN ds.state = 'waiting_resources' AND ds.reason IN ('business_scheme_wait', 'quota_wait')
                THEN ds.wait_detail END AS wait_detail,
           ds.completed_rounds, scope.candidates, intake.id AS intake_id, intake.configuration_id,
           attempt.id AS attempt_id,
           CASE WHEN ds.reason = 'business_interval' THEN greatest(attempt.not_before, task.next_eligible_at) END AS eligible_after,
           CASE WHEN ds.reason = 'business_interval' THEN CASE
               WHEN attempt.not_before > task.next_eligible_at THEN 'attempt_not_before'
               WHEN task.next_eligible_at > task.initial_eligible_at THEN 'task_send_interval'
               WHEN task.authorization_kind = 'source_route' AND task.initial_eligible_at > task.created_at THEN 'source_not_before'
               ELSE 'attempt_not_before'
           END END AS interval_source
    FROM mobile_v9_dispatch_state ds
    JOIN mobile_v9_task_items item ON item.id = ds.item_id
    JOIN mobile_v9_tasks task ON task.id = item.task_id
    LEFT JOIN business_units unit ON unit.id = task.business_unit_id
    JOIN mobile_targets target ON target.id = item.target_id
    JOIN mobile_v9_dispatch_scopes scope ON scope.item_id = item.id
    JOIN mobile_v9_attempts attempt ON attempt.item_id = item.id AND attempt.current
    LEFT JOIN mobile_dispatch_intakes intake ON intake.item_id = item.id
    WHERE (ds.state = 'waiting_resources' OR ds.reason = 'business_interval')
      AND NOT task.stopped AND task.confirmed_until > statement_timestamp()
      AND ($2::uuid IS NULL OR task.business_unit_id = $2)
      AND ($3::text IS NULL OR target.client_kind = $3)
      AND ($4::text IS NULL OR task.authorization_kind = $4)
      AND ($5::text IS NULL OR ds.reason = $5)
      AND ($8::uuid IS NULL OR item.id = $8)
), matched_pending AS MATERIALIZED (
    SELECT * FROM pending
    WHERE ($1::uuid IS NULL AND $10::text IS NULL)
       OR EXISTS (SELECT 1 FROM matching_devices device
                  WHERE candidates @> jsonb_build_array(jsonb_build_object('device_id', device.id)))
), waiting_rows AS (
    SELECT item_id, task_id, accepted_at, position, business_unit_id, business_unit_name, authorization_kind,
           target_name, client_kind, reason, next_retry_at, evaluated_at, state_updated_at, wait_detail, completed_rounds,
           intake_id, configuration_id, attempt_id, eligible_after, interval_source,
           reason = 'device_capacity_wait' AND EXISTS (SELECT 1 FROM idle_devices device
               WHERE candidates @> jsonb_build_array(jsonb_build_object('device_id', device.id))) AS capacity_recheck_pending,
           coalesce((SELECT jsonb_agg(candidate->'device_id') FROM jsonb_array_elements(candidates) candidate), '[]') AS candidate_ids
    FROM matched_pending
), waiting_summary AS (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE reason IN ('device_capacity_wait', 'fairness_queue_wait')) AS capacity,
           count(*) FILTER (WHERE reason IN ('business_interval', 'business_scheme_wait', 'quota_wait')) AS business
    FROM matched_pending
), occupied AS MATERIALIZED (
    SELECT DISTINCT ON (grant_row.device_id) grant_row.id, grant_row.device_id, grant_row.attempt_id, grant_row.assigned_at,
           occupancy.execute_before, occupancy.reported_busy,
           grant_row.receipt_deadline_at, grant_row.result_deadline_at, grant_row.accepted_at, grant_row.state, grant_row.kind,
           item.id AS item_id, task.id AS task_id, task.business_unit_id, unit.name AS business_unit_name,
           task.authorization_kind, plan.plan->>'target_name' AS target_name, plan.plan->>'client_kind' AS client_kind,
           intake.id AS intake_id, intake.configuration_id,
           (($2::uuid IS NULL OR task.business_unit_id = $2)
             AND ($3::text IS NULL OR plan.plan->>'client_kind' = $3)
             AND ($4::text IS NULL OR task.authorization_kind = $4)
             AND $5::text IS NULL
             AND ($8::uuid IS NULL OR item.id = $8)) IS TRUE AS matches_filter
    FROM mobile_device_execution_occupancy occupancy
    JOIN mobile_execution_grants grant_row ON grant_row.id = occupancy.execution_id
    LEFT JOIN mobile_v9_attempts attempt ON attempt.id = grant_row.attempt_id
    LEFT JOIN mobile_v9_plans plan ON plan.id = attempt.plan_id
    LEFT JOIN mobile_v9_task_items item ON item.id = attempt.item_id
    LEFT JOIN mobile_v9_tasks task ON task.id = item.task_id
    LEFT JOIN business_units unit ON unit.id = task.business_unit_id
    LEFT JOIN mobile_dispatch_intakes intake ON intake.item_id = item.id
    WHERE grant_row.device_id IN (SELECT id FROM matching_devices)
    ORDER BY grant_row.device_id, occupancy.reported_busy DESC, grant_row.assigned_at DESC, grant_row.id
), devices AS MATERIALIZED (
    SELECT * FROM matching_devices
    ORDER BY name, id LIMIT $6 OFFSET $7
)
SELECT jsonb_build_object(
    'observed_at', statement_timestamp(),
    'waiting_targets', waiting_summary.total,
    'device_count', (SELECT count(*) FROM matching_devices),
    'occupied_devices', (SELECT count(DISTINCT device_id) FROM occupied),
    'offline_devices', (SELECT count(*) FROM matching_devices WHERE presence = 'offline'),
    'waiting', CASE WHEN $11::boolean THEN coalesce((SELECT jsonb_agg(to_jsonb(queue) ORDER BY accepted_at, position, item_id) FROM (
        SELECT * FROM waiting_rows ORDER BY accepted_at, position, item_id LIMIT 20 OFFSET $9
    ) queue), '[]') ELSE '[]'::jsonb END,
    'summary', jsonb_build_object(
        'in_progress', (SELECT count(*) FROM occupied WHERE matches_filter AND kind = 'send' AND state = 'active' AND NOT reported_busy),
        'capacity_waiting', waiting_summary.capacity,
        'business_waiting', waiting_summary.business
    ),
    'has_more', (SELECT count(*) FROM matching_devices) > $7 + $6,
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', device.id, 'name', device.name, 'presence', device.presence,
        'occupancy', CASE WHEN occupancy.id IS NOT NULL THEN jsonb_build_object(
            'execution_id', occupancy.id, 'attempt_id', occupancy.attempt_id, 'assigned_at', occupancy.assigned_at,
            'execute_before', occupancy.execute_before, 'receipt_deadline_at', occupancy.receipt_deadline_at,
            'result_deadline_at', occupancy.result_deadline_at, 'accepted_at', occupancy.accepted_at,
            'state', occupancy.state, 'kind', occupancy.kind, 'matches_filter', occupancy.matches_filter, 'reported_busy', occupancy.reported_busy,
            'item_id', occupancy.item_id, 'task_id', occupancy.task_id, 'target_name', occupancy.target_name,
            'client_kind', occupancy.client_kind, 'authorization_kind', occupancy.authorization_kind,
            'business_unit_id', occupancy.business_unit_id, 'business_unit_name', occupancy.business_unit_name,
            'intake_id', occupancy.intake_id, 'configuration_id', occupancy.configuration_id
        ) END,
        'waiting_count', (SELECT count(*) FROM pending WHERE candidates @> jsonb_build_array(jsonb_build_object('device_id', device.id))),
        'waiting', coalesce((SELECT jsonb_agg(to_jsonb(queue) ORDER BY accepted_at, position, item_id) FROM (
            SELECT item_id, task_id, accepted_at, position, business_unit_id, business_unit_name, authorization_kind,
                   target_name, client_kind, reason, next_retry_at, evaluated_at, state_updated_at, wait_detail, completed_rounds,
                   intake_id, configuration_id, attempt_id, eligible_after, interval_source,
                   reason = 'device_capacity_wait' AND device.id IN (SELECT id FROM idle_devices) AS capacity_recheck_pending,
                   (SELECT jsonb_agg(candidate->'device_id') FROM jsonb_array_elements(candidates) candidate) AS candidate_ids
            FROM pending WHERE candidates @> jsonb_build_array(jsonb_build_object('device_id', device.id))
            ORDER BY accepted_at, position, item_id LIMIT 20 OFFSET $9
        ) queue), '[]'::jsonb)
    ) ORDER BY device.name, device.id) FROM devices device
    LEFT JOIN occupied occupancy ON occupancy.device_id = device.id), '[]'::jsonb)
) FROM waiting_summary
