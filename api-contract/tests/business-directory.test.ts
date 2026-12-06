import {client} from './transport'
import {afterEach,expect,it,vi} from 'vitest'
import {createBusinessDirectoryClient} from '../src/modules/business-directory'
import fixture from '../fixtures/business-directory.json'

const businessDirectory=createBusinessDirectoryClient(client)

afterEach(()=>vi.unstubAllGlobals())

it('reads platform and unit directory pages without route or workspace identifiers',async()=>{
 const fetchMock=vi.fn()
  .mockResolvedValueOnce(Response.json({data:{type:'business-platforms',id:'list',attributes:fixture.platforms_page}},{headers:{'content-type':'application/vnd.api+json'}}))
  .mockResolvedValueOnce(Response.json({data:{type:'business-units',id:'list',attributes:fixture.units_page}},{headers:{'content-type':'application/vnd.api+json'}}))
 vi.stubGlobal('fetch',fetchMock)
 expect(await businessDirectory.platforms()).toMatchObject(fixture.platforms_page)
 expect(await businessDirectory.units('11111111-1111-4111-8111-111111111111',2)).toMatchObject(fixture.units_page)
 expect(fetchMock.mock.calls[0][0]).toBe('/api/v2/admin/business-platforms?page%5Bnumber%5D=1&page%5Bsize%5D=30')
 expect(fetchMock.mock.calls[1][0]).toBe('/api/v2/admin/business-platforms/11111111-1111-4111-8111-111111111111/units?page%5Bnumber%5D=2&page%5Bsize%5D=30')
})
