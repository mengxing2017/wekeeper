import type {Client} from '../../http/client'
import type {AdContent} from './client'

export interface ManagementPage<T> {items:T[];has_more:boolean}
export interface ScopedMaterial {id:string;revision:number;archived:boolean;content_version:string;content:AdContent}
export interface ScopedMaterialVersion {id:string;material_id:string;version:number;content:AdContent;created_by:string;created_at:string}
export interface CreateScopedMaterial {content:AdContent}
export interface PublishScopedMaterial extends CreateScopedMaterial {expected_revision:number}
export interface ArchiveScopedMaterial {expected_revision:number}
export type PlacementScope = {kind:'global'}|{kind:'platform';platform_id:string}|{kind:'unit';platform_id:string;unit_id:string}
export interface CreateAdPlacement {material_id:string;scope:PlacementScope;enabled:boolean;valid_from:string;valid_until:string|null}
export interface AdPlacement {id:string;material_id:string;scope:PlacementScope;enabled:boolean;valid_from:string;valid_until:string|null;revision:number}
export interface SetPlacementState {expected_revision:number;enabled:boolean}
export interface MaterialQuery {q?:string;archived?:boolean}
export type PlacementEligibility = 'material_archived'|'disabled'|'scheduled'|'expired'|'eligible'
export interface PlacementQuery {material_id?:string;scope_kind?:PlacementScope['kind'];platform_id?:string;unit_id?:string;enabled?:boolean;eligibility?:PlacementEligibility}
export interface MaterialListItem extends ScopedMaterial {placement_count:number}
export interface PlacementListItem extends AdPlacement {material_summary:{name:string;archived:boolean;content_version:string};scope_label:string;eligibility:PlacementEligibility}
export interface PlacementPage extends ManagementPage<PlacementListItem> {observed_at:string}

function listQuery(page:number,size:number,query:MaterialQuery|PlacementQuery) {
 return Object.entries({'page[number]':page,'page[size]':size,...query})
  .filter(([,value])=>value!==undefined)
  .map(([key,value])=>`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`).join('&')
}

/** Independent material management; the host supplies its own transport. */
export function createScopedMaterialClient({requestResource}:Pick<Client,'requestResource'>) {
 return {
  list:(page=1,size=30,query:MaterialQuery={})=>requestResource<ManagementPage<MaterialListItem>>(`/api/v2/admin/ad-materials?${listQuery(page,size,query)}`),
  create:(input:CreateScopedMaterial)=>requestResource<ScopedMaterial>('/api/v2/admin/ad-materials','POST',input),
  get:(id:string)=>requestResource<ScopedMaterial>(`/api/v2/admin/ad-materials/${encodeURIComponent(id)}`),
  versions:(id:string,page=1,size=30)=>requestResource<ManagementPage<ScopedMaterialVersion>>(`/api/v2/admin/ad-materials/${encodeURIComponent(id)}/versions?page%5Bnumber%5D=${page}&page%5Bsize%5D=${size}`),
  archive:(id:string,input:ArchiveScopedMaterial)=>requestResource<ScopedMaterial>(`/api/v2/admin/ad-materials/${encodeURIComponent(id)}/archive`,'PUT',input),
  publish:(id:string,input:PublishScopedMaterial)=>requestResource<ScopedMaterial>(`/api/v2/admin/ad-materials/${encodeURIComponent(id)}/publications`,'POST',input),
 }
}

export function createAdPlacementClient({requestResource}:Pick<Client,'requestResource'>) {
 return {
  list:(page=1,size=30,query:PlacementQuery={})=>requestResource<PlacementPage>(`/api/v2/admin/ad-placements?${listQuery(page,size,query)}`),
  create:(input:CreateAdPlacement)=>requestResource<AdPlacement>('/api/v2/admin/ad-placements','POST',input),
  get:(id:string)=>requestResource<AdPlacement>(`/api/v2/admin/ad-placements/${encodeURIComponent(id)}`),
  setState:(id:string,input:SetPlacementState)=>requestResource<AdPlacement>(`/api/v2/admin/ad-placements/${encodeURIComponent(id)}/state`,'PUT',input),
 }
}
