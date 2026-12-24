import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import {useEffect,useRef,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {InfoCircleOutlined} from '@ant-design/icons'
import {Alert,Button,Card,Checkbox,Col,Descriptions,Drawer,Form,Input,Popover,Row,Select,Space,Table,Tag,Typography} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {formatDate} from '../../../shared/format-date'
import {TableText,TableIdentifier} from '../../../shared/table-text'
import {TableRowActions} from '../../../shared/table-row-actions'
import {sourceAccess,type SourceRow,type SourceInput} from './api'
import {credentialInstant,credentialLocalTime,credentialResolvedTime} from './credential-time'
import {CallerSecret} from './secret'

type CredentialForm={unit_name:string;remark?:string;status:string;valid_from:string;valid_until?:string;long_term:boolean}
const statusLabels:Record<string,string>={active:'启用',disabled:'停用',revoked:'已撤销'}
const statusOptions=Object.entries(statusLabels).map(([value,label])=>({value,label}))
const knownStatus=(value:string)=>Object.hasOwn(statusLabels,value)
const statusLabel=(value:string)=>knownStatus(value)?statusLabels[value]:`未知状态（${value}）`
const snapshot=(value:CredentialForm)=>JSON.stringify([value.unit_name??'',value.remark??'',value.status??'',value.valid_from??'',value.valid_until??'',!!value.long_term])
const description='下游填写 WeKeeper 服务地址、key_id 和 secret，并使用本凭据对应的路由 ID。系统不会回调或检查下游在线状态。每次查看密钥会记录操作审计。删除凭据及关联路由不可恢复，历史收件、任务和审计保留。'

export function SourceAccess() {return <CallerCredentials/>}
function CallerCredentials() {
 const kind='source-credentials' as const
 const [page,setPage]=useState(1),[search,setSearch]=useState(''),[status,setStatus]=useState(''),[source,setSource]=useState(''),[expiry,setExpiry]=useState('')
 const [editing,setEditing]=useState<SourceRow|null>(),[error,setError]=useState(''),[notice,setNotice]=useState<{type:'success'|'warning';text:string}>(),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false)
 const saving=useRef(false),initial=useRef(''),times=useRef<{from:string;until:string;fromLocal:string;untilLocal:string}>({from:'',until:'',fromLocal:'',untilLocal:''})
 const [form]=Form.useForm<CredentialForm>()
 const longTerm=Form.useWatch('long_term',form)
 const q=useQuery({queryKey:['source-admin',kind,page,search,status,source,expiry],queryFn:()=>sourceAccess.list(kind,page,search,status,source,expiry)})
 useEffect(()=>{
  if(!dirty&&!busy)return
  const unload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  const navigate=(event:MouseEvent)=>{
   if(!(event.target instanceof Element))return
   const target=event.target.closest('a[href],[role="menuitem"]')
   if(target&&(busy||!window.confirm('有未保存的修改，确定放弃吗？'))){event.preventDefault();event.stopPropagation()}
  }
  window.addEventListener('beforeunload',unload);document.addEventListener('click',navigate,true)
  return ()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',navigate,true)}
 },[dirty,busy])
 const open=(row:SourceRow|null)=>{
  const from=row?.valid_from??new Date().toISOString(),until=row?.valid_until??''
  const fromLocal=credentialLocalTime(from),untilLocal=credentialLocalTime(until)
  const values:CredentialForm={unit_name:row?.unit_name??'',remark:row?.remark??'',status:row?.status??'active',valid_from:fromLocal,valid_until:untilLocal,long_term:row?.valid_until==null}
  setError('');setNotice(undefined);setDirty(false);form.resetFields();form.setFieldsValue(values)
  times.current={from,until,fromLocal,untilLocal};initial.current=snapshot(values);setEditing(row)
 }
 const close=()=>{if(saving.current)return;if(dirty&&!window.confirm('有未保存的修改，确定放弃吗？'))return;setError('');setDirty(false);setEditing(undefined)}
 const save=async()=>{
  if(saving.current)return
  saving.current=true;setBusy(true);setError('')
  try{
   let values:CredentialForm
   try{values=await form.validateFields()}catch(e){const field=(e as {errorFields?:Array<{name:(string|number)[]}>}).errorFields?.[0];if(field)form.scrollToField(field.name,{focus:true});return}
   let from:string,until:string|null
   try{from=credentialResolvedTime(values.valid_from,times.current.fromLocal,times.current.from)}catch(e){form.setFields([{name:'valid_from',errors:[(e as Error).message]}]);form.scrollToField('valid_from',{focus:true});return}
   if(values.long_term)until=null
   else {
    try{until=credentialResolvedTime(values.valid_until??'',times.current.untilLocal,times.current.until)}catch(e){form.setFields([{name:'valid_until',errors:[(e as Error).message]}]);form.scrollToField('valid_until',{focus:true});return}
    if(credentialInstant(until)<=credentialInstant(from)){form.setFields([{name:'valid_until',errors:['失效时间必须晚于生效时间']}]);form.scrollToField('valid_until',{focus:true});return}
   }
   const input:SourceInput={unit_name:values.unit_name,remark:values.remark,status:values.status,valid_from:from,valid_until:until,...(editing?{revision:editing.revision}:{})}
   try{await sourceAccess.save(kind,input,editing?.id)}catch(e){setError(e instanceof Error?e.message:'保存失败，请重试');return}
   setDirty(false);setEditing(undefined);setNotice({type:'success',text:'凭据已保存'})
   try{const result=await q.refetch();if(result.isError)setNotice({type:'warning',text:'凭据已保存，但列表刷新失败，请重试刷新'})}
   catch{setNotice({type:'warning',text:'凭据已保存，但列表刷新失败，请重试刷新'})}
  }finally{saving.current=false;setBusy(false)}
 }
 const retryList=async()=>{try{const result=await q.refetch();if(!result.isError)setNotice({type:'success',text:'凭据已保存，列表已刷新'})}catch{return}}
 const act=async(action:()=>Promise<unknown>)=>{setError('');try{await action();await q.refetch()}catch(e){setError((e as Error).message)}}
 const options=editing&&!knownStatus(editing.status)?[...statusOptions,{value:editing.status,label:statusLabel(editing.status),disabled:true}]:statusOptions
 return <Card title={<Space size={4}>调用方凭据<Popover trigger="click" content={<div style={{maxWidth:320}}>每个下游对应一条凭据：key_id 是唯一的调用方凭据 ID，secret 是配套签名密钥。下游只需填写 WeKeeper 地址、key_id 和 secret。</div>}><Button type="text" aria-label="调用方凭据说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} extra={<Button onClick={()=>open(null)}>新增</Button>}>
 {notice&&<Alert type={notice.type} title={notice.text} closable onClose={()=>setNotice(undefined)} action={notice.type==='warning'?<Button title="刷新列表" icon={<ReloadOutlined />} aria-label="刷新列表" onClick={()=>void retryList()} />:undefined}/>}
 {((error&&editing===undefined)||(q.error&&notice?.type!=='warning'))&&<Alert type="error" title={editing===undefined&&error||q.error?.message}/>}
 <Space wrap><Input.Search aria-label="搜索调用方" onSearch={s=>{setSearch(s);setPage(1)}}/><Input aria-label="凭据 ID 筛选" placeholder="调用方凭据 ID（key_id）" value={source} onChange={e=>{setSource(e.target.value);setPage(1)}}/><Input aria-label="有效期截止筛选" placeholder="失效时间不晚于（UTC）" onBlur={e=>{setExpiry(e.target.value);setPage(1)}}/><Select aria-label="状态筛选" value={status} onChange={s=>{setStatus(s);setPage(1)}} options={[{value:'',label:'全部状态'},...statusOptions]}/></Space>
 <Table<SourceRow> rowKey="id" loading={q.isFetching} dataSource={q.data?.items??[]} pagination={false} tableLayout="fixed" scroll={{x:960}} columns={[
 {title:'平台 / 凭据',width:240,render:(_,r)=><div className="table-record"><TableText value={r.unit_name??r.route_name} limit={24} label="平台名称"/><TableIdentifier value={r.id}/></div>},{title:'备注',dataIndex:'remark',render:value=><TableText value={value} label="备注"/>},
 {title:'状态',width:100,render:(_,r)=><Tag>{statusLabel(r.status)}</Tag>},{title:'有效期至',width:180,render:(_,r)=>r.valid_until?formatDate(r.valid_until):'长期有效'},
 {title:'最近调用',width:180,dataIndex:'last_used_at',render:value=>formatDate(value)},
 {title:'操作',width:128,render:(_,r)=><TableRowActions rowLabel={r.unit_name??r.id} actions={[
  {key:'edit',label:'编辑',onClick:()=>open(r)},
  {key:'delete',label:'删除',danger:true,confirm:{title:'删除调用方凭据？',description:'将永久删除凭据及其消息分发路由，历史收件与任务保留。',okText:'确认删除'},onClick:()=>act(()=>sourceAccess.remove(r.id))},
 ]}/>}
 ]}/>
 <PaginationControls page={page} more={q.data?.has_more} busy={q.isFetching} change={setPage} subject="调用方凭据"/>
 <Drawer open={editing!==undefined} title={<Space size={4}>{editing?'详情 / 编辑':'新增'}<Popover trigger="click" content={<div style={{maxWidth:320}}>{description}</div>}><Button type="text" aria-label="凭据使用说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} onClose={close} size="large" destroyOnHidden closable={!busy} keyboard={!busy} mask={{closable:!busy}} footer={<DrawerFooter><Button disabled={busy} onClick={close}>取消</Button><Button type="primary" loading={busy} onClick={()=>void save()}>保存</Button></DrawerFooter>}>
 {error&&<Alert type="error" title={error}/>}
 {editing&&<Descriptions title="下游连接配置" column={1} items={[
 {key:'id',label:'凭据 ID（key_id）',children:<Typography.Text copyable>{editing.id}</Typography.Text>},
 {key:'secret',label:'签名密钥（secret）',children:<CallerSecret key={editing.id} keyId={editing.id}/>},
 ]}/>}
 <Typography.Title level={5}>基本信息</Typography.Title>
 <Form form={form} layout="vertical" onValuesChange={()=>setDirty(snapshot(form.getFieldsValue(true))!==initial.current)}>
 <Form.Item name="unit_name" label="平台名称" rules={[{required:true,whitespace:true,message:'请输入平台名称'}]}><Input/></Form.Item>
 <Form.Item name="remark" label="备注"><Input.TextArea aria-label="凭据备注"/></Form.Item>
 <Form.Item name="status" label="状态" rules={[{validator:(_,value:string)=>knownStatus(value)?Promise.resolve():Promise.reject(new Error('请选择有效状态'))}]}><Select aria-label="状态" options={options}/></Form.Item>
 <Row gutter={16}><Col xs={24} sm={12}><Form.Item name="valid_from" label="生效时间" rules={[{required:true,message:'请输入生效时间'}]}><Input type="datetime-local" step={1} aria-label="生效时间"/></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="valid_until" label="失效时间" dependencies={['long_term']} rules={[{validator:(_,value:string)=>form.getFieldValue('long_term')||value?Promise.resolve():Promise.reject(new Error('请输入失效时间'))}]}><Input type="datetime-local" step={1} aria-label="失效时间" disabled={longTerm}/></Form.Item></Col></Row>
 <Form.Item name="long_term" valuePropName="checked"><Checkbox>长期有效</Checkbox></Form.Item>
 </Form>
 </Drawer>
 </Card>
}
