import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {MaterialLibrary,PlacementList,MaterialDetail} from './index'
import {selectOption} from '../../../test/select-option'
import {safeReturn} from './location'

const api=vi.hoisted(()=>({list:vi.fn(),get:vi.fn(),versions:vi.fn(),create:vi.fn(),publish:vi.fn(),archive:vi.fn(),placements:vi.fn(),bind:vi.fn(),setState:vi.fn(),platforms:vi.fn(),units:vi.fn()}))
vi.mock('./api',()=>({scopedMaterials:{list:api.list,get:api.get,versions:api.versions,create:api.create,publish:api.publish,archive:api.archive},adPlacements:{list:api.placements,create:api.bind,setState:api.setState},businessDirectory:{platforms:api.platforms,units:api.units}}))
const material={id:'m1',revision:1,archived:false,content_version:'v1',content:{name:'广告甲',body:'广告内容',link:null},placement_count:3}
const placement={id:'b1',material_id:'m9',revision:1,scope:{kind:'global'},enabled:true,valid_from:'2026-12-01T00:00:00Z',valid_until:null,material_summary:{name:'跨页素材九',archived:false,content_version:'v9'},scope_label:'全局',eligibility:'scheduled'}
beforeEach(()=>{
  api.list.mockResolvedValue({items:[material],has_more:false});api.get.mockResolvedValue(material)
  api.placements.mockResolvedValue({items:[placement],has_more:false,observed_at:'2026-12-06T00:00:00Z'})
  api.platforms.mockResolvedValue({items:[{id:'p1',name:'平台甲'}],has_more:false});api.units.mockResolvedValue({items:[{id:'u1',platform_id:'p1',name:'单位甲'}],has_more:false})
  api.versions.mockResolvedValue({items:[{id:'v1',version:1,content:material.content,created_at:'2026-12-01T00:00:00Z'}],has_more:false})
  api.create.mockResolvedValue(material);api.bind.mockResolvedValue({id:'binding'});api.setState.mockResolvedValue(placement)
})
afterEach(()=>{cleanup();vi.resetAllMocks();vi.restoreAllMocks()})
function Location(){return <output data-testid="location">{useLocation().search}</output>}
function show(node:React.ReactNode,url='/admin?view=ad-materials') {render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[url]}>{node}<Location/></MemoryRouter></QueryClientProvider>)}
it('shows compact version summaries and opens the complete selected historical version',async()=>{
  const historicalBody='历史版本完整正文'.repeat(12)
  api.versions.mockResolvedValue({items:[{id:'version-2',version:2,content:{...material.content,body:historicalBody,link:'https://example.com/version-2'},created_at:'2026-12-01T00:00:00Z'}],has_more:false})
  show(<MaterialDetail/>,'/admin?view=ad-material-detail&material=m1')
  const action=await screen.findByRole('button',{name:'完整版本'},{timeout:10000})
  expect(screen.queryByText('广告素材 / 素材详情')).toBeNull()
  const preview=screen.getByLabelText('查看完整版本正文').closest('details')!
  expect(preview.open).toBe(false)
  fireEvent.click(action)
  const detail=await screen.findByRole('dialog')
  expect(detail.textContent).toContain(historicalBody)
  expect(detail.textContent).toContain('https://example.com/version-2')
  expect(detail.textContent).toContain('v2')
  expect(api.publish).not.toHaveBeenCalled()
})
it('loads only the material list and preserves server filters and pagination',async()=>{
  api.list.mockResolvedValue({items:[material],has_more:true})
  show(<MaterialLibrary/>,'/admin?view=ad-materials&page=2&q=广告&archived=false')
  await screen.findByText('广告甲');expect(api.list).toHaveBeenCalledWith(2,30,{q:'广告',archived:false})
  fireEvent.click(screen.getByRole('button',{name:'广告素材库说明'}));expect(await screen.findByText(/维护正文与版本/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'关联投放说明'}));expect(await screen.findByText(/关联投放包含已停用/)).toBeTruthy()
  expect(api.placements).not.toHaveBeenCalled();expect(api.platforms).not.toHaveBeenCalled();expect(screen.queryByText('投放配置')).toBeNull()
  expect(screen.getByRole('link',{name:'3 条配置'}).getAttribute('href')).toContain('material=m1')
  fireEvent.click(screen.getByRole('button',{name:'下一页素材'}));await waitFor(()=>expect(api.list).toHaveBeenCalledWith(3,30,{q:'广告',archived:false}))
  fireEvent.change(screen.getByLabelText('搜索素材'),{target:{value:'新词'}});await waitFor(()=>expect(api.list).toHaveBeenCalledWith(1,30,{q:'新词',archived:false}))
})
it('validates Unicode body and HTTPS without creating a placement',async()=>{
  show(<MaterialLibrary/>);await screen.findByText('广告甲');fireEvent.click(screen.getByRole('button',{name:'新增素材'}))
  fireEvent.change(await screen.findByLabelText('素材名称'),{target:{value:'新广告'}})
  fireEvent.change(screen.getByLabelText('广告正文'),{target:{value:'😀'.repeat(141)}});fireEvent.click(screen.getByRole('button',{name:'保存素材'}))
  await screen.findByText('单个广告正文不能为空且最多 140 个 Unicode 标量');expect(api.create).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('广告正文'),{target:{value:'😀'.repeat(140)}})
  fireEvent.change(screen.getByLabelText('HTTPS 链接（可选）'),{target:{value:'http://example.com'}});fireEvent.click(screen.getByRole('button',{name:'保存素材'}));await screen.findByText('请填写不含空白、账号密码的有效 HTTPS 链接')
  fireEvent.change(screen.getByLabelText('HTTPS 链接（可选）'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'保存素材'}))
  await waitFor(()=>expect(api.create).toHaveBeenCalledWith({content:{name:'新广告',body:'😀'.repeat(140),link:null}}))
  expect(api.bind).not.toHaveBeenCalled();expect(screen.queryByText('工作空间')).toBeNull()
})
it('uses independent placement projections instead of the current material page',async()=>{
  show(<PlacementList/>,'/admin?view=ad-placements&page=2&enabled=true&eligibility=scheduled')
  await screen.findByText('跨页素材九');expect(screen.getAllByText('未到生效时间').length).toBeGreaterThan(0)
  expect(api.placements).toHaveBeenCalledWith(2,30,expect.objectContaining({enabled:true,eligibility:'scheduled'}))
  expect(api.platforms).not.toHaveBeenCalled();expect(api.units).not.toHaveBeenCalled()
  expect(screen.queryByRole('button',{name:'新增素材'})).toBeNull()
})
it('loads more material filter options inside the dropdown',async()=>{
  api.list.mockImplementation(async (page:number)=>page===1?{items:[material],has_more:true}:{items:[{...material,id:'m2',content:{...material.content,name:'第二页素材'}}],has_more:false})
  show(<PlacementList/>)
  fireEvent.click(screen.getByRole('button',{name:'广告投放配置说明'}))
  expect(await screen.findByText(/配置适用范围与有效期/)).toBeTruthy()
  expect(screen.queryByRole('button',{name:'下一页筛选可选素材'})).toBeNull()
  fireEvent.mouseDown(screen.getByLabelText('按素材筛选投放'))
  await screen.findByText('广告甲')
  fireEvent.keyDown(screen.getByLabelText('按素材筛选投放'),{key:'ArrowDown',code:'ArrowDown'})
  await waitFor(()=>expect(api.list).toHaveBeenCalledWith(2,30,{q:undefined}))
  expect(await screen.findByText('第二页素材')).toBeTruthy()
})
it('creates a preselected off-page material placement and validates time order',async()=>{
  api.get.mockResolvedValue({...material,id:'m9',content:{...material.content,name:'预选素材九'}})
  show(<PlacementList/>,'/admin?view=ad-placements&compose=1&material=m9')
  await screen.findByLabelText('选择广告素材');await waitFor(()=>expect(api.get).toHaveBeenCalledWith('m9'))
  await selectOption(screen.getByLabelText('选择平台'),'平台甲');await selectOption(await screen.findByLabelText('选择业务单位'),'单位甲')
  fireEvent.change(screen.getByLabelText('生效时间'),{target:{value:'2026-12-06T09:00'}})
  fireEvent.change(screen.getByLabelText('到期时间（可选）'),{target:{value:'2026-12-05T09:00'}})
  fireEvent.click(screen.getByRole('button',{name:'创建投放'}));await screen.findByText('到期时间必须晚于有效的生效时间');expect(api.bind).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('到期时间（可选）'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'创建投放'}))
  await waitFor(()=>expect(api.bind).toHaveBeenCalledWith({material_id:'m9',scope:{kind:'unit',platform_id:'p1',unit_id:'u1'},enabled:true,valid_from:new Date('2026-12-06T09:00').toISOString(),valid_until:null}))
  expect(api.publish).not.toHaveBeenCalled()
})
it('shows exact material and real version numbers without list dependencies',async()=>{
  show(<MaterialDetail/>,'/admin?view=ad-material-detail&material=m1&return_to=%2Fadmin%3Fview%3Dad-placements%26page%3D2')
  await screen.findByText('v1',{},{timeout:10000});expect(api.get).toHaveBeenCalledWith('m1');expect(api.versions).toHaveBeenCalledWith('m1',1)
  expect(api.list).not.toHaveBeenCalled();expect(api.placements).not.toHaveBeenCalled()
  expect(screen.getByRole('link',{name:'返回列表'}).getAttribute('href')).toBe('/admin?view=ad-placements&page=2')
})
it('does not turn a missing material detail into a create form',async()=>{
  api.get.mockRejectedValue(new Error('资源不存在'));show(<MaterialDetail/>,'/admin?view=ad-material-detail&material=missing')
  await screen.findByText('资源不存在');expect(screen.queryByRole('button',{name:'保存素材'})).toBeNull();expect(api.versions).not.toHaveBeenCalled()
})
it('keeps row errors local and refreshes revisions after a conflict',async()=>{
  api.setState.mockRejectedValue(new Error('记录已更新，请刷新后重试'));show(<PlacementList/>);await screen.findByText('跨页素材九')
  fireEvent.click(screen.getByRole('button',{name:'停用'}));await screen.findByText('记录已更新，请刷新后重试')
  expect(api.setState).toHaveBeenCalledWith('b1',{expected_revision:1,enabled:false});expect(screen.getByText('跨页素材九')).toBeTruthy()
})
it('blocks external or unknown return addresses and strips unsupported keys',()=>{
  expect(safeReturn('https://evil.example/admin?view=ad-materials')).toBe('/admin?view=ad-materials')
  expect(safeReturn('/admin?view=ad-materials&page=2&compose=1&token=secret')).toBe('/admin?view=ad-materials&page=2')
})
it('keeps the material input when cancelling a dirty form is rejected',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  show(<MaterialLibrary/>);await screen.findByText('广告甲');fireEvent.click(screen.getByRole('button',{name:'新增素材'}))
  fireEvent.change(await screen.findByLabelText('素材名称'),{target:{value:'保留内容'}})
  fireEvent.click(await screen.findByRole('button',{name:/^取\s*消$/}));expect(confirm).toHaveBeenCalled();expect((screen.getByLabelText('素材名称') as HTMLInputElement).value).toBe('保留内容')
  confirm.mockRestore()
})
it('does not replace an archived preselected material with an available first-page choice',async()=>{
  api.get.mockResolvedValue({...material,id:'archived',archived:true});show(<PlacementList/>,'/admin?view=ad-placements&compose=1&material=archived')
  await waitFor(()=>expect((screen.getByRole('button',{name:'创建投放'}) as HTMLButtonElement).disabled).toBe(true))
  expect(api.bind).not.toHaveBeenCalled();expect(api.get).toHaveBeenCalledWith('archived')
})
it('retains duplicate creation input and offers the exact existing scope query',async()=>{
  api.bind.mockRejectedValue(new Error('该广告已绑定此投放范围'));show(<PlacementList/>,'/admin?view=ad-placements&compose=1&material=m1')
  await screen.findByLabelText('选择广告素材');await selectOption(screen.getAllByLabelText('投放范围').at(-1)!,'全局')
  await waitFor(()=>expect((screen.getByRole('button',{name:'创建投放'}) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button',{name:'创建投放'}));await screen.findByText('该广告已绑定此投放范围')
  expect(screen.getByRole('link',{name:'查看已有配置（离开当前表单）'}).getAttribute('href')).toContain('material=m1&scope_kind=global')
  expect(screen.getByRole('button',{name:'创建投放'})).toBeTruthy();expect(api.bind).toHaveBeenCalledTimes(1)
})
