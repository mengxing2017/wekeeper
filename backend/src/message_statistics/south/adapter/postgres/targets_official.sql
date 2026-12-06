WITH manual_official AS (
 SELECT x.id,x.task_id,x.group_id AS target_id,x.group_name AS target_name,t.confirmed_at AS created_at,
 CASE WHEN x.official_status=1 OR b.reconciliation='sent' THEN 'sent'
 WHEN b.state='unknown' OR b.stop_state='unknown' OR x.official_status NOT IN (0,1,2,3) THEN 'unknown'
 WHEN x.rejected OR x.official_status IN (2,3) OR b.state IN ('rejected','cancelled') OR b.stop_state='stopped' THEN 'failed' ELSE 'pending' END AS outcome,
 coalesce(b.error_code,CASE WHEN b.stop_state='stopped' THEN 'task_stopped' ELSE b.state END) AS reason_code
 FROM stats_target_keys k JOIN broadcast_targets x ON x.id=k.item_id AND k.source_kind='manual_official'
 JOIN broadcast_tasks t ON t.id=x.task_id JOIN broadcast_batches b ON b.id=x.batch_id
)
SELECT 'manual:wecom:'||m.id AS id,'manual'::text AS source_kind,NULL::uuid AS receipt_id,NULL::uuid AS message_id,NULL::uuid AS platform_id,NULL::uuid AS business_unit_id,NULL::text AS route_id,m.created_at AS cohort_at,
 'wecom'::text AS channel,'wecom'::text AS client_kind,m.target_id,m.target_name,m.task_id,NULL::uuid AS dispatch_target_id,m.outcome,m.reason_code,false AS historical_risk,1::bigint AS expected,
 CASE WHEN m.outcome='sent' THEN 1 ELSE 0 END AS sent,CASE WHEN m.outcome='failed' THEN 1 ELSE 0 END AS failed,
 CASE WHEN m.outcome='unknown' THEN 1 ELSE 0 END AS unknown,CASE WHEN m.outcome='pending' THEN 1 ELSE 0 END AS pending
FROM manual_official m
