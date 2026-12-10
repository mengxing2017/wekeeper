import type {MobileClient} from '../client-kind'
import type {ChannelObservation} from '../../execution-evidence'
export {executionEvidenceLabels} from '../../execution-evidence'
import type { Client } from '../../../http/client'
export const SHARED_SEND_SCHEMA = 'shared_mobile_send/3' as const
export interface SharedDraftInput { client_kind:MobileClient; target_ids:string[]; message:string; content_type:'text/plain'; expected_revision?:number;between_targets_seconds:number }
export interface SharedDraft extends SharedDraftInput {business_unit_id:string|null; targets:Array<{id:string;name:string}>;id:string; intent_id:string; revision:number; content_digest:string }
/** UI adaptation and local configuration are owned exclusively by the phone. */
export type DeviceExecutionIntent = {contract:'device_owned/2'} & ({client_kind:'wecom';capability:'wecom.group_text'}|{client_kind:'wechat';capability:'wechat.group_text'})
export interface GroupTarget {kind:'group';search_query:string;match_policy:'exact_unique';identity_constraints:[]}
export interface SharedCandidate {
 client_kind:MobileClient;
 target_id:string; target_name:string;device_name:string;device_id:string; binding_id:string; binding_locator_revision:number;
 target_locator_revision:number|null; target:GroupTarget;
 credential_generation:number;scope_id?:string;confirmable?:boolean;execution:DeviceExecutionIntent;
}
export interface SharedPlan extends SharedCandidate {schema:typeof SHARED_SEND_SCHEMA;intent_id:string;item_id:string;attempt_id:string;message:string;content_digest:string;selection_policy:'exact_unique';between_targets_seconds:number;policy_id:string}
export interface SharedPreview { created_at?:string;id:string;digest:string;expires_at:string;plan:{client_kind:MobileClient;business_unit_id:string|null;scheme_snapshot:BusinessScheme;sending_status?:SendingStatus;schema:typeof SHARED_SEND_SCHEMA;draft_id:string;draft_revision:number;intent_id:string;message:string;content_digest:string;policy_id:string|null;items:Array<{position:number;target_id:string;target:{id:string;client_kind:MobileClient;name:string;search_text:string;locator_revision:number};selected:SharedCandidate|null;candidates:SharedCandidate[];blocker:string|null;readiness?:SharedReadiness[]}>} }
export type SharedAttemptState='queued'|'leased'|'observed_sent'|'unknown'|'failed_before_call'|'invalidated'|'cancelled'|'verified_not_sent'|'manually_confirmed_sent'
export interface SharedExecutionCondition {waiting_since?:string|null;reason_changed_at?:string|null;code:string;category:string;affected_action:string;scope_type:string;scope_id:string;owner:string;message:string;automatic:boolean;next_action:string;observed_at:string;valid_until:string|null;retry_at:string|null}
export interface SharedExecutionStatus {phase:'waiting'|'ready'|'executing'|'completed'|'blocked'|'unknown';observed_at:string;conditions:SharedExecutionCondition[];device_state_observed_at:string|null}
export interface SharedAttempt {evidence?:ChannelObservation|null;invalidated_at?:string|null;inbox_received_at?:string|null;execution_id?:string|null;execution_assigned_at?:string|null;execute_before?:string|null;result_deadline_at?:string|null;execution_accepted_at?:string|null;result_received_at?:string|null;device_started_at?:string|null;device_finished_at?:string|null;execution_status?:SharedExecutionStatus;invalidation_reason?:string|null;result_reason?:string|null;id:string;state:SharedAttemptState;revision:number;plan:SharedPlan;plan_digest:string;attempt_no:number;current:boolean}
export interface SharedDispatchAssignment {id:string;old_attempt_id:string;new_attempt_id:string;actor_id:string;source:'manual'|'automatic';reason:string;created_at:string;from_device_name:string|null;to_device_name:string|null}
export type SharedResourceWaitReason = 'device_capacity_wait'|'fairness_queue_wait'
export interface SharedDispatchSnapshot {item_id:string;state:'scheduling'|'assigned'|'waiting_resources'|'executing'|'completed'|'needs_review'|'stopped'|'confirmation_expired'|'dispatch_failed';reason:string;revision:number;max_rounds:number;completed_rounds:number;finished_at:string|null;next_retry_at:string|null;updated_at:string;last_failed_attempt_id:string|null;candidates:SharedCandidate[];assignments:SharedDispatchAssignment[]}
export type SharedTaskStatus = 'dispatching'|'completed'|'stopped'|'dispatch_failed'|'confirmation_expired'|'needs_review'
export interface ManualTaskQuery {cursor?:string;page_size?:number;client_kind?:MobileClient;status?:SharedTaskStatus;business_unit_id?:string;without_unit?:boolean;search?:string;from?:string;until?:string;draft_id?:string}
export interface ManualTaskRow {id:string;authorization_kind:'manual';client_kind:MobileClient;business_unit_id:string|null;message_summary:string;created_at:string;status:SharedTaskStatus;stopped:boolean;target_count:number;completed_count:number;historical_risk:boolean}
export interface ManualTaskPage<T> {id:string;items:T[];has_more:boolean;next_cursor:string|null;observed_at:string}
export interface TaskAuthorization {message:string;executed_by:string|null;configuration_id:string|null;receipt_id:string|null;message_id:string|null}
export interface SharedTask {authorization_kind:'manual'|'source_route';confirmed_by?:string;authorization?:TaskAuthorization;client_kind:MobileClient;business_unit_id:string|null;scheme_snapshot:BusinessScheme;status?:SharedTaskStatus;id:string;intent_id:string;revision:number;stopped:boolean;created_at:string;confirmed_until?:string;next_eligible_at?:string;items?:Array<{id:string;target_id:string;position:number;dispatch:SharedDispatchSnapshot;attempts:SharedAttempt[]}>}
export interface SharedReadiness {target?:GroupTarget|null;online?:boolean;environment?:DeviceEnvironmentObservation|null;execution_conditions?:Array<{code:string;message:string;owner:string;automatic:boolean;action?:string}>;device_name:string;target_name:string;search_text:string;binding_id:string;device_id:string;target_id:string;state:string;plan_selectable:boolean;confirmable:boolean;execution_ready:boolean;ready:boolean;automatic:boolean;blockers:Array<{code:string;message:string;owner:string;automatic:boolean}>;}
export interface SharedOverview {sending_status?:SendingStatus;id:string;tasks:SharedTask[];drafts:SharedDraft[];readiness:SharedReadiness[];pool:Array<{id:string;name:string}>}
export interface SharedLimit {interval_seconds:number;window_seconds:number;max_calls:number;daily_max_calls:number}
interface ResolvedScheme {expected_revision:number;mode:'disabled'|'enabled';confirmation_seconds:number;timezone:string;allowed_windows:Array<{weekdays:number[];start_minute:number;end_minute:number}>;limits:{total:SharedLimit;device:SharedLimit;target:SharedLimit};reason:string}
export type ObservedFact='yes'|'no'|'unknown'
export interface DeviceEnvironmentObservation {schema:'device_environment/2';observation_id:string;observed_at:string;interactive:ObservedFact;keyguard_locked:ObservedFact;device_locked:ObservedFact;keyguard_secure:ObservedFact;accessibility:ObservedFact;notification:ObservedFact;applications:Record<MobileClient,'logged_in'|'login_required'|'unknown'>}
export function createSharedSendV2Client(client:Pick<Client,'requestResource'>) {
 const root=()=>`/api/v1/mobile-execution`
 const one=client.requestResource
 const post=<T>(path:string,input:unknown,key:string,method='POST')=>one<T>(path,method,input,undefined,{'Idempotency-Key':key})
 const queryString=(query:ManualTaskQuery)=>Object.entries(query).filter(([,value])=>value!==undefined&&value!=='').map(([name,value])=>`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join('&')
 return {
  businessScheme:(unit?:string)=>one<BusinessScheme>(`${root()}/business-schemes/${unit?`units/${encodeURIComponent(unit)}`:'default'}`),
  saveBusinessScheme:(input:BusinessSchemeInput,key:string,unit?:string)=>post<BusinessScheme>(`${root()}/business-schemes/${unit?`units/${encodeURIComponent(unit)}`:'default'}/versions`,input,key),
  inheritBusinessScheme:(unit:string,input:{expected_revision:number;confirmed:boolean;reason:string},key:string)=>post<BusinessScheme>(`${root()}/business-schemes/units/${encodeURIComponent(unit)}/inheritances`,input,key),
  overview:()=>one<SharedOverview>(`${root()}/shared-v2-tasks`),
  manualTasks:(query:ManualTaskQuery={})=>one<ManualTaskPage<ManualTaskRow>>(`${root()}/shared-v2-task-list?${queryString(query)}`),
  drafts:(query:ManualTaskQuery={})=>one<ManualTaskPage<SharedDraft>>(`${root()}/shared-v2-draft-list?${queryString(query)}`),
  task:(id:string)=>one<SharedTask>(`${root()}/shared-v2-tasks/${encodeURIComponent(id)}`),
  confirm:(p:SharedPreview,key:string)=>post<SharedTask>(`${root()}/shared-v2-tasks`,{preview_id:p.id,preview_digest:p.digest,confirmed:true},key),
  stop:(id:string,expected_revision:number,reason:string,key:string)=>post<SharedTask>(`${root()}/shared-v2-tasks/${encodeURIComponent(id)}/stops`,{expected_revision,reason},key),
  review:(attempt:string,expected_revision:number,decision:'manually_confirmed_sent'|'verified_not_sent'|'still_unknown',evidence:string,key:string)=>post<{id:string}>(`${root()}/shared-v2-items/${encodeURIComponent(attempt)}/reviews`,{expected_revision,decision,evidence},key),
  inspection:(target_id:string,device_id:string,key:string)=>post<{id:string;state:string;readiness:SharedReadiness}>(`${root()}/shared-v2-inspections`,{target_id,device_id},key),
  reassign:(attempt:string,expected_revision:number,device_id:string,reason:string,key:string)=>post<SharedTask>(`${root()}/shared-v2-items/${encodeURIComponent(attempt)}/reassignments`,{expected_revision,device_id,reason},key),
  taskPreview:(input:TaskPreviewInput,key:string)=>post<{id:string;draft:SharedDraft;preview:SharedPreview}>(`${root()}/shared-v2-task-previews`,input,key),
 }
}


export interface TaskPreviewInput {client_kind:MobileClient;draft_id?:string;expected_revision?:number;business_unit_id:string|null;target_ids:string[];message:string;between_targets_seconds:number;selections?:Array<{target_id:string;device_id:string}>}

export interface SendingStatus {platform:'default'|'disabled'|'enabled';can_confirm:boolean;owner:string;message:string}
export interface BusinessSchemeInput {expected_revision:number;enabled:boolean;confirmed:boolean;timezone:string;allowed_windows:ResolvedScheme['allowed_windows'];limits:ResolvedScheme['limits'];reason:string}
// HTTP built-ins use builtin:<scope> resource IDs; frozen business snapshots keep id:null.
export type BusinessScheme=ResolvedScheme & {id:string|null;revision:number;scope_revision:number;source:'builtin'|'default'|'unit';business_unit_id:string|null;builtin_version?:string}

export interface SharedTaskInboxItem {client_kind:MobileClient; task_id:string;item_id:string;attempt_id:string;assignment_revision:1;target_id:string;target_name:string;search_text:string;device_id:string;device_name:string;position:number;total:number;assigned_total:number;assigned_at:string;confirmed_until:string;attempt_state:SharedAttemptState;current:boolean;task_stopped:boolean;confirmation_expired:boolean;next_eligible_at:string|null;execution_status:SharedExecutionStatus }
export interface SharedTaskInbox { id:string;device_id:string;credential_generation:number;queue_revision:number;observed_at:string;items:SharedTaskInboxItem[];page:{has_more:boolean;next_cursor:string|null} }
export interface SharedTaskReceiptInput {receipt_id:string;queue_revision:number;items:Array<{attempt_id:string;assignment_revision:1}>}
export interface SharedTaskReceipt {id:string;accepted:Array<{attempt_id:string;received_at:string}>;rejected:Array<{attempt_id:string;code:string}>}
export function createSharedTaskInboxClient(client:Pick<Client,'requestResource'>){return {
 inbox:(limit=50,cursor?:string)=>client.requestResource<SharedTaskInbox>(`/api/v10/device-execution/task-inbox?limit=${limit}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`),
 receipt:(input:SharedTaskReceiptInput,key:string)=>client.requestResource<SharedTaskReceipt>('/api/v10/device-execution/display-receipts','POST',input,undefined,{'Idempotency-Key':key})
}}

export interface InspectionRequest {runtime_epoch:string;inspection_id:string}
export const executionTiming = {
 send:{grant_window_seconds:600,local_budget_ms:600000,result_wait_seconds:600},
 inspection:{grant_window_seconds:210,local_budget_ms:210000,result_wait_seconds:300},
 receipt_wait_seconds:60,
} as const
export interface TaskDelivery {id:string;schema:'task_delivery/1';state:'granted'|'idle'|'waiting'|'superseded';reason:string|null;verification_key:string;execution:ExecutionGrant|null}
interface ExecutionGrantBase {
 id:string;execution_id:string;capability_id:string;schema:'durable_execution/1';protocol_version:10;
 state:'granted';local_budget_ms:number;device_id:string;credential_generation:number;plan_digest:string;
 timing:{server_time:string;not_before:string;execute_before:string};result_credential:string;signature:string;key_id:string;
}
export type ExecutionGrant = ExecutionGrantBase & (
 {kind:'send';max_calls:1;attempt_id:string;task_id:string;target_id:string;assignment_revision:number;runtime_epoch:string;plan:SharedPlan & {target:GroupTarget;execution:DeviceExecutionIntent;search_text?:never;flow?:never;flow_digest?:never};content_digest:string}
 | {kind:'inspection';max_calls:0;inspection_id:string;plan:SharedCandidate & {target:GroupTarget;execution:DeviceExecutionIntent;search_text?:never;flow?:never;flow_digest?:never}}
)
export interface ExecutionCompletion {
 /** Device timestamps are optional, untrusted observations; they never drive platform deadlines. */
 device_started_at?:string;device_finished_at?:string;
 result_id:string;execution_id:string;result_credential:string;outcome:'observed_sent'|'not_called'|'failed'|'unknown'|'inspection_passed'|'inspection_failed';
 reason:string;evidence:string;consumed:boolean;calling_marked:boolean;
}
export interface ExecutionCompletionReceipt {id:string;result_id:string;execution_id:string;body_digest:string;recorded:true}
export function durableExecutionApi(client:Client){
 const post=<T>(path:string,body:unknown,key:string)=>client.requestResource<T>(`/api/v10/device-execution/${path}`,'POST',body,undefined,{'Idempotency-Key':key});
 return {
  observeEnvironment:(body:DeviceEnvironmentObservation,key:string)=>post<{id:string;recorded:true}>('environment-observations',body,key),
  inspect:(body:InspectionRequest,key:string)=>post<TaskDelivery>('inspection-executions',body,key),
  complete:(body:ExecutionCompletion)=>post<ExecutionCompletionReceipt>('execution-completions',body,body.result_id),
 };
}
