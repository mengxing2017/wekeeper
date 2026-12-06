import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {ReceivingConfigurations} from './index'
import type {ReceivingConfiguration,ReceivingResources} from './api'
const mocks=vi.hoisted(()=>({list:vi.fn(),get:vi.fn(),save:vi.fn(),resources:vi.fn(),target:vi.fn()}))
vi.mock('./api',()=>({receivingConfigurations:()=>mocks,receivingUnits:vi.fn()}))
vi.mock('../../admin/mobile-resources/business-scheme',()=>({BusinessSchemePage:()=>null}))
const config:ReceivingConfiguration={client_kind:'wecom',id:'configuration',business_unit_id:'unit',name:'接收一',enabled:true,target_selection_mode:'all',device_dispatch_mode:'round_robin',revision:1,next_target_id:null,next_device_id:null,target_ids:['target'],device_ids:['phone'],sender_ids:[]}
const emptyResources:ReceivingResources={targets:[],devices:[],senders:[],bindings:[],directory_groups:[]}
beforeEach(()=>{vi.resetAllMocks();mocks.list.mockResolvedValue({items:[config]});mocks.save.mockResolvedValue(config);mocks.resources.mockResolvedValue(emptyResources)})
afterEach(()=>{cleanup();sessionStorage.clear();window.history.replaceState(null,'','/admin')})
function show(admin=true){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><ReceivingConfigurations channel="mobile" scope="unit" admin={admin} platformAdmin={admin}/></QueryClientProvider>)}
it('saves unit resources without workspace, version or exclusive ownership controls',async()=>{
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}));fireEvent.change(screen.getByLabelText('名称'),{target:{value:'新名称'}});fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
 await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith('unit','configuration',{client_kind:'wecom',name:'新名称',enabled:true,target_selection_mode:'all',device_dispatch_mode:'round_robin',target_ids:['target'],device_ids:['phone'],sender_ids:[]}));
 expect(screen.queryByText('版本')).toBeNull();expect(screen.queryByText('通道工作空间')).toBeNull()
})
it('unit viewers cannot edit configuration or select resources',async()=>{show(false);await screen.findByText('接收一');expect(screen.queryByRole('button',{name: /^新\s*增$/})).toBeNull();expect(mocks.resources).not.toHaveBeenCalled()})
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
 fireEvent.mouseDown(screen.getByLabelText('手机下发方式'))
 fireEvent.click(await screen.findByText('全部手机分别执行'))
 fireEvent.click(screen.getByRole('button',{name:'手机顺序第2项上移'}))
 fireEvent.click(screen.getByRole('button',{name:/保\s*存/}))
 await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith('unit','configuration',expect.objectContaining({device_dispatch_mode:'all',device_ids:['phone-b','phone-a']})))
})

it('关闭个人微信自动发送仍可按UUID定位同一个全局绑定页，并在返回时恢复输入',async()=>{
 window.history.replaceState(null,'','/admin?view=mobile-receiving-configurations&unit=unit')
 mocks.list.mockResolvedValue({items:[{...config,client_kind:'wechat',enabled:false,target_ids:['12345678-a','12345678-b']}]})
 mocks.resources.mockResolvedValue({...emptyResources,targets:['12345678-a','12345678-b'].map(id=>({id,name:'同名群',client_kind:'wechat',enabled:true,archived_at:null})),devices:[{id:'phone',name:'手机',enabled:true}]})
 const mounted=show()
 fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'保留我的配置输入'}})
 fireEvent.click(screen.getByText('候选绑定维护与资源关联检查'))
 const link=screen.getByRole('link',{name:'维护候选绑定：个人微信 · 同名群 · 12345678-a'})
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
 expect(screen.getByRole('switch',{name:'授权自动发送新消息'}).getAttribute('aria-checked')).toBe('false')
})

it('快捷创建重复群须明确确认；响应不明重试使用相同UUID及确认token',async()=>{
 mocks.target.mockRejectedValueOnce(new Error('响应不明')).mockResolvedValueOnce({id:'duplicate',confirmation_required:true,duplicate_confirmation:'token'}).mockRejectedValueOnce(new Error('确认响应不明')).mockResolvedValueOnce({id:'new-target',name:'同名群',client_kind:'wecom'})
 show();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}))
 fireEvent.click(screen.getByText('新增接收群'))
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
 fireEvent.click(screen.getByText('新增接收群'))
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
 fireEvent.click(screen.getByRole('button',{name:/保\s*存/}))
 expect(await screen.findByText('配置已保存')).toBeTruthy()
 expect((await screen.findAllByText('资源尚未成功同步，暂不能判断绑定关系')).length).toBeGreaterThan(0)
})
