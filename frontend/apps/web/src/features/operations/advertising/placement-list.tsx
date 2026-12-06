import {useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Descriptions,Drawer,Select,Space,Table,Tag} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {formatDate} from '../../../shared/format-date'
import {TableText} from '../../../shared/table-text'
import {adPlacements,scopedMaterials,type PlacementQuery,type PlacementEligibility,type PlacementListItem,type PlacementScope} from './api'
import {ScopeFields} from './scope-fields'
import {PlacementEditor} from './placement-editor'
import {detailUrl,useAdvertisingLocation,useListScroll} from './location'

export const eligibilityLabels:Record<PlacementEligibility,string>={material_archived:'素材已归档',disabled:'已停用',scheduled:'未到生效时间',expired:'已到期',eligible:'满足时间与素材条件'}
export function PlacementList() {
  const {params,page,update,returnTo}=useAdvertisingLocation(),cache=useQueryClient()
  const [errors,setErrors]=useState<Record<string,string>>({}),[pending,setPending]=useState<Record<string,boolean>>({}),[detail,setDetail]=useState<PlacementListItem>()
  const [materialPage,setMaterialPage]=useState(1),[materialSearch,setMaterialSearch]=useState('')
  const query:PlacementQuery={material_id:params.get('material')||undefined,scope_kind:(params.get('scope_kind')||undefined) as PlacementScope['kind']|undefined,platform_id:params.get('platform_id')||undefined,unit_id:params.get('unit_id')||undefined,enabled:params.has('enabled')?params.get('enabled')==='true':undefined,eligibility:(params.get('eligibility')||undefined) as PlacementEligibility|undefined}
  const placements=useQuery({queryKey:['advertising','placements',page,query],queryFn:()=>adPlacements.list(page,30,query),refetchInterval:30_000,refetchOnWindowFocus:'always'})
  const filterMaterials=useQuery({queryKey:['advertising','filter-materials',materialPage,materialSearch],queryFn:()=>scopedMaterials.list(materialPage,30,{q:materialSearch||undefined})})
  const chosenMaterial=useQuery({queryKey:['advertising','material',query.material_id],queryFn:()=>scopedMaterials.get(query.material_id!),enabled:!!query.material_id})
  const materialOptions=filterMaterials.data?.items.map(row=>({value:row.id,label:row.content.name}))??[]
  if(chosenMaterial.data&&!materialOptions.some(option=>option.value===chosenMaterial.data.id))materialOptions.unshift({value:chosenMaterial.data.id,label:chosenMaterial.data.content.name})
  useListScroll(params.toString(),!!placements.data)
  async function changed(){await cache.invalidateQueries({queryKey:['advertising']})}
  async function toggle(row:PlacementListItem) {
    setPending(previous=>({...previous,[row.id]:true}));setErrors(previous=>({...previous,[row.id]:''}))
    try{await adPlacements.setState(row.id,{expected_revision:row.revision,enabled:!row.enabled});await changed()}catch(cause){setErrors(previous=>({...previous,[row.id]:(cause as Error).message}));await placements.refetch()}finally{setPending(previous=>({...previous,[row.id]:false}))}
  }
  const compose=params.get('compose')==='1'
  return <Card title="投放配置" extra={<Button type="primary" onClick={()=>update({compose:'1'},false)}>新建投放</Button>}>
    <Space orientation="vertical" style={{width:'100%'}}>
      <p>广告素材 / 投放配置 · 配置适用范围与有效期，不是立即发送入口。</p>
      <Space wrap align="start"><Select aria-label="按素材筛选投放" showSearch filterOption={false} onSearch={value=>{setMaterialSearch(value);setMaterialPage(1)}} allowClear placeholder="搜索并选择素材" style={{width:220}} value={query.material_id} options={materialOptions} onChange={value=>update({material:value})}/><Select aria-label="投放开关筛选" style={{width:150}} value={params.get('enabled')??'all'} onChange={value=>update({enabled:value==='all'?undefined:value})} options={[{value:'all',label:'全部开关'},{value:'true',label:'已启用'},{value:'false',label:'已停用'}]}/><Select aria-label="当前条件筛选" style={{width:220}} value={query.eligibility??'all'} onChange={value=>update({eligibility:value==='all'?undefined:value})} options={[{value:'all',label:'全部当前条件'},...Object.entries(eligibilityLabels).map(([value,label])=>({value,label}))]}/><Button onClick={()=>update({material:undefined,scope_kind:undefined,platform_id:undefined,unit_id:undefined,enabled:undefined,eligibility:undefined})}>清空筛选</Button><Button onClick={()=>void placements.refetch()}>刷新投放</Button></Space>
      <PaginationControls subject="筛选可选素材" page={materialPage} more={filterMaterials.data?.has_more} busy={filterMaterials.isFetching} change={setMaterialPage}/>
      <ScopeFields filter value={{kind:query.scope_kind??'all',platform:query.platform_id,unit:query.unit_id}} onChange={value=>update({scope_kind:value.kind==='all'?undefined:value.kind,platform_id:value.platform,unit_id:value.unit})}/>
      {(filterMaterials.error||chosenMaterial.error)&&<Alert type="error" title={chosenMaterial.error?.message||filterMaterials.error?.message}/>}
      {placements.error&&<Alert type="error" title={placements.error.message} action={<Button onClick={()=>void placements.refetch()}>重试投放查询</Button>}/>}
      <Table tableLayout="fixed" scroll={{x:1100}} rowKey="id" loading={placements.isFetching} dataSource={placements.data?.items??[]} pagination={false} locale={{emptyText:'没有符合条件的投放配置'}} columns={[
        {title:'广告素材',width:190,render:(_,row)=><a href={detailUrl(row.material_id,returnTo)}><TableText value={row.material_summary.name} limit={24}/></a>},
        {title:'投放范围',render:(_,row)=><TableText value={row.scope_label}/>},
        {title:'有效期',width:200,render:(_,row)=><>{formatDate(row.valid_from)}<br/>至 {row.valid_until?formatDate(row.valid_until):'长期有效'}</>},
        {title:'开关状态',width:100,render:(_,row)=>row.enabled?'已启用':'已停用'},
        {title:'当前条件',width:190,render:(_,row)=><Tag>{eligibilityLabels[row.eligibility]}</Tag>},
        {title:'操作',width:180,render:(_,row)=><Space orientation="vertical"><Space><Button type="link" onClick={()=>setDetail(row)}>查看配置</Button><Button type="link" disabled={!row.enabled&&row.material_summary.archived} loading={pending[row.id]} onClick={()=>void toggle(row)}>{row.enabled?'停用':'启用'}</Button></Space>{errors[row.id]&&<Alert type="error" title={errors[row.id]}/>}</Space>},
      ]}/>
      <PaginationControls page={page} more={placements.data?.has_more} busy={placements.isFetching} change={value=>update({page:String(value)},false)} subject="投放配置"/>
      <p>条件观测时间：{placements.data?.observed_at?formatDate(placements.data.observed_at):'尚未读取'}。满足时间与素材条件不代表实际选中或送达。</p>
      <details><summary>广告选取规则</summary><p>单位 &gt; 平台 &gt; 全局，同范围内轮询，每条消息最多一个广告。正文长度、敏感词和通道限制仍独立生效；无可用广告发送原文，选用次数不等于曝光或送达。实际决定请到“收件与回执”查看。</p></details>
    </Space>
    <Drawer title="新建投放" open={compose} destroyOnHidden closable={false} maskClosable={false} keyboard={false}>{compose&&<PlacementEditor initialMaterial={query.material_id} onClose={()=>update({compose:undefined},false)} onSaved={async()=>{await changed();update({compose:undefined},false)}}/>}</Drawer>
    <Drawer title="投放配置详情" open={!!detail} onClose={()=>setDetail(undefined)}>{detail&&<Descriptions column={1} items={[{key:'material',label:'广告素材',children:<a href={detailUrl(detail.material_id,returnTo)}>{detail.material_summary.name}</a>},{key:'scope',label:'投放范围',children:detail.scope_label},{key:'from',label:'生效时间',children:formatDate(detail.valid_from)},{key:'until',label:'到期时间',children:detail.valid_until?formatDate(detail.valid_until):'长期有效'},{key:'enabled',label:'开关状态',children:detail.enabled?'已启用':'已停用'},{key:'revision',label:'配置修订',children:detail.revision}]}/>}</Drawer>
  </Card>
}
