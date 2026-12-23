import { DrawerFooter } from '../../../shared/drawer-footer'
import {useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Descriptions,Drawer,Space,Table,Tabs,Tag,Typography} from 'antd'
import {TableText} from '../../../shared/table-text'
import {MessageContent} from '../../../shared/message-content'
import {scopedMaterials,type ScopedMaterialVersion} from './api'
import {formatDate} from '../../../shared/format-date'
import {PaginationControls} from '../../../shared/pagination-controls'
import {MaterialEditor} from './material-editor'
import {placementUrl,safeReturn,useAdvertisingLocation} from './location'

export function MaterialDetail() {
  const {params}=useAdvertisingLocation(),cache=useQueryClient(),id=params.get('material')??''
  const [editing,setEditing]=useState(false),[page,setPage]=useState(1)
  const [selectedVersion,setSelectedVersion]=useState<ScopedMaterialVersion>()
  const material=useQuery({queryKey:['advertising','material',id],queryFn:()=>scopedMaterials.get(id),enabled:!!id})
  const versions=useQuery({queryKey:['advertising','versions',id,page],queryFn:()=>scopedMaterials.versions(id,page),enabled:!!material.data})
  if(!id)return <Alert type="error" title="缺少素材 ID，无法读取详情"/>
  return <Card className="efficient-page" title={material.data?.content.name??'素材详情'} extra={<Button href={safeReturn(params.get('return_to'))}>返回列表</Button>}>
    {material.error&&<Alert type="error" title={material.error.message} action={<Button onClick={()=>void material.refetch()}>重新读取素材</Button>}/>}
    {material.isPending&&<p role="status">正在读取素材…</p>}
    {material.data&&<Space orientation="vertical" style={{width:'100%'}}>
      <div className="detail-grid"><section><Typography.Title level={5}>当前广告内容</Typography.Title><MessageContent value={material.data.content.body} label="广告正文"/></section><Descriptions column={1} size="small" items={[{key:'state',label:'状态',children:<Tag>{material.data.archived?'已归档':'未归档'}</Tag>},{key:'link',label:'附带链接',children:material.data.content.link??'无'}]}/></div>
      <Space wrap><Button disabled={material.data.archived} onClick={()=>setEditing(true)}>编辑内容</Button><Button type="primary" href={placementUrl(id,true)} disabled={material.data.archived}>为此素材配置投放</Button><Button href={placementUrl(id)}>查看此素材投放</Button></Space>
      <Alert type="info" title="编辑或归档只影响后续尚未形成广告决定的消息，已冻结正文不变。"/>
      <Tabs items={[{key:'versions',label:'版本历史',children:<>{versions.error&&<Alert type="error" title={versions.error.message}/>} {versions.isPending?<p role="status">正在读取版本历史…</p>:<Table<ScopedMaterialVersion> rowKey="id" tableLayout="fixed" pagination={false} dataSource={versions.data?.items??[]} loading={versions.isFetching} scroll={{x:650}} columns={[{title:'版本',width:80,render:(_,row)=>`v${row.version}`},{title:'正文摘要',render:(_,row)=><TableText value={row.content.body} label="版本正文"/>},{title:'创建时间',width:180,dataIndex:'created_at',render:value=>formatDate(value)},{title:'操作',width:100,render:(_,row)=><Button type="link" onClick={()=>setSelectedVersion(row)}>完整版本</Button>}]}/>}<PaginationControls subject="素材版本" page={page} more={versions.data?.has_more} busy={versions.isFetching} change={setPage}/></>}]}/>
    </Space>}
    <Drawer title="编辑素材" open={editing} size="default" styles={{wrapper:{width:'min(640px, 100vw)'},body:{padding:0,overflow:'hidden'}}} destroyOnHidden closable={false} maskClosable={false} keyboard={false}>{editing&&material.data&&<MaterialEditor initial={material.data} onClose={()=>setEditing(false)} onSaved={async()=>{await cache.invalidateQueries({queryKey:['advertising']});setEditing(false)}}/>}</Drawer>
    <Drawer className="efficient-page" title={selectedVersion?`素材版本 v${selectedVersion.version}`:'素材版本'} open={!!selectedVersion} onClose={()=>setSelectedVersion(undefined)} footer={<DrawerFooter><Button onClick={()=>setSelectedVersion(undefined)}>关闭</Button></DrawerFooter>}>{selectedVersion&&<div className="page-stack"><pre className="text-content">{selectedVersion.content.body}</pre><Descriptions column={1} items={[{key:'link',label:'附带链接',children:selectedVersion.content.link??'无'},{key:'created',label:'创建时间',children:formatDate(selectedVersion.created_at)}]}/></div>}</Drawer>
  </Card>
}
