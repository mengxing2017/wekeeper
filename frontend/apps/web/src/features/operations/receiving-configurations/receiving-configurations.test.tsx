import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {ReceivingConfigurations} from './index'
import {receivingUnits,type ReceivingConfiguration,type ReceivingResources} from './api'
const mocks=vi.hoisted(()=>({list:vi.fn(),get:vi.fn(),save:vi.fn(),resources:vi.fn(),target:vi.fn(),targets:vi.fn(),platformDevices:vi.fn()}))
vi.mock('./api',()=>({receivingConfigurations:()=>({...mocks,selectedResources:mocks.resources}),receivingUnits:vi.fn(),mobileCatalog:mocks}))
vi.mock('../../admin/mobile-resources/business-scheme',()=>({BusinessSchemePage:()=>null}))
const config:ReceivingConfiguration={client_kind:'wecom',id:'configuration',business_unit_id:'unit',name:'接收一',enabled:true,target_selection_mode:'all',device_dispatch_mode:'round_robin',revision:1,next_target_id:null,next_device_id:null,target_ids:['target'],device_ids:['phone'],sender_ids:[]}
const emptyResources:ReceivingResources={targets:[],devices:[],senders:[],bindings:[],directory_groups:[]}
beforeEach(()=>{vi.resetAllMocks();mocks.list.mockResolvedValue({items:[config]});mocks.save.mockResolvedValue(config);mocks.resources.mockResolvedValue(emptyResources);mocks.targets.mockResolvedValue({items:[]});mocks.platformDevices.mockResolvedValue({items:[]})})
afterEach(()=>{cleanup();sessionStorage.clear();window.history.replaceState(null,'','/admin')})
function show(admin=true){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><ReceivingConfigurations channel="mobile" scope="unit" admin={admin} platformAdmin={admin}/></QueryClientProvider>)}
function review(){fireEvent.click(screen.getByRole('button',{name:'下一步'}))}
function save(){review();fireEvent.click(screen.getByRole('button',{name:/保\s*存/}))}
it('saves unit resources without workspace, version or exclusive ownership controls',async()=>{
 show();fireEvent.click(screen.getByRole('button',{name:'手机接收配置说明'}));expect(await screen.findByText(/一个业务单位对应一条配置/)).toBeTruthy();expect(screen.getByText(/启用即授权系统自动处理/)).toBeTruthy();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}));fireEvent.change(screen.getByLabelText('名称'),{target:{value:'新名称'}});save()
 await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith('unit','configuration',{expected_revision:1,name:'新名称',enabled:true,target_selection_mode:'all',device_dispatch_mode:null,target_ids:['target'],device_ids:[],sender_ids:[],client_rules:[{client_kind:'wecom',target_ids:['target'],device_ids:['phone'],device_dispatch_mode:'round_robin'}]}));
 expect(screen.queryByText('版本')).toBeNull();expect(screen.queryByText('通道工作空间')).toBeNull()
})
it('unit viewers cannot edit configuration or select resources',async()=>{show(false);await screen.findByText('接收一');expect(screen.queryByRole('button',{name: '新增配置'})).toBeNull();expect(mocks.resources).not.toHaveBeenCalled()})
it('shows the add action before unit selection and opens the drawer for an unconfigured unit', async () => {
 vi.mocked(receivingUnits).mockResolvedValue([{id:'new-unit',name:'未配置单位'}])
 mocks.list.mockResolvedValue({items:[]})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
  <ReceivingConfigurations channel="mobile" admin platformAdmin/>
 </QueryClientProvider>)
 const add = screen.getByRole('button', {name:'新增配置'})
 expect(add).toHaveProperty('disabled', false)
 fireEvent.click(add)
 const action = await screen.findByRole('button', {name:'为此单位新增'})
 await waitFor(() => expect(action).toHaveProperty('disabled', false))
 fireEvent.click(action)
 expect(await screen.findByLabelText('名称')).toHaveProperty('value', '未配置单位 · 手机接收')
})
it('keeps add visible and offers editing when a unit already has a configuration', async () => {
 show()
 expect(await screen.findByRole('button', {name:/编\s*辑/})).toBeTruthy()
 fireEvent.click(screen.getByRole('button', {name:'新增配置'}))
 fireEvent.click(await screen.findByRole('button', {name:'编辑现有配置'}))
 expect(await screen.findByLabelText('名称')).toHaveProperty('value', '接收一')
})
it('keeps targets selected across catalog pages and saves one cross-client order', async () => {
 const wechatGroup = { id: 'wechat-01', name: '个人群', client_kind: 'wechat' as const, enabled: true, archived_at: null }
 const secondGroup = { ...wechatGroup, id: 'wechat-02', name: '第二页群' }
 mocks.resources.mockResolvedValue({ ...emptyResources, targets: [wechatGroup, secondGroup] })
 mocks.targets.mockImplementation(async (page, _search, _device, kind) => kind === 'wechat'
  ? { items: [page === 1 ? { ...wechatGroup, search_text: wechatGroup.name } : { ...secondGroup, search_text: secondGroup.name }], page: { has_more: page === 1 } }
  : { items: [] })
 show()
 fireEvent.click(await screen.findByRole('button', { name: /编\s*辑/ }))
 fireEvent.click(screen.getByRole('switch', { name: '启用个人微信' }))
 const section = screen.getByRole('region', { name: '个人微信' })
 fireEvent.click(await within(section).findByRole('checkbox', { name: /个人群/ }))
 fireEvent.click(within(section).getByRole('button', { name: '下一页个人微信接收群' }))
 fireEvent.click(await within(section).findByRole('checkbox', { name: /第二页群/ }))
 const targetPicker = within(section).getByRole('region', { name: '个人微信接收群' })
 fireEvent.click(within(targetPicker).getByRole('checkbox', { name: '仅看已选' }))
 expect(within(section).getByRole('checkbox', { name: /个人群/ })).toHaveProperty('checked', true)
 fireEvent.mouseDown(screen.getByLabelText('群接收方式'))
 fireEvent.click(await screen.findByText('轮询一个群', { selector: '.ant-select-item-option-content' }))
 fireEvent.click(screen.getByText('跨客户端轮询顺序'))
 const position = await screen.findByRole('spinbutton', { name: '第二页群的目标位次' })
 fireEvent.change(position, { target: { value: '1' } })
 fireEvent.keyDown(position, { key: 'Enter', keyCode: 13 })
 review()
 fireEvent.click(screen.getByRole('switch', { name: '授权自动发送新消息' }))
 fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }))
 await waitFor(() => expect(mocks.save).toHaveBeenCalledWith('unit', 'configuration', expect.objectContaining({
  target_selection_mode: 'round_robin', target_ids: ['wechat-02', 'target', 'wechat-01'],
 })))
})
it('shows official resources without mobile-only dispatch or candidate controls',async()=>{
 mocks.list.mockResolvedValue({items:[{...config,device_ids:[],device_dispatch_mode:null,sender_ids:['sender-1']}]})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ReceivingConfigurations channel="wecom" scope="unit" admin platformAdmin/></QueryClientProvider>)
 await screen.findByText('接收一')
 expect(screen.getByRole('columnheader',{name:'发送账号数量'})).toBeTruthy()
 expect(screen.queryByRole('columnheader',{name:'手机下发方式'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/编\s*辑/}))
 expect(screen.getByLabelText('发送账号')).toBeTruthy()
 expect(screen.queryByLabelText('候选手机（按选择顺序）')).toBeNull()
 expect(screen.getByText('自动发送授权摘要')).toBeTruthy()
})
it('locates an exact linked configuration even when it is not on the current list page',async()=>{
 window.history.replaceState(null,'','/admin?view=mobile-receiving-configurations&unit=unit&configuration=configuration')
 mocks.list.mockResolvedValue({items:[]})
 mocks.get.mockResolvedValue(config)
 show()
 expect(await screen.findByText('定位的接收配置：接收一')).toBeTruthy()
 expect(mocks.get).toHaveBeenCalledWith('unit','configuration')
 expect(screen.getByRole('button',{name:'编辑此配置'})).toBeTruthy()
})
it('saves all-phone mode and the explicitly reordered phone sequence',async()=>{
 mocks.list.mockResolvedValue({items:[{...config,device_ids:['phone-a','phone-b']}]})
 mocks.resources.mockResolvedValue({...emptyResources,devices:[{id:'phone-a',name:'手机 A',enabled:true},{id:'phone-b',name:'手机 B',enabled:true}]})
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.mouseDown(screen.getByLabelText('企业微信手机下发方式'))
 fireEvent.click(await screen.findByText('全部手机分别执行'))
 fireEvent.click(screen.getByRole('button',{name:'候选手机 2'}))
 const phonePicker=screen.getByRole('region',{name:'企业微信候选手机'})
 fireEvent.click(within(phonePicker).getByRole('checkbox',{name:'仅看已选'}))
 fireEvent.click(within(phonePicker).getAllByRole('button',{name:/上\s*移/})[1])
 save()
 await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith('unit','configuration',expect.objectContaining({client_rules:[expect.objectContaining({device_dispatch_mode:'all',device_ids:['phone-b','phone-a']})]})))
})

it('关闭个人微信自动发送仍可按UUID定位同一个全局绑定页，并在返回时恢复输入',async()=>{
 window.history.replaceState(null,'','/admin?view=mobile-receiving-configurations&unit=unit')
 mocks.list.mockResolvedValue({items:[{...config,client_kind:'wechat',enabled:false,target_ids:['12345678-a','12345678-b']}]})
 mocks.resources.mockResolvedValue({...emptyResources,targets:['12345678-a','12345678-b'].map(id=>({id,name:'同名群',client_kind:'wechat',enabled:true,archived_at:null})),devices:[{id:'phone',name:'手机',enabled:true}]})
 const mounted=show()
 fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'保留我的配置输入'}})
 const picker=screen.getByRole('region',{name:'个人微信接收群'})
 fireEvent.click(within(picker).getByRole('checkbox',{name:'仅看已选'}))
 const link=await screen.findByRole('link',{name:'维护候选绑定：个人微信 · 同名群 · 12345678-a'})
 const href=new URL(link.getAttribute('href')!,window.location.origin)
 expect(href.searchParams.get('view')).toBe('mobile-target-bindings')
 expect(href.searchParams.get('target_id')).toBe('12345678-a')
 expect(href.searchParams.get('return_to')).toBe('/admin?view=mobile-receiving-configurations&unit=unit')
 expect(screen.getByRole('link',{name:'维护候选绑定：个人微信 · 同名群 · 12345678-b'})).toBeTruthy()
 link.addEventListener('click',event=>event.preventDefault())
 fireEvent.click(link)
 expect(mocks.save).not.toHaveBeenCalled()
 expect(mocks.target).not.toHaveBeenCalled()
 mounted.unmount();show()
 expect(await screen.findByLabelText('名称')).toHaveProperty('value','保留我的配置输入')
 review()
 expect(screen.getByRole('switch',{name:'授权自动发送新消息'}).getAttribute('aria-checked')).toBe('false')
})

it('快捷创建重复群须明确确认；响应不明重试使用相同UUID及确认token',async()=>{
 mocks.target.mockRejectedValueOnce(new Error('响应不明')).mockResolvedValueOnce({id:'duplicate',confirmation_required:true,duplicate_confirmation:'token'}).mockRejectedValueOnce(new Error('确认响应不明')).mockResolvedValueOnce({id:'new-target',name:'同名群',client_kind:'wecom'})
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.click(screen.getByRole('button',{name:'新增企业微信接收群'}))
 fireEvent.change(screen.getByLabelText('新增群名称'),{target:{value:'同名群'}})
 await waitFor(()=>expect(screen.getByRole('button',{name:/^添\s*加$/})).toHaveProperty('disabled',false))
 fireEvent.click(screen.getByRole('button',{name:/^添\s*加$/}))
 await screen.findByText('响应不明')
 fireEvent.click(screen.getByRole('button',{name:/^添\s*加$/}))
 await waitFor(()=>expect(mocks.target).toHaveBeenCalledTimes(2))
 const duplicate=(await screen.findByText('发现同类型同名群，仍新增独立目标？')).closest<HTMLElement>('[role="dialog"]')!
 expect(duplicate).toBeTruthy()
 expect(mocks.target).toHaveBeenCalledTimes(2)
 fireEvent.click(within(duplicate).getByRole('button',{name:'确认新增独立目标'}))
 await within(duplicate).findByText('确认响应不明')
 fireEvent.click(within(duplicate).getByRole('button',{name:'确认新增独立目标'}))
 await waitFor(()=>expect(mocks.target).toHaveBeenCalledTimes(4))
 const calls=mocks.target.mock.calls
 expect(new Set(calls.map(call=>call[1])).size).toBe(1)
 expect(calls[0][2]).toEqual({client_kind:'wecom',name:'同名群',directory_group_id:null})
 expect(calls[2][2]).toEqual({...calls[0][2],duplicate_confirmation:'token'})
 expect(calls[3][2]).toEqual(calls[2][2])
 expect(mocks.save).not.toHaveBeenCalled()
})

it('修改快捷创建输入开启新identity，不按同名群复用UUID',async()=>{
 mocks.target.mockRejectedValue(new Error('响应不明'))
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.click(screen.getByRole('button',{name:'新增企业微信接收群'}))
 fireEvent.change(screen.getByLabelText('新增群名称'),{target:{value:'群一'}})
 await waitFor(()=>expect(screen.getByRole('button',{name:/^添\s*加$/})).toHaveProperty('disabled',false))
 fireEvent.click(screen.getByRole('button',{name:/^添\s*加$/}));await screen.findByText('响应不明')
 fireEvent.change(screen.getByLabelText('新增群名称'),{target:{value:'群二'}})
 fireEvent.click(screen.getByRole('button',{name:/^添\s*加$/}));await screen.findByText('响应不明')
 expect(mocks.target.mock.calls[0][1]).not.toBe(mocks.target.mock.calls[1][1])
})

it('查询未成功不能显示为空绑定，也不能隐藏保存配置的事实',async()=>{
 mocks.resources.mockRejectedValue(new Error('资源查询失败'))
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 expect((await screen.findAllByText('资源尚未成功同步，暂不能判断绑定关系')).length).toBeGreaterThan(0)
 expect(screen.queryByText(/尚未绑定候选手机/)).toBeNull()
 save()
 expect(await screen.findByText('配置已保存')).toBeTruthy()
 expect((await screen.findAllByText('资源尚未成功同步，暂不能判断绑定关系')).length).toBeGreaterThan(0)
})
