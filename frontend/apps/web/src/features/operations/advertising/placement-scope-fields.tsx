import {useInfiniteQuery} from '@tanstack/react-query'
import {Alert,Button,Select} from 'antd'
import {businessDirectory} from './api'
import type {ScopeSelection} from './scope-fields'

export function PlacementScopeFields({value,onChange}:{value:ScopeSelection;onChange:(value:ScopeSelection)=>void}) {
  const needsPlatform=value.kind==='unit'||value.kind==='platform'
  const platforms=useInfiniteQuery({queryKey:['advertising','placement-directory','platforms'],queryFn:({pageParam})=>businessDirectory.platforms(pageParam),initialPageParam:1,getNextPageParam:(last,_pages,page)=>last.has_more?page+1:undefined,enabled:needsPlatform})
  const units=useInfiniteQuery({queryKey:['advertising','placement-directory','units',value.platform],queryFn:({pageParam})=>businessDirectory.units(value.platform!,pageParam),initialPageParam:1,getNextPageParam:(last,_pages,page)=>last.has_more?page+1:undefined,enabled:value.kind==='unit'&&!!value.platform})
  const platformOptions=[...new Map((platforms.data?.pages.flatMap(page=>page.items)??[]).map(item=>[item.id,{value:item.id,label:item.name}])).values()]
  const unitOptions=[...new Map((units.data?.pages.flatMap(page=>page.items)??[]).map(item=>[item.id,{value:item.id,label:item.name}])).values()]
  if(value.platform&&value.platformLabel&&!platformOptions.some(option=>option.value===value.platform))platformOptions.unshift({value:value.platform,label:value.platformLabel})
  if(value.unit&&value.unitLabel&&!unitOptions.some(option=>option.value===value.unit))unitOptions.unshift({value:value.unit,label:value.unitLabel})
  const loadPlatforms=()=>{if(platforms.hasNextPage&&!platforms.isFetching&&!platforms.isError)void platforms.fetchNextPage({cancelRefetch:false})}
  const loadUnits=()=>{if(units.hasNextPage&&!units.isFetching&&!units.isError)void units.fetchNextPage({cancelRefetch:false})}
  return <>
    <div className="placement-field"><label htmlFor="placement-scope">范围类型 <span aria-hidden="true">*</span></label><Select id="placement-scope" aria-label="投放范围" value={value.kind} onChange={kind=>onChange({kind})} options={[{value:'unit',label:'业务单位'},{value:'platform',label:'平台'},{value:'global',label:'全局'}]}/></div>
    {needsPlatform&&<div className="placement-field"><label htmlFor="placement-platform">平台 <span aria-hidden="true">*</span></label><Select id="placement-platform" aria-label="选择平台" placeholder="选择平台" value={value.platform} loading={platforms.isFetching} onChange={platform=>onChange({...value,platform,platformLabel:platformOptions.find(option=>option.value===platform)?.label,unit:undefined,unitLabel:undefined})} options={platformOptions} onPopupScroll={event=>{const el=event.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<48)loadPlatforms()}} onActive={active=>{if(active===platformOptions.at(-1)?.value)loadPlatforms()}} notFoundContent={platforms.isFetching?'加载中…':'没有可选平台'}/>{platforms.error&&<Alert type="error" title={platforms.error.message} action={<Button onClick={()=>void (platforms.isFetchNextPageError?platforms.fetchNextPage({cancelRefetch:false}):platforms.refetch())}>重试</Button>}/>}</div>}
    {value.kind==='unit'&&<div className="placement-field"><label htmlFor="placement-unit">业务单位 <span aria-hidden="true">*</span></label><Select id="placement-unit" aria-label="选择业务单位" disabled={!value.platform} placeholder={value.platform?'选择业务单位':'请先选择平台'} value={value.unit} loading={units.isFetching} onChange={unit=>onChange({...value,unit,unitLabel:unitOptions.find(option=>option.value===unit)?.label})} options={unitOptions} onPopupScroll={event=>{const el=event.currentTarget;if(el.scrollHeight-el.scrollTop-el.clientHeight<48)loadUnits()}} onActive={active=>{if(active===unitOptions.at(-1)?.value)loadUnits()}} notFoundContent={units.isFetching?'加载中…':'没有可选业务单位'}/>{units.error&&<Alert type="error" title={units.error.message} action={<Button onClick={()=>void (units.isFetchNextPageError?units.fetchNextPage({cancelRefetch:false}):units.refetch())}>重试</Button>}/>}</div>}
  </>
}
