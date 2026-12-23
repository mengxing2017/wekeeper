import { DrawerFooter } from '../../../shared/drawer-footer'
import {BusinessSchemePage} from '../../admin/mobile-resources/business-scheme'
import { TableText } from '../../../shared/table-text'
import {useEffect,useRef,useState} from 'react'
import {useMutation,useQueries,useQuery,useQueryClient} from '@tanstack/react-query'
import {Alert,Button,Card,Drawer,Form,Input,Modal,Popover,Select,Space,Switch,Table,Tag} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import {PaginationControls} from '../../../shared/pagination-controls'
import {receivingConfigurations,receivingUnits,type ReceivingChannel,type ReceivingConfiguration,type ReceivingConfigurationInput,type ReceivingTargetInput} from './api'
import {invalidateMobileResources} from '../mobile-execution/resource-queries'
import {useMaintenanceReturn} from '../../../shared/maintenance-return'
import {resourceDiagnostics} from './resource-diagnostics'
import {MobileReceivingDrawer,mobileDraft} from './mobile-drawer'
type TargetOperation={unit:string;id:string;input:ReceivingTargetInput}
type RetainedConfiguration={unit:string;editor?:string;input:ReceivingConfigurationInput;targetName:string;directory?:string;operation?:TargetOperation}

type BusinessUnit = { id: string; name: string }
const unitPageSize = 10

function MobileUnitDirectory({ units, loading, admin, open, picker = false }: {
 units?: BusinessUnit[]; loading: boolean; admin: boolean; picker?: boolean;
 open: (unit: BusinessUnit, row?: ReceivingConfiguration) => void;
}) {
 const [search, setSearch] = useState('')
 const [status, setStatus] = useState<string>()
 const [page, setPage] = useState(1)
 const matches = units?.filter(unit => `${unit.name} ${unit.id}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? []
 const client = receivingConfigurations('mobile')
 const results = useQueries({ queries: matches.map((unit, index) => ({
  queryKey: ['receiving-configurations', 'mobile', unit.id, 1],
  queryFn: () => client.list(unit.id, 1),
  enabled: !!status || (index >= (page - 1) * unitPageSize && index < page * unitPageSize),
 })) })
 const rows = matches.map((unit, index) => ({ unit, result: results[index], configuration: results[index].data?.items[0] }))
 const filtered = status ? rows.filter(({ result, configuration }) => result.isSuccess && (status === 'missing' ? !configuration : configuration?.enabled === (status === 'enabled'))) : rows
 const activePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / unitPageSize)))
 return <div className="page-stack">
  <Space wrap>
   <Input aria-label="搜索业务单位" placeholder="搜索业务单位" allowClear value={search} onChange={event => { setSearch(event.target.value); setPage(1) }}/>
   <Select aria-label="配置状态" placeholder="全部配置状态" allowClear value={status} onChange={value => { setStatus(value); setPage(1) }} options={[{ value: 'enabled', label: '已启用' }, { value: 'disabled', label: '已停用' }, { value: 'missing', label: '未配置' }]}/>
  </Space>
  {status&&rows.some(row=>row.result.isError)&&<Alert type="warning" title="部分单位的配置读取失败" action={<Button onClick={()=>rows.filter(row=>row.result.isError).forEach(row=>void row.result.refetch())}>重试</Button>}/>}
  <Table rowKey={row => row.unit.id} size="small" scroll={{x:picker?460:690}} pagination={false}
   loading={loading || (!!status && rows.some(row => row.result.isFetching))}
   dataSource={filtered.slice((activePage - 1) * unitPageSize, activePage * unitPageSize)} columns={[
    { title: '业务单位', render: (_, row) => <><TableText value={row.unit.name}/>{row.configuration && <div className="mobile-receiving-caption">{row.configuration.name}</div>}</> },
    { title: '配置状态', render: (_, { result, configuration }) => <Tag color={configuration?.enabled ? 'success' : 'default'}>{result.isError ? '读取失败' : result.isPending ? '读取中' : !configuration ? '未配置' : configuration.enabled ? '已启用' : '已停用'}</Tag> },
    ...(!picker ? [
     { title: '客户端与范围', render: (_: unknown, { configuration }: typeof rows[number]) => (mobileDraft(configuration).client_rules ?? []).map(rule => <Tag color="blue" key={rule.client_kind}>{rule.client_kind === 'wechat' ? '个人微信' : '企业微信'} · {rule.target_ids.length} 群</Tag>) },
     { title: '群接收方式', render: (_: unknown, { configuration }: typeof rows[number]) => !configuration ? '—' : configuration.target_selection_mode === 'round_robin' ? '轮询一个群' : '全部群' },
    ] : []),
    ...(admin ? [{ title: '操作', render: (_: unknown, { unit, result, configuration }: typeof rows[number]) => result.isError
     ? <Button type="link" onClick={() => void result.refetch()}>重试</Button>
     : <Button type="link" disabled={!result.isSuccess} onClick={() => open(unit, configuration)}>{configuration ? (picker ? '编辑现有配置' : '编辑配置') : (picker ? '为此单位新增' : '新增')}</Button> }] : []),
   ]}/>
  {filtered.length > unitPageSize && <PaginationControls subject="业务单位" page={activePage} more={activePage * unitPageSize < filtered.length} change={setPage} />}
 </div>
}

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
 const [draft,setDraft]=useState(()=>restored?.input??mobileDraft())
 const [configuration,setConfiguration]=useState<ReceivingConfiguration>()
 const [pickingUnit,setPickingUnit]=useState(false)
 useEffect(()=>{if(restored&&channel==='wecom')form.setFieldsValue(restored.input)},[channel,form,restored])
 const key=['receiving-configurations',channel,unit]
 const query=useQuery({queryKey:[...key,page],queryFn:()=>client.list(unit,page),enabled:!!unit})
 const focusedId=params.get('configuration')
 const focused=useQuery({queryKey:[...key,'focused',focusedId],queryFn:()=>client.get(unit,focusedId!),enabled:!!unit&&!!focusedId&&unit===params.get('unit')})
 const selectedInput=editor?draft:savedInput
 const selectedTargets=[...(selectedInput?.target_ids??[])].sort()
 const selectedDevices=[...new Set(selectedInput?.client_rules?.flatMap(rule=>rule.device_ids)??[])].sort()
 const resources=useQuery({queryKey:['receiving-resources',channel,unit,selectedTargets,selectedDevices],queryFn:()=>channel==='mobile'?client.selectedResources(unit,selectedTargets,selectedDevices):client.resources(unit),enabled:!!unit&&admin&&(channel==='wecom'||!!selectedInput)})
 const save=useMutation({mutationFn:(input:ReceivingConfigurationInput)=>client.save(unit,editor!,channel==='mobile'?input:{...input,device_ids:[],device_dispatch_mode:null}),onSuccess:async(_row,input)=>{setSavedInput(input);setEditor(undefined);await cache.invalidateQueries({queryKey:key});await cache.invalidateQueries({queryKey:['receiving-resources']})}})
 const target=useMutation({mutationFn:(operation:TargetOperation)=>client.target(operation.unit,operation.id,operation.input),onSuccess:async(row,operation)=>{
  if('confirmation_required' in row){setPendingDuplicate({operation,token:row.duplicate_confirmation});return}
  setPendingDuplicate(undefined);targetOperation.current=undefined
  if(channel==='mobile'){
   setDraft(current=>({...current,target_ids:[...new Set([...current.target_ids,row.id])],client_rules:current.client_rules?.map(rule=>rule.client_kind===operation.input.client_kind?{...rule,target_ids:[...new Set([...rule.target_ids,row.id])]}:rule)}))
  }else form.setFieldValue('target_ids',[...new Set([...(form.getFieldValue('target_ids')??[]),row.id])])
  setTargetName('');setDirectory(undefined)
  await invalidateMobileResources(cache)
 }})
 const resetTargetIdentity=()=>{targetOperation.current=undefined;setPendingDuplicate(undefined);target.reset()}
 const createTarget=(targetKind?:NonNullable<ReceivingTargetInput['client_kind']>)=>{
  const input:ReceivingTargetInput={...(channel==='mobile'?{client_kind:targetKind}:{}),name:targetName,directory_group_id:channel==='wecom'?directory??null:null}
  if(!targetOperation.current||targetOperation.current.unit!==unit||targetOperation.current.input.client_kind!==targetKind)targetOperation.current={unit,id:crypto.randomUUID(),input}
  target.mutate(targetOperation.current)
 }
 const edit=(row?:ReceivingConfiguration, unitName?:string)=>{
  save.reset();resetTargetIdentity();setTargetName('');setDirectory(undefined);setEditor(row?.id??crypto.randomUUID())
  if(channel==='mobile'){setDraft({...mobileDraft(row),name:row?.name??(unitName?`${unitName} · 手机接收`.slice(0,120):'')});setConfiguration(row);return}
  form.resetFields();form.setFieldsValue({name:row?.name??'',enabled:row?.enabled??false,target_ids:row?.target_ids??[],device_ids:[],sender_ids:row?.sender_ids??[],target_selection_mode:row?.target_selection_mode??'all',device_dispatch_mode:null})
 }
 const mobile = channel === 'mobile'
 const directoryUnits = scope ? [{ id: scope, name: scope }] : units.data
 const unitName = directoryUnits?.find(row=>row.id===unit)?.name??unit
 const openForUnit = (chosen: {id:string;name:string}, row?:ReceivingConfiguration) => {
  setPickingUnit(false)
  if (editor && chosen.id === unit) return
  setSelected(chosen.id)
  setSavedInput(undefined)
  edit(row, chosen.name)
 }
 const addGroup=(kind?:NonNullable<ReceivingTargetInput['client_kind']>)=><div className="page-actions">
  <Input aria-label="新增群名称" placeholder="填写一个群名称" disabled={target.isPending} value={targetName} onChange={event=>{resetTargetIdentity();setTargetName(event.target.value)}}/>
  {channel==='wecom'&&<Select aria-label="已同步客户群" placeholder="选择已同步客户群" disabled={target.isPending} style={{width:'100%'}} value={directory} onChange={id=>{resetTargetIdentity();setDirectory(id);setTargetName(resources.data?.directory_groups?.find(group=>group.id===id)?.name??'')}} options={resources.data?.directory_groups?.map(group=>({value:group.id,label:group.name}))}/>}
  <Button disabled={!targetName.trim()||(channel==='wecom'&&!directory)} loading={target.isPending} onClick={()=>createTarget(kind)}>添加</Button>
  {target.error&&<Alert type="error" title={target.error.message}/>}
 </div>
 return <Card className="efficient-page" title={mobile?<Space size={4}>按业务单位管理接收配置<Popover trigger="click" title="自动发送授权与配置规则" content={<div style={{maxWidth:320}}><p>一个业务单位对应一条配置，可同时管理个人微信和企业微信。</p><p>启用即授权系统自动处理该单位之后的新消息。每单位维护一条手机接收配置，两个客户端共用选群方式。全部手机模式由每台手机分别发送，可能向同一群发送多次。配置变更只影响新消息。</p></div>}><Button type="text" aria-label="手机接收配置说明" icon={<InfoCircleOutlined/>}/></Popover></Space>:<Space size={4}>接收范围与自动发送配置<Popover trigger="click" title="自动发送授权与配置规则" content={<div style={{maxWidth:320}}>启用即授权系统自动处理该单位之后的新消息。使用现有企业微信发送账号，官方成员确认仍属于外部流程。配置变更只影响新消息。</div>}><Button type="text" aria-label="企业微信接收配置说明" icon={<InfoCircleOutlined/>}/></Popover></Space>} extra={admin&&<Button type="primary" disabled={!mobile&&!unit} onClick={()=>mobile?setPickingUnit(true):edit()}>{mobile?'新增配置':'新增'}</Button>}>
 <Space orientation="vertical" style={{width:'100%'}}>
 {!mobile&&!scope&&<div className="filter-grid"><label>业务单位<Select aria-label="业务单位" placeholder="选择业务单位" value={selected||undefined} onChange={v=>{setSelected(v);setPage(1)}} options={units.data?.map(u=>({value:u.id,label:u.name}))}/></label></div>}
 {savedInput&&!editor&&<Alert type={channel==='mobile'&&(!resources.isSuccess||resources.isError||resourceDiagnostics(savedInput,resources.data).length>0)?'warning':'success'} title="配置已保存" closable onClose={()=>setSavedInput(undefined)} description={channel==='mobile'?<>候选绑定独立维护。<div>{resources.isSuccess&&!resources.isError?resourceDiagnostics(savedInput,resources.data).join('；')||'所选范围内的候选关系均已启用。执行时独立校验资源、额度与单次授权。':'资源尚未成功同步，暂不能判断绑定关系'}</div></>:'配置只影响后续新消息，官方发送账号与实际发送结果独立核验。'}/>}
 {focused.isError&&<Alert type="warning" title="定位的接收配置读取失败，可能已删除或不可访问" description={focused.error.message}/>}
 {focused.data&&unit===params.get('unit')&&<div className="page-actions"><strong>定位的接收配置：{focused.data.name}</strong><Tag>{focused.data.enabled?'启用':'停用'}</Tag>{admin&&<Button onClick={()=>edit(focused.data)}>编辑此配置</Button>}<details className="evidence-disclosure"><summary>定位详情</summary><p>配置 ID：{focused.data.id}。此配置单独定位读取，不受列表分页限制。修改仅影响后续新消息。</p></details></div>}
 {(query.error||resources.error||units.error)&&<Alert type="error" title={query.error?.message||resources.error?.message||units.error?.message}/>}
 {channel==='mobile'&&unit&&admin&&<details className="evidence-disclosure"><summary>查看本单位手机业务方案</summary><BusinessSchemePage key={unit} unit={unit} unitName={units.data?.find(u=>u.id===unit)?.name??unit}/></details>}
 {mobile ? <>
  <MobileUnitDirectory units={directoryUnits} loading={!scope&&units.isFetching} admin={admin} open={openForUnit} />
 </> : <Table<ReceivingConfiguration> tableLayout="fixed" scroll={{x:600}} rowKey="id" dataSource={query.data?.items??[]} loading={!!unit&&query.isFetching} pagination={false} columns={[
  {title:'名称',dataIndex:'name',render:value=><TableText value={value}/>},
  {title:'状态',width:80,render:(_,row)=><Tag>{row.enabled?'启用':'停用'}</Tag>},
  {title:'群接收方式',render:(_,row)=>row.target_selection_mode==='round_robin'?'轮询一个群':'全部群'},
  {title:'发送账号数量',render:(_,row)=>row.sender_ids.length},
  {title:'群数量',width:96,render:(_,row)=>row.target_ids.length},
  ...(admin?[{title:'操作',width:88,render:(_:unknown,row:ReceivingConfiguration)=><Button type="link" onClick={()=>edit(row)}>编辑</Button>}]:[]),
 ]}/>}
 {channel==='wecom'&&<PaginationControls page={page} more={query.data?.page?.has_more} busy={query.isFetching} change={setPage} subject="接收配置"/>}
 </Space>
 {mobile&&pickingUnit&&<Drawer title="新增手机接收配置" size="large" open onClose={()=>setPickingUnit(false)} footer={<DrawerFooter><Button onClick={()=>setPickingUnit(false)}>取消</Button></DrawerFooter>}>
  <div className="page-stack"><strong>1. 选择单位</strong>
   {units.error&&<Alert type="error" title="业务单位读取失败" action={<Button onClick={()=>void units.refetch()}>重试</Button>}/>}
   <MobileUnitDirectory units={directoryUnits} loading={!scope&&units.isFetching} admin open={openForUnit} picker />
  </div>
 </Drawer>}
 {mobile&&editor&&!pickingUnit&&<MobileReceivingDrawer key={editor} unitName={unitName} hasPendingInput={!!targetName.trim() || !!directory} draft={draft} change={setDraft} configuration={configuration??query.data?.items.find(row=>row.id===editor)} selected={resources.isSuccess&&!resources.isError?resources.data:undefined} quickCreate={addGroup} preserve={()=>preserve({unit,editor,input:draft,targetName,directory,operation:targetOperation.current})} close={()=>{if(!save.isPending&&!target.isPending&&!pendingDuplicate)setEditor(undefined)}} backToUnits={()=>setPickingUnit(true)} save={()=>save.mutate(draft)} error={save.error?.message} busy={save.isPending} lockClient={target.isPending||!!pendingDuplicate}/>}
 {channel==='wecom'&&<Modal className="efficient-page" width={840} title="接收配置" open={!!editor} onCancel={()=>setEditor(undefined)} onOk={()=>void form.validateFields().then(v=>save.mutate(v)).catch(()=>undefined)} okText="保存" cancelText="取消" confirmLoading={save.isPending}>
 {save.error&&<Alert type="error" title={save.error.message}/>}<Form form={form} layout="vertical" className="form-grid">
 <Form.Item name="name" label="名称" rules={[{required:true,whitespace:true,max:120}]}><Input/></Form.Item>
 <Form.Item name="enabled" label="授权自动发送新消息" valuePropName="checked"><Switch/></Form.Item>
 <details className="evidence-disclosure full-row"><summary>新增接收群</summary>{addGroup()}</details>
 <Form.Item name="target_selection_mode" label="群接收方式" rules={[{required:true}]}><Select options={[{value:'all',label:'全部群'},{value:'round_robin',label:'轮询一个群'}]}/></Form.Item>
 <Form.Item noStyle shouldUpdate>{()=> <Alert className="full-row" type="info" title="自动发送授权摘要" description={`${form.getFieldValue('target_selection_mode')==='round_robin'?'每条新消息轮流选择一个群':'每条新消息发往全部所选群'}，使用现有企业微信发送账号。配置顺序即轮询顺序，变更只影响新消息。`}/>}</Form.Item>
 <Form.Item className="full-row" name="target_ids" label="接收群（按选择顺序）"><Select mode="multiple" optionFilterProp="label" options={resources.data?.targets.map(target=>({value:target.id,label:target.name,disabled:!target.enabled||Boolean(target.archived_at)}))}/></Form.Item>
 <Form.Item noStyle shouldUpdate>{()=> <OrderedResources label="群顺序" ids={form.getFieldValue('target_ids')??[]} options={resources.data?.targets??[]} change={ids=>form.setFieldValue('target_ids',ids)}/>}</Form.Item>
 <Form.Item name="sender_ids" label="发送账号"><Select mode="multiple" options={resources.data?.senders.map(sender=>({value:sender.id,label:sender.name}))}/></Form.Item>
 {editor&&query.data?.items.find(row=>row.id===editor)?.next_target_id&&<Alert type="info" title="下一轮起点（读取时参考）" description={resources.data?.targets.find(target=>target.id===query.data?.items.find(row=>row.id===editor)?.next_target_id)?.name??'列表首项'}/>}
 </Form></Modal>}
 <Modal title="发现同类型同名群，仍新增独立目标？" open={!!pendingDuplicate} okText="确认新增独立目标" cancelText="取消" confirmLoading={target.isPending} onCancel={()=>{if(!target.isPending)setPendingDuplicate(undefined)}} onOk={()=>{if(pendingDuplicate){const operation={...pendingDuplicate.operation,input:{...pendingDuplicate.operation.input,duplicate_confirmation:pendingDuplicate.token}};targetOperation.current=operation;target.mutate(operation)}}}>
 <p>相同名称不代表同一个真实群。只有明确确认才新增独立 UUID，不复用同名群的候选授权。</p>
 {target.error&&<Alert type="error" title={target.error.message}/>}
 </Modal></Card>
}

function OrderedResources({label,ids,options,change}:{label:string;ids:string[];options:{id:string;name:string}[];change:(ids:string[])=>void}){
 const move=(index:number,offset:number)=>{const ordered=[...ids];[ordered[index],ordered[index+offset]]=[ordered[index+offset],ordered[index]];change(ordered)}
 return <div aria-label={label}>{ids.map((id,i)=><div key={id}><span>{i+1}. {options.find(r=>r.id===id)?.name??id}</span><Button size="small" aria-label={`${label}第${i+1}项上移`} disabled={i===0} onClick={()=>move(i,-1)}>上移</Button><Button size="small" aria-label={`${label}第${i+1}项下移`} disabled={i===ids.length-1} onClick={()=>move(i,1)}>下移</Button></div>)}</div>
}
