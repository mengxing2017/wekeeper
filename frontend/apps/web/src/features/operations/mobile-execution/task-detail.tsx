import { ReloadOutlined } from '@ant-design/icons'
import { ClientPaginatedTable } from '../../../shared/client-paginated-table'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Input, Modal, Select, Tag } from 'antd'
import { sharedSend, executionEvidenceLabels, mobileClientLabels, type SharedTask, type SharedAttempt } from './api'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { taskError, attemptFailureReason, candidateGroupName } from './task-model'
import { dispatchLabel, taskNeedsPolling, taskProgressLabel, attemptDispatchLabel } from './shared-preview-model'
import { AttemptObservation, observationTime } from './attempt-observation'
import { receivingUnits } from '../receiving-configurations/api'
import { useSearchParams } from 'react-router-dom'
import { TaskDispatchDiagnostics } from './dispatch-records'
import { TableIdentifier } from '../../../shared/table-text'
import { formatDate } from '../../../shared/format-date'
import { MessageContent } from '../../../shared/message-content'

const stateLabels:Record<string,string>={queued:'已入队，等待执行',leased:'执行包已签发，等待手机结果',observed_sent:'手机观察到新的已发消息，未证明对方送达',unknown:'结果不确定，保留风险并按授权候选调度',failed_before_call:'本次尝试未发出实际调用',invalidated:'执行依据已失效',cancelled:'未执行部分已取消',verified_not_sent:'人工核对确认未发送',manually_confirmed_sent:'人工核对确认已发送'}
export function MobileTaskDetail({admin,taskId,backHref}: {admin:boolean;taskId:string;backHref?:string}) {
  const [params,setParams]=useSearchParams()
  const cache=useQueryClient()
  const requestKeys=useRef(new Map<string,string>())
  function keyFor(kind:string,input:unknown){const identity=JSON.stringify([kind,input]);let key=requestKeys.current.get(identity);if(!key){key=createIdempotencyKey();requestKeys.current.set(identity,key)}return key}
  const [action,setAction]=useState<{kind:'stop'|'review'|'reassign';attempt?:SharedAttempt}>()
  const [reason,setReason]=useState('')
  const [decision,setDecision]=useState<'still_unknown'|'verified_not_sent'|'manually_confirmed_sent'>('still_unknown')
  const [device,setDevice]=useState<string>()
  const units=useQuery({queryKey:['receiving-units'],queryFn:receivingUnits})
  const detailQuery=useQuery({queryKey:['mobile-execution','shared-task',taskId],queryFn:()=>sharedSend.task(taskId),enabled:!!taskId,refetchInterval:query=>taskNeedsPolling(query.state.data)?5_000:false,refetchOnWindowFocus:'always'})
  const detail=detailQuery.data
  const refresh=()=>cache.invalidateQueries({queryKey:['mobile-execution']})
  function setDetail(value:SharedTask){cache.setQueryData(['mobile-execution','shared-task',taskId],value)}
  const mutate=useMutation({mutationFn:async()=>{
    if(action!.kind==='stop')return sharedSend.stop(detail!.id,detail!.revision,reason,keyFor('stop',[detail!.id,detail!.revision,reason]))
    const a=action!.attempt!
    if(action!.kind==='review'){await sharedSend.review(a.id,a.revision,decision,reason,keyFor('review',[a.id,a.revision,decision,reason]));return sharedSend.task(detail!.id)}
    return sharedSend.reassign(a.id,a.revision,device!,reason,keyFor('reassign',[a.id,a.revision,device,reason]))
  },onSuccess:t=>{setDetail(t);setAction(undefined);setReason('');setDevice(undefined);void refresh()}})
  const automatic=detail?.authorization_kind==='source_route'
  const returnHref=backHref??`/admin?view=${automatic?'mobile-dispatch-records':'mobile-manual-tasks'}`
  return <section className="efficient-page" role="region" aria-label="发送详情">
    <div className="page-stack">
      <div className="page-actions">
        <Button href={returnHref}>返回原列表</Button>
        {detail && <>
          {automatic ? <Button href={`/admin?view=mobile-dispatch-records&task_id=${encodeURIComponent(detail.id)}&source_kind=source_route`}>执行诊断</Button> : <Button onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);if(next.get('diagnostic')==='open'){next.delete('diagnostic');next.delete('intake');next.delete('tab');next.delete('cursor')}else next.set('diagnostic','open');return next},{preventScrollReset:true})}>{params.get('diagnostic')==='open'?'收起下发诊断':'查看下发诊断'}</Button>}
          {!!detail.items?.length&&admin&&<Button href={`/admin?view=mobile-manual-compose&copy_task=${encodeURIComponent(detail.id)}`}>复制为手动草稿</Button>}
          {admin && taskNeedsPolling(detail) && <Button danger onClick={()=>setAction({kind:'stop'})}>停止后续</Button>}
        </>}
        <Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" onClick={()=>void detailQuery.refetch()} loading={detailQuery.isFetching} />
        {!!detailQuery.dataUpdatedAt && <small>最近获取时间：{new Date(detailQuery.dataUpdatedAt).toLocaleString()}</small>}
      </div>
      {detailQuery.isPending && <p role="status">正在读取逐群进度…</p>}
      {detailQuery.error && <Alert type="warning" title={detail?'进度读取失败，以下为上次获取的快照':'任务详情读取失败'} description={taskError(detailQuery.error)}/>}
      {detail && <>
        <Alert type={detail.items?.some(item=>item.dispatch.state==='dispatch_failed')?'error':'info'} title={<span role="status">{taskProgressLabel(detail)}</span>} description={detail.items?.some(item=>item.dispatch.state==='dispatch_failed')?`任务下发失败：${detail.items.filter(item=>item.dispatch.state==='dispatch_failed').length} 个目标已停止自动下发。${taskNeedsPolling(detail)?'其他目标继续独立调度。部分历史尝试结果可能未知，仍可接收迟到结果。':'任务已停止自动下发，不再自动重试。历史尝试仍可补报结果，也可人工核对。'}`:undefined}/>
        <div className="detail-grid">
          <Card title="消息正文" extra={<Tag>{mobileClientLabels[detail.client_kind]}</Tag>}><MessageContent value={detail.authorization?.message??detail.items?.[0]?.attempts[0]?.plan.message}/></Card>
          <Card title={automatic?'自动任务详情':'手动发送详情'}><div className="page-stack">
            <strong>{automatic?'来源配置授权自动执行，无需逐条人工确认':'管理员逐任务预览并确认'}</strong>
            <Descriptions column={1} size="small" items={[
              {key:'person',label:automatic?'授权人':'确认人',children:<TableIdentifier value={detail.confirmed_by}/>},
              {key:'unit',label:'业务单位',children:units.data?.find(unit=>unit.id===detail.business_unit_id)?.name??detail.business_unit_id??'无业务单位'},
              {key:'scheme',label:'方案',children:detail.scheme_snapshot?.source==='unit'?'单位专属':'默认'},
              {key:'expires',label:'授权有效至',children:detail.confirmed_until?formatDate(detail.confirmed_until):'待核对'},
            ]}/>
            {automatic&&<div>真实服务执行身份：{detail.authorization?.executed_by??'未提供'}</div>}
            <details className="evidence-disclosure"><summary>任务与授权证据</summary><Descriptions column={1} size="small" items={[
              {key:'id',label:'任务标识',children:<TableIdentifier value={detail.id}/>},
              {key:'created',label:'创建时间',children:formatDate(detail.created_at)},
              {key:'config',label:'接收配置',children:<TableIdentifier value={detail.authorization?.configuration_id}/>},
              ...(taskNeedsPolling(detail)?[{key:'next',label:'最早安排',children:detail.next_eligible_at?formatDate(detail.next_eligible_at):'待核对'}]:[]),
            ]}/><p>目标独立调度，候选范围内自动换机。已到期的任务需要复制为新草稿并重新确认。</p></details>
            <div className="page-actions">
              {detail.authorization?.receipt_id&&<Button href={`/admin?view=source-automation-tasks&receipt=${encodeURIComponent(detail.authorization.receipt_id)}`}>查看来源消息</Button>}
              {detail.authorization?.configuration_id&&detail.business_unit_id&&<Button href={`/admin?view=mobile-receiving-configurations&unit=${encodeURIComponent(detail.business_unit_id)}&configuration=${encodeURIComponent(detail.authorization.configuration_id)}`}>查看接收配置</Button>}
            </div>
          </div></Card>
        </div>
        {!automatic&&params.get('diagnostic')==='open'&&<TaskDispatchDiagnostics key={detail.id} taskId={detail.id}/>}
        {automatic&&<p>此处展示当前任务的责任与尝试，不代表来源消息所有群均已完成。全部手机模式下各指定手机独立负责，请在来源消息中核对逐手机结果。配置变更只影响后续新消息。</p>}
        <Card title="目标进度"><ClientPaginatedTable key={detail.id} subject="目标进度" rowKey="id" tableLayout="fixed" scroll={{x:800}} dataSource={detail.items??[]} pagination={{pageSize:20,hideOnSinglePage:true}} columns={[
          {title:'目标群',width:180,render:(_,item)=>item.attempts.find(attempt=>attempt.current)?.plan.target_name || (item.attempts.length?candidateGroupName(item.attempts[0].plan):'目标群已移除')},
          {title:'目标调度',width:170,render:(_,item)=>dispatchLabel(item.dispatch.state,item.dispatch.reason)},
          {title:'轮次',width:120,render:(_,item)=>item.dispatch.max_rounds?(['completed','stopped','confirmation_expired','dispatch_failed'].includes(item.dispatch.state)||item.dispatch.completed_rounds===item.dispatch.max_rounds?`已完成 ${item.dispatch.completed_rounds}/${item.dispatch.max_rounds} 轮`:`第 ${item.dispatch.completed_rounds+1}/${item.dispatch.max_rounds} 轮`):'—'},
          {title:'最近设备',width:150,render:(_,item)=>{const attempt=item.attempts.find(attempt=>attempt.current)??item.attempts.reduce<SharedAttempt|undefined>((latest,candidate)=>!latest||candidate.attempt_no>latest.attempt_no?candidate:latest,undefined);return attempt?.plan.device_name??attempt?.plan.device_id??'尚未安排'}},
          {title:'下发原因',render:(_,item)=>['dispatch_failed','waiting_resources'].includes(item.dispatch.state)&&item.dispatch.reason?attemptFailureReason(item.dispatch.reason):'—'},
          {title:'设备队列',render:(_,item)=>item.dispatch.state==='waiting_resources'&&<Button href={`/admin?view=mobile-device-queue&item_id=${encodeURIComponent(item.id)}`}>查看等待</Button>},
        ]} expandable={{expandedRowRender:item=><div className="page-stack">
          <details className="evidence-disclosure"><summary>授权候选与换机记录</summary><p>授权候选：{item.dispatch.candidates.map(candidate=>`${candidate.device_name}（${candidateGroupName(candidate)}）`).join('、')}</p>{item.dispatch.assignments.map(assignment=><p key={assignment.id}>{assignment.source==='automatic'?'自动换机':'人工改派'}：{assignment.from_device_name??'原手机'} → {assignment.to_device_name??'候选手机'}（{formatDate(assignment.created_at)}）</p>)}</details>
          <ClientPaginatedTable key={item.id} subject="执行尝试" rowKey="id" dataSource={item.attempts} pagination={{pageSize:10,hideOnSinglePage:true}} columns={[
            {title:'手机 / 目标群',render:(_,attempt)=><>{attempt.plan.device_name||attempt.plan.device_id}<div>{candidateGroupName(attempt.plan)}</div></>},
            {title:'本次尝试',render:(_,attempt)=><>{attemptDispatchLabel(attempt,item.dispatch.state,detail.stopped)??stateLabels[attempt.state]}{attempt.invalidation_reason&&<div>{attemptFailureReason(attempt.invalidation_reason)}</div>}{['failed_before_call','unknown'].includes(attempt.state)&&<div>{attemptFailureReason(attempt.result_reason)}</div>}</>},
            {title:'证据与操作',render:(_,attempt)=><div className="page-stack"><details className="evidence-disclosure"><summary>尝试证据与时序</summary>
              {attempt.evidence&&<p>证据：{executionEvidenceLabels[attempt.evidence.evidence_type]??attempt.evidence.evidence_type}（平台记录：{formatDate(attempt.evidence.observed_at)}；设备本地时间：{attempt.evidence.device_occurred_at?formatDate(attempt.evidence.device_occurred_at)+'，未校时':'未提供'}）</p>}
              <AttemptObservation attempt={attempt}/>
              {attempt.execution_status?.conditions.map(condition=><p key={condition.code}>{condition.message}（{condition.owner==='system'?'系统自动处理':condition.owner==='device'?'手机端处理':'管理员处理'}）{condition.waiting_since&&<> 等待起点：{observationTime(condition.waiting_since)}</>}{condition.reason_changed_at&&<> 最近原因变化：{observationTime(condition.reason_changed_at)}</>}{condition.retry_at&&<> 最早重新判断：{observationTime(condition.retry_at)}</>}</p>)}
            </details><div className="page-actions">{admin&&attempt.state==='unknown'&&<Button onClick={()=>setAction({kind:'review',attempt})}>人工核对</Button>}{admin&&item.dispatch.candidates.length>1&&attempt.current&&!['dispatch_failed','completed','stopped','confirmation_expired'].includes(item.dispatch.state)&&['failed_before_call','verified_not_sent','invalidated'].includes(attempt.state)&&<Button onClick={()=>setAction({kind:'reassign',attempt})}>重新安排</Button>}</div></div>},
          ]}/>
        </div>}}/></Card>
        {!!detail.items?.length&&<small>复制将创建新的手动草稿，需重新预览并确认。</small>}
        {admin&&taskNeedsPolling(detail)&&<small>停止后续可控交付；手机已持久保存的执行包仍可能完成并补报结果。</small>}
      </>}
    </div>
    <Modal title={action?.kind==='stop'?'停止后续下发':action?.kind==='review'?'人工核对原发送结果':'重新安排原目标群'} open={!!action} confirmLoading={mutate.isPending} onCancel={()=>setAction(undefined)} okButtonProps={{disabled:!reason.trim() || (action?.kind==='reassign'&&!device)}} onOk={()=>mutate.mutate()}>
      <p>此操作保留原计划和全部尝试记录。停止不会撤回已发出的调用许可；确定未发送时可在授权候选内改派，无需等待旧设备恢复；新设备实际调用仍检查自身状态与授权。</p>
      {action?.kind==='review' && <Select value={decision} onChange={setDecision} style={{width:'100%'}} options={[{value:'still_unknown',label:'仍然无法确定，保留原尝试风险'},{value:'verified_not_sent',label:'已有充分依据确认未发送'},{value:'manually_confirmed_sent',label:'人工核对确认已发送'}]} />}
      {action?.kind==='reassign' && <Select aria-label="重新安排共享手机" value={device} onChange={setDevice} style={{width:'100%'}} options={(detail?.items?.find(item=>item.attempts.some(attempt=>attempt.id===action.attempt?.id))?.dispatch.candidates??[]).map(b=>({value:b.device_id,label:b.device_name||b.device_id}))} />}
      <Input.TextArea aria-label="核对依据与操作理由" value={reason} onChange={e=>setReason(e.target.value)} maxLength={2000} placeholder="记录实际核对依据，不能仅因等待超时判断未发送" />
      {mutate.error && <Alert type="error" title={taskError(mutate.error)} />}
    </Modal>
  </section>
}
