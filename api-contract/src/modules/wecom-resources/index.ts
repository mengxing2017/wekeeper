import type {Client, Cancellation} from '../../http/client'
import {queryString} from '../../http/client'
import type {Row,Resource} from './types'
export * from './types'
export {ApiError} from '../../http/client'
const part=(s:string)=>encodeURIComponent(s)
export const scope=(path:string)=>`/api/v1/wecom-distribution/${path}`
export interface WecomStatus { server_configured: boolean; oauth_available: boolean; share_available: boolean }
export function createWecomResourcesClient({requestResource,requestCollection}:Pick<Client,'requestResource'|'requestCollection'>) {
  return {
      wecomStatus: () => requestResource<WecomStatus>('/api/v1/wecom/status'),
      list: <T extends Row = Row>(resource: Resource, query = '', signal?: Cancellation) => requestCollection<T>(scope(resource) + query, signal),
      mutate: <T = Row>(path: string, body?: unknown, method = 'POST') => requestResource<T>(scope(path), method, body),
  }
}

export function wecomOAuthUrl(): string { return '/api/v1/wecom/oauth/start' }

export interface DirectoryDepartment { id: number; parentid: number; name: string; order: number }
export interface DirectoryMember {
    id: string; userid: string; name: string; status: number | null;
    visibility: 'visible' | 'not_seen'; verification: 'verified' | 'unavailable' | 'unverified';
    departments: DirectoryDepartment[]; checked_at: string | null;
    bound_account_id: string | null; bound_account_name: string | null;
}
export interface DirectoryRun {
    id: string; state: 'queued' | 'running' | 'succeeded' | 'failed';
    created_at: string; started_at: string | null; finished_at: string | null;
    error_code: string | null; department_count: number; member_count: number;
}
export interface DirectoryStatus {
    id: string; server_configured: boolean; configuration_error: string | null;
    credential_generation: number | null; credential_rotation_required: boolean;
    snapshot_id: string | null; last_success_at: string | null; latest_run: DirectoryRun | null;
}
export interface DirectoryFilter { page?: number; search?: string; department_id?: number; status?: number; binding?: 'bound' | 'unbound' }
const directoryPath = '/api/v1/platform/wecom-directory';
export function createDirectoryClient({requestResource,requestCollection}:Pick<Client,'requestResource'|'requestCollection'>) {
  return {
      status: () => requestResource<DirectoryStatus>(`${directoryPath}/status`),
      members: (filter: DirectoryFilter = {}) => {
          const q = queryString({'page[number]': filter.page ?? 1, 'page[size]': 30, ...Object.fromEntries(
            (['search','department_id','status','binding'] as const).filter(key => filter[key] !== undefined && filter[key] !== '').map(key => [key, filter[key]])
          )});
          return requestCollection<DirectoryMember>(`${directoryPath}/members?${q}`);
      },
      async departments() {
          const items: DirectoryDepartment[] = [];
          for (let page = 1; ; page++) {
              const result = await requestCollection<Omit<DirectoryDepartment,'id'> & {id:string}>(`${directoryPath}/departments?page[number]=${page}&page[size]=100`);
              items.push(...result.items.map(d => ({...d,id:Number(d.id)})));
              if (!result.page?.has_more) return items;
          }
      },
      rotate: (expected_generation: number) => requestResource(`${directoryPath}/credential-rotations`, 'POST', {expected_generation}),
      sync: () => requestResource<DirectoryRun>(`${directoryPath}/sync-runs`, 'POST'),
      run: (id: string) => requestResource<DirectoryRun>(`${directoryPath}/sync-runs/${part(id)}`),
      bind: (account: string, member_id: string, revision: number) => requestResource(`/api/v1/platform/wecom-distribution/operators/${part(account)}/wecom-binding`, 'PUT', {member_id, revision}),
      unbind: (account: string, revision: number) => requestResource(`/api/v1/platform/wecom-distribution/operators/${part(account)}/wecom-binding`, 'DELETE', undefined, undefined, {'If-Match': `"${revision}"`}),
  }
}

export type AssetDataset = 'groups';
export interface AssetRun extends Row {
    dataset: AssetDataset; generation: number; state: 'queued'|'running'|'succeeded'|'failed'; stage: string;
    processed: number; total: number; pages: number; error_code: string|null; complete: boolean; scope_changed: boolean;
    created_at: string; started_at: string|null; finished_at: string|null;
}
export interface AssetState {dataset:AssetDataset; current_run_id:string|null; last_success_at:string|null; published_generation:number|null; freshness:string; scope_changed:boolean; scope_count:number; latest_run:AssetRun|null}
export interface AssetStatus {server_configured:boolean; configuration_error:string|null; credential_generation:number|null; datasets:AssetState[]}
export interface AssetRecord extends Row {checked_at:string; credential_generation:number; visibility:'visible'|'not_seen'; verification:'verified'|'unverified'|'unavailable'}
export interface GroupCandidate {already_associated:boolean;id:string; name:string|null; chat_id:string; corp_id:string; owner:string; owner_name:string|null; member_count:number; credential_generation:number; checked_at:string}
export interface AssetFilter {page?:number; search?:string; member_id?:string; owner_member_id?:string; participant_member_id?:string; verification?:string; associated?:boolean; dataset?:AssetDataset}
export type AssetList = 'groups'|'member-statistics'|'sync-runs';
function assetQuery(filter:AssetFilter) {return queryString({'page[number]':filter.page??1,'page[size]':30,...Object.fromEntries(Object.entries(filter).filter(([key,value])=>key!=='page'&&value!==undefined&&value!==''))});}
const assetsPath='/api/v1/platform/wecom-assets';
export function createAssetsClient({requestResource,requestCollection}:Pick<Client,'requestResource'|'requestCollection'>) {
  return {
      confirmOwnerScope:(input:{run_id:string;owner_userid:string;expected_generation:number;reason:string})=>requestResource(`${assetsPath}/owner-scope-decisions`,'POST',input),
      status:()=>requestResource<AssetStatus>(`${assetsPath}/status`),
      sync:(dataset:AssetDataset)=>requestResource<AssetRun[]>(`${assetsPath}/sync-runs`,'POST',{dataset}),
      list:(kind:AssetList,filter:AssetFilter={})=>requestCollection<Row>(`${assetsPath}/${kind}?${assetQuery(filter)}`),
      detail:(kind:'groups'|'sync-runs',id:string)=>requestResource<Row>(`${assetsPath}/${kind}/${part(id)}`),
      relations:(kind:'groups',id:string,page=1)=>requestCollection<AssetRecord>(`${assetsPath}/${kind}/${part(id)}/members?${assetQuery({page})}`),
      candidates:(filter:Pick<AssetFilter,'page'|'search'>={})=>requestCollection<GroupCandidate>(scope('wecom-group-candidates')+`?${assetQuery(filter)}`),
      bind:(input:{directory_group_id:string;expected_generation:number;expected_checked_at:string;name?:string})=>requestResource<Row>(scope('groups/from-directory'),'POST',input),
  }
}
