CREATE TEMP TABLE stats_target_keys ON COMMIT DROP AS
WITH receipts AS MATERIALIZED (
 SELECT r.receipt_id,m.id message_id
 FROM source_receipts r JOIN orchestration_messages m ON m.evidence_ref=r.receipt_id
 WHERE $1::jsonb->>'source_kind'<>'manual' AND r.received_at<$2
 AND ($5 OR (r.received_at >= $3 AND r.received_at<$4))
 AND ($1::jsonb->>'platform_id' IS NULL OR r.source_id=($1::jsonb->>'platform_id')::uuid)
 AND ($1::jsonb->>'business_unit_id' IS NULL OR r.business_unit_id=($1::jsonb->>'business_unit_id')::uuid)
 AND ($1::jsonb->>'route_id' IS NULL OR r.route_id=$1::jsonb->>'route_id')
), automatic AS (
 SELECT r.receipt_id,r.message_id,t.channel,t.target_id FROM receipts r
 JOIN receiving_dispatch_targets t ON t.message_id=r.message_id
 UNION
 SELECT r.receipt_id,r.message_id,p.value->>'channel',(t.value->>'id')::uuid
 FROM receipts r JOIN orchestration_dispatches d ON d.message_id=r.message_id
 CROSS JOIN LATERAL jsonb_array_elements(d.plans) p(value)
 CROSS JOIN LATERAL jsonb_array_elements(p.value->'targets') t(value)
 WHERE d.state IN ('preparing','ready','failed')
 UNION
 SELECT r.receipt_id,r.message_id,d.channel,(t.value->>'id')::uuid
 FROM receipts r JOIN orchestration_delegates d ON d.message_id=r.message_id
 CROSS JOIN LATERAL jsonb_array_elements(d.plan->'targets') t(value)
)
SELECT 'source_route'::text source_kind,NULL::uuid item_id,receipt_id,message_id,channel,target_id FROM automatic
UNION ALL
SELECT 'manual_mobile',i.id,NULL::uuid,NULL::uuid,'mobile',i.target_id
FROM mobile_v9_task_items i JOIN mobile_v9_tasks t ON t.id=i.task_id
LEFT JOIN business_units u ON u.id=t.business_unit_id
WHERE $1::jsonb->>'source_kind'<>'source_route' AND t.authorization_kind='manual' AND t.created_at<$2
AND ($5 OR (t.created_at >= $3 AND t.created_at<$4))
AND NOT EXISTS(SELECT 1 FROM mobile_dispatch_intakes x WHERE x.item_id=i.id AND x.source_kind='source_route')
AND ($1::jsonb->>'platform_id' IS NULL OR u.platform_id=($1::jsonb->>'platform_id')::uuid)
AND ($1::jsonb->>'business_unit_id' IS NULL OR t.business_unit_id=($1::jsonb->>'business_unit_id')::uuid)
AND $1::jsonb->>'route_id' IS NULL
AND ($1::jsonb->>'channel' IS NULL OR $1::jsonb->>'channel'='mobile')
UNION ALL
SELECT 'manual_official',x.id,NULL::uuid,NULL::uuid,'wecom',x.group_id
FROM broadcast_targets x JOIN broadcast_tasks t ON t.id=x.task_id
JOIN broadcast_batches b ON b.id=x.batch_id
WHERE $1::jsonb->>'source_kind'<>'source_route' AND t.state='confirmed' AND t.authorization_kind='manual' AND t.confirmed_at<$2
AND NOT EXISTS(SELECT 1 FROM orchestration_delegates d WHERE d.task_id=t.id AND d.channel='wecom')
AND $1::jsonb->>'platform_id' IS NULL AND $1::jsonb->>'business_unit_id' IS NULL AND $1::jsonb->>'route_id' IS NULL
AND ($1::jsonb->>'channel' IS NULL OR $1::jsonb->>'channel'='wecom')
AND ($1::jsonb->>'client_kind' IS NULL OR $1::jsonb->>'client_kind'='wecom')
AND ((t.confirmed_at >= $3 AND t.confirmed_at<$4) OR ($5 AND NOT (coalesce(x.official_status=1,false) OR coalesce(b.reconciliation='sent',false))))
