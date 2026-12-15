import type {MobileClient} from '../mobile-execution/client-kind'
import type {DuplicateConfirmation} from '../mobile-execution/resource-types'
import type {Client} from '../../http/client'
export type ReceivingMode = 'all' | 'round_robin'
export type ReceivingChannel = 'mobile' | 'wecom'
export interface MobileReceivingRule {client_kind:MobileClient; target_ids:string[]; device_ids:string[]; device_dispatch_mode:ReceivingMode}
export interface ReceivingConfigurationInput {
  client_rules?:MobileReceivingRule[]; expected_revision?:number
  client_kind?:MobileClient; name:string; enabled:boolean; target_selection_mode:ReceivingMode; device_dispatch_mode:ReceivingMode|null; target_ids:string[]; device_ids:string[]; sender_ids:string[]
}
export interface ReceivingConfiguration extends ReceivingConfigurationInput {id:string; business_unit_id:string; revision:number; next_target_id:string|null; next_device_id:string|null; client_device_cursors?:Partial<Record<MobileClient,string>>}
export interface ReceivingTargetInput {client_kind?:MobileClient;name:string;directory_group_id:string|null;duplicate_confirmation?:string}
export type ReceivingTargetResult = {id:string;name:string;client_kind?:MobileClient}|DuplicateConfirmation
export interface ReceivingResources {directory_groups:{id:string;name:string}[];targets:{id:string;name:string;client_kind?:MobileClient;enabled:boolean;archived_at:string|null}[];devices:{id:string;name:string;enabled:boolean}[];senders:{id:string;name:string}[];bindings:{id:string;target_id:string;device_id:string;enabled:boolean}[]}
/** Enabling a unit configuration explicitly authorizes automatic dispatch of new messages. */
export function createReceivingConfigurationClient({requestResource,requestCollection}:Pick<Client,'requestResource'|'requestCollection'>,channel:ReceivingChannel) {
 const base=(unit:string)=>`/api/v1/${channel==='mobile'?'mobile-execution':'wecom-distribution'}/business-units/${encodeURIComponent(unit)}`
 return {
 list:(unit:string,page=1)=>requestCollection<ReceivingConfiguration>(`${base(unit)}/receiving-configurations?page[number]=${page}&page[size]=30`),
 get:(unit:string,id:string)=>requestResource<ReceivingConfiguration>(`${base(unit)}/receiving-configurations/${encodeURIComponent(id)}`),
 save:(unit:string,id:string,input:ReceivingConfigurationInput)=>requestResource<ReceivingConfiguration>(`${base(unit)}/receiving-configurations/${encodeURIComponent(id)}`,'PUT',input),
 target:(unit:string,id:string,input:ReceivingTargetInput)=>requestResource<ReceivingTargetResult>(`${base(unit)}/receiving-targets/${encodeURIComponent(id)}`,'PUT',input),
 resources:(unit:string)=>requestResource<ReceivingResources>(`${base(unit)}/receiving-resources`),
 selectedResources:(unit:string,target_ids:string[],device_ids:string[])=>requestResource<ReceivingResources>(`${base(unit)}/receiving-resources`,'POST',{target_ids,device_ids}),
 }
}
