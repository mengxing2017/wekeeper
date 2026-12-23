import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {InfoCircleOutlined,LeftOutlined,RightOutlined} from '@ant-design/icons'
import {Alert,Button,Card,Input,Popover,Select,Space,Table,Typography} from 'antd'
import {formatDate} from '../../../shared/format-date'
import {TableIdentifier,TableText} from '../../../shared/table-text'
import {sourceReceipts,receiptReasonLabels,receiptStageLabels,type ReceiptQuery,type ReceiptSearchRow} from './api'
import {AdCompositions} from '../advertising'

type SearchKind='content'|'event_id'
type Stage=NonNullable<ReceiptQuery['processing_stage']>
const stages:Stage[]=['received','delegation_pending','task_created','not_dispatched']
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function SourceReceipts({route,backHref='/admin?view=source-receipts'}:{route:string;backHref?:string}){
 const [kind,setKind]=useState<SearchKind>('content'),[input,setInput]=useState(''),[applied,setApplied]=useState<{search_kind:SearchKind;search:string}>(),[stage,setStage]=useState<Stage>(),[error,setError]=useState('')
 const [cursors,setCursors]=useState<Array<string|undefined>>([undefined]),[index,setIndex]=useState(0)
 const cursor=cursors[index]
 const query=useQuery({queryKey:['source-receipt-search',route,applied,stage,cursor],queryFn:()=>sourceReceipts.search(route,{...applied,...(stage?{processing_stage:stage}:{}),...(cursor?{cursor}:{}),page_size:30})})
 const resetPage=()=>{setCursors([undefined]);setIndex(0)}
 const search=()=>{
  if(!input.trim()){setApplied(undefined);setError('');resetPage();return}
  if(Array.from(input).length>200){setError('搜索内容最多 200 个字符，列表仍显示上次查询结果');return}
  if(kind==='event_id'&&!uuid.test(input)){setError('请输入完整的消息 ID，列表仍显示上次查询结果');return}
  setError('');setApplied({search_kind:kind,search:input});resetPage()
 }
 const clear=()=>{setInput('');setApplied(undefined);setStage(undefined);setError('');resetPage()}
 const refresh=()=>{setError('');if(index===0)void query.refetch();else resetPage()}
 const next=()=>{const nextCursor=query.data?.next_cursor;if(!nextCursor)return;setCursors(previous=>[...previous.slice(0,index+1),nextCursor]);setIndex(index+1)}
 return <Card className="efficient-page" title={<Space size={4}>收件与回执<Popover trigger="click" content="源消息为调用方提交的原文；通道受理不代表送达。查询不会补发消息。"><Button type="text" aria-label="收件与回执说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} extra={<Space><Button href={backHref}>返回路由列表</Button><Button loading={query.isFetching} onClick={refresh}>刷新</Button></Space>}>
  {query.data&&<div style={{marginBottom:16}}><Space wrap><span>路由：{query.data.route_name??'路由信息不可用'}</span><span>调用方：{query.data.caller_name??'调用方信息不可用'}</span></Space></div>}
  <Space wrap><Select aria-label="搜索类型" value={kind} onChange={(value:SearchKind)=>{setKind(value);setInput('');setApplied(undefined);setError('');resetPage()}} options={[{value:'content',label:'源消息'},{value:'event_id',label:'消息 ID'}]}/><Input aria-label="搜索收件" placeholder={kind==='content'?'输入源消息关键词':'输入完整消息 ID'} value={input} onChange={event=>setInput(event.target.value)} onPressEnter={search} style={{width:260}}/><Select aria-label="处理结果筛选" allowClear placeholder="全部处理结果" value={stage} onChange={(value:Stage|undefined)=>{setStage(value);resetPage()}} options={stages.map(value=>({value,label:receiptStageLabels[value]}))}/><Button type="primary" onClick={search}>搜索</Button><Button onClick={clear}>清空筛选</Button></Space>
  {error&&<Alert type="error" title={error}/>}{query.error&&<Alert type="error" title={query.error.message} action={<Button onClick={()=>void query.refetch()}>重试</Button>}/>}
  <Table<ReceiptSearchRow> tableLayout="fixed" scroll={{x:850}} rowKey="id" loading={query.isFetching} dataSource={query.isError?[]:query.data?.items??[]} pagination={false} expandable={{expandedRowRender:row=><Space orientation="vertical" style={{width:'100%'}}><div>消息 ID：<TableIdentifier value={row.event_id}/></div><AdCompositions route={route} receipt={row.id}/></Space>}} columns={[
   {title:'源消息',render:(_,row)=>row.source_content_state==='available'?<TableText value={row.source_content} limit={60} label="源消息"/>:<Typography.Text type="secondary">源消息暂不可用</Typography.Text>},
   {title:'处理结果',width:140,render:(_,row)=>receiptStageLabels[row.processing_stage]??row.processing_stage},
   {title:'原因',width:160,render:(_,row)=><TableText value={row.reason_code?(receiptReasonLabels[row.reason_code]??row.reason_code):'—'}/>},
   {title:'接收时间',width:180,dataIndex:'received_at',render:value=>formatDate(value)},
   {title:'操作',width:160,render:(_,row)=><Button type="link" href={`/admin?view=source-automation-tasks&route=${encodeURIComponent(route)}&receipt=${encodeURIComponent(row.id)}`}>查看消息与发送结果</Button>},
  ]}/>
  <div className="pagination-controls"><Typography.Text type="secondary">按接收时间倒序</Typography.Text><Space><Button icon={<LeftOutlined/>} aria-label="上一页收件" disabled={index===0||query.isFetching} onClick={()=>setIndex(index-1)}/><Button icon={<RightOutlined/>} aria-label="下一页收件" disabled={!query.data?.has_more||!query.data.next_cursor||query.isFetching||query.isError} onClick={next}/></Space></div>
 </Card>
}
