import { ReloadOutlined } from '@ant-design/icons'
import {useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Drawer,Input,Popover,Select,Space,Table,Tag} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import {PaginationControls} from '../../../shared/pagination-controls'
import {TableText} from '../../../shared/table-text'
import {scopedMaterials,type ScopedMaterial,type MaterialQuery} from './api'
import {MaterialEditor} from './material-editor'
import {detailUrl,placementUrl,useAdvertisingLocation,useListScroll} from './location'

export function MaterialLibrary() {
  const {params,page,update,returnTo}=useAdvertisingLocation(),cache=useQueryClient()
  const [selected,setSelected]=useState<ScopedMaterial|null>()
  const query:MaterialQuery={q:params.get('q')||undefined,archived:params.has('archived')?params.get('archived')==='true':undefined}
  const materials=useQuery({queryKey:['advertising','materials',page,query],queryFn:()=>scopedMaterials.list(page,30,query)})
  useListScroll(params.toString(),!!materials.data)
  async function saved(){await cache.invalidateQueries({queryKey:['advertising']});setSelected(undefined)}
  return <Card title={<Space size={4}>素材库<Popover trigger="click" content={<div style={{maxWidth:320}}>广告素材 / 素材库 · 维护正文与版本；保存素材不会自动创建投放。</div>}><Button type="text" aria-label="广告素材库说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} extra={<Button type="primary" onClick={()=>setSelected(null)}>新增素材</Button>}>
    <Space orientation="vertical" style={{width:'100%'}}>
      <Space wrap><Input aria-label="搜索素材" placeholder="素材名称或正文" value={query.q??''} onChange={event=>update({q:event.target.value})}/><Select aria-label="素材状态" style={{width:140}} value={params.get('archived')??'all'} onChange={value=>update({archived:value==='all'?undefined:value})} options={[{value:'all',label:'全部素材状态'},{value:'false',label:'未归档'},{value:'true',label:'已归档'}]}/><Button onClick={()=>update({q:undefined,archived:undefined})}>清空筛选</Button><Button title="刷新素材" icon={<ReloadOutlined />} aria-label="刷新素材" onClick={()=>void materials.refetch()} /></Space>
      {materials.error&&<Alert type="error" title={materials.error.message} action={<Button onClick={()=>void materials.refetch()}>重试素材查询</Button>}/>}
      <Table tableLayout="fixed" scroll={{x:850}} rowKey="id" loading={materials.isFetching} dataSource={materials.data?.items??[]} pagination={false} locale={{emptyText:query.q||query.archived!==undefined?'没有符合条件的素材，请清空筛选':'暂无广告素材，请新增素材'}} columns={[
        {title:'素材名称',width:190,render:(_,row)=><a href={detailUrl(row.id,returnTo)}><TableText value={row.content.name} limit={24}/></a>},
        {title:'正文摘要',render:(_,row)=><TableText value={row.content.body} limit={60}/>},
        {title:'素材状态',width:100,render:(_,row)=><Tag>{row.archived?'已归档':'未归档'}</Tag>},
        {title:<Space size={0}>关联投放<Popover trigger="click" content={<div style={{maxWidth:320}}>关联投放包含已停用、已到期配置，不是生效或送达数量。“未归档”不代表已发送。</div>}><Button type="text" size="small" aria-label="关联投放说明" icon={<InfoCircleOutlined/>}/></Popover></Space>,width:140,render:(_,row)=><a href={placementUrl(row.id)}>{row.placement_count} 条配置</a>},
        {title:'操作',width:180,render:(_,row)=><Space><Button type="link" disabled={row.archived} onClick={()=>setSelected(row)}>编辑</Button><Button type="link" href={placementUrl(row.id,true)} disabled={row.archived}>配置投放</Button></Space>},
      ]}/>
      <PaginationControls page={page} more={materials.data?.has_more} busy={materials.isFetching} subject="素材" change={value=>update({page:String(value)},false)}/>
    </Space>
    <Drawer open={selected!==undefined} title={selected?'编辑素材':'新增素材'} size="default" styles={{wrapper:{width:'min(640px, 100vw)'},body:{padding:0,overflow:'hidden'}}} destroyOnHidden closable={false} maskClosable={false} keyboard={false}>{selected!==undefined&&<MaterialEditor key={selected?.id??'new'} initial={selected} onClose={()=>setSelected(undefined)} onSaved={saved}/>}</Drawer>
  </Card>
}
