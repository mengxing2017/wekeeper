ALTER TABLE mobile_v9_tasks
    ADD COLUMN initial_eligible_at timestamptz NOT NULL DEFAULT clock_timestamp();

ALTER TABLE mobile_execution_grants
    ADD COLUMN task_interval_until timestamptz;
