CREATE TRIGGER ad_material_version_immutable BEFORE DELETE OR UPDATE ON ad_material_versions FOR EACH ROW EXECUTE FUNCTION ad_material_version_immutable();

CREATE TRIGGER business_unit_identity_immutable BEFORE UPDATE OF id, platform_id ON business_units FOR EACH ROW EXECUTE FUNCTION business_unit_identity_immutable();

CREATE TRIGGER channel_batch_observation AFTER UPDATE ON broadcast_batches FOR EACH ROW EXECUTE FUNCTION channel_batch_observation();

CREATE TRIGGER channel_mobile_accepted AFTER INSERT ON mobile_v9_tasks FOR EACH ROW EXECUTE FUNCTION channel_task_accepted();

CREATE TRIGGER channel_mobile_observation AFTER UPDATE ON mobile_execution_grants FOR EACH ROW EXECUTE FUNCTION channel_mobile_observation();

CREATE TRIGGER channel_mobile_review_observation AFTER INSERT ON mobile_v9_reviews FOR EACH ROW EXECUTE FUNCTION channel_mobile_review_observation();

CREATE TRIGGER channel_observations_immutable BEFORE DELETE OR UPDATE ON channel_execution_observations FOR EACH ROW EXECUTE FUNCTION source_routing_immutable();

CREATE TRIGGER channel_target_observation AFTER UPDATE ON broadcast_targets FOR EACH ROW EXECUTE FUNCTION channel_target_observation();

CREATE TRIGGER channel_wecom_accepted AFTER INSERT ON broadcast_tasks FOR EACH ROW EXECUTE FUNCTION channel_task_accepted();

CREATE TRIGGER distribution_snapshot_immutable BEFORE DELETE OR UPDATE ON distribution_message_snapshots FOR EACH ROW EXECUTE FUNCTION distribution_snapshot_immutable();

CREATE TRIGGER execution_superseded AFTER UPDATE OF state ON mobile_execution_grants FOR EACH ROW WHEN (((new.state = 'superseded'::text) AND (old.state = 'active'::text))) EXECUTE FUNCTION notify_execution_superseded();

CREATE TRIGGER keyword_versions_immutable BEFORE DELETE OR UPDATE ON keyword_rule_versions FOR EACH ROW EXECUTE FUNCTION source_routing_immutable();

CREATE TRIGGER message_attempt_progress BEFORE UPDATE ON mobile_v9_attempts FOR EACH ROW EXECUTE FUNCTION message_progress_clock();

CREATE TRIGGER message_batch_progress BEFORE UPDATE ON broadcast_batches FOR EACH ROW EXECUTE FUNCTION message_progress_clock();

CREATE TRIGGER message_delegate_created AFTER INSERT ON orchestration_delegates FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_dispatch_progress BEFORE UPDATE ON orchestration_dispatches FOR EACH ROW EXECUTE FUNCTION message_progress_clock();

CREATE TRIGGER message_grant_progress AFTER INSERT OR UPDATE ON mobile_execution_grants FOR EACH ROW EXECUTE FUNCTION message_grant_progress_changed();

CREATE TRIGGER message_mobile_dispatch AFTER INSERT OR UPDATE ON mobile_v9_dispatch_state FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_mobile_progress BEFORE UPDATE ON mobile_v9_dispatch_state FOR EACH ROW EXECUTE FUNCTION message_progress_clock();

CREATE TRIGGER message_mobile_result AFTER INSERT OR UPDATE ON mobile_v9_attempts FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_mobile_task AFTER UPDATE ON mobile_v9_tasks FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_target_progress BEFORE UPDATE ON broadcast_targets FOR EACH ROW EXECUTE FUNCTION message_progress_clock();

CREATE TRIGGER message_wecom_batch AFTER UPDATE ON broadcast_batches FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_wecom_result AFTER UPDATE ON broadcast_targets FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER message_wecom_task AFTER UPDATE ON broadcast_tasks FOR EACH ROW EXECUTE FUNCTION orchestration_result_changed();

CREATE TRIGGER mobile_binding_budget_immutable BEFORE UPDATE ON mobile_device_target_bindings FOR EACH ROW EXECUTE FUNCTION mobile_binding_budget_immutable();

CREATE TRIGGER mobile_dispatch_event_immutable BEFORE DELETE OR UPDATE ON mobile_v9_dispatch_events FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_event_context BEFORE INSERT ON mobile_v9_dispatch_events FOR EACH ROW EXECUTE FUNCTION mobile_record_event_context();

CREATE TRIGGER mobile_record_attempt AFTER UPDATE ON mobile_v9_attempts FOR EACH ROW EXECUTE FUNCTION mobile_record_attempt();

CREATE TRIGGER mobile_record_dispatch AFTER UPDATE ON mobile_v9_dispatch_state FOR EACH ROW EXECUTE FUNCTION mobile_record_dispatch();

CREATE TRIGGER mobile_record_grant AFTER INSERT OR UPDATE ON mobile_execution_grants FOR EACH ROW EXECUTE FUNCTION mobile_record_grant();

CREATE TRIGGER mobile_record_reassignment AFTER INSERT ON mobile_v9_reassignments FOR EACH ROW EXECUTE FUNCTION mobile_record_reassignment();

CREATE TRIGGER mobile_record_review AFTER INSERT ON mobile_v9_reviews FOR EACH ROW EXECUTE FUNCTION mobile_record_review();

CREATE TRIGGER mobile_record_stop AFTER UPDATE ON mobile_v9_tasks FOR EACH ROW EXECUTE FUNCTION mobile_record_stop();

CREATE TRIGGER mobile_scheme_immutable BEFORE DELETE OR UPDATE ON mobile_business_scheme_versions FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_task_scheme_immutable BEFORE UPDATE ON mobile_v9_tasks FOR EACH ROW EXECUTE FUNCTION mobile_task_scheme_immutable();

CREATE TRIGGER mobile_v9_attempt_inbox BEFORE INSERT OR UPDATE ON mobile_v9_attempts FOR EACH ROW EXECUTE FUNCTION mobile_v9_inbox_changed();

CREATE TRIGGER mobile_v9_dispatch_scope_immutable BEFORE DELETE OR UPDATE ON mobile_v9_dispatch_scopes FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_v9_plan_immutable BEFORE DELETE OR UPDATE ON mobile_v9_plans FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_v9_reassignment_immutable BEFORE DELETE OR UPDATE ON mobile_v9_reassignments FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_v9_review_immutable BEFORE DELETE OR UPDATE ON mobile_v9_reviews FOR EACH ROW EXECUTE FUNCTION mobile_capability_evidence_immutable();

CREATE TRIGGER mobile_v9_task_inbox AFTER UPDATE ON mobile_v9_tasks FOR EACH ROW EXECUTE FUNCTION mobile_v9_inbox_changed();

CREATE TRIGGER orchestration_content_immutable BEFORE UPDATE ON orchestration_dispatches FOR EACH ROW EXECUTE FUNCTION orchestration_content_immutable();

CREATE TRIGGER orchestration_delegate_immutable BEFORE DELETE OR UPDATE ON orchestration_delegates FOR EACH ROW EXECUTE FUNCTION orchestration_message_immutable();

CREATE TRIGGER orchestration_dispatch_fixed BEFORE UPDATE ON orchestration_dispatches FOR EACH ROW EXECUTE FUNCTION orchestration_dispatch_fixed();

CREATE TRIGGER orchestration_message_immutable BEFORE DELETE OR UPDATE ON orchestration_messages FOR EACH ROW EXECUTE FUNCTION orchestration_message_immutable();

CREATE TRIGGER product_request_events_immutable BEFORE DELETE OR UPDATE ON product_request_events FOR EACH ROW EXECUTE FUNCTION product_events_immutable();

CREATE TRIGGER source_credential_identity BEFORE UPDATE ON source_credentials FOR EACH ROW EXECUTE FUNCTION source_identity_immutable();

CREATE TRIGGER source_inbox_body_immutable BEFORE UPDATE OF request_body ON source_inbox FOR EACH ROW EXECUTE FUNCTION source_inbox_body_immutable();

CREATE TRIGGER source_message_handoff_enqueue AFTER INSERT ON source_inbox FOR EACH ROW EXECUTE FUNCTION source_message_handoff_enqueue();

CREATE TRIGGER source_receipt_business_identity_immutable BEFORE UPDATE OF source_id, business_unit_id, route_id ON source_receipts FOR EACH ROW EXECUTE FUNCTION source_receipt_business_identity_immutable();

CREATE TRIGGER source_receipt_check_unit_binding BEFORE INSERT ON source_receipts FOR EACH ROW EXECUTE FUNCTION source_receipt_check_unit_binding();

CREATE TRIGGER source_receipt_evidence_immutable BEFORE UPDATE OF receipt_id, event_id, body_sha256, schema_version, signature_version ON source_receipts FOR EACH ROW EXECUTE FUNCTION source_receipt_evidence_immutable();

CREATE TRIGGER source_receipt_transition BEFORE UPDATE ON source_receipts FOR EACH ROW EXECUTE FUNCTION source_receipt_transition();

CREATE TRIGGER source_route_business_unit_immutable BEFORE UPDATE OF business_unit_id ON source_routes FOR EACH ROW EXECUTE FUNCTION source_route_business_unit_immutable();

CREATE TRIGGER source_route_identity BEFORE UPDATE ON source_routes FOR EACH ROW EXECUTE FUNCTION source_identity_immutable();

CREATE TRIGGER source_route_lifecycle BEFORE INSERT OR DELETE OR UPDATE ON source_routes FOR EACH ROW EXECUTE FUNCTION source_route_lifecycle();

CREATE TRIGGER wecom_group_directory_identity BEFORE INSERT OR UPDATE ON wecom_groups FOR EACH ROW EXECUTE FUNCTION check_wecom_directory_group();
