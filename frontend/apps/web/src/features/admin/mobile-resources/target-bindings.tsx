import { useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Drawer, Form, Input, InputNumber, Modal, Popover, Select, Space, Switch, Table, Tag } from 'antd'
import { api, mobileClientLabels, type MobileClient, type TargetBinding } from './api'
import { PaginationControls } from '../../../shared/pagination-controls'
import { TableIdentifier, TableText } from '../../../shared/table-text'
import { TableRowActions } from '../../../shared/table-row-actions'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { invalidateMobileResources } from '../../operations/mobile-execution/resource-queries'

function TargetPicker({ value, onChange, enabledOnly = false }: { value?: string; onChange: (value?: string) => void; enabledOnly?: boolean }) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<MobileClient>()
  const targets = useQuery({ queryKey: ['mobile-execution', 'binding-target-options', page, search, kind], queryFn: () => api.targets(page, search, undefined, kind) })
  const selected = useQuery({ queryKey: ['mobile-execution', 'target', value], queryFn: () => api.target(value!), enabled: Boolean(value) })
  const options = (targets.data?.items ?? []).map(target => ({ value: target.id, label: `${target.search_text} · ${mobileClientLabels[target.client_kind]} · ${target.id}`, disabled: enabledOnly && (!target.enabled || Boolean(target.archived_at)) }))
  if (value && !options.some(option => option.value === value)) options.push({ value, label: selected.data ? `${selected.data.search_text} · ${mobileClientLabels[selected.data.client_kind]} · ${value}` : value, disabled: enabledOnly && Boolean(selected.data && (!selected.data.enabled || selected.data.archived_at)) })
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Select aria-label="选择目标群类型" allowClear placeholder="全部群类型" value={kind} onChange={next => { setKind(next); setPage(1) }} options={Object.entries(mobileClientLabels).map(([optionValue, label]) => ({ value: optionValue, label }))} />
      <Input.Search aria-label="查找候选目标群" placeholder="搜索群名称" allowClear onSearch={next => { setSearch(next); setPage(1) }} />
    </Space>
    <Select aria-label="选择目标群" style={{ width: '100%' }} allowClear placeholder="选择一个目标群" value={value} onChange={onChange} options={options} loading={targets.isFetching} />
    {targets.error && <Alert type="error" title={targets.error.message} action={<Button onClick={() => void targets.refetch()}>重试目标列表</Button>} />}
    {selected.error && <Alert type="error" title={`目标信息无法读取：${selected.error.message}`} />}
    <PaginationControls page={page} more={targets.data?.page?.has_more} busy={targets.isFetching} change={setPage} subject="候选目标选项" />
  </Space>
}

function DevicePicker({ values, onChange, multiple = false }: { values: string[]; onChange: (values: string[]) => void; multiple?: boolean }) {
  const [page, setPage] = useState(1)
  const [names, setNames] = useState<Record<string, string>>({})
  const devices = useQuery({ queryKey: ['mobile-execution', 'binding-device-options', page], queryFn: () => api.platformDevices(page) })
  const options = (devices.data?.items ?? []).map(device => ({ value: device.id, label: `${device.name} · ${device.id}${!device.enabled ? '（已停用）' : ''}`, disabled: multiple && !device.enabled }))
  for (const value of values) if (!options.some(option => option.value === value)) options.push({ value, label: names[value] ?? value, disabled: false })
  const change = (next: string[]) => {
    setNames(previous => ({ ...previous, ...Object.fromEntries(options.map(option => [option.value, option.label])) }))
    onChange(next)
  }
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {multiple
      ? <Select aria-label="选择候选手机" mode="multiple" style={{ width: '100%' }} value={values} onChange={change} options={options} loading={devices.isFetching} placeholder="可跨页选择多台手机" />
      : <Select aria-label="筛选候选手机" allowClear style={{ width: '100%' }} value={values[0]} onChange={value => change(value ? [value] : [])} options={options} loading={devices.isFetching} placeholder="全部手机" />}
    {devices.error && <Alert type="error" title={devices.error.message} action={<Button onClick={() => void devices.refetch()}>重试手机列表</Button>} />}
    <PaginationControls page={page} more={devices.data?.page?.has_more} busy={devices.isFetching} change={setPage} subject="候选手机选项" />
  </Space>
}

function localTime(value?: string | null) {
  if (!value) return ''
  return new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function TargetBindings() {
  const cache = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const search = params.get('search') ?? ''
  const targetId = params.get('target_id') || undefined
  const deviceId = params.get('device_id') || undefined
  const [creating, setCreating] = useState(false)
  const [newTarget, setNewTarget] = useState<string>()
  const [newDevices, setNewDevices] = useState<string[]>([])
  const [createKey, setCreateKey] = useState(createIdempotencyKey)
  const [disabledBindings, setDisabledBindings] = useState<TargetBinding[]>([])
  const writeKeys = useRef(new Map<string, string>())
  const keyFor = (input: unknown) => {
    const identity = JSON.stringify(input)
    let key = writeKeys.current.get(identity)
    if (!key) { key = createIdempotencyKey(); writeKeys.current.set(identity, key) }
    return key
  }
  const [editing, setEditing] = useState<TargetBinding>()
  const [revoking, setRevoking] = useState<TargetBinding>()
  const [reason, setReason] = useState('')
  const [form] = Form.useForm<{ enabled: boolean; max_calls: number | null; valid_until: string }>()
  const query = useQuery({ queryKey: ['mobile-execution', 'platform-bindings', page, search, deviceId, targetId], queryFn: () => api.platformBindings(page, search, deviceId, targetId) })
  const target = useQuery({ queryKey: ['mobile-execution', 'target', targetId], queryFn: () => api.target(targetId!), enabled: Boolean(targetId) })
  const invalidate = () => invalidateMobileResources(cache)
  const change = (values: Record<string, string | undefined>) => setParams(previous => {
    const next = new URLSearchParams(previous)
    next.delete('page')
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }, { replace: true, state: location.state })
  const create = useMutation({ mutationFn: () => api.bind({ target_id: newTarget!, device_ids: newDevices }, createKey), onSuccess: result => { setDisabledBindings(result.bindings.filter(row => !row.enabled)); setCreating(false); void invalidate() } })
  const save = useMutation({ mutationFn: async () => {
    const values = await form.validateFields()
    const input = { expected_revision: editing!.revision, enabled: values.enabled, max_calls: values.max_calls ?? null, valid_until: values.valid_until ? new Date(values.valid_until).toISOString() : null }
    return api.updateBinding(editing!.id, input, keyFor(['update', editing!.id, input]))
  }, onSuccess: row => { setDisabledBindings(previous => previous.filter(binding => binding.id !== row.id)); setEditing(undefined); void invalidate() } })
  const revoke = useMutation({ mutationFn: () => api.unbind(revoking!.id, revoking!.revision, reason, keyFor(['revoke', revoking!.id, revoking!.revision, reason])), onSuccess: () => { setRevoking(undefined); void invalidate() } })
  const startEdit = (row: TargetBinding) => {
    save.reset(); setEditing(row)
    form.resetFields(); form.setFieldsValue({ enabled: row.enabled, max_calls: row.max_calls ?? null, valid_until: localTime(row.valid_until) })
  }
  const closeEditor = () => {
    if (save.isPending) return
    if (form.isFieldsTouched()) Modal.confirm({ title: '放弃未保存的绑定约束？', onOk: () => setEditing(undefined) })
    else setEditing(undefined)
  }
  const returnTo = location.state?.mobileResourceReturn ?? params.get('return_to')
  const returnPage = typeof returnTo === 'string' && /^\/admin\?/.test(returnTo) ? returnTo : undefined
  const returnLabel = returnPage?.includes('receiving-configurations') ? '返回接收配置' : returnPage?.includes('execution-devices') ? '返回手机设备' : returnPage?.includes('task') || returnPage?.includes('compose') ? '返回任务预览' : '返回目标群'
  return <Card className="efficient-page" title="候选关系与约束" extra={<Button type="primary" onClick={() => { create.reset(); setCreateKey(createIdempotencyKey()); setNewTarget(targetId); setNewDevices([]); setCreating(true) }}>新增候选绑定</Button>}>
    <p>维护手机与目标群的候选关系，不替代任务确认和发送授权。累计预算跨业务单位共享，修改或重新启用不清零。</p>
    <Space wrap>
      <Button onClick={() => returnPage ? location.state?.mobileResourceReturn ? navigate(-1) : navigate(returnPage) : navigate('/admin?view=mobile-targets')}>{returnLabel}</Button>
      {(targetId || deviceId) && <Button onClick={() => change({ target_id: undefined, device_id: undefined })}>清除关联条件</Button>}
    </Space>
    {targetId && <div className="page-actions">当前目标：{target.data?.search_text ?? '目标信息待核对'}<details className="evidence-disclosure"><summary>目标标识</summary><TableIdentifier value={targetId}/></details></div>}
    {target.error && <Alert type="error" title={target.error.message} />}
    {disabledBindings.length > 0 && <Alert type="warning" title="已有候选绑定仍为停用；新增不会启用" description={<details className="evidence-disclosure"><summary>查看 {disabledBindings.length} 条停用关系</summary><div className="page-actions">{disabledBindings.map(row => <Button key={row.id} onClick={() => startEdit(row)}>显式编辑约束：{row.device_name ?? row.device_id}</Button>)}</div></details>} />}
    <div className="filter-grid" style={{ marginBlock: 16 }}>
      <Popover trigger="click" title="按目标群精确筛选" content={<div style={{ width: 'min(420px, calc(100vw - 64px))' }}><TargetPicker value={targetId} onChange={value => change({ target_id: value })} /></div>}>
        <Button>目标群：{target.data?.search_text ?? targetId ?? '全部'}</Button>
      </Popover>
      <Popover trigger="click" title="按手机精确筛选" content={<div style={{ width: 'min(420px, calc(100vw - 64px))' }}><DevicePicker values={deviceId ? [deviceId] : []} onChange={values => change({ device_id: values[0] })} /></div>}>
        <Button>手机：{deviceId ?? '全部'}</Button>
      </Popover>
      <Input.Search key={search} aria-label="搜索候选绑定" placeholder="群名或手机名" defaultValue={search} allowClear onSearch={value => change({ search: value })} />
      <Button onClick={() => change({ target_id: undefined, device_id: undefined, search: undefined })}>重置筛选</Button>
    </div>
    {query.error && <Alert type="error" title={query.error.message} action={<Button onClick={() => void query.refetch()}>重试绑定列表</Button>} />}
    {!query.isError && <Table<TargetBinding> rowKey="id" tableLayout="fixed" scroll={{ x: 1050 }} loading={query.isFetching} dataSource={query.data?.items ?? []} pagination={false} locale={{ emptyText: targetId || deviceId || search ? '未找到匹配的候选绑定，可调整条件或新增关系。' : '暂无候选绑定，可选择目标群和手机建立关系。' }} columns={[
      { title: '手机', width: 170, render: (_, row) => <><TableText value={row.device_name} /><TableIdentifier value={row.device_id} /></> },
      { title: '目标群 / 类型', width: 220, render: (_, row) => <><TableText value={row.search_text} /><p>{row.client_kind ? mobileClientLabels[row.client_kind] : '未提供群类型'}</p><TableIdentifier value={row.target_id} /></> },
      { title: '绑定状态', width: 95, render: (_, row) => <Tag>{row.enabled ? '启用' : '停用'}</Tag> },
      { title: '累计调用 / 上限', width: 150, render: (_, row) => `${row.used_calls ?? '未提供'} / ${row.max_calls ?? '未设上限'}` },
      { title: '有效至', width: 180, render: (_, row) => row.valid_until ? new Date(row.valid_until).toLocaleString() : '未设期限' },
      { title: '操作', width: 140, render: (_, row) => <TableRowActions rowLabel={`${row.device_name ?? row.device_id} / ${row.search_text ?? row.target_id}`} actions={[
        { key: 'edit', label: '编辑约束', onClick: () => startEdit(row) },
        { key: 'target', label: '查看目标', onClick: () => navigate(`/admin?view=mobile-targets&target_id=${encodeURIComponent(row.target_id)}`) },
        { key: 'device', label: '查看手机', onClick: () => navigate(`/admin?view=execution-devices&device_id=${encodeURIComponent(row.device_id)}`) },
        { key: 'revoke', label: '停用绑定', danger: true, disabled: !row.enabled, onClick: () => { revoke.reset(); setReason(''); setRevoking(row) } },
      ]} /> },
    ]} />}
    <PaginationControls page={page} more={query.data?.page?.has_more} busy={query.isFetching} change={value => change({ page: String(value) })} subject="候选绑定" />
    <p>启用状态仅表示候选关系，不代表当前可以发送。期限、真实资源预算、业务方案及单次执行授权仍独立校验。</p>
    <Modal title={<span id="mobile-binding-create-title">新增候选绑定</span>} aria-labelledby="mobile-binding-create-title" okText="建立绑定" cancelText="取消" open={creating} destroyOnHidden confirmLoading={create.isPending} okButtonProps={{ disabled: !newTarget || newDevices.length === 0 || newDevices.length > 100 }} onCancel={() => {
      if (create.isPending) return
      if (newDevices.length || newTarget !== targetId) Modal.confirm({ title: '放弃未保存的候选绑定？', onOk: () => setCreating(false) })
      else setCreating(false)
    }} onOk={() => create.mutate()}>
      {create.error && <Alert type="error" title={create.error.message} />}
      <p>一个目标群可选择多台候选手机；新增不会启用已有停用关系，请显式编辑原关系约束。累计调用不重置，新增绑定不扩大旧预览或已确认任务的候选范围。</p>
      <TargetPicker value={newTarget} onChange={value => { setNewTarget(value); setCreateKey(createIdempotencyKey()) }} enabledOnly />
      <DevicePicker values={newDevices} onChange={values => { setNewDevices(values); setCreateKey(createIdempotencyKey()) }} multiple />
      <p>已选 {newDevices.length} 台手机，一次最多选择 100 台。</p>
      <p>调用上限和期限在创建后逐条编辑，不与建立关系伪装成一次原子写入。</p>
    </Modal>
    <Drawer title={<span id="mobile-binding-edit-title">编辑候选绑定</span>} aria-labelledby="mobile-binding-edit-title" open={Boolean(editing)} onClose={closeEditor} extra={<Button type="primary" loading={save.isPending} onClick={() => {
      void form.validateFields().then(values => {
        if (values.max_calls != null && editing?.used_calls != null && values.max_calls < editing.used_calls) Modal.confirm({ title: '上限低于累计调用，后续签发可能受限，仍要保存？', onOk: () => save.mutateAsync() })
        else save.mutate()
      }).catch(() => undefined)
    }}>保存约束</Button>}>
      <p>{editing?.device_name ?? editing?.device_id} / {editing?.search_text ?? editing?.target_id}</p>
      <TableIdentifier value={editing?.device_id} /><TableIdentifier value={editing?.target_id} />
      <p>已累计调用：{editing?.used_calls ?? '未提供'}（只读）。修改或重新启用不重置累计调用。</p>
      {save.error && <Alert type="error" title={save.error.message} description="若数据已变化，请刷新列表并核对最新记录后重试；当前输入保留供核对，不自动覆盖。" action={<Button onClick={() => void query.refetch()}>刷新列表</Button>} />}
      <Form form={form} layout="vertical">
        <Form.Item name="enabled" label="启用候选绑定" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="max_calls" label="累计调用上限" extra="留空表示未设上限；真实关系跨业务单位共享。" rules={[{ type: 'integer', min: 1, message: '上限须为正整数' }]}><InputNumber aria-label="绑定累计调用上限" min={1} precision={0} /></Form.Item>
        <Form.Item name="valid_until" label={`有效至（${Intl.DateTimeFormat().resolvedOptions().timeZone}）`} extra="留空表示未设期限。"><Input aria-label="绑定有效至" type="datetime-local" /></Form.Item>
      </Form>
    </Drawer>
    <Modal title={<span id="mobile-binding-revoke-title">停用此候选绑定？</span>} aria-labelledby="mobile-binding-revoke-title" okText="停用绑定" cancelText="取消" open={Boolean(revoking)} confirmLoading={revoke.isPending} okButtonProps={{ danger: true, disabled: !reason.trim() }} onCancel={() => {
      if (revoke.isPending) return
      if (reason.trim()) Modal.confirm({ title: '放弃未保存的停用理由？', onOk: () => setRevoking(undefined) })
      else setRevoking(undefined)
    }} onOk={() => revoke.mutate()}>
      <p>只停用这台手机与目标群的关系，不删除群或清零累计预算。</p>
      <Input.TextArea aria-label="停用绑定理由" placeholder="请填写停用理由" value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} />
      {revoke.error && <Alert type="error" title={revoke.error.message} />}
    </Modal>
  </Card>
}
