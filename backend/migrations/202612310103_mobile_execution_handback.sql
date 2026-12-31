ALTER TABLE mobile_execution_slot_feedback
    ADD COLUMN expired_at timestamptz,
    ADD CHECK (expired_at IS NULL OR blocked_until IS NULL);

ALTER TABLE mobile_v9_dispatch_state
    ADD COLUMN evaluated_at timestamptz,
    ADD COLUMN capacity_woken_at timestamptz,
    ADD COLUMN wait_detail jsonb;
