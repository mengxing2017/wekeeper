import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Input, InputNumber, Modal, Popover, Select, Space, Steps, Table } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { api, sharedSend, type SharedDraft, type SharedPreview, type SharedTask, type MobileClient, mobileClientLabels } from './api'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { TableText } from '../../../shared/table-text'
import { taskError, candidateGroupName } from './task-model'
import { previewSelections, previewResourcesChanged, previewHasNewCandidates, currentReadiness, readinessReason } from './shared-preview-model'
import { SharedReadinessView } from './shared-readiness-view'
import { receivingUnits } from '../receiving-configurations/api'
import { candidateMaintenanceHref, useMaintenanceReturn } from '../../../shared/maintenance-return'
import { shortResourceId } from '../../../shared/short-resource-id'
import { MessageContent } from '../../../shared/message-content'

type RetainedCompose = { businessUnit: string; clientKind?: MobileClient; gap: number; message: string; targets: string[]; targetNames: Record<string,string>; draft?: SharedDraft; preview?: SharedPreview; editing: boolean; requestKeys: [string,string][] }

export function ManualCompose({admin, initialDraft, copyFrom, onComplete, backHref='/admin?view=mobile-manual-tasks'}: {admin:boolean;initialDraft?:SharedDraft;copyFrom?:SharedTask;onComplete?:(task:SharedTask)=>void;backHref?:string}) {
  const copyPlan=copyFrom?.items?.[0]?.attempts[0]?.plan
  const cache = useQueryClient()
  const { restored, preserve } = useMaintenanceReturn<RetainedCompose>('manual-compose')
  const [errorModal, errorContext] = Modal.useModal()
  const requestKeys=useRef(new Map<string,string>(restored?.requestKeys))
  function keyFor(kind:string,input:unknown){const identity=JSON.stringify([kind,input]);let key=requestKeys.current.get(identity);if(!key){key=createIdempotencyKey();requestKeys.current.set(identity,key)}return key}
  const [businessUnit,setBusinessUnit]=useState(restored?.businessUnit??initialDraft?.business_unit_id??copyFrom?.business_unit_id??'')
  const units=useQuery({queryKey:['receiving-units'],queryFn:receivingUnits})
  const [editing,setEditing]=useState(restored?.editing??true)
  const [clientKind,setClientKind]=useState<MobileClient|undefined>(restored?.clientKind??initialDraft?.client_kind??copyFrom?.client_kind)
  const [targetSearch,setTargetSearch]=useState('')
  const [targetKeyword,setTargetKeyword]=useState('')
  const [targetNames,setTargetNames]=useState<Record<string,string>>(() => restored?.targetNames??Object.fromEntries(initialDraft?.targets.map(target=>[target.id,target.name])??copyFrom?.items?.map(item=>[item.target_id,item.attempts[0]?.plan.target_name??'目标群'])??[]))
  const [gap,setGap]=useState(restored?.gap??initialDraft?.between_targets_seconds??copyPlan?.between_targets_seconds??30)
  const [message, setMessage] = useState(restored?.message??initialDraft?.message??copyFrom?.authorization?.message??copyPlan?.message??'')
  const [targets, setTargets] = useState<string[]>(restored?.targets??initialDraft?.target_ids??copyFrom?.items?.slice().sort((first,second)=>first.position-second.position).map(item=>item.target_id)??[])
  const [draft, setDraft] = useState<SharedDraft|undefined>(restored?.draft??initialDraft)
  const [preview, setPreview] = useState<SharedPreview|undefined>(restored?.preview)
  const overview = useQuery({ queryKey: ['mobile-execution', 'shared-tasks'], queryFn: () => sharedSend.overview(), refetchInterval: 20_000 })
  const searchCurrent=targetKeyword===targetSearch.trim()
  useEffect(()=>{if(searchCurrent)return;const timer=setTimeout(()=>setTargetKeyword(targetSearch.trim()),250);return()=>clearTimeout(timer)},[searchCurrent,targetSearch])
  const options = useInfiniteQuery({ queryKey: ['mobile-execution', 'shared-targets',targetKeyword,clientKind], queryFn: ({pageParam}) => api.targets(pageParam,targetKeyword,undefined,clientKind),initialPageParam:1,getNextPageParam:(last,_pages,page)=>last.page?.has_more?page+1:undefined,enabled:!!clientKind&&searchCurrent })
  const targetItems=searchCurrent?[...new Map(options.data?.pages.flatMap(page=>page.items).map(target=>[target.id,target])).values()]:[]
  const visibleTargets=targetItems.filter(target=>target.enabled&&!target.archived_at)
  const canLoadMore=!!clientKind&&searchCurrent&&options.hasNextPage&&!options.isFetching&&!options.isError
  const needsMore=canLoadMore&&visibleTargets.length<6
  useEffect(()=>{if(needsMore)void options.fetchNextPage({cancelRefetch:false})},[needsMore,options.fetchNextPage])
  const targetIds=[...new Set([...targetItems.map(target=>target.id),...targets])]
  const targetOptions=visibleTargets.map(target=>({value:target.id,label:`${mobileClientLabels[target.client_kind]} · ${target.search_text} · ${shortResourceId(target.id,targetIds)}`}))
  const targetLabel=(id:string)=>targetOptions.find(option=>option.value===id)?.label??`${clientKind?mobileClientLabels[clientKind]:'群类型待核对'} · ${targetNames[id]??draft?.targets.find(target=>target.id===id)?.name??'目标信息待核对'} · ${shortResourceId(id,targets)}`
  const refresh = () => cache.invalidateQueries({ queryKey: ['mobile-execution'] })
  async function generatePreview(selections:Array<{target_id:string;device_id:string}>) {
    const input={client_kind:clientKind!,business_unit_id:businessUnit||null,draft_id:draft?.id,expected_revision:draft?.revision,target_ids:targets,message,between_targets_seconds:gap,selections}
    const result=await sharedSend.taskPreview(input,keyFor('preview',input))
    setDraft(result.draft)
    setTargetNames(n=>({...n,...Object.fromEntries(result.draft.targets.map(t=>[t.id,t.name]))}))
    requestKeys.current.delete(JSON.stringify(['preview',input]))
    return result.preview
  }
  const inspect = useMutation({ mutationFn: () => generatePreview([]), onSuccess:p=>{setPreview(p);setEditing(false);void refresh()} })
  const confirm = useMutation({ mutationFn: () => sharedSend.confirm(preview!, keyFor("confirm",preview!.id)), onError: error => { errorModal.error({ title: '确认发送失败', content: taskError(error), okText: '知道了' }) }, onSuccess: t => { void refresh(); onComplete?.(t) } })
  const reselect=useMutation({mutationFn:(selections:Array<{target_id:string;device_id:string}>)=>generatePreview(selections),onSuccess:setPreview})
  const error = overview.error || inspect.error || confirm.error || reselect.error || units.error
  const dirty = !!draft && (clientKind!==draft.client_kind || businessUnit!==(draft.business_unit_id??'') || message.replace(/\r\n?/g, '\n') !== draft.message || targets.join() !== draft.target_ids.join() || gap!==draft.between_targets_seconds)
  const unsaved=Boolean((message||targets.length)&&(!draft||dirty))
  const heading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{heading.current?.focus()},[editing])
  const synchronized=overview.isSuccess&&!overview.isError
  const liveOverview=synchronized ? overview.data : undefined
  const resourcesChanged=preview ? previewResourcesChanged(preview,liveOverview) : false
  const newCandidates=preview ? previewHasNewCandidates(preview,liveOverview) : false
  const confirmationIssues = !admin ? ['当前账号没有管理员发送权限'] : preview?.plan.items.flatMap(i => !i.selected ? [`${i.target.name}：请选择已绑定手机`] : i.blocker ? [`${i.target.name}：${i.blocker}`] : []) ?? []
  useEffect(()=>{
    if (!unsaved) return
    const beforeUnload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    const leaveFromNavigation=(event:MouseEvent)=>{
      if(event.target instanceof Element&&event.target.closest('.app-navigation li[role="menuitem"]')&&!window.confirm('离开编辑？尚未预览的修改不会保存。')){event.preventDefault();event.stopPropagation()}
    }
    window.addEventListener('beforeunload',beforeUnload)
    document.addEventListener('click',leaveFromNavigation,true)
    return ()=>{window.removeEventListener('beforeunload',beforeUnload);document.removeEventListener('click',leaveFromNavigation,true)}
  },[unsaved])
  return <Card className="efficient-page" title="编辑与确认" extra={<Button href={backHref} onClick={event=>{if(unsaved&&!window.confirm('离开编辑？尚未预览的修改不会保存。'))event.preventDefault()}}>返回列表</Button>}>
    {errorContext}
    <Steps current={editing?0:1} items={[{title:'编辑消息'},{title:'预览确认'}]}/>
    <div className="manual-compose-heading"><h2 ref={heading} tabIndex={-1}>{editing?'编辑消息':'预览确认'}</h2>{editing&&<Popover trigger="click" title="填写发送内容" content={<div style={{maxWidth:320}}>选择一种客户端、业务单位和目标群。预览会自动保存草稿，不会发送消息。</div>}><Button type="text" aria-label="填写发送内容说明" icon={<InfoCircleOutlined />} /></Popover>}</div>
    <Space orientation="vertical" style={{width:'100%'}}>
      {!editing&&<Alert type="info" showIcon title="核对发送计划与授权范围" description="所选手机为首选，同时授权每群全部有效候选。系统可按原范围自动换机；历史未知结果保留风险，跨手机可能重复发送。"/>}
      {overview.data?.sending_status&&<Alert type={overview.data.sending_status.can_confirm?'info':'warning'} title={overview.data.sending_status.message}/>}
      {overview.isError&&<Alert type="warning" title="当前状态同步失败，预览快照不能作为实时状态" description={<Button onClick={()=>void overview.refetch()}>重试</Button>}/>}
      {error && <Alert type="error" title={taskError(error)} />}
      {editing && <div className="detail-grid"><fieldset className="form-grid" disabled={inspect.isPending || confirm.isPending || reselect.isPending} style={{border:0,padding:0,minWidth:0}}>
      <label>群类型<Select aria-label="任务群类型" placeholder="选择企业微信或个人微信" value={clientKind} onChange={v=>{setClientKind(v);setTargets([]);setDraft(undefined);setPreview(undefined);setTargetSearch('');setTargetKeyword('')}} options={Object.entries(mobileClientLabels).map(([value,label])=>({value,label}))}/></label>
      <label>业务单位<Select aria-label="任务业务单位" value={businessUnit} onChange={v=>{setBusinessUnit(v);setPreview(undefined)}} options={[{value:'',label:'无业务单位（使用默认方案）'},...(units.data??[]).map(u=>({value:u.id,label:u.name}))]}/></label>
      <label>目标群<Select labelInValue mode="multiple" aria-label="手机目标群" disabled={!clientKind} placeholder={clientKind?'输入群名称搜索并选择':'请先选择群类型'} value={targets.map(value=>({value,label:targetLabel(value)}))} showSearch={{searchValue:targetSearch,onSearch:setTargetSearch,filterOption:false}} virtual={false} loading={!searchCurrent||options.isFetching||!!needsMore} notFoundContent={!searchCurrent||options.isFetching||needsMore?'正在读取目标群…':options.isError?'目标群读取失败':'没有匹配的可选目标群'} onPopupScroll={event=>{const el=event.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<48&&canLoadMore)void options.fetchNextPage({cancelRefetch:false})}} onActive={items=>{if(items?.at(-1)?.value===visibleTargets.at(-1)?.id&&canLoadMore)void options.fetchNextPage({cancelRefetch:false})}} onChange={values=>{setTargets(values.map(value=>value.value));setTargetNames(names=>({...names,...Object.fromEntries(values.map(value=>[value.value,targetItems.find(target=>target.id===value.value)?.search_text??names[value.value]??String(value.label)]))}));setTargetSearch('')}} options={targetOptions} />{searchCurrent&&options.isError&&<span>目标群读取失败 <Button size="small" onClick={()=>void (options.isFetchNextPageError?options.fetchNextPage({cancelRefetch:false}):options.refetch())}>重试目标群</Button></span>}</label>
      <label>逐群间隔（秒）<InputNumber aria-label="逐群间隔秒数" value={gap} min={1} max={86400} precision={0} onChange={v=>setGap(v??30)}/></label>
      <p className="full-row">不同目标独立调度，遵守业务间隔；某手机离线或前群待核对不拖住无关目标。间隔由业务方案与此处设置共同约束。</p>
      <div className="page-actions full-row">{targets.map((id,index)=><span key={id}>{index+1}. {targetLabel(id)} <Button disabled={index===0} onClick={()=>setTargets(ids=>{const next=[...ids];[next[index-1],next[index]]=[next[index],next[index-1]];return next})}>前移</Button></span>)}</div>
      <label className="full-row">发送文字<Input.TextArea aria-label="发送文字" rows={5} value={message} onChange={e => setMessage(e.target.value)} placeholder="输入实际发送的文字；空格与换行会保留" /></label>
      </fieldset><Card title="计划摘要" size="small"><Descriptions column={1} size="small" items={[
        {key:'targets',label:'目标群',children:`${targets.length} 个`},
        {key:'unit',label:'业务单位',children:units.data?.find(unit=>unit.id===businessUnit)?.name??(businessUnit||'无业务单位')},
        {key:'gap',label:'逐群间隔',children:`${gap} 秒`},
        {key:'scope',label:'候选范围',children:'预览后核对并冻结，所选手机为首选'},
        {key:'conditions',label:'手机条件',children:'离线或环境观测缺失不阻止确认与受理'},
      ]}/></Card></div>}
      {preview&&<p>任务业务单位：{units.data?.find(u=>u.id===preview.plan.business_unit_id)?.name??preview.plan.business_unit_id??'无业务单位'}；方案来源：{{unit:'单位专属方案',default:'默认方案',builtin:'系统内置默认方案'}[preview.plan.scheme_snapshot.source]}；版本 {preview.plan.scheme_snapshot.id??preview.plan.scheme_snapshot.builtin_version??'内置默认'}。</p>}
      {editing && <div className="page-actions"><Button type="primary" loading={inspect.isPending} disabled={!message.trim() || !targets.length || reselect.isPending || confirm.isPending} onClick={() => inspect.mutate()}>预览</Button><small>预览保存草稿，不发送消息。</small></div>}
      {dirty && <Alert type="warning" title="文字或目标群已修改，请重新预览" />}
      {preview && !dirty && !editing && <>
        {resourcesChanged&&<Alert type="warning" title="业务资源已变化，请重新预览后确认" description={<Button onClick={()=>inspect.mutate()}>重新预览</Button>}/>}
        {!resourcesChanged&&newCandidates&&<Alert type="info" title="有新增候选，可重新预览；原有效授权范围仍可确认" description={<Button onClick={()=>inspect.mutate()}>重新预览</Button>}/>}
        {!synchronized&&<Alert type="info" title="当前资源尚未同步，保留预览快照；未知不表示无绑定" action={<Button onClick={()=>void overview.refetch()}>同步资源</Button>}/>}
        {preview.created_at&&<p>受理预览时间：{new Date(preview.created_at).toLocaleString()}</p>}
        {liveOverview?.readiness.some(live=>{const old=preview.plan.items.flatMap(i=>i.readiness??[]).find(r=>r.binding_id===live.binding_id);return old && (old.state!==live.state || old.ready!==live.ready)}) && <Alert type="warning" title="状态已更新；当前发送计划保持原快照" description={<Button onClick={()=>inspect.mutate()}>重新预览</Button>}/>}
        {preview.plan.sending_status&&!preview.plan.sending_status.can_confirm&&<Alert type="warning" title={preview.plan.sending_status.message}/>}
        <div className="detail-grid"><section><h3>实际发送文字</h3><MessageContent value={preview.plan.message}/></section><Descriptions title="计划摘要" column={1} size="small" items={[
          {key:'targets',label:'目标群',children:`${preview.plan.items.length} 个`},{key:'expires',label:'计划有效期',children:preview.expires_at},
          {key:'scope',label:'授权范围',children:'所选手机为首选，授权候选范围内允许自动换机'},
          {key:'snapshot',label:'固定计划',children:'业务范围变化后请重新点击“预览”，并重新确认。'},
        ]}/></div>
        <Table tableLayout="fixed" scroll={{x:900}} rowKey="target_id" pagination={false} dataSource={preview.plan.items} columns={[
          {title:'群类型',width:120,render:(_,i)=>mobileClientLabels[i.target.client_kind]},
          { title: '群名称', width:180, render:(_,i)=><TableText value={`${i.target.search_text} · ${shortResourceId(i.target_id, preview.plan.items.map(row=>row.target_id))}`}/> }, { title: '首选手机', width:200, render: (_, i) => <Select aria-label={`目标群 ${i.target_id} 的共享手机`} style={{width:'100%',minWidth:150}} disabled={reselect.isPending} value={i.selected?.device_id} placeholder={i.readiness?.length ? '选择已绑定手机（可离线）' : '无绑定设备'} options={(i.readiness ?? []).map(r=>({value:r.device_id,label:`${r.device_name}${r.blockers.length ? `（${[...r.blockers].sort((first,second)=>first.code.localeCompare(second.code)).map(blocker=>readinessReason(blocker.code)).join('、')}）` : ''}`,disabled:!i.candidates.some(c=>c.device_id===r.device_id) || r.plan_selectable===false}))} onChange={device_id=>reselect.mutate(previewSelections(preview.plan.items,i.target_id,device_id))} /> },
          { title: '受理检查与手机执行状态', className:'table-text', render: (_, i) => <Space orientation="vertical">
            <p>{i.blocker ? `受理检查：${i.blocker}` : '可以确认提交；手机执行条件不影响任务入队'}</p>
            <details className="evidence-disclosure"><summary>完整候选与手机观测 · {i.readiness?.length??0} 台</summary>
            {(i.readiness ?? []).map(snapshot=>{
              const current=currentReadiness(snapshot,liveOverview,synchronized)
              return <div key={snapshot.binding_id}>
                <SharedReadinessView snapshot={snapshot} current={current} blocked={!!i.blocker||snapshot.blockers.length>0}/>
              </div>
            })}
            {!!i.readiness?.length&&<p>确认的授权候选：{i.candidates.filter(c=>c.confirmable!==false).map(c=>`${c.device_name}（${candidateGroupName(c)}）`).join('、')}；所选为首选，范围内允许自动换机。</p>}</details>
            {!(i.readiness?.length)&&<p>此目标尚未绑定候选手机</p>}
            {admin&&<Button href={candidateMaintenanceHref(i.target_id)} onClick={()=>preserve({ businessUnit, clientKind, gap, message, targets, targetNames, draft, preview, editing, requestKeys: [...requestKeys.current] })}>维护候选绑定</Button>}
            {!(i.readiness?.length)&&<Button onClick={()=>inspect.mutate()}>重新预览</Button>}
          </Space> },
        ]} />
        {confirmationIssues.length > 0 && <Alert type="warning" title={admin ? "提交时需要核对以下问题" : "没有系统管理员发送权限"} description={admin ? `${confirmationIssues.length} 个目标需要处理受理问题，请查看上表。` : confirmationIssues[0]}/>}
        <div className="page-actions"><Button disabled={confirm.isPending || reselect.isPending} onClick={()=>setEditing(true)}>返回修改</Button>
        <Button type="primary" loading={confirm.isPending} disabled={!admin || resourcesChanged || reselect.isPending || inspect.isPending} onClick={() => confirm.mutate()}>确认发送</Button></div>
      </>}
    </Space>
  </Card>
}
