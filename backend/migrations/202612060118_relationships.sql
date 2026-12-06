ALTER TABLE ONLY accounts
    ADD CONSTRAINT accounts_wecom_member_id_fkey FOREIGN KEY (wecom_member_id) REFERENCES wecom_members(id);

ALTER TABLE ONLY ad_materials
    ADD CONSTRAINT ad_material_current_version_fk FOREIGN KEY (id, current_version_id) REFERENCES ad_material_versions(material_id, id);

ALTER TABLE ONLY ad_material_versions
    ADD CONSTRAINT ad_material_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY ad_material_versions
    ADD CONSTRAINT ad_material_versions_material_id_fkey FOREIGN KEY (material_id) REFERENCES ad_materials(id);

ALTER TABLE ONLY ad_materials
    ADD CONSTRAINT ad_materials_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY ad_placements
    ADD CONSTRAINT ad_placement_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY ad_placements
    ADD CONSTRAINT ad_placement_rules_material_id_fkey FOREIGN KEY (material_id) REFERENCES ad_materials(id);

ALTER TABLE ONLY ad_placements
    ADD CONSTRAINT ad_placement_rules_platform_id_fkey FOREIGN KEY (platform_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY ad_placements
    ADD CONSTRAINT ad_placement_rules_platform_id_unit_id_fkey FOREIGN KEY (platform_id, unit_id) REFERENCES business_units(platform_id, id);

ALTER TABLE ONLY ad_placements
    ADD CONSTRAINT ad_placement_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY ad_unit_counters
    ADD CONSTRAINT ad_unit_counters_platform_id_unit_id_fkey FOREIGN KEY (platform_id, unit_id) REFERENCES business_units(platform_id, id);

ALTER TABLE ONLY audit_events
    ADD CONSTRAINT audit_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_batches
    ADD CONSTRAINT broadcast_batches_sender_account_fkey FOREIGN KEY (sender_account) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_batches
    ADD CONSTRAINT broadcast_batches_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_draft_requests
    ADD CONSTRAINT broadcast_draft_requests_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_draft_requests
    ADD CONSTRAINT broadcast_draft_requests_source_namespace_fkey FOREIGN KEY (source_namespace) REFERENCES distribution_sources(namespace);

ALTER TABLE ONLY broadcast_draft_requests
    ADD CONSTRAINT broadcast_draft_requests_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_events
    ADD CONSTRAINT broadcast_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_events
    ADD CONSTRAINT broadcast_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_evidence_queries
    ADD CONSTRAINT broadcast_evidence_queries_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_evidence_queries
    ADD CONSTRAINT broadcast_evidence_queries_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES broadcast_batches(id);

ALTER TABLE ONLY broadcast_evidence_queries
    ADD CONSTRAINT broadcast_evidence_queries_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_operations
    ADD CONSTRAINT broadcast_operations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_operations
    ADD CONSTRAINT broadcast_operations_task_id_batch_id_fkey FOREIGN KEY (task_id, batch_id) REFERENCES broadcast_batches(task_id, id);

ALTER TABLE ONLY broadcast_operations
    ADD CONSTRAINT broadcast_operations_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_preview_intents
    ADD CONSTRAINT broadcast_preview_intents_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_preview_intents
    ADD CONSTRAINT broadcast_preview_intents_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_previews
    ADD CONSTRAINT broadcast_previews_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_previews
    ADD CONSTRAINT broadcast_previews_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_targets
    ADD CONSTRAINT broadcast_targets_group_id_fkey FOREIGN KEY (group_id) REFERENCES wecom_groups(id);

ALTER TABLE ONLY broadcast_targets
    ADD CONSTRAINT broadcast_targets_task_id_batch_id_fkey FOREIGN KEY (task_id, batch_id) REFERENCES broadcast_batches(task_id, id);

ALTER TABLE ONLY broadcast_task_snapshots
    ADD CONSTRAINT broadcast_task_snapshots_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES distribution_message_snapshots(id);

ALTER TABLE ONLY broadcast_task_snapshots
    ADD CONSTRAINT broadcast_task_snapshots_task_id_fkey FOREIGN KEY (task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY broadcast_tasks
    ADD CONSTRAINT broadcast_tasks_authorized_by_fkey FOREIGN KEY (authorized_by) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_tasks
    ADD CONSTRAINT broadcast_tasks_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_tasks
    ADD CONSTRAINT broadcast_tasks_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES accounts(id);

ALTER TABLE ONLY broadcast_tasks
    ADD CONSTRAINT broadcast_tasks_source_namespace_fkey FOREIGN KEY (source_namespace) REFERENCES distribution_sources(namespace);

ALTER TABLE ONLY broadcast_tasks
    ADD CONSTRAINT broadcast_tasks_source_task_id_fkey FOREIGN KEY (source_task_id) REFERENCES broadcast_tasks(id);

ALTER TABLE ONLY business_units
    ADD CONSTRAINT business_units_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY business_units
    ADD CONSTRAINT business_units_platform_id_fkey FOREIGN KEY (platform_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY business_units
    ADD CONSTRAINT business_units_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY channel_receiving_configurations
    ADD CONSTRAINT channel_receiving_configurations_authorized_by_fkey FOREIGN KEY (authorized_by) REFERENCES accounts(id);

ALTER TABLE ONLY channel_receiving_configurations
    ADD CONSTRAINT channel_receiving_configurations_business_unit_id_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id);

ALTER TABLE ONLY device_control_commands
    ADD CONSTRAINT device_control_commands_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY device_control_commands
    ADD CONSTRAINT device_control_commands_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY device_control_pulse_receipts
    ADD CONSTRAINT device_control_pulse_receipts_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id) ON DELETE CASCADE;

ALTER TABLE ONLY device_control_sessions
    ADD CONSTRAINT device_control_sessions_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY device_credential_renewals
    ADD CONSTRAINT device_credential_renewals_candidate_hash_fkey FOREIGN KEY (candidate_hash) REFERENCES device_credentials(token_hash);

ALTER TABLE ONLY device_credential_renewals
    ADD CONSTRAINT device_credential_renewals_previous_hash_fkey FOREIGN KEY (previous_hash) REFERENCES device_credentials(token_hash);

ALTER TABLE ONLY device_credentials
    ADD CONSTRAINT device_credentials_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY device_enrollments
    ADD CONSTRAINT device_enrollments_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY distribution_resource_usage
    ADD CONSTRAINT distribution_resource_usage_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES broadcast_batches(id);

ALTER TABLE ONLY distribution_resource_usage
    ADD CONSTRAINT distribution_resource_usage_source_namespace_fkey FOREIGN KEY (source_namespace) REFERENCES distribution_sources(namespace);

ALTER TABLE ONLY distribution_source_turns
    ADD CONSTRAINT distribution_source_turns_source_namespace_fkey FOREIGN KEY (source_namespace) REFERENCES distribution_sources(namespace);

ALTER TABLE ONLY keyword_scope_heads
    ADD CONSTRAINT keyword_head_version FOREIGN KEY (version_id) REFERENCES keyword_rule_versions(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY keyword_rule_versions
    ADD CONSTRAINT keyword_rule_versions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY keyword_rule_versions
    ADD CONSTRAINT keyword_rule_versions_scope_id_fkey FOREIGN KEY (scope_id) REFERENCES keyword_scope_heads(id);

ALTER TABLE ONLY media_assets
    ADD CONSTRAINT media_assets_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_binding_device_fk FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_business_scheme_versions
    ADD CONSTRAINT mobile_business_scheme_versions_business_unit_id_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id);

ALTER TABLE ONLY mobile_business_scheme_versions
    ADD CONSTRAINT mobile_business_scheme_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_delivery_exchanges
    ADD CONSTRAINT mobile_delivery_exchanges_intake_id_fkey FOREIGN KEY (intake_id) REFERENCES mobile_dispatch_intakes(id);

ALTER TABLE ONLY mobile_delivery_exchanges
    ADD CONSTRAINT mobile_delivery_exchanges_replay_of_fkey FOREIGN KEY (replay_of) REFERENCES mobile_delivery_exchanges(id);

ALTER TABLE ONLY mobile_device_environments
    ADD CONSTRAINT mobile_device_environments_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_target_id_fkey FOREIGN KEY (target_id) REFERENCES mobile_targets(id);

ALTER TABLE ONLY mobile_device_target_bindings
    ADD CONSTRAINT mobile_device_target_bindings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_dispatch_checks
    ADD CONSTRAINT mobile_dispatch_checks_delivery_request_id_fkey FOREIGN KEY (delivery_request_id) REFERENCES mobile_delivery_exchanges(id);

ALTER TABLE ONLY mobile_dispatch_checks
    ADD CONSTRAINT mobile_dispatch_checks_intake_id_fkey FOREIGN KEY (intake_id) REFERENCES mobile_dispatch_intakes(id);

ALTER TABLE ONLY mobile_dispatch_checks
    ADD CONSTRAINT mobile_dispatch_checks_operation_id_fkey FOREIGN KEY (operation_id) REFERENCES mobile_dispatch_operations(id);

ALTER TABLE ONLY mobile_dispatch_intakes
    ADD CONSTRAINT mobile_dispatch_intakes_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES receiving_dispatch_deliveries(id);

ALTER TABLE ONLY mobile_dispatch_operations
    ADD CONSTRAINT mobile_dispatch_operations_intake_id_fkey FOREIGN KEY (intake_id) REFERENCES mobile_dispatch_intakes(id);

ALTER TABLE ONLY shared_mobile_resource_events
    ADD CONSTRAINT mobile_execution_audit_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_execution_delivery_outbox
    ADD CONSTRAINT mobile_execution_delivery_outbox_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES mobile_execution_grants(id);

ALTER TABLE ONLY mobile_execution_diagnostics
    ADD CONSTRAINT mobile_execution_diagnostics_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_execution_diagnostics
    ADD CONSTRAINT mobile_execution_diagnostics_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES mobile_execution_grants(id);

ALTER TABLE ONLY mobile_execution_grants
    ADD CONSTRAINT mobile_execution_grants_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_execution_grants
    ADD CONSTRAINT mobile_execution_grants_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_execution_grants
    ADD CONSTRAINT mobile_execution_grants_inspection_id_fkey FOREIGN KEY (inspection_id) REFERENCES mobile_device_target_bindings(id);

ALTER TABLE ONLY shared_mobile_resource_operations
    ADD CONSTRAINT mobile_execution_operations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_execution_resource_charges
    ADD CONSTRAINT mobile_execution_resource_charges_binding_id_fkey FOREIGN KEY (binding_id) REFERENCES mobile_device_target_bindings(id);

ALTER TABLE ONLY mobile_execution_resource_charges
    ADD CONSTRAINT mobile_execution_resource_charges_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES mobile_execution_grants(id);

ALTER TABLE ONLY mobile_v9_previews
    ADD CONSTRAINT mobile_preview_scheme_version_fk FOREIGN KEY (policy_id) REFERENCES mobile_business_scheme_versions(id);

ALTER TABLE ONLY mobile_targets
    ADD CONSTRAINT mobile_targets_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_targets
    ADD CONSTRAINT mobile_targets_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_attempts
    ADD CONSTRAINT mobile_v9_attempts_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_attempts
    ADD CONSTRAINT mobile_v9_attempts_item_id_plan_id_fkey FOREIGN KEY (item_id, plan_id) REFERENCES mobile_v9_plans(item_id, id);

ALTER TABLE ONLY mobile_v9_device_inbox_versions
    ADD CONSTRAINT mobile_v9_device_inbox_versions_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_delivery_request_id_fkey FOREIGN KEY (delivery_request_id) REFERENCES mobile_delivery_exchanges(id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_intake_id_fkey FOREIGN KEY (intake_id) REFERENCES mobile_dispatch_intakes(id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_item_id_fkey FOREIGN KEY (item_id) REFERENCES mobile_v9_dispatch_state(item_id);

ALTER TABLE ONLY mobile_v9_dispatch_events
    ADD CONSTRAINT mobile_v9_dispatch_events_operation_id_fkey FOREIGN KEY (operation_id) REFERENCES mobile_dispatch_operations(id);

ALTER TABLE ONLY mobile_v9_dispatch_scopes
    ADD CONSTRAINT mobile_v9_dispatch_scopes_item_id_fkey FOREIGN KEY (item_id) REFERENCES mobile_v9_task_items(id);

ALTER TABLE ONLY mobile_v9_dispatch_state
    ADD CONSTRAINT mobile_v9_dispatch_state_item_id_fkey FOREIGN KEY (item_id) REFERENCES mobile_v9_dispatch_scopes(item_id);

ALTER TABLE ONLY mobile_v9_dispatch_state
    ADD CONSTRAINT mobile_v9_dispatch_state_last_failed_attempt_id_fkey FOREIGN KEY (last_failed_attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_execution_wait_observations
    ADD CONSTRAINT mobile_v9_execution_wait_observations_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_plans
    ADD CONSTRAINT mobile_v9_plans_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_v9_plans
    ADD CONSTRAINT mobile_v9_plans_item_id_target_id_fkey FOREIGN KEY (item_id, target_id) REFERENCES mobile_v9_task_items(id, target_id);

ALTER TABLE ONLY mobile_v9_plans
    ADD CONSTRAINT mobile_v9_plans_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES distribution_message_snapshots(id);

ALTER TABLE ONLY mobile_v9_previews
    ADD CONSTRAINT mobile_v9_previews_draft_id_fkey FOREIGN KEY (draft_id) REFERENCES mobile_v9_task_drafts(id);

ALTER TABLE ONLY mobile_v9_quota_reservations
    ADD CONSTRAINT mobile_v9_quota_reservations_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_reassignments
    ADD CONSTRAINT mobile_v9_reassignments_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_reassignments
    ADD CONSTRAINT mobile_v9_reassignments_new_attempt_id_fkey FOREIGN KEY (new_attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_reassignments
    ADD CONSTRAINT mobile_v9_reassignments_old_attempt_id_fkey FOREIGN KEY (old_attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_reviews
    ADD CONSTRAINT mobile_v9_reviews_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_reviews
    ADD CONSTRAINT mobile_v9_reviews_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES mobile_execution_grants(id);

ALTER TABLE ONLY mobile_v9_reviews
    ADD CONSTRAINT mobile_v9_reviews_reviewer_fkey FOREIGN KEY (reviewer) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_task_drafts
    ADD CONSTRAINT mobile_v9_task_drafts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_task_drafts
    ADD CONSTRAINT mobile_v9_task_drafts_business_unit_id_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id);

ALTER TABLE ONLY mobile_v9_task_items
    ADD CONSTRAINT mobile_v9_task_items_target_id_fkey FOREIGN KEY (target_id) REFERENCES mobile_targets(id);

ALTER TABLE ONLY mobile_v9_task_items
    ADD CONSTRAINT mobile_v9_task_items_task_id_fkey FOREIGN KEY (task_id) REFERENCES mobile_v9_tasks(id);

ALTER TABLE ONLY mobile_v9_task_receipts
    ADD CONSTRAINT mobile_v9_task_receipts_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES mobile_v9_attempts(id);

ALTER TABLE ONLY mobile_v9_task_receipts
    ADD CONSTRAINT mobile_v9_task_receipts_device_id_fkey FOREIGN KEY (device_id) REFERENCES execution_devices(id);

ALTER TABLE ONLY mobile_v9_tasks
    ADD CONSTRAINT mobile_v9_tasks_business_unit_id_fkey FOREIGN KEY (business_unit_id) REFERENCES business_units(id);

ALTER TABLE ONLY mobile_v9_tasks
    ADD CONSTRAINT mobile_v9_tasks_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES accounts(id);

ALTER TABLE ONLY mobile_v9_tasks
    ADD CONSTRAINT mobile_v9_tasks_draft_id_fkey FOREIGN KEY (draft_id) REFERENCES mobile_v9_task_drafts(id);

ALTER TABLE ONLY mobile_v9_tasks
    ADD CONSTRAINT mobile_v9_tasks_preview_id_fkey FOREIGN KEY (preview_id) REFERENCES mobile_v9_previews(id);

ALTER TABLE ONLY official_channel_controls
    ADD CONSTRAINT official_channel_controls_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY orchestration_delegates
    ADD CONSTRAINT orchestration_delegates_message_id_fkey FOREIGN KEY (message_id) REFERENCES orchestration_messages(id);

ALTER TABLE ONLY orchestration_delegates
    ADD CONSTRAINT orchestration_delegates_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES distribution_message_snapshots(id);

ALTER TABLE ONLY orchestration_dispatches
    ADD CONSTRAINT orchestration_dispatches_message_id_fkey FOREIGN KEY (message_id) REFERENCES orchestration_messages(id);

ALTER TABLE ONLY orchestration_messages
    ADD CONSTRAINT orchestration_messages_platform_id_unit_id_fkey FOREIGN KEY (platform_id, unit_id) REFERENCES business_units(platform_id, id);

ALTER TABLE ONLY orchestration_result_queue
    ADD CONSTRAINT orchestration_result_queue_message_id_fkey FOREIGN KEY (message_id) REFERENCES orchestration_messages(id);

ALTER TABLE ONLY product_decision_replays
    ADD CONSTRAINT product_decision_replays_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY product_decision_replays
    ADD CONSTRAINT product_decision_replays_request_id_fkey FOREIGN KEY (request_id) REFERENCES product_requests(id);

ALTER TABLE ONLY product_previews
    ADD CONSTRAINT product_previews_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY product_request_events
    ADD CONSTRAINT product_request_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY product_request_events
    ADD CONSTRAINT product_request_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES product_requests(id);

ALTER TABLE ONLY product_requests
    ADD CONSTRAINT product_requests_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY product_requests
    ADD CONSTRAINT product_requests_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id);

ALTER TABLE ONLY receiving_dispatch_decisions
    ADD CONSTRAINT receiving_dispatch_decisions_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES channel_receiving_configurations(id);

ALTER TABLE ONLY receiving_dispatch_decisions
    ADD CONSTRAINT receiving_dispatch_decisions_message_id_fkey FOREIGN KEY (message_id) REFERENCES orchestration_messages(id);

ALTER TABLE ONLY receiving_dispatch_deliveries
    ADD CONSTRAINT receiving_dispatch_deliveries_dispatch_target_id_fkey FOREIGN KEY (dispatch_target_id) REFERENCES receiving_dispatch_targets(id);

ALTER TABLE ONLY receiving_dispatch_targets
    ADD CONSTRAINT receiving_dispatch_targets_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES receiving_dispatch_decisions(id);

ALTER TABLE ONLY receiving_dispatch_targets
    ADD CONSTRAINT receiving_dispatch_targets_message_id_fkey FOREIGN KEY (message_id) REFERENCES orchestration_messages(id);

ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY source_access_audit
    ADD CONSTRAINT source_access_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY source_access_audit
    ADD CONSTRAINT source_access_audit_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_credentials
    ADD CONSTRAINT source_credentials_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY source_credentials
    ADD CONSTRAINT source_credentials_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_inbox
    ADD CONSTRAINT source_inbox_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES source_receipts(receipt_id);

ALTER TABLE ONLY source_key_routes
    ADD CONSTRAINT source_key_routes_key_id_source_id_fkey FOREIGN KEY (key_id, source_id) REFERENCES source_credentials(key_id, source_id);

ALTER TABLE ONLY source_key_routes
    ADD CONSTRAINT source_key_routes_route_id_source_id_fkey FOREIGN KEY (route_id, source_id) REFERENCES source_routes(route_id, source_id);

ALTER TABLE ONLY source_message_handoffs
    ADD CONSTRAINT source_message_handoffs_platform_id_fkey FOREIGN KEY (platform_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_message_handoffs
    ADD CONSTRAINT source_message_handoffs_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES source_inbox(receipt_id);

ALTER TABLE ONLY source_query_usage
    ADD CONSTRAINT source_query_usage_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_receipts
    ADD CONSTRAINT source_receipts_business_unit_platform_fk FOREIGN KEY (source_id, business_unit_id) REFERENCES business_units(platform_id, id);

ALTER TABLE ONLY source_receipts
    ADD CONSTRAINT source_receipts_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_request_nonces
    ADD CONSTRAINT source_request_nonces_key_id_source_id_fkey FOREIGN KEY (key_id, source_id) REFERENCES source_credentials(key_id, source_id);

ALTER TABLE ONLY source_route_tombstones
    ADD CONSTRAINT source_route_tombstones_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY source_routes
    ADD CONSTRAINT source_routes_authorized_by_fkey FOREIGN KEY (authorized_by) REFERENCES accounts(id);

ALTER TABLE ONLY source_routes
    ADD CONSTRAINT source_routes_business_unit_platform_fk FOREIGN KEY (source_id, business_unit_id) REFERENCES business_units(platform_id, id);

ALTER TABLE ONLY source_routes
    ADD CONSTRAINT source_routes_source_id_fkey FOREIGN KEY (source_id) REFERENCES source_callers(source_id);

ALTER TABLE ONLY statistics_query_snapshots
    ADD CONSTRAINT statistics_query_snapshots_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY wecom_asset_owner_exclusions
    ADD CONSTRAINT wecom_asset_owner_exclusions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY wecom_asset_objects
    ADD CONSTRAINT wecom_asset_parent_identity FOREIGN KEY (corp_id, parent_kind, parent_key) REFERENCES wecom_asset_objects(corp_id, kind, key) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY wecom_asset_sync_items
    ADD CONSTRAINT wecom_asset_sync_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES wecom_asset_sync_runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY wecom_asset_sync_runs
    ADD CONSTRAINT wecom_asset_sync_runs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY wecom_asset_sync_runs
    ADD CONSTRAINT wecom_asset_sync_runs_dataset_fkey FOREIGN KEY (dataset) REFERENCES wecom_asset_sync_state(dataset);

ALTER TABLE ONLY wecom_directory_sync_runs
    ADD CONSTRAINT wecom_directory_sync_runs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY wecom_groups
    ADD CONSTRAINT wecom_groups_directory_group_id_fkey FOREIGN KEY (directory_group_id) REFERENCES wecom_asset_objects(id);

ALTER TABLE ONLY wecom_sender_qualifications
    ADD CONSTRAINT wecom_sender_qualifications_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY wecom_sender_qualifications
    ADD CONSTRAINT wecom_sender_qualifications_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);
