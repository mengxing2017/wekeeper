CREATE TYPE mobile_execution_rejection_status AS ENUM ('capacity_requeued', 'late_ignored', 'conflict');

CREATE TABLE mobile_execution_rejections (
    execution_id uuid PRIMARY KEY REFERENCES mobile_execution_grants(id) ON DELETE CASCADE,
    transmission_id uuid NOT NULL REFERENCES mobile_delivery_exchanges(id),
    blocking_execution_id uuid NOT NULL REFERENCES mobile_execution_grants(id),
    status mobile_execution_rejection_status NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    contradictory_receipt_at timestamptz,
    contradictory_result_id uuid,
    contradictory_result_outcome text,
    contradictory_result_at timestamptz,
    CHECK (execution_id <> blocking_execution_id)
);

CREATE TABLE mobile_execution_slot_feedback (
    execution_id uuid PRIMARY KEY REFERENCES mobile_execution_grants(id) ON DELETE CASCADE,
    device_id uuid NOT NULL REFERENCES execution_devices(id),
    blocked_until timestamptz,
    released_at timestamptz,
    CHECK (released_at IS NULL OR blocked_until IS NULL)
);

CREATE INDEX mobile_execution_slot_feedback_active ON mobile_execution_slot_feedback (device_id, blocked_until)
    WHERE blocked_until IS NOT NULL;

CREATE VIEW mobile_device_execution_occupancy AS
    SELECT g.device_id, g.id AS execution_id, g.attempt_id, g.execute_before, g.assigned_at, false AS reported_busy
    FROM mobile_execution_grants g WHERE NOT g.session_closed
    UNION ALL
    SELECT f.device_id, g.id, g.attempt_id, f.blocked_until, g.assigned_at, true
    FROM mobile_execution_slot_feedback f JOIN mobile_execution_grants g ON g.id=f.execution_id
    WHERE f.blocked_until>clock_timestamp();

CREATE OR REPLACE FUNCTION notify_execution_superseded() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.superseded_reason IS DISTINCT FROM 'device_busy' THEN
   INSERT INTO device_control_commands(id,device_id,kind,resource_id)
   VALUES(gen_random_uuid(),NEW.device_id,'cancel_execution',NEW.id);
 END IF;
 RETURN NEW;
END $$;
