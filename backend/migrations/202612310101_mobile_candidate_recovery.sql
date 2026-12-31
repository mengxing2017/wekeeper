CREATE TABLE mobile_v9_candidate_recoveries (
    item_id uuid NOT NULL REFERENCES mobile_v9_dispatch_state(item_id) ON DELETE CASCADE,
    device_id uuid NOT NULL REFERENCES execution_devices(id) ON DELETE CASCADE,
    completed_rounds integer NOT NULL,
    reason text NOT NULL,
    probe_after timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (item_id, device_id)
);

CREATE INDEX mobile_v9_candidate_recoveries_due
    ON mobile_v9_candidate_recoveries (probe_after, item_id);

CREATE VIEW mobile_v9_ready_recoveries AS
SELECT recovery.item_id, recovery.device_id, recovery.probe_after,
       task.created_at AS accepted_at, item.position
FROM mobile_v9_candidate_recoveries recovery
JOIN mobile_v9_dispatch_state dispatch USING (item_id)
JOIN mobile_v9_task_items item ON item.id = recovery.item_id
JOIN mobile_v9_tasks task ON task.id = item.task_id
JOIN mobile_v9_attempts attempt ON attempt.item_id = item.id AND attempt.current
JOIN device_control_presence presence ON presence.id = recovery.device_id
WHERE recovery.probe_after <= statement_timestamp()
  AND recovery.completed_rounds = dispatch.completed_rounds
  AND dispatch.state = 'waiting_resources'
  AND dispatch.infrastructure_failures = 0
  AND NOT task.stopped AND task.confirmed_until > statement_timestamp()
  AND task.next_eligible_at <= statement_timestamp()
  AND attempt.not_before <= statement_timestamp()
  AND presence.state IN ('online', 'suspect')
  AND presence.transport = 'wss' AND presence.transport_connected
  AND presence.credential_expires_at > statement_timestamp()
  AND EXISTS (SELECT 1 FROM device_control_sessions session
              WHERE session.device_id = recovery.device_id AND session.runtime_epoch IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM mobile_device_execution_occupancy occupancy
                  WHERE occupancy.device_id = recovery.device_id)
  AND NOT EXISTS (SELECT 1 FROM mobile_execution_grants grant_row
                  WHERE grant_row.attempt_id = attempt.id AND grant_row.state = 'active'
                    AND grant_row.result_id IS NULL);
