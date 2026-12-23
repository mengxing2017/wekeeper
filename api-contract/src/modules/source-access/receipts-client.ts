import type {Client} from '../../http/client'
export interface ReceiptRow {id:string;event_id:string;status:'received'|'applied'|'rejected';reason_code:string|null;processing_stage:string;received_at:string;updated_at:string;revision:number;sending:{pending:number;sent:number;failed:number;unknown:number}|null;summary_version:string|null;summary_revision:number;summary_total:number|null}
export interface ReceiptQuery {search_kind?:'content'|'event_id';search?:string;processing_stage?:'received'|'delegation_pending'|'task_created'|'not_dispatched';cursor?:string;page_size?:number}
export interface ReceiptSearchRow extends ReceiptRow {source_content:string|null;source_content_state:'available'|'unavailable'}
export interface ReceiptQueryResult {items:ReceiptSearchRow[];has_more:boolean;next_cursor:string|null;route_name:string|null;caller_name:string|null}
const routePath=(route:string)=>`/api/v2/admin/source-routes/${encodeURIComponent(route)}/receipts`
export function createSourceReceiptsClient({requestResource}:Pick<Client,'requestResource'>){return {
 search:(route:string,input:ReceiptQuery={})=>requestResource<ReceiptQueryResult>(`/api/v2/admin/source-routes/${encodeURIComponent(route)}/receipt-queries`,'POST',input),
 list:(route:string,page=1,size=30)=>requestResource<{items:ReceiptRow[];has_more:boolean}>(`${routePath(route)}?page%5Bnumber%5D=${page}&page%5Bsize%5D=${size}`),

}}
export const receiptStatusLabels:Record<string,string>={received:'处理中',applied:'已处理',rejected:'已拒绝'}
export const receiptStageLabels:Record<string,string>={received:'已收件',delegation_pending:'处理中',task_created:'通道已受理',not_dispatched:'未下发成功'}
export const receiptReasonLabels:Record<string,string>={route_execution_disabled:'业务单位不可用或路由已退役，消息已接收但未下发',route_no_targets:'该消息没有目标群，未下发成功',channel_resources_missing:'没有可用发送资源，未下发成功',keyword_blocked:'消息包含敏感词，未下发成功',channel_content_invalid:'所选通道无法接受该正文',temporarily_unavailable:'处理暂时不可用，系统将自动重试'}
