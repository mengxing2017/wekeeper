import { ClientPaginatedTable } from '../../../shared/client-paginated-table'
import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {InfoCircleOutlined} from '@ant-design/icons'
import {Alert,Button,Card,Popover,Space} from 'antd'
import {TableText,TableIdentifier} from '../../../shared/table-text'
import {TableRowActions} from '../../../shared/table-row-actions'
import {sourceRouting} from './api'
import {SourceReceipts} from './receipts'
import {receiptReturn,receiptsHref} from './receipts-location'

export function AssignedRoutes(){
 const params=new URLSearchParams(window.location.search)
 const route=params.get('route')
 return route?<SourceReceipts key={route} route={route} backHref={receiptReturn(params.get('return_to'))}/>:<RouteList/>
}
function RouteList(){
 const initial=Number(new URLSearchParams(window.location.search).get('route_list_page'))
 const [page,setPage]=useState(Number.isInteger(initial)&&initial>0?initial:1)
 const q=useQuery({queryKey:['assigned-source-routes'],queryFn:()=>sourceRouting.assigned()})
 const back=`/admin?${new URLSearchParams({view:'source-receipts',route_list_page:String(page)})}`
 return <Card title={<Space size={4}>收件与回执<Popover trigger="click" content="选择路由查看收件、处理和发送结果。系统管理员可查看全部路由。"><Button type="text" aria-label="收件与回执说明" icon={<InfoCircleOutlined/>}/></Popover></Space>}>
  {q.error&&<Alert type="error" title={q.error.message}/>}
  <ClientPaginatedTable subject="路由" rowKey="id" loading={q.isFetching} dataSource={q.data?.items??[]} pagination={{pageSize:20,current:page,onChange:setPage}} tableLayout="fixed" scroll={{x:600}} columns={[
   {title:'调用方',width:160,dataIndex:'caller_name',render:value=><TableText value={value} limit={24}/>},{title:'路由名称 / ID',render:(_,r)=><div className="table-record"><TableText value={r.route_name} limit={24}/><TableIdentifier value={r.id}/></div>},
   {title:'状态',width:80,render:(_,r)=>r.status==='active'?'启用':'停用'},
   {title:'操作',width:160,render:(_,r)=><TableRowActions rowLabel={r.route_name} primaryCount={1} actions={[
    {key:'receipts',label:'收件与回执',href:receiptsHref(r.id,back)},
    {key:'automation',label:'查看消息与发送结果',href:`/admin?view=source-automation-tasks&route=${encodeURIComponent(r.id)}`},
   ]}/>}
  ]}/>
 </Card>
}
