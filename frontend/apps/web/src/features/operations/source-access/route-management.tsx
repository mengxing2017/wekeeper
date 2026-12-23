import { DrawerFooter } from '../../../shared/drawer-footer'
import {useEffect,useState} from 'react'
import {useInfiniteQuery,useQuery} from '@tanstack/react-query'
import {InfoCircleOutlined} from '@ant-design/icons'
import {Alert,Button,Card,Drawer,Form,Input,Popover,Popconfirm,Select,Space,Switch,Table,Tag} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {TableIdentifier,TableText} from '../../../shared/table-text'
import {TableRowActions} from '../../../shared/table-row-actions'
import {sourceAccess,type SourceInput,type SourceRow} from './api'
import {receiptsHref} from './receipts-location'

function useCredentials(search:string) {
 return useInfiniteQuery({queryKey:['route-credential-picker',search],initialPageParam:1,queryFn:({pageParam})=>sourceAccess.list('source-credentials',pageParam,search),getNextPageParam:(last,pages)=>last.has_more?pages.length+1:undefined})
}
function CredentialPicker({value,onChange,allowClear=false}:{value?:string;onChange?:(value:string|undefined)=>void;allowClear?:boolean}) {
 const [search,setSearch]=useState('')
 const q=useCredentials(search)
 const selected=useQuery({queryKey:['route-credential-selected',value],queryFn:()=>sourceAccess.list('source-credentials',1,value),enabled:!!value})
 const items=q.data?.pages.flatMap(page=>page.items)??[]
 const selectedItem=selected.data?.items.find(item=>item.id===value)
 const options=[...items,...(selectedItem&&!items.some(item=>item.id===selectedItem.id)?[selectedItem]:[])].map(item=>({value:item.id,label:`${item.unit_name??item.id} · ${item.id}`}))
 return <Space orientation="vertical" style={{width:'100%'}}>
  <Select aria-label="调用方凭据" style={{width:'100%',minWidth:220}} showSearch filterOption={false} allowClear={allowClear} placeholder="选择调用方凭据" value={value} onChange={onChange} onSearch={setSearch} loading={q.isFetching} options={options} onPopupScroll={event=>{const target=event.currentTarget;if(target.scrollTop+target.clientHeight>=target.scrollHeight-24&&q.hasNextPage&&!q.isFetchingNextPage)void q.fetchNextPage()}}/>
  {q.hasNextPage&&<Button size="small" loading={q.isFetchingNextPage} onClick={()=>void q.fetchNextPage()}>加载更多调用方凭据</Button>}
  {q.error&&<Alert type="error" title="调用方凭据读取失败" description={q.error.message} action={<Button onClick={()=>void q.refetch()}>重试</Button>}/>}
 </Space>
}

export function RouteManagement(){
 const params=new URLSearchParams(window.location.search)
 const pageValue=Number(params.get('rm_page'))
 const [page,setPage]=useState(Number.isInteger(pageValue)&&pageValue>0&&pageValue<=100000?pageValue:1),[search,setSearch]=useState(params.get('rm_search')??''),[searchInput,setSearchInput]=useState(params.get('rm_search')??''),[status,setStatus]=useState(params.get('rm_status')??''),[caller,setCaller]=useState<string|undefined>(params.get('rm_caller')??undefined)
 const [editor,setEditor]=useState<SourceRow|null>()
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[statusBusy,setStatusBusy]=useState<string>()
 const [form]=Form.useForm<SourceInput>()
 useEffect(()=>{
  if(!dirty)return
  const unload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  const navigate=(event:MouseEvent)=>{if(event.target instanceof Element&&event.target.closest('.app-navigation li[role="menuitem"]')&&!window.confirm('有未保存的修改，确定离开吗？')){event.preventDefault();event.stopPropagation()}}
  window.addEventListener('beforeunload',unload);document.addEventListener('click',navigate,true)
  return ()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',navigate,true)}
 },[dirty])
 const backParams=new URLSearchParams({view:'source-route-configurations',rm_page:String(page)})
 if(search)backParams.set('rm_search',search)
 if(status)backParams.set('rm_status',status)
 if(caller)backParams.set('rm_caller',caller)
 const backHref=`/admin?${backParams}`
 const credentials=useCredentials('')
 const routes=useQuery({queryKey:['source-route-management',page,search,status,caller],queryFn:()=>sourceAccess.list('source-routes',page,search,status,caller??'')})
 const open=(row:SourceRow|null)=>{setError('');setDirty(false);form.resetFields();form.setFieldsValue({key_id:row?undefined:caller,business_unit_name:row?.business_unit_name,remark:row?.remark,status:row?.status??'active'});setEditor(row)}
 const close=()=>{if(!busy&&(!dirty||window.confirm('有未保存的修改，确定放弃吗？'))){setEditor(undefined);setDirty(false)}}
 const save=async()=>{setBusy(true);setError('');try{const v=await form.validateFields();await sourceAccess.save('source-routes',{...v,...(editor?{revision:editor.revision}:{})},editor?.id);setEditor(undefined);setDirty(false);await routes.refetch()}catch(e){if(e instanceof Error)setError(e.message)}finally{setBusy(false)}}
 const changeStatus=async(row:SourceRow)=>{setStatusBusy(row.id);setError('');try{
  const name=row.business_unit_name??row.route_name
  if(!name)throw new Error('无法读取单位名称，请刷新后重试')
  await sourceAccess.save('source-routes',{business_unit_name:name,remark:row.remark??'',status:row.status==='active'?'disabled':'active',revision:row.revision},row.id)
  await routes.refetch()
 }catch(e){setError(e instanceof Error?e.message:'更新路由状态失败')}finally{setStatusBusy(undefined)}}
 return <Card title="消息分发路由" extra={<Button type="primary" onClick={()=>open(null)}>新增</Button>}>
  {(error||routes.error)&&<Alert type="error" title={error||routes.error?.message} closable onClose={()=>setError('')}/>}
  <Space wrap align="start"><Input.Search aria-label="搜索单位或路由" placeholder="搜索单位或路由 ID" value={searchInput} onChange={event=>setSearchInput(event.target.value)} onSearch={value=>{setSearch(value);setPage(1)}}/><CredentialPicker value={caller} allowClear onChange={value=>{setCaller(value);setPage(1)}}/><Select aria-label="路由状态筛选" value={status} onChange={value=>{setStatus(value);setPage(1)}} options={[{value:'',label:'全部状态'},{value:'active',label:'启用'},{value:'disabled',label:'停用'}]}/><Button onClick={()=>{setSearch('');setSearchInput('');setStatus('');setCaller(undefined);setPage(1)}}>清空筛选</Button></Space>
  <Table<SourceRow> rowKey="id" loading={routes.isFetching} dataSource={routes.data?.items??[]} pagination={false} tableLayout="fixed" scroll={{x:800}} columns={[
   {title:'单位 / 路由',render:(_,row)=><div className="table-record"><TableText value={row.business_unit_name??row.route_name} label="单位名称"/><TableIdentifier value={row.id}/></div>},
   {title:'调用方',width:190,render:(_,row)=>{const credential=credentials.data?.pages.flatMap(item=>item.items).find(item=>item.id===row.key_id);return <div className="table-record">{credential?.unit_name&&<TableText value={credential.unit_name} label="调用方"/>}<TableIdentifier value={row.key_id}/></div>}},
   {title:'备注',dataIndex:'remark',render:(value:unknown)=><TableText value={value} label="备注"/>},
   {title:<Space size={4}>状态<Popover trigger="click" content="停用后不再接收新消息；已接收消息的重试和回执查询不受影响。凭据状态与后续发送授权仍独立校验。"><Button type="text" aria-label="路由状态说明" icon={<InfoCircleOutlined/>}/></Popover></Space>,width:130,render:(_,row)=>row.retired_at?<Tag>已退役</Tag>:<Popconfirm title={row.status==='active'?'确认停用此路由？':'确认启用此路由？'} description={row.status==='active'?'停用后不再接收新消息，已接收消息仍按原流程处理。':'启用后可接收新消息，凭据有效性仍需独立校验。'} okText="确认" cancelText="取消" onConfirm={()=>void changeStatus(row)}><Switch aria-label={`${row.business_unit_name??row.id}启用状态`} checked={row.status==='active'} checkedChildren="启用" unCheckedChildren="停用" disabled={!!row.retired_at||!!statusBusy} loading={statusBusy===row.id}/></Popconfirm>},
   {title:'操作',width:180,render:(_,row)=><TableRowActions rowLabel={row.business_unit_name??row.id} actions={[
    {key:'edit',label:'编辑',disabled:!!row.retired_at,onClick:()=>open(row)},
    {key:'receipts',label:'收件与回执',href:receiptsHref(row.id,backHref)},
    {key:'automation',label:'查看消息与发送结果',href:`/admin?view=source-automation-tasks&route=${encodeURIComponent(row.id)}`},
   ]}/>},
  ]}/>
  <PaginationControls page={page} more={routes.data?.has_more} busy={routes.isFetching} change={setPage} subject="消息分发路由"/>
  <Drawer open={editor!==undefined} title={editor?'编辑路由':'新增路由'} onClose={close} size="large" destroyOnHidden closable={!busy} keyboard={!busy} mask={{closable:!busy}} footer={<DrawerFooter><Button disabled={busy} onClick={close}>取消</Button><Button type="primary" loading={busy} onClick={()=>void save()}>保存</Button></DrawerFooter>}>
   {error&&<Alert type="error" title={error}/>}<Form form={form} layout="vertical" onValuesChange={()=>setDirty(true)}>
    {!editor&&<Form.Item name="key_id" label="调用方凭据" rules={[{required:true,message:'请选择调用方凭据'}]}><CredentialPicker/></Form.Item>}
    <Form.Item name="business_unit_name" label="单位名称" rules={[{validator:(_,value:string|undefined)=>{const name=value?.trim()??'';return name&&Array.from(name).length<=120?Promise.resolve():Promise.reject(new Error('请输入 1 至 120 个字符的单位名称'))}}]}><Input/></Form.Item>
    <Form.Item name="remark" label="备注"><Input.TextArea aria-label="路由备注"/></Form.Item>
    <Form.Item name="status" label="状态"><Select aria-label="路由状态" options={[{value:'active',label:'启用'},{value:'disabled',label:'停用'}]}/></Form.Item>
   </Form>
  </Drawer>

 </Card>
}
