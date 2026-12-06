import {useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Drawer,Space,Table,Tag,Typography} from 'antd'
import {scopedMaterials,type ScopedMaterialVersion} from './api'
import {formatDate} from '../../../shared/format-date'
import {PaginationControls} from '../../../shared/pagination-controls'
import {MaterialEditor} from './material-editor'
import {placementUrl,safeReturn,useAdvertisingLocation} from './location'

export function MaterialDetail() {
  const {params}=useAdvertisingLocation(),cache=useQueryClient(),id=params.get('material')??''
  const [editing,setEditing]=useState(false),[page,setPage]=useState(1)
  const material=useQuery({queryKey:['advertising','material',id],queryFn:()=>scopedMaterials.get(id),enabled:!!id})
  const versions=useQuery({queryKey:['advertising','versions',id,page],queryFn:()=>scopedMaterials.versions(id,page),enabled:!!material.data})
  if(!id)return <Alert type="error" title="缺少素材 ID，无法读取详情"/>
  return <Card title={material.data?.content.name??'素材详情'} extra={<Button href={safeReturn(params.get('return_to'))}>返回列表</Button>}>
    {material.error&&<Alert type="error" title={material.error.message} action={<Button onClick={()=>void material.refetch()}>重新读取素材</Button>}/>}
    {material.isPending&&<p role="status">正在读取素材…</p>}
    {material.data&&<Space orientation="vertical" style={{width:'100%'}}>
      <p>广告素材 / 素材详情</p><Tag>{material.data.archived?'已归档':'未归档'}</Tag>
      <Typography.Title level={5}>当前广告内容</Typography.Title><Typography.Paragraph style={{whiteSpace:'pre-wrap'}}>{material.data.content.body}</Typography.Paragraph><p>附带链接：{material.data.content.link??'无'}</p>
      <Space wrap><Button disabled={material.data.archived} onClick={()=>setEditing(true)}>编辑内容</Button><Button type="primary" href={placementUrl(id,true)} disabled={material.data.archived}>为此素材配置投放</Button><Button href={placementUrl(id)}>查看此素材投放</Button></Space>
      <Alert type="info" title="编辑或归档只影响后续尚未形成广告决定的消息，已冻结正文不变。"/>
      <Typography.Title level={5}>版本历史</Typography.Title>{versions.error&&<Alert type="error" title={versions.error.message}/>}
      <Table<ScopedMaterialVersion> rowKey="id" pagination={false} dataSource={versions.data?.items??[]} loading={versions.isFetching} scroll={{x:700}} columns={[{title:'版本',render:(_,row)=>`v${row.version}`},{title:'正文',render:(_,row)=><span style={{whiteSpace:'pre-wrap'}}>{row.content.body}</span>},{title:'附带链接',render:(_,row)=>row.content.link??'无'},{title:'创建时间',dataIndex:'created_at',render:value=>formatDate(value)}]}/>
      <PaginationControls subject="素材版本" page={page} more={versions.data?.has_more} busy={versions.isFetching} change={setPage}/>
    </Space>}
    <Drawer title="编辑素材" open={editing} destroyOnHidden closable={false} maskClosable={false} keyboard={false}>{editing&&material.data&&<MaterialEditor initial={material.data} onClose={()=>setEditing(false)} onSaved={async()=>{await cache.invalidateQueries({queryKey:['advertising']});setEditing(false)}}/>}</Drawer>
  </Card>
}
