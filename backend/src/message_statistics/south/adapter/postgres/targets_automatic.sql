WITH automatic AS (
 SELECT coalesce(p.message_id,t.message_id) AS message_id,coalesce(p.channel,t.channel) AS channel,
 coalesce(p.target_id,t.target_id) AS target_id,coalesce(p.target_name,t.target->>'name') AS target_name,
 coalesce(p.task_id,(SELECT i.task_id FROM mobile_dispatch_intakes i WHERE i.delivery_id IN
 (SELECT id FROM receiving_dispatch_deliveries WHERE dispatch_target_id=t.id) ORDER BY i.id LIMIT 1)) AS task_id,
 coalesce(p.target,t.target) AS target,t.id AS dispatch_target_id,
 coalesce(rr.outcome,p.outcome,'pending') AS outcome,
 coalesce(p.reason_code,CASE WHEN t.stopped THEN 'task_stopped' ELSE 'creating_tasks' END) AS reason_code,
 coalesce(rr.historical_risk,p.historical_risk,false) AS historical_risk,
 coalesce(rr.expected_count,1)::bigint AS expected,
 coalesce(rr.sent,CASE WHEN p.outcome='sent' THEN 1 ELSE 0 END)::bigint AS sent,
 coalesce(rr.failed,CASE WHEN p.outcome='failed' THEN 1 ELSE 0 END)::bigint AS failed,
 coalesce(rr.unknown,CASE WHEN p.outcome='unknown' THEN 1 ELSE 0 END)::bigint AS unknown,
 coalesce(rr.pending,CASE WHEN coalesce(p.outcome,'pending')='pending' THEN 1 ELSE 0 END)::bigint AS pending
 FROM stats_target_keys k
 LEFT JOIN LATERAL (SELECT p.* FROM orchestration_delivery_progress p
 WHERE p.message_id=k.message_id AND p.channel=k.channel AND p.target_id=k.target_id) p ON true
 LEFT JOIN receiving_dispatch_targets t ON (t.message_id,t.channel,t.target_id)=(k.message_id,k.channel,k.target_id)
 LEFT JOIN LATERAL (SELECT r.* FROM receiving_target_results r WHERE r.id=t.id) rr ON true
 WHERE k.source_kind='source_route'
)
SELECT concat('source:',a.message_id,':',a.channel,':',a.target_id) AS id,'source_route'::text AS source_kind,
 r.receipt_id,a.message_id,r.source_id AS platform_id,r.business_unit_id,r.route_id,r.received_at AS cohort_at,
 a.channel,CASE WHEN a.channel='wecom' THEN 'wecom' ELSE coalesce(a.target->>'client_kind',a.target#>>'{identity,client_kind}','unclassified') END AS client_kind,
 a.target_id,a.target_name,a.task_id,a.dispatch_target_id,a.outcome,a.reason_code,a.historical_risk,a.expected,a.sent,a.failed,a.unknown,a.pending
FROM automatic a JOIN orchestration_messages m ON m.id=a.message_id JOIN source_receipts r ON r.receipt_id=m.evidence_ref
