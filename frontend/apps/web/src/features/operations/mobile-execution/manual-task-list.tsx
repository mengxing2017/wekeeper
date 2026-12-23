import { PaginationActions } from '../../../shared/pagination-controls'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Popover, Select, Space, Table, Tabs, Tag } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { useSearchParams } from 'react-router-dom'
import { useEffect, useRef } from 'react'
import { sharedSend, mobileClientLabels, type ManualTaskQuery, type ManualTaskRow, type SharedDraft, type SharedTaskStatus, type MobileClient } from './api'
import { receivingUnits } from '../receiving-configurations/api'
import { TableIdentifier, TableText } from '../../../shared/table-text'
import { formatDate } from '../../../shared/format-date'
import { taskError } from './task-model'
import { taskProgressLabel } from './shared-preview-model'

export function ManualTaskList() {
  const [params,setParams]=useSearchParams()
  const drafts=params.get('manual_tab')==='drafts'
  const query:ManualTaskQuery={
    cursor:params.get('manual_cursor')??undefined,
    client_kind:(params.get('manual_client')??undefined) as MobileClient|undefined,
    status:drafts?undefined:(params.get('manual_status')??undefined) as SharedTaskStatus|undefined,
    business_unit_id:params.get('manual_unit')==='none'?undefined:params.get('manual_unit')??undefined,
    without_unit:params.get('manual_unit')==='none'?true:undefined,
    search:params.get('manual_search')??undefined,
    from:params.get('manual_from')??undefined,
    until:params.get('manual_until')??undefined,
  }
  const tasks=useQuery({queryKey:['mobile-execution','manual-tasks',query],queryFn:()=>sharedSend.manualTasks(query),enabled:!drafts,refetchInterval:20_000})
  const saved=useQuery({queryKey:['mobile-execution','manual-drafts',query],queryFn:()=>sharedSend.drafts(query),enabled:drafts})
  const units=useQuery({queryKey:['receiving-units'],queryFn:receivingUnits})
  const active=drafts?saved:tasks
  const locationKey=params.toString()
  const restored=useRef('')
  useEffect(()=>{
    const remember=()=>{try{sessionStorage.setItem(`manual-task-scroll:${locationKey}`,String(window.scrollY))}catch{return}}
    window.addEventListener('pagehide',remember)
    return ()=>{remember();window.removeEventListener('pagehide',remember)}
  },[locationKey])
  useEffect(()=>{
    if(!active.data||restored.current===locationKey)return
    restored.current=locationKey
    try{const position=Number(sessionStorage.getItem(`manual-task-scroll:${locationKey}`));if(Number.isFinite(position)&&position>0)window.scrollTo(0,position)}catch{return}
  },[locationKey,active.data])
  const history: string[]=(()=>{try{const value:unknown=JSON.parse(params.get('manual_history')??'[]');return Array.isArray(value)&&value.every(item=>typeof item==='string')?value:[]}catch{return []}})()
  function filter(name:string,value?:string) {
    setParams(previous=>{const next=new URLSearchParams(previous);if(value)next.set(name,value);else next.delete(name);next.delete('manual_cursor');next.delete('manual_history');return next})
  }
  function timeFilter(name:string,value:string) {
    setParams(previous=>{const next=new URLSearchParams(previous);if(value){next.set(name,new Date(value).toISOString());next.set(`${name}_local`,value)}else{next.delete(name);next.delete(`${name}_local`)}next.delete('manual_cursor');next.delete('manual_history');return next})
  }
  function paginate(forward:boolean) {
    setParams(previous=>{
      const next=new URLSearchParams(previous)
      const stack=[...history]
      const cursor=forward?active.data?.next_cursor:stack.pop()
      if(forward)stack.push(query.cursor??'')
      if(cursor)next.set('manual_cursor',cursor);else next.delete('manual_cursor')
      next.set('manual_history',JSON.stringify(stack))
      return next
    })
  }
  const returnTo=`&return_to=${encodeURIComponent(`/admin?${params}`)}`
  const statuses:SharedTaskStatus[]=['dispatching','completed','stopped','dispatch_failed','confirmation_expired','needs_review']
  return <Card className="efficient-page" title={<Space size={4}>发送任务与草稿<Popover trigger="click" content={<div style={{maxWidth:320}}>人工创建并逐任务确认的手机群消息。来源消息请到「自动任务下发记录」查看，不在此办理确认。</div>}><Button type="text" aria-label="手动发送说明" icon={<InfoCircleOutlined />} /></Popover></Space>} extra={<Button type="primary" href={`/admin?view=mobile-manual-compose${returnTo}`}>新建发送</Button>}>
    <Space orientation="vertical" style={{width:'100%'}}>
      <Tabs activeKey={drafts?'drafts':'tasks'} onChange={value=>filter('manual_tab',value)} items={[{key:'tasks',label:'发送任务'},{key:'drafts',label:'草稿'}]}/>
      <div className="filter-grid">
        <label>客户端<Select aria-label="手动任务客户端" allowClear placeholder="全部客户端" value={query.client_kind} onChange={value=>filter('manual_client',value)} options={Object.entries(mobileClientLabels).map(([value,label])=>({value,label}))}/></label>
        {!drafts&&<label>任务状态<Select aria-label="手动任务状态" allowClear placeholder="全部状态" value={query.status} onChange={value=>filter('manual_status',value)} options={statuses.map(value=>({value,label:value==='stopped'?'已停止':taskProgressLabel({status:value,stopped:false})}))}/></label>}
        <label>业务单位<Select aria-label="手动任务业务单位" allowClear placeholder="全部业务单位" value={params.get('manual_unit')??undefined} onChange={value=>filter('manual_unit',value)} options={[{value:'none',label:'无业务单位'},...(units.data??[]).map(unit=>({value:unit.id,label:unit.name}))]}/></label>
        <label>搜索<Input.Search key={query.search??''} aria-label="搜索手动任务" defaultValue={query.search} placeholder="正文摘要 / 任务 ID" maxLength={200} onSearch={value=>filter('manual_search',value)}/></label>
      </div>
      <div className="page-actions manual-filter-actions"><details className="evidence-disclosure manual-time-filter" open={params.has('manual_from')||params.has('manual_until')||undefined}><summary>高级筛选 · 创建时间</summary><div className="filter-grid manual-time-fields">
        <label>创建起点<Input type="datetime-local" aria-label="手动任务创建起点" value={params.get('manual_from_local')??''} onChange={event=>timeFilter('manual_from',event.target.value)}/></label>
        <label>创建终点<Input type="datetime-local" aria-label="手动任务创建终点" value={params.get('manual_until_local')??''} onChange={event=>timeFilter('manual_until',event.target.value)}/></label>
      </div></details><Button onClick={()=>setParams({view:'mobile-manual-tasks'})}>清空筛选</Button></div>
      {(active.error||units.error)&&<Alert type="warning" title="列表同步失败，不能据此判断没有任务；已显示的数据可能过期" description={taskError(active.error??units.error)} action={<Button onClick={()=>{void active.refetch();void units.refetch()}}>重试</Button>}/>}
      {drafts?<Table<SharedDraft> rowKey="id" tableLayout="fixed" scroll={{x:760}} loading={saved.isFetching} dataSource={saved.data?.items??[]} pagination={false} columns={[
        {title:'正文摘要 / 草稿',render:(_,draft)=><><TableText value={draft.message}/><TableIdentifier value={draft.id}/></>},
        {title:'客户端',render:(_,draft)=>mobileClientLabels[draft.client_kind]},
        {title:'目标群',render:(_,draft)=>`${draft.target_ids.length} 个群 · 尚未确认`},
        {title:'操作',render:(_,draft)=><Button href={`/admin?view=mobile-manual-compose&draft=${encodeURIComponent(draft.id)}${returnTo}`}>继续编辑</Button>},
      ]}/>:<Table<ManualTaskRow> rowKey="id" tableLayout="fixed" scroll={{x:1100}} loading={tasks.isFetching} dataSource={tasks.data?.items??[]} pagination={false} columns={[
        {title:'正文摘要 / 任务',width:240,render:(_,task)=><><TableText value={task.message_summary}/><TableIdentifier value={task.id}/></>},
        {title:'客户端',width:110,render:(_,task)=>mobileClientLabels[task.client_kind]},
        {title:'业务单位',width:150,render:(_,task)=>units.data?.find(unit=>unit.id===task.business_unit_id)?.name??task.business_unit_id??'无业务单位'},
        {title:'群投递进度',width:150,render:(_,task)=>`已完成 ${task.completed_count} / 共 ${task.target_count} 群`},
        {title:'状态',width:230,render:(_,task)=><><TableText value={taskProgressLabel(task)??'状态待同步'}/>{task.historical_risk&&<Tag color="warning">历史尝试有未知风险</Tag>}</>},
        {title:'创建时间',width:180,dataIndex:'created_at',render:value=>formatDate(value)},
        {title:'操作',width:90,render:(_,task)=><Button href={`/admin?view=mobile-task-detail&task=${encodeURIComponent(task.id)}${returnTo}`}>查看</Button>},
      ]}/>}
      {query.cursor && !history.length && <div>分页历史不可用，<Button type="link" onClick={()=>paginate(false)}>重新查询</Button></div>}
      <PaginationActions subject={drafts?'草稿':'手动任务'} busy={active.isFetching} canPrevious={!!history.length} canNext={!active.error && !!active.data?.has_more && !!active.data?.next_cursor} onPrevious={()=>paginate(false)} onNext={()=>paginate(true)}/>
    </Space>
  </Card>
}
