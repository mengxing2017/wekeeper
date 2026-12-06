WITH manual_mobile AS (
 SELECT i.id,i.task_id,i.target_id,t.business_unit_id,t.created_at,
 coalesce(intake.target_name,plan.plan->>'target_name',i.target_id::text) AS target_name,
 coalesce(plan.plan->>'client_kind','unclassified') AS client_kind,
 CASE WHEN history.sent THEN 'sent' WHEN (t.stopped OR ds.state IN ('stopped','confirmation_expired','dispatch_failed')) AND history.unresolved THEN 'unknown'
 WHEN t.stopped THEN 'failed' WHEN intake.creation_state='rejected' THEN 'failed'
 WHEN intake.creation_state<>'created' THEN 'pending'
 WHEN ds.state='completed' THEN 'sent' WHEN ds.state='needs_review' THEN 'unknown'
 WHEN ds.state IN ('stopped','confirmation_expired','dispatch_failed') THEN 'failed' ELSE 'pending' END AS outcome,
 coalesce(CASE WHEN intake.creation_state<>'created' THEN coalesce(intake.reason_code,'intake_registered') ELSE ds.reason END,ds.reason,'awaiting_dispatch') AS reason_code,
 coalesce(history.risk,false) AS historical_risk
 FROM stats_target_keys k JOIN mobile_v9_task_items i ON i.id=k.item_id AND k.source_kind='manual_mobile'
 JOIN mobile_v9_tasks t ON t.id=i.task_id
 LEFT JOIN mobile_dispatch_intakes intake ON intake.item_id=i.id AND intake.source_kind='manual'
 LEFT JOIN mobile_v9_dispatch_state ds ON ds.item_id=i.id
 LEFT JOIN LATERAL (SELECT p.plan FROM mobile_v9_plans p WHERE p.item_id=i.id ORDER BY p.id LIMIT 1) plan ON true
 LEFT JOIN LATERAL (SELECT bool_or(a.state IN ('observed_sent','manually_confirmed_sent') OR g.result_body->>'outcome'='observed_sent') AS sent,
 bool_or(NOT a.current AND (a.state='unknown' OR g.result_body->>'outcome'='unknown')) AS risk,
 bool_or(a.state='unknown' OR g.result_body->>'outcome'='unknown' OR (g.id IS NOT NULL AND g.result_id IS NULL AND a.state NOT IN ('verified_not_sent','failed_before_call','observed_sent','manually_confirmed_sent'))) AS unresolved
 FROM mobile_v9_attempts a LEFT JOIN mobile_execution_grants g ON g.attempt_id=a.id WHERE a.item_id=i.id) history ON true
)
SELECT 'manual:mobile:'||m.id AS id,'manual'::text AS source_kind,NULL::uuid AS receipt_id,NULL::uuid AS message_id,u.platform_id,m.business_unit_id,NULL::text AS route_id,m.created_at AS cohort_at,
 'mobile'::text AS channel,m.client_kind,m.target_id,m.target_name,m.task_id,NULL::uuid AS dispatch_target_id,m.outcome,m.reason_code,m.historical_risk,1::bigint AS expected,
 CASE WHEN m.outcome='sent' THEN 1 ELSE 0 END AS sent,CASE WHEN m.outcome='failed' THEN 1 ELSE 0 END AS failed,
 CASE WHEN m.outcome='unknown' THEN 1 ELSE 0 END AS unknown,CASE WHEN m.outcome='pending' THEN 1 ELSE 0 END AS pending
FROM manual_mobile m LEFT JOIN business_units u ON u.id=m.business_unit_id
