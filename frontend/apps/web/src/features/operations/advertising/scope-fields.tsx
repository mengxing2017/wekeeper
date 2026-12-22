import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Alert,Select,Space} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {businessDirectory,type PlacementScope} from './api'

export type ScopeSelection={kind:PlacementScope['kind']|'all';platform?:string;unit?:string;platformLabel?:string;unitLabel?:string}
export function ScopeFields({value,onChange,filter=false}:{value:ScopeSelection;onChange:(value:ScopeSelection)=>void;filter?:boolean}) {
  const [platformPage,setPlatformPage]=useState(1),[unitPage,setUnitPage]=useState(1)
  const needsPlatform=value.kind==='unit'||value.kind==='platform'
  const platforms=useQuery({queryKey:['advertising','directory','platforms',platformPage],queryFn:()=>businessDirectory.platforms(platformPage),enabled:needsPlatform})
  const units=useQuery({queryKey:['advertising','directory','units',value.platform,unitPage],queryFn:()=>businessDirectory.units(value.platform!,unitPage),enabled:value.kind==='unit'&&!!value.platform})
  const platformOptions=platforms.data?.items.map(platform=>({value:platform.id,label:platform.name}))??[]
  const unitOptions=units.data?.items.map(unit=>({value:unit.id,label:unit.name}))??[]
  if(value.platform&&value.platformLabel&&!platformOptions.some(option=>option.value===value.platform))platformOptions.unshift({value:value.platform,label:value.platformLabel})
  if(value.unit&&value.unitLabel&&!unitOptions.some(option=>option.value===value.unit))unitOptions.unshift({value:value.unit,label:value.unitLabel})
  return <Space orientation={filter?'horizontal':'vertical'} wrap={filter} style={filter?undefined:{width:'100%'}}>
    <Select aria-label="投放范围" style={{minWidth:180}} value={value.kind} onChange={kind=>{setUnitPage(1);onChange({kind})}} options={[...(filter?[{value:'all',label:'全部范围'}]:[]),{value:'unit',label:'业务单位'},{value:'platform',label:'平台'},{value:'global',label:'全局'}]}/>
    {needsPlatform&&<><Select aria-label="选择平台" style={{minWidth:220}} placeholder="选择平台" value={value.platform} onChange={platform=>{setUnitPage(1);onChange({...value,platform,platformLabel:platformOptions.find(option=>option.value===platform)?.label,unit:undefined,unitLabel:undefined})}} options={platformOptions}/><PaginationControls subject="可选平台" page={platformPage} more={platforms.data?.has_more} busy={platforms.isFetching} change={setPlatformPage}/>{platforms.error&&<Alert type="error" title={platforms.error.message}/>}</>}
    {value.kind==='unit'&&value.platform&&<><Select aria-label="选择业务单位" style={{minWidth:220}} placeholder="选择业务单位" value={value.unit} onChange={unit=>onChange({...value,unit,unitLabel:unitOptions.find(option=>option.value===unit)?.label})} options={unitOptions}/><PaginationControls subject="可选业务单位" page={unitPage} more={units.data?.has_more} busy={units.isFetching} change={setUnitPage}/>{units.error&&<Alert type="error" title={units.error.message}/>}</>}
  </Space>
}
