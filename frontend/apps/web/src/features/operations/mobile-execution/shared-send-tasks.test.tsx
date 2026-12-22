vi.mock('../receiving-configurations/api',()=>({receivingUnits:vi.fn(async()=>[])}))
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api, sharedSend, type SharedPreview, type SharedCandidate } from './api'
import { ManualCompose } from './manual-compose'
import { MobileTaskDetail } from './task-detail'
import { ManualTaskList } from './manual-task-list'
import { MemoryRouter } from 'react-router-dom'
vi.mock('./api', () => ({ mobileClientLabels:{wecom:'企业微信',wechat:'个人微信'}, api: { targets: vi.fn(), bindings: vi.fn() }, sharedSend: { overview: vi.fn(), manualTasks: vi.fn(), drafts: vi.fn(), taskPreview: vi.fn(), confirm: vi.fn(), task: vi.fn() } }))
afterEach(() => {cleanup();sessionStorage.clear();vi.useRealTimers()})
const response=(p:SharedPreview)=>{
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[],drafts:[],pool:[],readiness:p.plan.items.flatMap(item=>item.readiness??[])})
 return {id:p.id,draft:{client_kind:'wecom' as const,business_unit_id:null,id:'draft',targets:[{id:'target',name:'实际搜索文字'}],intent_id:'intent',target_ids:['target'],message,content_type:'text/plain' as const,between_targets_seconds:30,revision:1,content_digest:'hash'},preview:p}
}
const message = '  第一行\n第二行🙂  '
const scheme={id:null,revision:0,scope_revision:0,source:'builtin' as const,business_unit_id:null,mode:'enabled' as const,expected_revision:0,confirmation_seconds:86400,timezone:'Asia/Shanghai',allowed_windows:[],limits:{total:{interval_seconds:30,window_seconds:3600,max_calls:30,daily_max_calls:150},device:{interval_seconds:30,window_seconds:3600,max_calls:30,daily_max_calls:150},target:{interval_seconds:30,window_seconds:3600,max_calls:30,daily_max_calls:150}},reason:''}
const preview: SharedPreview = { id: 'preview', digest: 'digest', expires_at: '2099-01-01T00:00:00Z', plan: { client_kind:'wecom', business_unit_id:null,scheme_snapshot:scheme,schema: 'shared_mobile_send/3', draft_id: 'draft', draft_revision: 1, intent_id: 'intent', message, content_digest: 'hash', policy_id: null, items: [{ position: 0, target_id: 'target', target:{client_kind:'wecom',id:'target',name:'实际搜索文字',search_text:'实际搜索文字',locator_revision:1},selected: null, candidates: [], blocker: '请选择已绑定手机' }] } }
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(sharedSend.task).mockResolvedValue({authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-03'})
  vi.mocked(api.targets).mockResolvedValue({ items: [{ client_kind:'wecom', id: 'target', search_text: '实际搜索文字', remark: '', enabled: true, archived_at: null, metadata_revision: 1, locator_revision: 1 }] })
  vi.mocked(sharedSend.overview).mockResolvedValue({ id: 'global', tasks: [], drafts: [], readiness: [], pool: [] })
  vi.mocked(sharedSend.taskPreview).mockImplementation(async()=>({id:preview.id,draft:{client_kind:'wecom' as const,business_unit_id:null,id:'draft',targets:[{id:'target',name:'实际搜索文字'}],intent_id:'intent',target_ids:['target'],message,content_type:'text/plain',between_targets_seconds:30,revision:1,content_digest:'hash'},preview}))
})
function previewMessage(){
 const back=screen.queryByRole('button',{name:'返回修改'})
 if(back)fireEvent.click(back)
 fireEvent.click(screen.getByRole('button',{name:/^预\s*览$/}))
}
async function compose(admin = true) {
  const client=new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><ManualCompose admin={admin} /></QueryClientProvider>)
  fireEvent.mouseDown(screen.getByLabelText('任务群类型'))
  fireEvent.click(await screen.findByText('企业微信'))
  fireEvent.mouseDown(screen.getByLabelText('手机目标群'))
  fireEvent.click(await screen.findByText('企业微信 · 实际搜索文字 · target'))
  fireEvent.change(screen.getByLabelText('发送文字'), { target: { value: message } })
  return client
}
it('目标群在多选框中远程搜索并保留已选项，自动跳过停用项所在页面', async () => {
 const target=(id:string,name:string,enabled=true)=>({client_kind:'wecom' as const,id,search_text:name,remark:'',enabled,archived_at:null,metadata_revision:1,locator_revision:1})
 vi.mocked(api.targets).mockImplementation(async (page,search)=>{
  if(search==='家长') return {items:[target('second','家长群')]}
  if(page===1) return {items:[target('disabled','停用群',false)],page:{has_more:true,number:1,size:1}}
  return {items:[target('target','实际搜索文字')],page:{has_more:false,number:2,size:1}}
 })
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><ManualCompose admin /></QueryClientProvider>)
 fireEvent.mouseDown(screen.getByLabelText('任务群类型'))
 fireEvent.click(await screen.findByText('企业微信'))
 fireEvent.mouseDown(screen.getByLabelText('手机目标群'))
 fireEvent.click(await screen.findByText('企业微信 · 实际搜索文字 · target'))
 expect(api.targets).toHaveBeenCalledWith(2,'',undefined,'wecom')
 expect(screen.queryByLabelText('搜索手机目标群')).toBeNull()
 const input=screen.getByLabelText('手机目标群')
 fireEvent.change(input,{target:{value:'家长'}})
 fireEvent.click(await screen.findByText('企业微信 · 家长群 · second'))
 expect(screen.getByText(/1\. 企业微信 · 实际搜索文字/)).toBeTruthy()
 expect(screen.getByText(/2\. 企业微信 · 家长群/)).toBeTruthy()
 expect(api.targets).toHaveBeenCalledWith(1,'家长',undefined,'wecom')
})
it('管理员可点击确认，预览检查问题由提交接口明确反馈', async () => {
  vi.mocked(sharedSend.confirm).mockRejectedValue(new Error('请选择已绑定手机'))
  await compose()
  expect(screen.queryByRole('button',{name:'保存草稿'})).toBeNull();expect(screen.queryByLabelText('发送阶段')).toBeNull()
  previewMessage()
  await screen.findByText('此目标尚未绑定候选手机')
  const button=screen.getByRole('button', { name: '确认发送' }) as HTMLButtonElement
  expect(button.disabled).toBe(false)
  fireEvent.click(button)
  await waitFor(()=>expect(sharedSend.confirm).toHaveBeenCalledOnce())
  const dialog=await screen.findByRole('dialog')
  expect(within(dialog).getAllByText('确认发送失败').length).toBeGreaterThan(0)
  expect(within(dialog).getByText('请选择已绑定手机')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button',{name:'知道了'}))
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button',{name:'确认发送'})).toBeTruthy()
})

it('编辑说明通过标题旁图标查看，预览时保留授权提示', async () => {
 await compose()
 expect(screen.queryByText(/选择一种客户端、业务单位和目标群/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'填写发送内容说明'}))
 expect(await screen.findByText(/选择一种客户端、业务单位和目标群/)).toBeTruthy()
 previewMessage()
 expect(await screen.findByText('核对发送计划与授权范围')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'填写发送内容说明'})).toBeNull()
})

it('手机连接离线不阻止确认，平台继续受理并调度候选',async()=>{
 const pending=structuredClone(preview)
 const phone:SharedCandidate={client_kind:'wecom',execution:{contract:'device_owned/2',client_kind:'wecom',capability:'wecom.group_text'},target_id:'target',target_name:'实际搜索文字',device_name:'测试手机',device_id:'phone',binding_id:'binding',binding_locator_revision:1,target_locator_revision:1,target:{kind:'group',search_query:'实际搜索文字',match_policy:'exact_unique',identity_constraints:[]},credential_generation:1,confirmable:true}
 pending.plan.items[0]={...pending.plan.items[0],selected:phone,candidates:[phone],blocker:null,readiness:[{binding_id:'binding',device_id:'phone',target_id:'target',device_name:'测试手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'waiting_connection',ready:false,plan_selectable:true,confirmable:true,execution_ready:false,automatic:true,blockers:[],execution_conditions:[{code:'waiting_connection',message:'手机当前离线，平台将选择下一授权候选',owner:'system',automatic:true}]}]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(pending))
 vi.mocked(sharedSend.confirm).mockResolvedValue({authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-03'})
 await compose();previewMessage()
 expect(await screen.findByText('连接：尚无观察')).toBeTruthy()
 expect(screen.getByText('确认的授权候选：测试手机（实际搜索文字）；所选为首选，范围内允许自动换机。')).toBeTruthy()
 expect(screen.queryByText(/undefined/)).toBeNull()
 expect(screen.getByText('执行状态：手机当前离线，平台将选择下一授权候选')).toBeTruthy()
 expect(screen.queryByText(/查看范围并启用托管/)).toBeNull()
 const confirm=screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement
 expect(confirm.disabled).toBe(false);fireEvent.click(confirm)
 await waitFor(()=>expect(sharedSend.confirm).toHaveBeenCalledOnce())
},60000)

it('无手机候选仍显示群名和搜索文字，重新预览生成新操作并清除确认',async()=>{
 await compose()
 previewMessage()
 await screen.findByText('此目标尚未绑定候选手机')
 expect(screen.getByRole('cell',{name:'实际搜索文字 · target'})).toBeTruthy()
 expect(screen.queryByRole('cell',{name:'target'})).toBeNull()
 const phone:NonNullable<SharedPreview['plan']['items'][number]['selected']>={client_kind:'wecom',execution:{contract:'device_owned/2',client_kind:'wecom',capability:'wecom.group_text'},target_id:'target',target_name:'实际搜索文字',device_name:'新就绪手机',device_id:'phone',binding_id:'binding',binding_locator_revision:1,target_locator_revision:1,target:{kind:'group' as const,search_query:'实际搜索文字',match_policy:'exact_unique' as const,identity_constraints:[] as []},credential_generation:1}
 const next=structuredClone(preview);next.id='new-preview';next.expires_at='2099-02-01T00:00:00Z'
 next.plan.items[0]={...next.plan.items[0],selected:phone,candidates:[phone],blocker:null,readiness:[{binding_id:'binding',device_id:'phone',target_id:'target',device_name:'新就绪手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'ready_for_task',ready:true,plan_selectable:true,confirmable:true,execution_ready:true,automatic:true,blockers:[],}]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(next))
 previewMessage()
 await screen.findByText(/2099-02-01T00:00:00Z/)
 expect(await screen.findByText('新就绪手机')).toBeTruthy()
 expect(vi.mocked(sharedSend.taskPreview).mock.calls[0][1]).not.toBe(vi.mocked(sharedSend.taskPreview).mock.calls[1][1])
 expect(screen.queryByRole('checkbox')).toBeNull()
},60000)

it('预览响应不明保持原键，成功后的主动预览使用新键',async()=>{
 vi.mocked(sharedSend.taskPreview).mockRejectedValueOnce(new Error('预览响应不明')).mockResolvedValue(response(preview))
 await compose()
 previewMessage()
 await screen.findByText('预览响应不明')
 previewMessage()
 await screen.findByText('此目标尚未绑定候选手机')
 const calls=vi.mocked(sharedSend.taskPreview).mock.calls
 expect(calls[0][1]).toBe(calls[1][1])
 previewMessage()
 await waitFor(()=>expect(sharedSend.taskPreview).toHaveBeenCalledTimes(3))
 expect(calls[2][1]).not.toBe(calls[1][1])
},60000)


it('离线已绑定手机可选且静态范围有效时可确认等待，不发起手机检查',async()=>{
 const pending=structuredClone(preview)
 const phone={client_kind:'wecom' as const,execution:{contract:'device_owned/2' as const,client_kind:'wecom' as const,capability:'wecom.group_text' as const},target_id:'target',target_name:'实际搜索文字',device_name:'离线测试手机',device_id:'phone',binding_id:'binding',binding_locator_revision:1,target_locator_revision:1,target:{kind:'group' as const,search_query:'实际搜索文字',match_policy:'exact_unique' as const,identity_constraints:[] as []},credential_generation:1,confirmable:true}
 pending.plan.items[0]={...pending.plan.items[0],selected:phone,candidates:[phone],blocker:null,readiness:[{binding_id:'binding',device_id:'phone',target_id:'target',device_name:'离线测试手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'waiting_connection',ready:false,plan_selectable:true,confirmable:true,execution_ready:false,automatic:true,blockers:[{code:'waiting_connection',message:'手机离线，连接后自动继续',owner:'system',automatic:true}],}]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(pending))
 await compose()
 previewMessage()
 const select=await screen.findByLabelText('目标群 target 的共享手机')
 fireEvent.mouseDown(select)
 expect(document.querySelector('.ant-select-item-option-disabled')).toBeNull()
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(false)
 expect(sharedSend.confirm).not.toHaveBeenCalled()
},120000)

it('确认时才发现业务依赖变化由服务端明确拒绝，并保留输入',async()=>{
 const pending=structuredClone(preview)
 const phone={client_kind:'wecom' as const,execution:{contract:'device_owned/2' as const,client_kind:'wecom' as const,capability:'wecom.group_text' as const},target_id:'target',target_name:'实际搜索文字',device_name:'离线测试手机',device_id:'phone',binding_id:'binding',binding_locator_revision:1,target_locator_revision:1,target:{kind:'group' as const,search_query:'实际搜索文字',match_policy:'exact_unique' as const,identity_constraints:[] as []},credential_generation:1,confirmable:false}
 pending.plan.items[0]={...pending.plan.items[0],selected:phone,candidates:[phone],blocker:'plan_dependency_changed',readiness:[{binding_id:'binding',device_id:'phone',target_id:'target',device_name:'离线测试手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'waiting_connection',ready:false,plan_selectable:true,confirmable:false,execution_ready:false,automatic:true,blockers:[{code:'waiting_connection',message:'手机离线，连接后自动继续',owner:'system',automatic:true}],}]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(pending))
 vi.mocked(sharedSend.confirm).mockRejectedValue(Object.assign(new Error('执行依据已变化，请重新预览'),{code:'plan_dependency_changed'}))
 await compose()
 previewMessage()
 await screen.findByLabelText('目标群 target 的共享手机')
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}))
 const dialog=await screen.findByRole('dialog')
 expect(within(dialog).getByText('执行依据已变化，请重新预览')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'返回修改'}))
 expect(screen.getByLabelText('发送文字')).toHaveProperty('value',message)
 expect(screen.queryByText('平台已创建，等待手机同步')).toBeNull()
},120000)

it('缺少管理员角色时明确说明权限原因，而不是无说明置灰',async()=>{
 await compose(false)
 previewMessage()
 expect(await screen.findByText('没有系统管理员发送权限')).toBeTruthy()
 expect(screen.getByText('当前账号没有管理员发送权限')).toBeTruthy()
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true)
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 expect(screen.queryByRole('link',{name:'维护候选绑定'})).toBeNull()
},60000)

it('无绑定预览新增候选只提示重新预览，不把当前全部手机加入旧授权',async()=>{
 const client=await compose();previewMessage()
 await screen.findByText('此目标尚未绑定候选手机')
 const current={binding_id:'new-binding',target_id:'target',device_id:'new-phone',device_name:'新增手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'waiting_connection',ready:false,plan_selectable:true,confirmable:true,execution_ready:false,automatic:true,blockers:[]}
 act(()=>{client.setQueryData(['mobile-execution','shared-tasks'],{id:'global',tasks:[],drafts:[],pool:[],readiness:[current]})})
 expect(await screen.findByText('有新增候选，可重新预览；原有效授权范围仍可确认')).toBeTruthy()
 expect(screen.getByRole('button',{name:'确认发送'})).toHaveProperty('disabled',false)
 fireEvent.mouseDown(screen.getByLabelText('目标群 target 的共享手机'))
 expect(screen.queryByText('新增手机')).toBeNull()
 expect(sharedSend.taskPreview).toHaveBeenCalledTimes(1)
 expect(sharedSend.confirm).not.toHaveBeenCalled()
})

it('已有首选时仍显示其他灰色候选的停用原因，移除灰色行不阻断原授权',async()=>{
 const current=structuredClone(preview)
 const selected:SharedCandidate={client_kind:'wecom',execution:{contract:'device_owned/2',client_kind:'wecom',capability:'wecom.group_text'},target_id:'target',target_name:'实际搜索文字',device_name:'已授权手机',device_id:'phone',binding_id:'binding',binding_locator_revision:1,target_locator_revision:1,target:{kind:'group',search_query:'实际搜索文字',match_policy:'exact_unique',identity_constraints:[]},credential_generation:1}
 const active={binding_id:'binding',device_id:'phone',target_id:'target',device_name:'已授权手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:'waiting_connection',ready:false,plan_selectable:true,confirmable:true,execution_ready:false,automatic:true,blockers:[]}
 const disabled={...active,binding_id:'disabled',device_id:'disabled-phone',device_name:'未授权手机',plan_selectable:false,confirmable:false,blockers:[{code:'binding_disabled',message:'候选绑定已停用',owner:'system',automatic:false},{code:'device_disabled',message:'手机已停用',owner:'system',automatic:false}]}
 current.plan.items[0]={...current.plan.items[0],selected,candidates:[selected],blocker:null,readiness:[active,disabled]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(current))
 const client=await compose();previewMessage()
 expect(await screen.findByText('此候选绑定已停用')).toBeTruthy()
 expect(screen.getByText('此手机已停用')).toBeTruthy()
 expect(screen.getByText('此候选绑定已停用；诊断代码：binding_disabled')).toBeTruthy()
 act(()=>{client.setQueryData(['mobile-execution','shared-tasks'],{id:'global',tasks:[],drafts:[],pool:[],readiness:[active]})})
 expect(screen.getByRole('button',{name:'确认发送'})).toHaveProperty('disabled',false)
 expect(screen.queryByText('业务资源已变化，请重新预览后确认')).toBeNull()
 act(()=>{client.setQueryData(['mobile-execution','shared-tasks'],{id:'global',tasks:[],drafts:[],pool:[],readiness:[]})})
 expect(await screen.findByText('业务资源已变化，请重新预览后确认')).toBeTruthy()
 expect(screen.getByRole('button',{name:'确认发送'})).toHaveProperty('disabled',true)
})

it('预览跳转同一绑定页，返回恢复原正文、顺序、间隔和快照，重新预览失败也不丢输入',async()=>{
 await compose();previewMessage()
 await screen.findByText('此目标尚未绑定候选手机')
 const link=screen.getByRole('link',{name:'维护候选绑定'})
 const href=new URL(link.getAttribute('href')!,window.location.origin)
 expect(href.searchParams.get('target_id')).toBe('target')
 expect(href.searchParams.get('view')).toBe('mobile-target-bindings')
 expect(href.searchParams.get('return_to')).toBe(window.location.pathname+window.location.search)
 link.addEventListener('click',event=>event.preventDefault())
 fireEvent.click(link)
 cleanup()
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ManualCompose admin /></QueryClientProvider>)
 expect(await screen.findByText('此目标尚未绑定候选手机')).toBeTruthy()
 expect(screen.getByText(message,{selector:'pre',normalizer:value=>value})).toBeTruthy()
 vi.mocked(sharedSend.taskPreview).mockRejectedValueOnce(new Error('刷新失败'))
 fireEvent.click(screen.getByRole('button',{name:'重新预览'}))
 expect(await screen.findByText('刷新失败')).toBeTruthy()
 expect(screen.getByText(message,{selector:'pre',normalizer:value=>value})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'返回修改'}))
 expect(screen.getByLabelText('发送文字')).toHaveProperty('value',message)
 expect(screen.getByLabelText('逐群间隔秒数')).toHaveProperty('value','30')
})


it('打开详情持续轮询，失败保留快照与输入，关闭停止旧任务查询',async()=>{
 vi.useFakeTimers({toFake:['setInterval','clearInterval']})
 const task={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-03',items:[{id:'item',target_id:'target',position:0,dispatch:{state:'assigned',candidates:[],assignments:[]},attempts:[{id:'attempt',state:'queued',revision:1,current:true,attempt_no:1,plan_digest:'hash',plan:{target:{search_query:'实际搜索文字'},device_id:'phone',device_name:'测试手机'},execution_status:{conditions:[{code:'waiting_connection',message:'等待手机连接，平台将选择下一授权候选',owner:'system'}]}}]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[task],drafts:[],readiness:[],pool:[]})
 vi.mocked(sharedSend.task).mockResolvedValue(task)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 const ui=()=><QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>
 render(ui())
 fireEvent.click(await screen.findByRole('button',{name:/Expand row|展开行/}))
 await screen.findByText(/等待手机连接，平台将选择下一授权候选/,{},{timeout:10_000})
 expect(sharedSend.task).toHaveBeenCalledTimes(1)
 vi.mocked(sharedSend.task).mockRejectedValueOnce(new Error('模拟断网'))
 await act(async()=>{await vi.advanceTimersByTimeAsync(5_000)})
 await waitFor(()=>expect(screen.getByText('进度读取失败，以下为上次获取的快照')).toBeTruthy(),{timeout:10_000})
 expect(screen.getByText(/等待手机连接，平台将选择下一授权候选/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name: '停止后续'}))
 fireEvent.change(screen.getByLabelText('核对依据与操作理由'),{target:{value:'保留待提交理由'}})
 const running=structuredClone(task);running.items![0].attempts[0].state='leased';running.revision=2
 vi.mocked(sharedSend.task).mockResolvedValue(running)
 await act(async()=>{await vi.advanceTimersByTimeAsync(5_000)})
 await waitFor(()=>expect(screen.getByText(/执行包已签发，等待手机结果/)).toBeTruthy(),{timeout:10_000})
 expect((screen.getByLabelText('核对依据与操作理由') as HTMLTextAreaElement).value).toBe('保留待提交理由')
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 fireEvent.click(within(screen.getByLabelText('核对依据与操作理由').closest('[role=dialog]') as HTMLElement).getByRole('button',{name:'Cancel'}))
 cleanup()
 await waitFor(()=>expect(screen.queryByRole('button',{name: '停止后续'})).toBeNull())
 const closedCount=vi.mocked(sharedSend.task).mock.calls.length
 await act(async()=>{await vi.advanceTimersByTimeAsync(5_100)})
 expect(sharedSend.task).toHaveBeenCalledTimes(closedCount)
 client.clear()
},60000)


it('列表同步回执不代表执行包落盘，不改变执行条件',async()=>{
 const task={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-04',items:[{id:'item',target_id:'target-uuid',position:0,dispatch:{state:'assigned',candidates:[],assignments:[]},attempts:[{id:'attempt',state:'queued',revision:1,current:true,attempt_no:1,plan_digest:'hash',plan:{target:{search_query:'冻结群名'},target_name:'冻结群名',device_id:'phone',device_name:'测试手机'},execution_status:{conditions:[{code:'waiting_connection',message:'等待手机连接，平台将选择下一授权候选',owner:'system'}]}}]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[task],drafts:[],readiness:[],pool:[]})
 vi.mocked(sharedSend.task).mockResolvedValue(task)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>)
 fireEvent.click(await screen.findByRole('button',{name:/Expand row|展开行/}))
 expect(await screen.findByText(/已入队，等待执行/,{},{timeout:10_000})).toBeTruthy()
 expect(screen.getByText('冻结群名',{selector:'td'})).toBeTruthy()
 const received=structuredClone(task);received.items![0].attempts[0].inbox_received_at='2026-11-04T00:00:00Z'
 act(()=>{client.setQueryData(['mobile-execution','shared-task','task'],received)})
 expect(await screen.findByText(/任务列表同步回执（平台记录）/,{},{timeout:10_000})).toBeTruthy()
 expect(screen.getByText(/等待手机连接，平台将选择下一授权候选/)).toBeTruthy()
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 client.clear()
},60000)

it('群名变化必须重新预览，手机配置不是受理条件',async()=>{
 const pending=structuredClone(preview)
 const code='plan_dependency_changed'
 const text='目标群名已变化，请重新预览'
 const row={binding_id:'binding',device_id:'phone',target_id:'target',device_name:'测试手机',target_name:'实际搜索文字',search_text:'实际搜索文字',state:code,ready:false,plan_selectable:true,confirmable:false,execution_ready:false,automatic:true,blockers:[{code,message:text,owner:'system',automatic:false}],execution_conditions:[{code:'device_screen_off',message:'手机屏幕已关闭，有有效待办时自动准备亮屏',owner:'device',automatic:true}]}
 pending.plan.items[0]={...pending.plan.items[0],blocker:text,readiness:[row]}
 vi.mocked(sharedSend.taskPreview).mockResolvedValue(response(pending))
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[],drafts:[],readiness:[{...row,search_text:'新群名'}],pool:[]})
 await compose();previewMessage()
 expect(await screen.findByText(`受理检查：${text}`)).toBeTruthy()
 expect(screen.queryByText(`受理条件：${text}`)).toBeNull()
 expect(screen.queryByRole('button',{name:'查看使用范围'})).toBeNull()
 expect(screen.getByText('业务资源已变化，请重新预览后确认')).toBeTruthy()
 expect((screen.getByRole('button',{name:'确认发送'}) as HTMLButtonElement).disabled).toBe(true)
 expect(sharedSend.confirm).not.toHaveBeenCalled()
},60000)

it('展示授权候选和自动换机轨迹，历史尝试结果冲突仍可核对',async()=>{
 const candidates:SharedCandidate[]=['甲','乙'].map((name,index)=>({client_kind:'wecom',execution:{contract:'device_owned/2',client_kind:'wecom',capability:'wecom.group_text'},target_id:'target',target_name:'实际搜索文字',device_id:`phone-${index}`,device_name:`候选${name}`,binding_id:`binding-${index}`,binding_locator_revision:1,target_locator_revision:1,target:{kind:'group',search_query:'实际搜索文字',match_policy:'exact_unique',identity_constraints:[]},credential_generation:1,}))
 const task={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-04',items:[{id:'item',target_id:'target',position:0,dispatch:{state:'needs_review',candidates,assignments:[{id:'assignment',source:'automatic',from_device_name:'候选甲',to_device_name:'候选乙',created_at:'2026-11-04T00:00:00Z'}]},attempts:[{id:'old',state:'unknown',current:false,attempt_no:1,revision:3,plan:{...candidates[0],message,between_targets_seconds:30}},{id:'new',state:'queued',current:true,attempt_no:2,revision:1,plan:{...candidates[1],message,between_targets_seconds:30}}]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[task],drafts:[],readiness:[],pool:[]})
 vi.mocked(sharedSend.task).mockResolvedValue(task)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>)
 expect(await screen.findByText('本目标结果待核对，其他目标继续调度',{},{timeout:10_000})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:/Expand row|展开行/}))
 expect(screen.getByText('授权候选：候选甲（实际搜索文字）、候选乙（实际搜索文字）')).toBeTruthy()
 expect(screen.getByText('实际搜索文字',{selector:'td'})).toBeTruthy()
 expect(screen.getByText('候选甲',{selector:'td'})).toBeTruthy()
 expect(screen.getAllByText('候选乙',{selector:'td'}).length).toBeGreaterThan(0)
 expect(screen.queryByText(/undefined/)).toBeNull()
 expect(screen.getByText(/自动换机：候选甲 → 候选乙/)).toBeTruthy()
 expect(screen.getByText(/已入队，等待执行/)).toBeTruthy()
 expect(screen.getByRole('button',{name: '人工核对'})).toBeTruthy()
 expect(screen.getByRole('link',{name:'复制为手动草稿'}).getAttribute('href')).toContain('copy_task=task')
 expect(screen.queryByLabelText('发送文字')).toBeNull()
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 client.clear()
},60000)


it('页面识别失败显示实际原因，授权候选继续处理且不要求版本适配',async()=>{
 const task={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-05',items:[{id:'item',target_id:'target',position:0,dispatch:{state:'assigned',candidates:[{device_name:'候选乙',target:{search_query:'乙备注群名'}}],assignments:[]},attempts:[{id:'old',state:'failed_before_call',result_reason:'page_unrecognized',current:false,attempt_no:1,revision:3,plan:{target:{search_query:'甲备注群名'},device_name:'候选甲'}},{id:'new',state:'queued',current:true,attempt_no:2,revision:1,plan:{target:{search_query:'乙备注群名'},device_name:'候选乙'}}]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[task],drafts:[],readiness:[],pool:[]})
 vi.mocked(sharedSend.task).mockResolvedValue(task)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>)
 fireEvent.click(await screen.findByRole('button',{name:/Expand row|展开行/}))
 expect(await screen.findByText('手机无法识别当前企业微信页面（原因码：page_unrecognized）',{},{timeout:10_000})).toBeTruthy()
 expect(screen.getByText('已分配可用候选手机')).toBeTruthy()
 expect(screen.getByText(/已入队，等待执行/)).toBeTruthy()
 expect(screen.queryByText(/版本适配|交付处理|排队等待共享手机/)).toBeNull()
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 client.clear()
},60000)

it.each([
 ['device_capacity_wait','等待授权手机空闲'],
 ['fairness_queue_wait','等待更早合法目标先取得同手机'],
])('任务详情展示资源排队 %s，保留历史轮数且不要求重新确认',async(reason,label)=>{
 const task={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-12-10',items:[{id:'item',target_id:'target',position:0,dispatch:{state:'waiting_resources',reason,max_rounds:3,completed_rounds:1,candidates:[],assignments:[]},attempts:[]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 vi.mocked(sharedSend.task).mockResolvedValue(task)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>)
 expect((await screen.findAllByText(new RegExp(label))).length).toBeGreaterThan(0)
 expect(screen.getAllByText('排队不消耗目标共享轮次',{exact:false}).length).toBeGreaterThan(0)
 expect(screen.getByText('第 2/3 轮')).toBeTruthy()
 expect(screen.queryByText(/轮次上限内重试|手机未完成本次执行/)).toBeNull()
 expect(sharedSend.confirm).not.toHaveBeenCalled()
 client.clear()
},60000)

it.each([[3,'dispatch_round_limit_exceeded'],[0,'authorized_candidates_failed']] as const)('下发失败（%i轮，%s）停止自动轮询，手动刷新仍可获取迟到结果',async(rounds,reason)=>{
 vi.useFakeTimers({toFake:['setInterval','clearInterval']})
 const running={authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,scheme_snapshot:scheme,id:'task',intent_id:'intent',revision:1,stopped:false,created_at:'2026-11-08',next_eligible_at:'2026-11-08T00:00:00Z',items:[{id:'item',target_id:'target',position:0,dispatch:{state:'executing',max_rounds:3,completed_rounds:2,candidates:[],assignments:[]},attempts:[{id:'attempt',state:'leased',revision:1,current:true,attempt_no:3,plan:{target:{search_query:'冻结群名'},target_name:'冻结群名',device_name:'测试手机',device_id:'phone',message,between_targets_seconds:30}}]}]} as unknown as Awaited<ReturnType<typeof sharedSend.task>>
 const failed=structuredClone(running)
 failed.items![0].dispatch!.state='dispatch_failed'
 failed.items![0].dispatch!.completed_rounds=rounds
 failed.items![0].dispatch!.reason=reason
 failed.items![0].dispatch!.next_retry_at=null
 // The persisted manual stop flag and leased attempt do not change on exhaustion.
 vi.mocked(sharedSend.overview).mockResolvedValue({id:'global',tasks:[{...running,items:undefined}],drafts:[],readiness:[],pool:[]})
 vi.mocked(sharedSend.task).mockResolvedValueOnce(running).mockResolvedValue(failed)
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={client}><MemoryRouter><MobileTaskDetail admin taskId="task"/></MemoryRouter></QueryClientProvider>)
 const dialog=await screen.findByRole('region',{name:'发送详情'})
 fireEvent.click(await within(dialog).findByRole('button',{name:/Expand row|展开行/}))
 await within(dialog).findByText(/执行包已签发，等待手机结果/,{},{timeout:10_000})
 await act(async()=>{await vi.advanceTimersByTimeAsync(5_000)})
 await waitFor(()=>expect(within(dialog).getByRole('status').textContent).toBe('任务已停止自动下发：下发失败'),{timeout:10_000})
 expect(within(dialog).getByText(/已停止自动下发（本目标下发失败）/)).toBeTruthy()
 expect(within(dialog).getByText(`已完成 ${rounds}/3 轮`)).toBeTruthy()
 if(rounds===0)expect(within(dialog).getByText(/授权候选均已回报最终失败/)).toBeTruthy()
 expect(within(dialog).queryByText(/执行包已签发，等待手机结果|最早安排|其他目标继续独立调度/)).toBeNull()
 expect(within(dialog).queryByRole('button',{name: '停止后续'})).toBeNull()
 expect(within(dialog).queryByRole('button',{name: '重新安排'})).toBeNull()
 const count=vi.mocked(sharedSend.task).mock.calls.length
 await act(async()=>{await vi.advanceTimersByTimeAsync(10_000)})
 expect(sharedSend.task).toHaveBeenCalledTimes(count)
 const completed=structuredClone(failed)
 completed.items![0].dispatch!.state='completed'
 vi.mocked(sharedSend.task).mockResolvedValue(completed)
 fireEvent.click(within(dialog).getByRole('button',{name: /^刷\s*新$/}))
 await waitFor(()=>expect(within(dialog).getByRole('status').textContent).toBe('任务已完成'),{timeout:10_000})
 expect(within(dialog).getByText(/目标已完成，本次尝试不再下发/)).toBeTruthy()
 client.clear()
},60000)

it('列表不打开详情也区分完成、手动停止和三轮耗尽，不采用旧详情缓存',async()=>{
 const base={authorization_kind:'manual' as const,client_kind:'wecom' as const,business_unit_id:null,scheme_snapshot:scheme,intent_id:'intent',revision:1,created_at:'2026-11-08'}
 const tasks:Awaited<ReturnType<typeof sharedSend.task>>[]=[
  {...base,id:'completed-task',stopped:true,status:'completed'},
  {...base,id:'stopped-task',stopped:true,status:'stopped'},
  {...base,id:'failed-task',stopped:false,status:'dispatch_failed'},
  {...base,id:'running-task',stopped:false,status:'dispatching'},
 ]
 vi.mocked(sharedSend.manualTasks).mockResolvedValue({id:'manual-tasks',items:tasks.map(task=>({id:task.id,client_kind:task.client_kind,business_unit_id:null,authorization_kind:'manual',message_summary:'任务正文',status:task.status!,stopped:task.stopped,created_at:task.created_at,target_count:1,completed_count:task.status==='completed'?1:0,historical_risk:false})),has_more:false,next_cursor:null,observed_at:'2026-12-06T00:00:00Z'})
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 client.setQueryData(['mobile-execution','shared-task','completed-task'],{...tasks[0],status:'stopped'})
 render(<QueryClientProvider client={client}><MemoryRouter><ManualTaskList/></MemoryRouter></QueryClientProvider>)
 await screen.findByText('completed-task',{},{timeout:10_000})
 for(const [id,label] of [['completed-task','任务已完成'],['stopped-task','任务已手动停止'],['failed-task','任务已停止自动下发：下发失败'],['running-task','任务正在调度']]) {
  const row=screen.getByText(id).closest('tr')!
  expect(within(row).getByRole('cell',{name:label})).toBeTruthy()
 }
 expect(sharedSend.task).not.toHaveBeenCalled()
 expect(screen.queryByText('查看逐群进度')).toBeNull()
 expect(screen.queryByText('已停止领取')).toBeNull()
 client.clear()
},60000)
