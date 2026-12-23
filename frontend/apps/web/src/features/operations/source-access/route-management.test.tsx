import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {afterEach,expect,it,vi} from 'vitest'
import {RouteManagement} from './route-management'

const api=vi.hoisted(()=>({list:vi.fn(),routes:vi.fn(),save:vi.fn(),associate:vi.fn()}))
vi.mock('./api',()=>({sourceAccess:api}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
function setup(initial="active"){
 api.list.mockImplementation(async(kind:string)=>kind==='source-credentials'?{items:[{id:'key-1',unit_name:'调用方一',revision:7}],has_more:false}:{items:[{id:'route-1',key_id:'key-1',business_unit_name:'业务单位',remark:'原备注',status:initial,revision:2,execution_state:'running'}],has_more:false})
 api.routes.mockResolvedValue({items:[],has_more:false});api.save.mockResolvedValue({id:'route-new'});api.associate.mockResolvedValue({})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><RouteManagement/></QueryClientProvider>)
}
it('creates a route with the chosen credential and validates the unit name',async()=>{
 setup();await screen.findByText('业务单位')
 fireEvent.click(screen.getByRole('button',{name:/^新\s*增$/}))
 const drawer=await screen.findByRole('dialog')
 fireEvent.mouseDown(within(drawer).getByLabelText('调用方凭据'))
 fireEvent.click(await screen.findByText('调用方一 · key-1'))
 fireEvent.change(within(drawer).getByLabelText('单位名称'),{target:{value:'😀'.repeat(121)}})
 fireEvent.click(within(drawer).getByRole('button',{name:/^保\s*存$/}))
 await screen.findByText('请输入 1 至 120 个字符的单位名称')
 expect(api.save).not.toHaveBeenCalled()
 fireEvent.change(within(drawer).getByLabelText('单位名称'),{target:{value:'新的单位'}})
 fireEvent.click(within(drawer).getByRole('button',{name:/^保\s*存$/}))
 await waitFor(()=>expect(api.save).toHaveBeenCalledWith('source-routes',expect.objectContaining({key_id:'key-1',business_unit_name:'新的单位'}),undefined))
 expect(screen.queryByText('凭据授权')).toBeNull()
})
it('opens receipts directly and does not embed other configuration domains',async()=>{
 setup();await screen.findByText('业务单位')
 expect(screen.queryByText('手机分发')).toBeNull();expect(screen.queryByText('企业微信')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'业务单位的更多操作'}))
 const link=await screen.findByRole('link',{name:'收件与回执'})
 expect(link.getAttribute('href')).toContain('view=source-receipts')
 expect(link.getAttribute('href')).toContain('route=route-1')
 expect(screen.queryByRole('dialog')).toBeNull()
})
it.each([['active','disabled'],['disabled','active']])('confirms changing route status from %s',async(initial,next)=>{
 setup(initial)
 await screen.findByText('业务单位')
 fireEvent.click(screen.getByRole('switch',{name:'业务单位启用状态'}))
 expect(api.save).not.toHaveBeenCalled()
 fireEvent.click(await screen.findByRole('button',{name:/^确\s*认$/}))
 await waitFor(()=>expect(api.save).toHaveBeenCalledWith('source-routes',{business_unit_name:'业务单位',remark:'原备注',status:next,revision:2},'route-1'))
})
it('shows retired routes in the status column without an editable switch',async()=>{
 api.list.mockImplementation(async(kind:string)=>kind==='source-credentials'?{items:[{id:'key-1',unit_name:'调用方一',revision:7}],has_more:false}:{items:[{id:'route-1',key_id:'key-1',business_unit_name:'业务单位',status:'disabled',revision:2,retired_at:'2026-12-01T00:00:00Z'}],has_more:false})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><RouteManagement/></QueryClientProvider>)
 expect(await screen.findByText('已退役')).toBeTruthy()
 expect(screen.queryByRole('switch',{name:'业务单位启用状态'})).toBeNull()
 expect(screen.queryByRole('columnheader',{name:'自动运行'})).toBeNull()
})
