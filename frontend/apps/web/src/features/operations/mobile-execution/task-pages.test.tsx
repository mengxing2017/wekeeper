import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {MemoryRouter} from 'react-router-dom'
import {ManualTaskList} from './manual-task-list'
import {MobileTaskDetail} from './task-detail'
import {MobileExecutionTasks} from './tasks'
import {sharedSend,dispatchRecords,type ManualTaskRow} from './api'

vi.mock('./api',()=>({mobileClientLabels:{wecom:'企业微信',wechat:'个人微信'},executionEvidenceLabels:{},sharedSend:{manualTasks:vi.fn(),drafts:vi.fn(),task:vi.fn(),overview:vi.fn()},dispatchRecords:{list:vi.fn()}}))
vi.mock('../receiving-configurations/api',()=>({receivingUnits:vi.fn(async()=>[])}))
const row:ManualTaskRow={id:'manual-1',authorization_kind:'manual',client_kind:'wecom',business_unit_id:null,message_summary:'人工例会通知',created_at:'2026-12-05T00:00:00Z',status:'completed',stopped:false,target_count:2,completed_count:2,historical_risk:true}
const page={id:'manual-tasks',items:[row],has_more:true,next_cursor:'next-page',observed_at:'2026-12-06T00:00:00Z'}
function mount(content:React.ReactNode,entry='/admin?view=mobile-manual-tasks') {
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
 const result=render(<MemoryRouter initialEntries={[entry]}><QueryClientProvider client={client}>{content}</QueryClientProvider></MemoryRouter>)
 return {...result,client}
}
beforeEach(()=>{vi.resetAllMocks();vi.mocked(sharedSend.manualTasks).mockResolvedValue(page);vi.mocked(sharedSend.drafts).mockResolvedValue({...page,items:[],has_more:false,next_cursor:null})})
afterEach(()=>{cleanup();sessionStorage.clear();vi.restoreAllMocks()})

it('opens a manual list without mounting the editor or the combined overview',async()=>{
 const {client}=mount(<ManualTaskList/>)
 await screen.findByText('人工例会通知')
 expect(screen.queryByLabelText('发送文字')).toBeNull()
 expect(screen.queryByRole('button',{name:'确认发送'})).toBeNull()
 expect(sharedSend.overview).not.toHaveBeenCalled()
 expect(screen.getByText('已完成 2 / 共 2 群')).toBeTruthy()
 expect(screen.getByText('历史尝试有未知风险')).toBeTruthy()
 const help=screen.getByRole('button',{name:'手动发送说明'})
 expect(screen.queryByText(/人工创建并逐任务确认的手机群消息/)).toBeNull()
 fireEvent.click(help)
 expect(await screen.findByText(/人工创建并逐任务确认的手机群消息/)).toBeTruthy()
 const detail=new URL(screen.getByRole('link',{name:/^查\s*看$/}).getAttribute('href')!,'http://localhost')
 expect(detail.searchParams.get('view')).toBe('mobile-task-detail')
 expect(detail.searchParams.get('return_to')).toBe('/admin?view=mobile-manual-tasks')
 client.clear()
})

it('groups actions and keeps each attempt identity behind the target progress disclosure',async()=>{
 vi.mocked(sharedSend.task).mockResolvedValue({id:'manual-evidence',authorization_kind:'manual',client_kind:'wecom',created_at:'2026-12-06',status:'needs_review',stopped:false,authorization:{message:'冻结正文\n保留换行'},items:[{id:'target-item',target_id:'target',dispatch:{state:'needs_review',candidates:[],assignments:[]},attempts:[{id:'old-attempt',attempt_no:1,state:'unknown',current:false,plan:{target:{search_query:'业务群'},target_name:'业务群',device_id:'old-phone',device_name:'原手机'}},{id:'current-attempt',attempt_no:2,state:'queued',current:true,plan:{target:{search_query:'业务群'},target_name:'业务群',device_id:'new-phone',device_name:'后继手机'}}]}]} as never)
 const {client}=mount(<MobileTaskDetail admin taskId="manual-evidence"/>,'/admin?view=mobile-task-detail&return_to=%2Fadmin%3Fview%3Dmobile-manual-tasks')
 const refresh=await screen.findByRole('button',{name:/^刷\s*新$/})
 await screen.findByText('后继手机')
 expect(refresh.parentElement?.contains(screen.getByRole('button',{name:'查看下发诊断'}))).toBe(true)
 expect(refresh.parentElement?.contains(screen.getByRole('link',{name:'复制为手动草稿'}))).toBe(true)
 expect(screen.queryByText('old-attempt')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/Expand row|展开行/}))
 expect(screen.getByText('原手机')).toBeTruthy()
 expect(screen.getByRole('button',{name:'人工核对'})).toBeTruthy()
 const evidence=screen.getAllByText('尝试证据与时序')[0].closest('details')!
 expect(evidence.open).toBe(false)
 fireEvent.click(screen.getAllByText('尝试证据与时序')[0])
 expect(evidence.open).toBe(true)
 expect(evidence.textContent).toContain('old-attempt')
 expect(evidence.textContent).not.toContain('current-attempt')
 expect(screen.getByText('冻结正文 保留换行',{exact:false})).toBeTruthy()
 client.clear()
})

it('passes URL filters and each cursor to the server instead of filtering recent tasks',async()=>{
 const {client}=mount(<ManualTaskList/>,'/admin?view=mobile-manual-tasks&manual_status=completed&manual_client=wecom&manual_search=人工&manual_unit=none')
 await screen.findByText('人工例会通知')
 expect(sharedSend.manualTasks).toHaveBeenCalledWith(expect.objectContaining({status:'completed',client_kind:'wecom',search:'人工',without_unit:true}))
 fireEvent.click(screen.getByRole('button',{name:'下一页手动任务'}))
 await waitFor(()=>expect(sharedSend.manualTasks).toHaveBeenCalledWith(expect.objectContaining({cursor:'next-page'})))
 fireEvent.click(screen.getByRole('button',{name:'上一页手动任务'}))
 await waitFor(()=>expect(screen.getByRole('button',{name:'上一页手动任务'})).toHaveProperty('disabled',true))
 fireEvent.click(screen.getByRole('tab',{name:'草稿'}))
 await waitFor(()=>expect(sharedSend.drafts).toHaveBeenCalledWith(expect.objectContaining({status:undefined,cursor:undefined})))
 client.clear()
})

it('opens automatic task facts without a manual confirmation and keeps the true service identity',async()=>{
 vi.mocked(sharedSend.task).mockResolvedValue({id:'automatic-1',authorization_kind:'source_route',confirmed_by:'authorizer',client_kind:'wecom',business_unit_id:'unit',scheme_snapshot:{} as never,intent_id:'intent',revision:1,created_at:'2026-12-05',stopped:false,status:'completed',items:[],authorization:{message:'自动来源正文\n保留换行',executed_by:'message-orchestration',configuration_id:'configuration',receipt_id:'receipt',message_id:'message'}})
 const {client}=mount(<MobileTaskDetail admin taskId="automatic-1"/>)
 await screen.findByText('自动任务详情')
 expect(screen.getByText(/真实服务执行身份：message-orchestration/)).toBeTruthy()
 expect(screen.queryByLabelText('发送文字')).toBeNull()
 expect(screen.queryByRole('button',{name:'确认发送'})).toBeNull()
 expect(screen.getByRole('link',{name:'执行诊断'}).getAttribute('href')).toContain('source_kind=source_route')
 expect(screen.getByRole('link',{name:'查看接收配置'}).getAttribute('href')).toContain('configuration=configuration')
 client.clear()
})

it('does not open an empty editor when a linked draft no longer exists',async()=>{
 const {client}=mount(<MobileExecutionTasks admin mode="compose"/>,'/admin?view=mobile-manual-compose&draft=missing')
 await screen.findByText('编辑内容读取失败')
 expect(sharedSend.drafts).toHaveBeenCalledWith({draft_id:'missing'})
 expect(screen.queryByLabelText('发送文字')).toBeNull()
 client.clear()
})
it('restores the list scroll position after its filtered page has loaded',async()=>{
 sessionStorage.setItem('manual-task-scroll:view=mobile-manual-tasks','240')
 const scroll=vi.spyOn(window,'scrollTo').mockImplementation(()=>undefined)
 const {client}=mount(<ManualTaskList/>)
 await screen.findByText('人工例会通知')
 await waitFor(()=>expect(scroll).toHaveBeenCalledWith(0,240))
 client.clear()
})

it('opens manual task diagnostics on demand inside the task detail without querying automatic records',async()=>{
 const taskId='10000000-0000-0000-0000-000000000001'
 vi.mocked(sharedSend.task).mockResolvedValue({id:taskId,authorization_kind:'manual',confirmed_by:'admin',client_kind:'wecom',business_unit_id:null,scheme_snapshot:{} as never,intent_id:'intent',revision:1,created_at:'2026-12-06',stopped:false,status:'completed',items:[]})
 vi.mocked(dispatchRecords.list).mockResolvedValue({items:[],has_more:false,next_cursor:null,version:'v1',observed_at:'2026-12-06T00:00:00Z'})
 const {client}=mount(<MobileTaskDetail admin taskId={taskId}/>,`/admin?view=mobile-task-detail&task=${taskId}`)
 await screen.findByText('手动发送详情')
 expect(dispatchRecords.list).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'查看下发诊断'}))
 await screen.findByText('当前任务暂无下发责任记录')
 expect(dispatchRecords.list).toHaveBeenCalledWith({source_kind:'manual',task_id:taskId,cursor:undefined})
 expect(screen.queryByRole('link',{name:'执行诊断'})).toBeNull()
 client.clear()
})
