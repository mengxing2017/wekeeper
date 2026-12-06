import {client} from './transport'
import {afterEach,expect,it,vi} from 'vitest'
import {createScopedMaterialClient, createAdPlacementClient, type ManagementPage, type MaterialListItem, type PlacementPage} from '../src/modules/advertising'
import fixture from '../fixtures/advertising-management.json'

const scopedMaterials=createScopedMaterialClient(client)
const adPlacements=createAdPlacementClient(client)

afterEach(()=>vi.unstubAllGlobals())
it('reads the shared list projections and encodes filters without dropping false',async()=>{
  const fetchMock=vi.fn().mockImplementationOnce(async()=>Response.json({data:{type:'ad-materials',id:'list',attributes:fixture.materials}},{headers:{'content-type':'application/vnd.api+json'}})).mockImplementationOnce(async()=>Response.json({data:{type:'ad-placements',id:'list',attributes:fixture.placements}},{headers:{'content-type':'application/vnd.api+json'}}))
  vi.stubGlobal('fetch',fetchMock)
  const materials:ManagementPage<MaterialListItem>=await scopedMaterials.list(2,10,{q:'广告 & 正文',archived:false})
  const placements:PlacementPage=await adPlacements.list(3,10,{enabled:false,eligibility:'expired',material_id:'material/one',scope_kind:'unit',platform_id:'platform',unit_id:'unit'})
  expect(materials).toEqual({id:'list',...fixture.materials});expect(placements).toEqual({id:'list',...fixture.placements})
  const materialUrl=new URL(fetchMock.mock.calls[0][0],'https://example.com')
  expect(materialUrl.searchParams.get('q')).toBe('广告 & 正文');expect(materialUrl.searchParams.get('archived')).toBe('false')
  const placementUrl=new URL(fetchMock.mock.calls[1][0],'https://example.com')
  for(const [key,value] of Object.entries({enabled:'false',eligibility:'expired',material_id:'material/one',scope_kind:'unit',platform_id:'platform',unit_id:'unit','page[number]':'3'}))expect(placementUrl.searchParams.get(key)).toBe(value)
})
