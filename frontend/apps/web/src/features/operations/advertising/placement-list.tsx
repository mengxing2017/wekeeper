import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import {useState} from 'react'
import {useInfiniteQuery,useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Descriptions,Drawer,Popover,Select,Space,Table,Tag} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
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
  const [materialSearch,setMaterialSearch]=useState('')
  const query:PlacementQuery={material_id:params.get('material')||undefined,scope_kind:(params.get('scope_kind')||undefined) as PlacementScope['kind']|undefined,platform_id:params.get('platform_id')||undefined,unit_id:params.get('unit_id')||undefined,enabled:params.has('enabled')?params.get('enabled')==='true':undefined,eligibility:(params.get('eligibility')||undefined) as PlacementEligibility|undefined}
  const placements=useQuery({queryKey:['advertising','placements',page,query],queryFn:()=>adPlacements.list(page,30,query),refetchInterval:30_000,refetchOnWindowFocus:'always'})
  const filterMaterials=useInfiniteQuery({queryKey:['advertising','filter-materials',materialSearch],queryFn:({pageParam})=>scopedMaterials.list(pageParam,30,{q:materialSearch||undefined}),initialPageParam:1,getNextPageParam:(last,_pages,current)=>last.has_more?current+1:undefined})
  const chosenMaterial=useQuery({queryKey:['advertising','material',query.material_id],queryFn:()=>scopedMaterials.get(query.material_id!),enabled:!!query.material_id})
  const materialOptions=[...new Map(filterMaterials.data?.pages.flatMap(result=>result.items).map(row=>[row.id,{value:row.id,label:row.content.name}])).values()]
  const loadMoreMaterials=()=>{if(filterMaterials.hasNextPage&&!filterMaterials.isFetching&&!filterMaterials.isError)void filterMaterials.fetchNextPage({cancelRefetch:false})}
  if(chosenMaterial.data&&!materialOptions.some(option=>option.value===chosenMaterial.data.id))materialOptions.unshift({value:chosenMaterial.data.id,label:chosenMaterial.data.content.name})
  useListScroll(params.toString(),!!placements.data)
  async function changed(){await cache.invalidateQueries({queryKey:['advertising']})}
  async function toggle(row:PlacementListItem) {
    setPending(previous=>({...previous,[row.id]:true}));setErrors(previous=>({...previous,[row.id]:''}))
    try{await adPlacements.setState(row.id,{expected_revision:row.revision,enabled:!row.enabled});await changed()}catch(cause){setErrors(previous=>({...previous,[row.id]:(cause as Error).message}));await placements.refetch()}finally{setPending(previous=>({...previous,[row.id]:false}))}
  }
  const compose=params.get('compose')==='1'
  return <Card title={<Space size={4}>投放配置<Popover trigger="click" content={<div style={{maxWidth:320}}>广告素材 / 投放配置 · 配置适用范围与有效期，不是立即发送入口。</div>}><Button type="text" aria-label="广告投放配置说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} extra={<Space><Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" onClick={()=>void placements.refetch()} loading={placements.isFetching} /><Button type="primary" onClick={()=>update({compose:'1'},false)}>新建</Button></Space>}>
    <Space orientation="vertical" style={{width:'100%'}}>
      <Space wrap align="start"><ScopeFields filter value={{kind:query.scope_kind??'all',platform:query.platform_id,unit:query.unit_id}} onChange={value=>update({scope_kind:value.kind==='all'?undefined:value.kind,platform_id:value.platform,unit_id:value.unit})}/><Select aria-label="按素材筛选投放" showSearch filterOption={false} onSearch={setMaterialSearch} allowClear placeholder="搜索并选择素材" style={{width:220}} value={query.material_id} options={materialOptions} loading={filterMaterials.isFetching} onPopupScroll={event=>{const el=event.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<48)loadMoreMaterials()}} onActive={value=>{if(value===materialOptions.at(-1)?.value)loadMoreMaterials()}} onChange={value=>update({material:value})}/><Select aria-label="投放开关筛选" style={{width:150}} value={params.get('enabled')??'all'} onChange={value=>update({enabled:value==='all'?undefined:value})} options={[{value:'all',label:'全部开关'},{value:'true',label:'已启用'},{value:'false',label:'已停用'}]}/><Select aria-label="当前条件筛选" style={{width:220}} value={query.eligibility??'all'} onChange={value=>update({eligibility:value==='all'?undefined:value})} options={[{value:'all',label:'全部当前条件'},...Object.entries(eligibilityLabels).map(([value,label])=>({value,label}))]}/><Button onClick={()=>update({material:undefined,scope_kind:undefined,platform_id:undefined,unit_id:undefined,enabled:undefined,eligibility:undefined})}>清空筛选</Button></Space>
      {(filterMaterials.error||chosenMaterial.error)&&<Alert type="error" title={chosenMaterial.error?.message||filterMaterials.error?.message} action={filterMaterials.error&&<Button onClick={()=>void (filterMaterials.isFetchNextPageError?filterMaterials.fetchNextPage({cancelRefetch:false}):filterMaterials.refetch())}>重试素材查询</Button>}/>}
      {placements.error&&<Alert type="error" title={placements.error.message} action={<Button onClick={()=>void placements.refetch()}>重试投放查询</Button>}/>}
      <Table tableLayout="fixed" scroll={{x:1100}} rowKey="id" loading={placements.isFetching} dataSource={placements.data?.items??[]} pagination={false} locale={{emptyText:'没有符合条件的投放配置'}} columns={[
        {title:'广告素材',width:190,render:(_,row)=><a href={detailUrl(row.material_id,returnTo)}><TableText value={row.material_summary.name} limit={24}/></a>},
        {title:'投放范围',render:(_,row)=><TableText value={row.scope_label}/>},
        {title:'有效期',width:200,render:(_,row)=><>{formatDate(row.valid_from)}<br/>至 {row.valid_until?formatDate(row.valid_until):'长期有效'}</>},
        {title:'开关状态',width:100,render:(_,row)=>row.enabled?'已启用':'已停用'},
        {title:<Space size={0}>当前条件<Popover trigger="click" title="广告选取规则" content={<div style={{maxWidth:320}}>单位 &gt; 平台 &gt; 全局，同范围内轮询，每条消息最多一个广告。正文长度、敏感词和通道限制仍独立生效；无可用广告发送原文，选用次数不等于曝光或送达。实际决定请到“收件与回执”查看。</div>}><Button type="text" size="small" aria-label="广告选取规则" icon={<InfoCircleOutlined/>}/></Popover></Space>,width:190,render:(_,row)=><Tag>{eligibilityLabels[row.eligibility]}</Tag>},
        {title:'操作',width:180,render:(_,row)=><Space orientation="vertical"><Space><Button type="link" onClick={()=>setDetail(row)}>查看配置</Button><Button type="link" disabled={!row.enabled&&row.material_summary.archived} loading={pending[row.id]} onClick={()=>void toggle(row)}>{row.enabled?'停用':'启用'}</Button></Space>{errors[row.id]&&<Alert type="error" title={errors[row.id]}/>}</Space>},
      ]}/>
      <PaginationControls page={page} more={placements.data?.has_more} busy={placements.isFetching} change={value=>update({page:String(value)},false)} subject="投放配置"/>
    </Space>
    <Drawer title="新建投放" open={compose} size="default" styles={{wrapper:{width:'min(640px, 100vw)'},body:{padding:0,overflow:'hidden'}}} destroyOnHidden closable={false} maskClosable={false} keyboard={false}>{compose&&<PlacementEditor initialMaterial={query.material_id} onClose={()=>update({compose:undefined},false)} onSaved={async()=>{await changed();update({compose:undefined},false)}}/>}</Drawer>
    <Drawer title="投放配置详情" open={!!detail} onClose={()=>setDetail(undefined)} footer={<DrawerFooter><Button onClick={()=>setDetail(undefined)}>关闭</Button></DrawerFooter>}>{detail&&<Descriptions column={1} items={[{key:'material',label:'广告素材',children:<a href={detailUrl(detail.material_id,returnTo)}>{detail.material_summary.name}</a>},{key:'scope',label:'投放范围',children:detail.scope_label},{key:'from',label:'生效时间',children:formatDate(detail.valid_from)},{key:'until',label:'到期时间',children:detail.valid_until?formatDate(detail.valid_until):'长期有效'},{key:'enabled',label:'开关状态',children:detail.enabled?'已启用':'已停用'},{key:'revision',label:'配置修订',children:detail.revision}]}/>}</Drawer>
  </Card>
}
