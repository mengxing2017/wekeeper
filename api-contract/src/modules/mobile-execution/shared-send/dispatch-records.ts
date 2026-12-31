import type { Client } from "../../../http/client";
import type { MobileClient } from '../client-kind';

export interface DeviceQueueQuery {
  device_search?: string; all_waiting?: boolean;
  device_id?: string; business_unit_id?: string; client_kind?: MobileClient; source_kind?: 'manual' | 'source_route'; reason?: string; page?: number; item_id?: string; waiting_page?: number;
}
export interface DeviceQueueDelivery {
  item_id: string | null; task_id: string | null; attempt_id: string | null;
  business_unit_id: string | null; business_unit_name: string | null;
  client_kind: MobileClient | null; target_name: string | null; authorization_kind: 'manual' | 'source_route' | null;
  intake_id: string | null; configuration_id: string | null;
}
export interface DeviceQueueTarget extends DeviceQueueDelivery {
  item_id:string; task_id:string; attempt_id:string; accepted_at:string; position:number;
  business_unit_id:string|null; business_unit_name:string|null; client_kind:MobileClient; target_name:string; authorization_kind:'manual'|'source_route';
  reason:string; evaluated_at:string|null; state_updated_at:string; next_retry_at:string|null; completed_rounds:number;
  capacity_recheck_pending:boolean; wait_detail:DeviceQueueBusinessWait|null;
  eligible_after:string|null; interval_source:'source_not_before'|'attempt_not_before'|'task_send_interval'|null;
  candidate_ids:string[]; intake_id:string|null; configuration_id:string|null;
}
export interface DeviceQueueBusinessWait {
  reason:'execution_paused'|'outside_allowed_window'|'quota_cooldown'|'quota_window_exhausted'|'quota_daily_exhausted'|'resource_budget_unavailable';
  scope:'unit'|'device'|'target'|'binding'|null; policy:'frozen'|'current'|null; eligible_after:string|null;
}
export interface DeviceQueueOccupancy extends DeviceQueueDelivery {
  execution_id:string; attempt_id:string|null; assigned_at:string; execute_before:string;
  receipt_deadline_at:string; result_deadline_at:string; accepted_at:string|null; state:string; kind:string;
  matches_filter: boolean; reported_busy:boolean;
}
export interface DeviceQueueSnapshot {
  device_count: number; occupied_devices: number; offline_devices: number; waiting: DeviceQueueTarget[];
  observed_at:string; has_more:boolean; waiting_targets:number;
  summary: { in_progress: number; capacity_waiting: number; business_waiting: number };
  devices:{id:string; name:string; presence:string; occupancy:DeviceQueueOccupancy|null; waiting_count:number; waiting:DeviceQueueTarget[]}[];
}
export interface DispatchQuery {
  cursor?: string;
  page_size?: number;
  source_kind?: string;
  message_id?: string;
  receipt_id?: string;
  task_id?: string;
  target?: string;
  device_id?: string;
  stage?: string;
  reason?: string;
  reason_scope?: string;
  outcome?: string;
  from?: string;
  until?: string;
  kind?: string;
  result?: string;
  round_no?: number;
  configuration_id?: string;
  intake_id?: string;
  execution_id?: string;
}
export interface DispatchPage<T> {
  items: T[];
  has_more: boolean;
  next_cursor: string | null;
  observed_at: string;
  version: string;
}
export interface DispatchIntake {
  candidate_reasons?: Array<{
    device_id: string | null;
    device_name: string | null;
    reason_code: string;
    reason_label: string;
    checked_at: string;
  }>;
  id: string;
  source_kind: string;
  message_id: string | null;
  receipt_id: string | null;
  configuration_id: string | null;
  target_id: string | null;
  target_name: string;
  task_id: string | null;
  item_id: string | null;
  created_at: string;
  creation_state: string;
  content_summary: string;
  content?: string;
  device_id: string | null;
  device_name: string | null;
  attempt_id: string | null;
  attempt_no: number | null;
  execution_id: string | null;
  generated_at: string | null;
  execute_before: string | null;
  received_at: string | null;
  result_deadline_at: string | null;
  round_deadline_at: string | null;
  completed_rounds: number | null;
  max_rounds: number | null;
  next_evaluation_at: string | null;
  outcome: string;
  stage: string;
  reason_code: string;
  reason_label: string;
  last_progress_at: string;
  last_checked_at: string | null;
  historical_risk: boolean;
  version: string;
  owner: string;
  next_action: string;
  observed_at?: string;
}
export interface DispatchOperation {
  id: string;
  intake_id: string;
  kind: string;
  round_no: number | null;
  attempt_id: string | null;
  result: string;
  reason_code: string | null;
  reason_label: string;
  started_at: string;
  finished_at: string | null;
  retry_at: string | null;
}
export interface DispatchCheck {
  id: string;
  operation_id: string | null;
  delivery_request_id: string | null;
  intake_id: string | null;
  device_id: string | null;
  check_kind: string;
  decision: string;
  reason_code: string;
  reason_label: string;
  evidence: Record<string, unknown>;
  created_at: string;
}
export interface DispatchEvent {
  id: number;
  intake_id: string | null;
  operation_id: string | null;
  delivery_request_id: string | null;
  item_id: string | null;
  round_no: number | null;
  kind: string;
  reason: string;
  result: string;
  device_id: string | null;
  attempt_id: string | null;
  execution_id: string | null;
  evidence: Record<string, unknown>;
  created_at: string;
  reason_label?: string;
}
export interface DeliveryExchange {
  execute_before: string | null;
  transport:'wss';connection_id:string|null;connection_epoch:number|null;
  accepted_at:string|null;receipt_deadline_at:string|null;result_deadline_at:string|null;result_received_at:string|null;
  superseded_reason:string|null;reception_state:string;
  id: string;
  device_id: string;
  generation: number;
  key_digest: string;
  replay_of: string | null;
  intake_id: string | null;
  attempt_id: string | null;
  execution_id: string | null;
  result: string;
  reason_code: string | null;
  reason_label: string;
  response_state: string;
  created_at: string;
  finished_at: string | null;
  response_at: string | null;
}
const root = "/api/v2/admin/mobile-dispatch";
export function createDispatchRecordsClient({
  requestResource,
}: Pick<Client, "requestResource">) {
  const query = (q: DispatchQuery | DeviceQueueQuery) =>
    Object.entries(q)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(
        ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
      )
      .join("&");
  const list = <T>(path: string, q: DispatchQuery = {}) =>
    requestResource<DispatchPage<T>>(`${root}/${path}?${query(q)}`);
  return {
    deviceQueue: (q: DeviceQueueQuery = {}) => requestResource<DeviceQueueSnapshot>(`${root}/device-queue?${query(q)}`),
    list: (q: DispatchQuery = {}) => list<DispatchIntake>("intakes", q),
    detail: (id: string) =>
      requestResource<DispatchIntake>(
        `${root}/intakes/${encodeURIComponent(id)}`,
      ),
    operations: (id: string, q: DispatchQuery = {}) =>
      list<DispatchOperation>(
        `intakes/${encodeURIComponent(id)}/operations`,
        q,
      ),
    events: (id: string, q: DispatchQuery = {}) =>
      list<DispatchEvent>(`intakes/${encodeURIComponent(id)}/events`, q),
    checks: (id: string, q: DispatchQuery = {}) =>
      list<DispatchCheck>(`operations/${encodeURIComponent(id)}/checks`, q),
    exchanges: (q: DispatchQuery = {}) =>
      list<DeliveryExchange>("delivery-exchanges", q),
    exchange: (id: string) =>
      requestResource<DeliveryExchange>(
        `${root}/delivery-exchanges/${encodeURIComponent(id)}`,
      ),
    exchangeChecks: (id: string, q: DispatchQuery = {}) =>
      list<DispatchCheck>(
        `delivery-exchanges/${encodeURIComponent(id)}/checks`,
        q,
      ),
  };
}
