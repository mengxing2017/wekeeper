import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Modal, Select, Space } from 'antd'
import { sharedSend, executionEvidenceLabels, mobileClientLabels, type SharedTask, type SharedAttempt } from './api'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { taskError, attemptFailureReason, candidateGroupName } from './task-model'
import { dispatchLabel, taskNeedsPolling, taskProgressLabel, attemptDispatchLabel } from './shared-preview-model'
import { AttemptObservation, observationTime } from './attempt-observation'
import { receivingUnits } from '../receiving-configurations/api'
import { useSearchParams } from 'react-router-dom'
import { TaskDispatchDiagnostics } from './dispatch-records'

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
  return <Card role="region" aria-label="发送详情" title={detail ? automatic?'自动任务详情':'手动发送详情' : '发送详情'} extra={<Button href={returnHref}>返回原列表</Button>}>
    <Space orientation="vertical" style={{width:'100%'}}>
      {detail && <>
        <p>{mobileClientLabels[detail.client_kind]} · 任务 {detail.id} · 创建时间 {detail.created_at}</p>
        <Alert type="info" title={automatic?'来源配置授权自动执行，无需逐条人工确认':'管理员逐任务预览并确认'} description={<>
          <div>{automatic?'授权人':'确认人'}：{detail.confirmed_by??'未提供'}{automatic&&<>；真实服务执行身份：{detail.authorization?.executed_by??'未提供'}</>}</div>
          {detail.authorization?.configuration_id&&<div>接收配置：{detail.authorization.configuration_id}</div>}
        </>}/>
        <pre className="message-preview">{detail.authorization?.message??detail.items?.[0]?.attempts[0]?.plan.message}</pre>
        {automatic ? <Button href={`/admin?view=mobile-dispatch-records&task_id=${encodeURIComponent(detail.id)}&source_kind=source_route`}>执行诊断</Button> : <Button onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);if(next.get('diagnostic')==='open'){next.delete('diagnostic');next.delete('intake');next.delete('tab');next.delete('cursor')}else next.set('diagnostic','open');return next},{preventScrollReset:true})}>{params.get('diagnostic')==='open'?'收起下发诊断':'查看下发诊断'}</Button>}
        {!automatic&&params.get('diagnostic')==='open'&&<TaskDispatchDiagnostics key={detail.id} taskId={detail.id}/>}
        {detail.authorization?.receipt_id&&<Button href={`/admin?view=source-automation-tasks&receipt=${encodeURIComponent(detail.authorization.receipt_id)}`}>查看来源消息</Button>}
        {detail.authorization?.configuration_id&&detail.business_unit_id&&<Button href={`/admin?view=mobile-receiving-configurations&unit=${encodeURIComponent(detail.business_unit_id)}&configuration=${encodeURIComponent(detail.authorization.configuration_id)}`}>查看接收配置</Button>}
        {automatic&&<p>此处展示当前任务的责任与尝试，不代表来源消息所有群均已完成。全部手机模式下各指定手机独立负责，请在来源消息中核对逐手机结果。配置变更只影响后续新消息。</p>}
        {!!detail.items?.length&&admin&&<Button href={`/admin?view=mobile-manual-compose&copy_task=${encodeURIComponent(detail.id)}`}>复制为手动草稿</Button>}
      </>}
      <Button onClick={()=>void detailQuery.refetch()} loading={detailQuery.isFetching}>刷新</Button>
      {detailQuery.isPending && <p>正在读取逐群进度…</p>}
      {!!detailQuery.dataUpdatedAt && <p>最近获取时间：{new Date(detailQuery.dataUpdatedAt).toLocaleString()}</p>}
      {detailQuery.error && <Alert type="warning" title={detail?'进度读取失败，以下为上次获取的快照':'任务详情读取失败'} description={taskError(detailQuery.error)}/>}
      {detail && <p role="status">{taskProgressLabel(detail)}</p>}
      {detail && <p>业务单位：{units.data?.find(u=>u.id===detail.business_unit_id)?.name??detail.business_unit_id??'无业务单位'}；方案：{detail.scheme_snapshot?.source==='unit'?'单位专属':'默认'}。授权有效至：{detail.confirmed_until ?? '待核对'}；目标独立调度，候选范围内自动换机{taskNeedsPolling(detail)&&<>；最早安排：{detail.next_eligible_at??'待核对'}</>}。已到期的任务需要复制为新草稿并重新确认。</p>}
      {!!detail?.items?.length && <p>复制将创建新的手动草稿，需重新预览并确认。</p>}
      {detail && admin && taskNeedsPolling(detail) && <Button danger onClick={()=>setAction({kind:'stop'})}>停止后续</Button>}
      {detail && admin && taskNeedsPolling(detail) && <p>停止后续可控交付；手机已持久保存的执行包仍可能完成并补报结果。</p>}
      {!!detail?.items?.some(i=>i.dispatch.state==='dispatch_failed') && <Alert type="error" title={`任务下发失败：${detail.items.filter(i=>i.dispatch.state==='dispatch_failed').length} 个目标已停止自动下发`} description={taskNeedsPolling(detail)?"其他目标继续独立调度。部分历史尝试结果可能未知，仍可接收迟到结果。":"任务已停止自动下发，不再自动重试。历史尝试仍可补报结果，也可人工核对。"}/>}
      {detail?.items?.map(i => <div key={i.id}><p>目标群：{i.attempts.find(a=>a.current)?.plan.target_name || (i.attempts.length ? candidateGroupName(i.attempts[0].plan) : '目标群已移除')}</p>{i.dispatch&&<div><p>目标调度：{dispatchLabel(i.dispatch.state)}</p>{i.dispatch.max_rounds&&<p>{['completed','stopped','confirmation_expired','dispatch_failed'].includes(i.dispatch.state)||i.dispatch.completed_rounds===i.dispatch.max_rounds?`已完成 ${i.dispatch.completed_rounds}/${i.dispatch.max_rounds} 轮`:`第 ${i.dispatch.completed_rounds+1}/${i.dispatch.max_rounds} 轮`}</p>}{i.dispatch.state==='dispatch_failed'&&i.dispatch.reason&&<p>下发原因：{attemptFailureReason(i.dispatch.reason)}</p>}<p>授权候选：{i.dispatch.candidates.map(c=>`${c.device_name}（${candidateGroupName(c)}）`).join('、')}</p>{i.dispatch.assignments.map(r=><p key={r.id}>{r.source==='automatic'?'自动换机':'人工改派'}：{r.from_device_name??'原手机'} → {r.to_device_name??'候选手机'}（{new Date(r.created_at).toLocaleString()}）</p>)}</div>}{i.attempts?.map(a => <p key={a.id}>{candidateGroupName(a.plan)} / {a.plan.device_name || a.plan.device_id} / {attemptDispatchLabel(a,i.dispatch.state,detail.stopped) ?? stateLabels[a.state]}{a.invalidation_reason&&<span>；{attemptFailureReason(a.invalidation_reason)}</span>}{['failed_before_call','unknown'].includes(a.state)&&<span>；本次尝试：{attemptFailureReason(a.result_reason)}</span>}{a.evidence&&<small>；证据：{executionEvidenceLabels[a.evidence.evidence_type]??a.evidence.evidence_type}（平台记录：{new Date(a.evidence.observed_at).toLocaleString()}；设备本地时间：{a.evidence.device_occurred_at?new Date(a.evidence.device_occurred_at).toLocaleString()+'，未校时':'未提供'}）</small>}<AttemptObservation attempt={a}/>{a.execution_status?.conditions.map(c=><span key={c.code}>；{c.message}（{c.owner==='system'?'系统自动处理':c.owner==='device'?'手机端处理':'管理员处理'}）{c.waiting_since&&<small> 等待起点：{new Date(c.waiting_since).toLocaleString()}</small>}{c.reason_changed_at&&<small> 最近原因变化：{new Date(c.reason_changed_at).toLocaleString()}</small>}{c.retry_at && <small> 最早重新判断：{observationTime(c.retry_at)}</small>}</span>)}{admin && a.state==='unknown' && <Button onClick={()=>setAction({kind:'review',attempt:a})}>人工核对</Button>}{admin && i.dispatch.candidates.length>1 && a.current && !['dispatch_failed','completed','stopped','confirmation_expired'].includes(i.dispatch.state) && ['failed_before_call','verified_not_sent','invalidated'].includes(a.state) && <Button onClick={()=>setAction({kind:'reassign',attempt:a})}>重新安排</Button>}</p>)}</div>)}
    </Space>
    <Modal title={action?.kind==='stop'?'停止后续下发':action?.kind==='review'?'人工核对原发送结果':'重新安排原目标群'} open={!!action} confirmLoading={mutate.isPending} onCancel={()=>setAction(undefined)} okButtonProps={{disabled:!reason.trim() || (action?.kind==='reassign'&&!device)}} onOk={()=>mutate.mutate()}>
      <p>此操作保留原计划和全部尝试记录。停止不会撤回已发出的调用许可；确定未发送时可在授权候选内改派，无需等待旧设备恢复；新设备实际调用仍检查自身状态与授权。</p>
      {action?.kind==='review' && <Select value={decision} onChange={setDecision} style={{width:'100%'}} options={[{value:'still_unknown',label:'仍然无法确定，保留原尝试风险'},{value:'verified_not_sent',label:'已有充分依据确认未发送'},{value:'manually_confirmed_sent',label:'人工核对确认已发送'}]} />}
      {action?.kind==='reassign' && <Select aria-label="重新安排共享手机" value={device} onChange={setDevice} style={{width:'100%'}} options={(detail?.items?.find(item=>item.attempts.some(attempt=>attempt.id===action.attempt?.id))?.dispatch.candidates??[]).map(b=>({value:b.device_id,label:b.device_name||b.device_id}))} />}
      <Input.TextArea aria-label="核对依据与操作理由" value={reason} onChange={e=>setReason(e.target.value)} maxLength={2000} placeholder="记录实际核对依据，不能仅因等待超时判断未发送" />
      {mutate.error && <Alert type="error" title={taskError(mutate.error)} />}
    </Modal>
  </Card>
}
