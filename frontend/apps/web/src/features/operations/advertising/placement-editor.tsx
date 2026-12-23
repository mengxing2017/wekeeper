import { DrawerFooter } from '../../../shared/drawer-footer'
import {useState} from 'react'
import {useInfiniteQuery,useQuery} from '@tanstack/react-query'
import {Alert,Button,Input,Popover,Select} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import {scopedMaterials,adPlacements,type PlacementScope} from './api'
import type {ScopeSelection} from './scope-fields'
import {PlacementScopeFields} from './placement-scope-fields'
import './placement-editor.css'
import {placementUrl,useUnsavedChanges} from './location'

function localDate(value:Date) {return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}T${String(value.getHours()).padStart(2,'0')}:${String(value.getMinutes()).padStart(2,'0')}`}
export function PlacementEditor({initialMaterial,onSaved,onClose}:{initialMaterial?:string;onSaved:()=>Promise<void>;onClose:()=>void}) {
  const [material,setMaterial]=useState(initialMaterial),[scope,setScope]=useState<ScopeSelection>({kind:'unit'}),[search,setSearch]=useState(''),[from,setFrom]=useState(()=>localDate(new Date())),[until,setUntil]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[duplicate,setDuplicate]=useState(false),[dirty,setDirty]=useState(false),[showContent,setShowContent]=useState(false)
  useUnsavedChanges(dirty)
  const materials=useInfiniteQuery({queryKey:['advertising','selector',search],queryFn:({pageParam})=>scopedMaterials.list(pageParam,30,{q:search||undefined,archived:false}),initialPageParam:1,getNextPageParam:(last,_pages,page)=>last.has_more?page+1:undefined})
  const selected=useQuery({queryKey:['advertising','material',material],queryFn:()=>scopedMaterials.get(material!),enabled:!!material})
  const options=[...new Map((materials.data?.pages.flatMap(page=>page.items)??[]).map(row=>[row.id,{value:row.id,label:row.content.name}])).values()]
  if(selected.data&&!options.some(option=>option.value===selected.data.id))options.unshift({value:selected.data.id,label:selected.data.content.name})
  function loadMore(){if(materials.hasNextPage&&!materials.isFetching&&!materials.isError)void materials.fetchNextPage({cancelRefetch:false})}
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
  return <div className="placement-editor">
    <div className="placement-editor-body">
      {(error||materials.error||selected.error)&&<div className="placement-error"><Alert type="error" title={error||selected.error?.message||materials.error?.message} action={materials.error?<Button onClick={()=>void (materials.isFetchNextPageError?materials.fetchNextPage({cancelRefetch:false}):materials.refetch())}>重试素材查询</Button>:selected.error?<Button onClick={()=>void selected.refetch()}>重试素材详情</Button>:undefined}/></div>}
      {selected.data?.archived&&<div className="placement-error"><Alert type="warning" title="预选素材已归档，不能新建投放。请明确选择其他未归档素材。"/></div>}
      {duplicate&&material&&<p><a href={`${placementUrl(material)}&scope_kind=${scope.kind}${scope.platform?`&platform_id=${encodeURIComponent(scope.platform)}`:''}${scope.unit?`&unit_id=${encodeURIComponent(scope.unit)}`:''}`}>查看已有配置（离开当前表单）</a></p>}
      <section className="placement-section"><h3>广告素材</h3><div className="placement-field"><label htmlFor="placement-material">选择素材 <span aria-hidden="true">*</span> <Popover trigger="click" content="仅可选择未归档素材，可按名称或正文搜索。"><Button type="text" size="small" aria-label="素材说明" icon={<InfoCircleOutlined/>}/></Popover></label>
        <Select id="placement-material" aria-label="选择广告素材" showSearch filterOption={false} onSearch={setSearch} placeholder="搜索名称或正文，选择素材" value={material} options={options} loading={materials.isFetching} onChange={value=>{setMaterial(value);setShowContent(false);change()}} onPopupScroll={event=>{const el=event.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<48)loadMore()}} onActive={value=>{if(value===options.at(-1)?.value)loadMore()}} notFoundContent={materials.isFetching?'加载中…':'没有符合条件的素材'}/></div>
        {selected.data&&<div className="placement-preview"><div className="placement-preview-head"><span>素材预览</span><Button type="link" onClick={()=>setShowContent(!showContent)}>{showContent?'收起详情':'查看素材详情（保留表单）'}</Button></div><p className={showContent?undefined:'placement-preview-short'}>{selected.data.content.body}</p>{showContent&&<p>{selected.data.content.link??'无链接'}</p>}</div>}
      </section>
      <section className="placement-section"><h3>投放范围 <Popover trigger="click" content="优先匹配单位，其次平台，最后全局；全局用于后备匹配。"><Button type="text" size="small" aria-label="范围说明" icon={<InfoCircleOutlined/>}/></Popover></h3><PlacementScopeFields value={scope} onChange={value=>{setScope(value);change()}}/></section>
      <section className="placement-section"><h3>有效期 <Popover trigger="click" content={`时间按 ${Intl.DateTimeFormat().resolvedOptions().timeZone} 本地时区输入；不填到期时间表示长期有效，到期时间必须晚于生效时间。`}><Button type="text" size="small" aria-label="有效期说明" icon={<InfoCircleOutlined/>}/></Popover></h3><div className="placement-dates"><div className="placement-field"><label htmlFor="ad-from">生效时间 <span aria-hidden="true">*</span></label><Input id="ad-from" aria-label="生效时间" type="datetime-local" value={from} onChange={event=>{setFrom(event.target.value);change()}}/></div><div className="placement-field"><label htmlFor="ad-until">到期时间（可选）</label><Input id="ad-until" type="datetime-local" value={until} onChange={event=>{setUntil(event.target.value);change()}}/></div></div></section>
      <div className="placement-summary"><strong>创建后启用</strong> · 仅参与后续新消息的广告选择，不会立即发送或修改已冻结正文。</div>
    </div><div className="placement-footer"><DrawerFooter><Button disabled={busy} onClick={()=>{if(!dirty||window.confirm('放弃尚未创建的投放配置？'))onClose()}}>取消</Button><Button type="primary" aria-label="创建" loading={busy} disabled={!selected.data||selected.data.archived} onClick={()=>void save()}>创建</Button></DrawerFooter></div>
  </div>
}
