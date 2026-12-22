import type {Client,Cancellation} from '../../http/client'
import {queryString} from '../../http/client'
import type {StatisticsFilter,StatisticsModule,StatisticsSnapshot,DetailFilter,DetailPage,Breakdown,StatisticsExport} from './protocol'
export * from './protocol'
const base='/api/v2/admin/message-statistics/queries'
export function createMessageStatisticsClient({requestResource}:Pick<Client,'requestResource'>) {
 return {
  create:<M extends StatisticsModule>(module:M,filter:StatisticsFilter,signal?:Cancellation)=>requestResource<StatisticsSnapshot<M>>(`/api/v2/admin/message-statistics/modules/${module}/queries`,'POST',filter,signal),
  get:(id:string,signal?:Cancellation)=>requestResource<StatisticsSnapshot>(`${base}/${encodeURIComponent(id)}`,'GET',undefined,signal),
  details:(id:string,filter:DetailFilter,signal?:Cancellation)=>{
   const q=queryString({...filter})
   return requestResource<DetailPage>(`${base}/${encodeURIComponent(id)}/details?${q}`,'GET',undefined,signal)
  },
  breakdowns:(id:string,dimension:'unit'|'channel',page=1,signal?:Cancellation)=>requestResource<{items:Breakdown[];has_more:boolean}>(`${base}/${encodeURIComponent(id)}/breakdowns?dimension=${dimension}&page=${page}`,'GET',undefined,signal),
  export:(id:string)=>requestResource<StatisticsExport>(`${base}/${encodeURIComponent(id)}/exports`,'POST',{}),
 }
}
