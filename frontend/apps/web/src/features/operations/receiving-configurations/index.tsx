import {BusinessSchemePage} from '../../admin/mobile-resources/business-scheme'
import { TableText } from '../../../shared/table-text'
import {useEffect,useRef,useState} from 'react'
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Form,Input,Modal,Select,Space,Switch,Table,Tag} from 'antd'
import {PaginationControls} from '../../../shared/pagination-controls'
import {receivingConfigurations,receivingUnits,type ReceivingChannel,type ReceivingConfiguration,type ReceivingConfigurationInput,type ReceivingTargetInput} from './api'
import {invalidateMobileResources} from '../mobile-execution/resource-queries'
import {candidateMaintenanceHref,useMaintenanceReturn} from '../../../shared/maintenance-return'
import {shortResourceId} from '../../../shared/short-resource-id'
import {resourceDiagnostics} from './resource-diagnostics'
type TargetOperation={unit:string;id:string;input:ReceivingTargetInput}
type RetainedConfiguration={unit:string;editor?:string;input:ReceivingConfigurationInput;targetName:string;directory?:string;operation?:TargetOperation}
export function ReceivingConfigurations({channel,scope,admin,platformAdmin}:{channel:ReceivingChannel;scope?:string;admin:boolean;platformAdmin:boolean}){
 const cache=useQueryClient(),client=receivingConfigurations(channel)
 const {restored,preserve}=useMaintenanceReturn<RetainedConfiguration>(`receiving-${channel}-${scope??''}`)
 const params=new URLSearchParams(window.location.search)
 const [selected,setSelected]=useState(()=>restored?.unit??params.get('unit')??''),[page,setPage]=useState(1),[editor,setEditor]=useState<string|undefined>(restored?.editor)
 const unit=scope||selected
 const units=useQuery({queryKey:['receiving-business-units'],queryFn:receivingUnits,enabled:!scope&&platformAdmin})
 const [form]=Form.useForm<ReceivingConfigurationInput>()
 const [targetName,setTargetName]=useState(restored?.targetName??''),[directory,setDirectory]=useState<string|undefined>(restored?.directory)
 const targetOperation=useRef<TargetOperation|undefined>(restored?.operation)
 const [pendingDuplicate,setPendingDuplicate]=useState<{operation:TargetOperation;token:string}>()
 const [savedInput,setSavedInput]=useState<ReceivingConfigurationInput>()
 useEffect(()=>{if(restored)form.setFieldsValue(restored.input)},[form,restored])
 const targetKind=Form.useWatch('client_kind',form)
 const key=['receiving-configurations',channel,unit]
 const query=useQuery({queryKey:[...key,page],queryFn:()=>client.list(unit,page),enabled:!!unit})
 const focusedId=params.get('configuration')
 const focused=useQuery({queryKey:[...key,'focused',focusedId],queryFn:()=>client.get(unit,focusedId!),enabled:!!unit&&!!focusedId&&unit===params.get('unit')})
 const resources=useQuery({queryKey:['receiving-resources',channel,unit],queryFn:()=>client.resources(unit),enabled:!!unit&&admin})
 const save=useMutation({mutationFn:(v:ReceivingConfigurationInput)=>client.save(unit,editor!,{...v,client_kind:channel==='mobile'?v.client_kind:undefined,device_ids:channel==='mobile'?v.device_ids:[],sender_ids:channel==='wecom'?v.sender_ids:[],device_dispatch_mode:channel==='mobile'?v.device_dispatch_mode:null}),onSuccess:async(_row,input)=>{setSavedInput(input);setEditor(undefined);await cache.invalidateQueries({queryKey:key});await cache.invalidateQueries({queryKey:['receiving-resources']})}})
 const target=useMutation({mutationFn:(operation:TargetOperation)=>client.target(operation.unit,operation.id,operation.input),onSuccess:async(row,operation)=>{
  if('confirmation_required' in row){setPendingDuplicate({operation,token:row.duplicate_confirmation});return}
  setPendingDuplicate(undefined);targetOperation.current=undefined
  await invalidateMobileResources(cache)
  form.setFieldValue('target_ids',[...new Set([...(form.getFieldValue('target_ids')??[]),row.id])]);setTargetName('');setDirectory(undefined)
 }})
 const resetTargetIdentity=()=>{targetOperation.current=undefined;setPendingDuplicate(undefined);target.reset()}
 const createTarget=()=>{
  const input:ReceivingTargetInput={...(channel==='mobile'?{client_kind:targetKind}:{}),name:targetName,directory_group_id:channel==='wecom'?directory??null:null}
  if(!targetOperation.current||targetOperation.current.unit!==unit)targetOperation.current={unit,id:crypto.randomUUID(),input}
  target.mutate(targetOperation.current)
 }
 const edit=(row?:ReceivingConfiguration)=>{save.reset();resetTargetIdentity();setTargetName('');setDirectory(undefined);setEditor(row?.id??crypto.randomUUID());form.resetFields();form.setFieldsValue({client_kind:row?.client_kind,name:row?.name??'',enabled:row?.enabled??false,target_ids:row?.target_ids??[],device_ids:row?.device_ids??[],sender_ids:row?.sender_ids??[],target_selection_mode:row?row.target_selection_mode:'all',device_dispatch_mode:channel==='mobile'?(row?row.device_dispatch_mode:'round_robin'):null})}
 const targetLabel=(row:{id:string;name:string;client_kind?:string})=>channel==='mobile'?`${row.client_kind==='wechat'?'个人微信':'企业微信'} · ${row.name} · ${shortResourceId(row.id,resources.data?.targets.map(item=>item.id)??[])}`:row.name
 return <Card className="efficient-page" title="接收范围与自动发送配置" extra={admin&&<Button type="primary" disabled={!unit} onClick={()=>edit()}>新增</Button>}>
 <Space orientation="vertical" style={{width:'100%'}}>
 {!scope&&<div className="filter-grid"><label>业务单位<Select aria-label="业务单位" placeholder="选择业务单位" value={selected||undefined} onChange={v=>{setSelected(v);setPage(1)}} options={units.data?.map(u=>({value:u.id,label:u.name}))}/></label></div>}
 {!savedInput&&<details className="evidence-disclosure"><summary>自动发送授权与配置规则</summary><p>启用即授权系统自动处理该单位之后的新消息。同一个群可供多个配置使用；每条消息按配置选择群。{channel==='mobile'?'全部手机模式由每台手机分别发送，可能向同一群发送多次。':'使用现有企业微信发送账号，官方成员确认仍属于外部流程。'}配置变更不追溯已有消息。</p></details>}
 {savedInput&&<Alert type={channel==='mobile'&&(!resources.isSuccess||resources.isError||resourceDiagnostics(savedInput,resources.data).length>0)?'warning':'success'} title="配置已保存" closable onClose={()=>setSavedInput(undefined)} description={channel==='mobile'?<>配置选择范围不等于全局候选绑定授权；保存配置不会新增或启用绑定。<div>{resources.isSuccess&&!resources.isError?resourceDiagnostics(savedInput,resources.data).join('；')||'所选范围内的候选关系均已启用；执行时仍独立校验资源、额度与单次授权。':'资源尚未成功同步，暂不能判断绑定关系'}</div></>:'配置只影响后续新消息，官方发送账号与实际发送结果独立核验。'}/>}
 {focused.isError&&<Alert type="warning" title="定位的接收配置读取失败，可能已删除或不可访问" description={focused.error.message}/>}
 {focused.data&&unit===params.get('unit')&&<div className="page-actions"><strong>定位的接收配置：{focused.data.name}</strong><Tag>{focused.data.enabled?'启用':'停用'}</Tag>{admin&&<Button onClick={()=>edit(focused.data)}>编辑此配置</Button>}<details className="evidence-disclosure"><summary>定位详情</summary><p>配置 ID：{focused.data.id}。此配置单独定位读取，不受列表分页限制。修改仅影响后续新消息。</p></details></div>}
 {(query.error||resources.error||units.error)&&<Alert type="error" title={query.error?.message||resources.error?.message||units.error?.message}/>}
 {channel==='mobile'&&unit&&admin&&<details className="evidence-disclosure"><summary>查看本单位手机业务方案</summary><BusinessSchemePage key={unit} unit={unit} unitName={units.data?.find(u=>u.id===unit)?.name??unit}/></details>}
 <Table<ReceivingConfiguration> tableLayout="fixed" scroll={{x:600}} rowKey="id" dataSource={query.data?.items??[]} loading={!!unit&&query.isFetching} pagination={false} columns={[
  {title:'名称',dataIndex:'name',render:value=><TableText value={value}/>},
  {title:'状态',width:80,render:(_,row)=><Tag>{row.enabled?'启用':'停用'}</Tag>},
  {title:'群接收方式',render:(_,row)=>row.target_selection_mode==='round_robin'?'轮询一个群':'全部群'},
  {title:channel==='mobile'?'手机下发方式':'发送账号数量',render:(_,row)=>channel==='mobile'?(row.device_dispatch_mode==='all'?'全部手机分别执行':'轮询首选并自动换机'):row.sender_ids.length},
  {title:'群数量',width:96,render:(_,row)=>row.target_ids.length},
  ...(admin?[{title:'操作',width:88,render:(_:unknown,row:ReceivingConfiguration)=><Button type="link" onClick={()=>edit(row)}>编辑</Button>}]:[]),
 ]}/>
 <PaginationControls page={page} more={query.data?.page?.has_more} busy={query.isFetching} change={setPage} subject="接收配置"/>
 </Space>
 <Modal className="efficient-page" width={840} title="接收配置" open={!!editor} onCancel={()=>setEditor(undefined)} onOk={()=>void form.validateFields().then(v=>save.mutate(v)).catch(()=>undefined)} okText="保存" cancelText="取消" confirmLoading={save.isPending}>
 {save.error&&<Alert type="error" title={save.error.message}/>}<Form form={form} layout="vertical" className="form-grid">
 {channel==='mobile'&&<Form.Item name="client_kind" label="群类型" rules={[{required:true,message:'请选择群类型'}]}><Select disabled={target.isPending} onChange={()=>{form.setFieldValue('target_ids',[]);resetTargetIdentity()}} options={[{value:'wecom',label:'企业微信'},{value:'wechat',label:'个人微信'}]}/></Form.Item>}
 <Form.Item name="name" label="名称" rules={[{required:true,whitespace:true,max:120}]}><Input/></Form.Item>
 <Form.Item name="enabled" label="授权自动发送新消息" valuePropName="checked"><Switch/></Form.Item>
 <details className="evidence-disclosure full-row"><summary>新增接收群</summary><div className="page-actions">
 <Input aria-label="新增群名称" placeholder="填写一个群名称" disabled={target.isPending} value={targetName} onChange={e=>{resetTargetIdentity();setTargetName(e.target.value)}}/>
 {channel==='wecom'&&<Select aria-label="已同步客户群" placeholder="选择已同步客户群" disabled={target.isPending} style={{width:'100%'}} value={directory} onChange={id=>{resetTargetIdentity();setDirectory(id);setTargetName(resources.data?.directory_groups?.find(g=>g.id===id)?.name??'')}} options={resources.data?.directory_groups?.map(g=>({value:g.id,label:g.name}))}/>}
 <Button disabled={!targetName.trim()||(channel==='mobile'&&!targetKind)||(channel==='wecom'&&!directory)} loading={target.isPending} onClick={createTarget}>添加</Button>
 {target.error&&<Alert type="error" title={target.error.message}/>}
 </div></details>
 <Form.Item name="target_selection_mode" label="群接收方式" rules={[{required:true}]}><Select options={[{value:'all',label:'全部群'},{value:'round_robin',label:'轮询一个群'}]}/></Form.Item>
 {channel==='mobile'&&<Form.Item name="device_dispatch_mode" label="手机下发方式" rules={[{required:true}]}><Select options={[{value:'round_robin',label:'轮询首选并自动换机'},{value:'all',label:'全部手机分别执行'}]}/></Form.Item>}
 <Form.Item noStyle shouldUpdate>{()=> <Alert className="full-row" type="info" title="自动发送授权摘要" description={`${form.getFieldValue('target_selection_mode')==='round_robin'?'每条新消息轮流选择一个群':'每条新消息发往全部所选群'}；${channel==='mobile'?(form.getFieldValue('device_dispatch_mode')==='all'?'全部所选手机各自发送并独立反馈，可能向同一群发送多次':'按消息轮流选择首选，失败在授权候选内自动换机'):'使用现有企业微信发送账号'}。配置顺序即轮询顺序，变更只影响新消息。`}/>}</Form.Item>
 <Form.Item className="full-row" name="target_ids" label="接收群（按选择顺序）"><Select mode="multiple" optionFilterProp="label" options={resources.data?.targets.filter(t=>channel!=='mobile'||t.client_kind===targetKind).map(t=>({value:t.id,label:`${targetLabel(t)}${t.archived_at?'（已归档）':!t.enabled?'（已停用）':''}`,disabled:!t.enabled||Boolean(t.archived_at)}))}/></Form.Item>
 <Form.Item noStyle shouldUpdate>{()=> <OrderedResources label="群顺序" ids={form.getFieldValue('target_ids')??[]} options={resources.data?.targets.map(row=>({...row,name:targetLabel(row)}))??[]} change={ids=>form.setFieldValue('target_ids',ids)}/>}</Form.Item>
 {channel==='mobile'&&<Form.Item noStyle shouldUpdate>{()=> <details className="evidence-disclosure full-row"><summary>候选绑定维护与资源关联检查</summary><div className="page-stack"><p>选择接收范围不会建立候选绑定。系统管理员可独立维护关系，无需开启自动发送。</p><div className="page-actions">{(form.getFieldValue('target_ids')??[]).map((id:string)=><Button key={id} href={candidateMaintenanceHref(id)} onClick={()=>preserve({unit,editor,input:form.getFieldsValue(),targetName,directory,operation:targetOperation.current})}>维护候选绑定：{resources.data?.targets.find(row=>row.id===id)?targetLabel(resources.data.targets.find(row=>row.id===id)!):id}</Button>)}</div>{resources.isSuccess&&!resources.isError?<Alert type="info" title="所选资源关联检查" description={resourceDiagnostics(form.getFieldsValue(),resources.data).join('；')||'选择范围与候选绑定分别维护。'}/>:<Alert type="info" title="资源尚未成功同步，暂不能判断绑定关系"/>}</div></details>}</Form.Item>}
 {channel==='mobile'?<Form.Item name="device_ids" label="候选手机（按选择顺序）"><Select mode="multiple" options={resources.data?.devices.map(t=>({value:t.id,label:`${t.name}${!t.enabled?'（已停用）':''}`,disabled:!t.enabled}))}/></Form.Item>:<Form.Item name="sender_ids" label="发送账号"><Select mode="multiple" options={resources.data?.senders.map(t=>({value:t.id,label:t.name}))}/></Form.Item>}
 <Form.Item noStyle shouldUpdate>{()=>channel==='mobile'&&<OrderedResources label="手机顺序" ids={form.getFieldValue('device_ids')??[]} options={resources.data?.devices??[]} change={ids=>form.setFieldValue('device_ids',ids)}/>}</Form.Item>
 {editor&&query.data?.items.find(r=>r.id===editor)&&<Alert type="info" title="下一轮起点（读取时参考）" description={(()=>{const row=query.data.items.find(r=>r.id===editor)!;return `群：${resources.data?.targets.find(t=>t.id===row.next_target_id)?.name??'列表首项'}；手机：${resources.data?.devices.find(d=>d.id===row.next_device_id)?.name??'列表首项'}。并发消息可能先占用位置。`})()}/>}
 </Form></Modal>
 <Modal title="发现同类型同名群，仍新增独立目标？" open={!!pendingDuplicate} okText="确认新增独立目标" cancelText="取消" confirmLoading={target.isPending} onCancel={()=>{if(!target.isPending)setPendingDuplicate(undefined)}} onOk={()=>{if(pendingDuplicate){const operation={...pendingDuplicate.operation,input:{...pendingDuplicate.operation.input,duplicate_confirmation:pendingDuplicate.token}};targetOperation.current=operation;target.mutate(operation)}}}>
 <p>相同名称不代表同一个真实群。只有明确确认才新增独立 UUID，不复用同名群的候选授权。</p>
 {target.error&&<Alert type="error" title={target.error.message}/>}
 </Modal></Card>
}

function OrderedResources({label,ids,options,change}:{label:string;ids:string[];options:{id:string;name:string}[];change:(ids:string[])=>void}){
 const move=(index:number,offset:number)=>{const ordered=[...ids];[ordered[index],ordered[index+offset]]=[ordered[index+offset],ordered[index]];change(ordered)}
 return <div aria-label={label}>{ids.map((id,i)=><div key={id}><span>{i+1}. {options.find(r=>r.id===id)?.name??id}</span><Button size="small" aria-label={`${label}第${i+1}项上移`} disabled={i===0} onClick={()=>move(i,-1)}>上移</Button><Button size="small" aria-label={`${label}第${i+1}项下移`} disabled={i===ids.length-1} onClick={()=>move(i,1)}>下移</Button></div>)}</div>
}
