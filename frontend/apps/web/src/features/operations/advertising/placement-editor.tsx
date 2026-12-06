import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Alert,Button,Input,Select,Space,Typography} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {scopedMaterials,adPlacements,type PlacementScope} from './api'
import {ScopeFields,type ScopeSelection} from './scope-fields'
import {placementUrl,useUnsavedChanges} from './location'

function localDate(value:Date) {return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}T${String(value.getHours()).padStart(2,'0')}:${String(value.getMinutes()).padStart(2,'0')}`}
export function PlacementEditor({initialMaterial,onSaved,onClose}:{initialMaterial?:string;onSaved:()=>Promise<void>;onClose:()=>void}) {
  const [material,setMaterial]=useState(initialMaterial),[scope,setScope]=useState<ScopeSelection>({kind:'unit'}),[page,setPage]=useState(1),[search,setSearch]=useState(''),[from,setFrom]=useState(()=>localDate(new Date())),[until,setUntil]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[duplicate,setDuplicate]=useState(false),[dirty,setDirty]=useState(false),[showContent,setShowContent]=useState(false)
  useUnsavedChanges(dirty)
  const materials=useQuery({queryKey:['advertising','selector',page,search],queryFn:()=>scopedMaterials.list(page,30,{q:search||undefined,archived:false})})
  const selected=useQuery({queryKey:['advertising','material',material],queryFn:()=>scopedMaterials.get(material!),enabled:!!material})
  const options=materials.data?.items.map(row=>({value:row.id,label:row.content.name}))??[]
  if(selected.data&&!options.some(option=>option.value===selected.data.id))options.unshift({value:selected.data.id,label:selected.data.content.name})
  function change(){setDirty(true);setError('');setDuplicate(false)}
  async function save() {
    setError('');setDuplicate(false)
    if(!material||!selected.data||selected.data.archived){setError('请选择并读取未归档素材');return}
    if(scope.kind==='all'||(scope.kind!=='global'&&!scope.platform)||(scope.kind==='unit'&&!scope.unit)){setError('请选择完整投放范围');return}
    if(!Number.isFinite(Date.parse(from))||(until&&(!Number.isFinite(Date.parse(until))||Date.parse(until)<=Date.parse(from)))){setError('到期时间必须晚于有效的生效时间');return}
    const target:PlacementScope=scope.kind==='global'?{kind:'global'}:scope.kind==='platform'?{kind:'platform',platform_id:scope.platform!}:{kind:'unit',platform_id:scope.platform!,unit_id:scope.unit!}
    setBusy(true)
    try{await adPlacements.create({material_id:material,scope:target,enabled:true,valid_from:new Date(from).toISOString(),valid_until:until?new Date(until).toISOString():null});setDirty(false);await onSaved()}catch(cause){const message=(cause as Error).message;setError(message);setDuplicate(message.includes('已绑定')||message.includes('placement_exists'))}finally{setBusy(false)}
  }
  return <Space orientation="vertical" style={{width:'100%'}}>
    {(error||materials.error||selected.error)&&<Alert type="error" title={error||selected.error?.message||materials.error?.message}/>}
    {selected.data?.archived&&<Alert type="warning" title="预选素材已归档，不能新建投放。请明确选择其他未归档素材。"/>}
    {duplicate&&material&&<a href={`${placementUrl(material)}&scope_kind=${scope.kind}${scope.platform?`&platform_id=${encodeURIComponent(scope.platform)}`:''}${scope.unit?`&unit_id=${encodeURIComponent(scope.unit)}`:''}`}>查看已有配置（离开当前表单）</a>}
    <label>选择广告素材</label><Input aria-label="搜索可选素材" placeholder="按名称或正文搜索" value={search} onChange={event=>{setSearch(event.target.value);setPage(1)}}/>
    <Select aria-label="选择广告素材" placeholder="选择未归档素材" style={{width:'100%'}} value={material} options={options} onChange={value=>{setMaterial(value);setShowContent(false);change()}}/>
    <PaginationControls page={page} more={materials.data?.has_more} busy={materials.isFetching} change={setPage} subject="可选素材"/>
    {selected.data&&<><Typography.Paragraph style={{whiteSpace:'pre-wrap'}}>{selected.data.content.body}</Typography.Paragraph><Button onClick={()=>setShowContent(!showContent)}>查看素材详情（保留表单）</Button>{showContent&&<Alert title={selected.data.content.name} description={<><p>{selected.data.archived?'已归档，不可新建投放':'未归档'}</p><p style={{whiteSpace:'pre-wrap'}}>{selected.data.content.body}</p><p>{selected.data.content.link??'无链接'}</p></>}/>}</>}
    <Typography.Title level={5}>投放范围</Typography.Title><ScopeFields value={scope} onChange={value=>{setScope(value);change()}}/>
    <label htmlFor="ad-from">生效时间</label><Input id="ad-from" type="datetime-local" value={from} onChange={event=>{setFrom(event.target.value);change()}}/>
    <label htmlFor="ad-until">到期时间（可选）</label><Input id="ad-until" type="datetime-local" value={until} onChange={event=>{setUntil(event.target.value);change()}}/>
    <Typography.Text>时间按 {Intl.DateTimeFormat().resolvedOptions().timeZone} 本地时区输入，提交时转换为 ISO 时间。</Typography.Text>
    <Alert type="info" title="核对投放配置" description={<><p>素材：{selected.data?.content.name??'尚未选择'}；范围：{scope.kind==='global'?'全局':scope.kind==='platform'?`平台 ${scope.platformLabel??'未选择'}`:`平台 ${scope.platformLabel??'未选择'} / 单位 ${scope.unitLabel??'未选择'}`}；从 {from.replace('T',' ')} 起，{until?`至 ${until.replace('T',' ')}`:'长期有效'}。</p><p>{scope.kind==='global'?'全局用于后备匹配，不覆盖更具体范围。':''}创建后只参与后续新消息选择，不会立即发送或修改已冻结正文。</p></>}/>
    <Space><Button type="primary" loading={busy} disabled={!selected.data||selected.data.archived} onClick={()=>void save()}>创建投放</Button><Button disabled={busy} onClick={()=>{if(!dirty||window.confirm('放弃尚未创建的投放配置？'))onClose()}}>取消</Button></Space>
  </Space>
}
