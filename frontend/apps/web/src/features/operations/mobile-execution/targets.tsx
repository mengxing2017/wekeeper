import { DrawerFooter } from '../../../shared/drawer-footer'
import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Drawer, Form, Input, Modal, Popover, Select, Space, Switch, Table, Tag } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { api, type MobileTarget, type TargetInput, type MobileClient, mobileClientLabels } from './api'
import { TableRowActions } from '../../../shared/table-row-actions'
import { TableIdentifier, TableText } from '../../../shared/table-text'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { PaginationControls } from '../../../shared/pagination-controls'
import { invalidateMobileResources } from './resource-queries'

export function MobileTargets({ admin }: { admin: boolean }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const search = params.get('search') ?? ''
  const kind = params.get('client_kind')
  const clientKind: MobileClient | undefined = kind === 'wecom' || kind === 'wechat' ? kind : undefined
  const detailId = params.get('target_id') ?? ''
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<MobileTarget>()
  const [editingEnabled, setEditingEnabled] = useState(true)
  const [pendingDuplicate, setPendingDuplicate] = useState<{ input: TargetInput; token: string }>()
  const [form] = Form.useForm<TargetInput>()
  const change = (values: Record<string, string | undefined>) => setParams(previous => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }, { replace: true })
  const targets = useQuery({ queryKey: ['mobile-execution', 'targets', page, search, clientKind], queryFn: () => api.targets(page, search, undefined, clientKind) })
  const detail = useQuery({ queryKey: ['mobile-execution', 'target', detailId], queryFn: () => api.target(detailId), enabled: Boolean(detailId) })
  const invalidate = () => invalidateMobileResources(client)
  const save = useMutation({ mutationFn: async (input: TargetInput) => {
    if (editing) return api.updateTarget(editing.id, { client_kind: input.client_kind, search_text: input.search_text, remark: input.remark ?? '', enabled: editingEnabled, expected_revision: editing.metadata_revision }, createIdempotencyKey())
    return api.createTarget(input, createIdempotencyKey())
  }, onSuccess: (result, input) => {
    if ('confirmation_required' in result) { setPendingDuplicate({ input, token: result.duplicate_confirmation }); return }
    setPendingDuplicate(undefined); setOpen(false); form.resetFields(); void invalidate()
  } })
  const archive = useMutation({ mutationFn: (row: MobileTarget) => api.archiveTarget(row.id, row.metadata_revision, '管理员归档目标', createIdempotencyKey()), onSuccess: invalidate })
  const viewBindings = (id: string) => navigate(`/admin?view=mobile-target-bindings&target_id=${encodeURIComponent(id)}`, { state: { mobileResourceReturn: location.pathname + location.search } })
  const startEdit = (row?: MobileTarget) => {
    save.reset(); setPendingDuplicate(undefined); setEditing(row); setEditingEnabled(row?.enabled ?? true)
    form.resetFields()
    if (row) form.setFieldsValue(row)
    setOpen(true)
  }
  const closeForm = () => {
    if (save.isPending) return
    if (form.isFieldsTouched() || Boolean(editing && editingEnabled !== editing.enabled)) Modal.confirm({ title: '放弃未保存的群资料？', onOk: () => { setOpen(false); setPendingDuplicate(undefined) } })
    else { setOpen(false); setPendingDuplicate(undefined) }
  }
  return <Card title={<Space size={4}>手机目标群<Popover trigger="click" content={<div style={{maxWidth:320}}>维护群类型、群名称和备注。候选手机及关系约束在“手机候选绑定”管理；填写一个群名称即可。</div>}><Button type="text" aria-label="手机目标群说明" icon={<InfoCircleOutlined />} /></Popover></Space>} extra={admin && <Button type="primary" onClick={() => startEdit()}>新增目标群</Button>}>
    <Space wrap>
      <Select aria-label="筛选群类型" placeholder="全部群类型" allowClear value={clientKind} onChange={value => change({ client_kind: value, page: undefined })} options={Object.entries(mobileClientLabels).map(([value, label]) => ({ value, label }))} />
      <Input.Search key={search} aria-label="搜索手机目标群" placeholder="搜索群名称" allowClear defaultValue={search} onSearch={value => change({ search: value, page: undefined })} />
      <Button onClick={() => change({ search: undefined, client_kind: undefined, page: undefined })}>清空筛选</Button>
    </Space>
    {targets.error && <Alert type="error" title={targets.error.message} action={<Button onClick={() => void targets.refetch()}>重试</Button>} />}
    {archive.error && <Alert type="error" title={archive.error.message} />}
    {!targets.isError && <Table<MobileTarget> tableLayout="fixed" scroll={{ x: 760 }} rowKey="id" loading={targets.isFetching} dataSource={targets.data?.items ?? []} pagination={false} locale={{ emptyText: search || clientKind ? '未找到匹配的目标群，请调整或清空筛选。' : '暂无手机目标群。新增后可在接收配置或手机任务中选择，无需先绑定手机。' }} columns={[
      { title: '群类型', width: 120, render: (_, row) => mobileClientLabels[row.client_kind] },
      { title: '群名称', width: 240, render: (_, row) => <><Button type="link" onClick={() => change({ target_id: row.id })}><TableText value={row.search_text} /></Button><TableIdentifier value={row.id} /></> },
      { title: '备注', dataIndex: 'remark', render: value => <TableText value={value} /> },
      { title: '状态', width: 80, render: (_, row) => <Tag>{row.enabled ? '启用' : '停用'}</Tag> },
      ...(admin ? [{ title: '操作', width: 140, render: (_: unknown, row: MobileTarget) => <TableRowActions rowLabel={row.search_text} actions={[
        { key: 'edit', label: '编辑', onClick: () => startEdit(row) },
        { key: 'bindings', label: '查看候选绑定', onClick: () => viewBindings(row.id) },
        { key: 'archive', label: '归档', danger: true, loading: archive.isPending, confirm: { title: '归档此手机目标群？', description: '归档后不再作为新任务候选，不影响官方客户群。' }, onClick: () => archive.mutateAsync(row) },
      ]} /> }] : []),
    ]} />}
    <PaginationControls page={page} more={targets.data?.page?.has_more} busy={targets.isFetching} change={value => change({ page: String(value) })} subject="手机目标群" />
    <Drawer title={<span id="mobile-target-detail-title">手机目标群详情</span>} aria-labelledby="mobile-target-detail-title" open={Boolean(detailId)} onClose={() => change({ target_id: undefined })} footer={<DrawerFooter><Button onClick={() => change({ target_id: undefined })}>关闭</Button></DrawerFooter>} loading={detail.isPending}>
      {detail.error && <Alert type="error" title={detail.error.message} action={<Button onClick={() => void detail.refetch()}>重试</Button>} />}
      {detail.data && <Space orientation="vertical" style={{ width: '100%' }}>
        <Descriptions column={1} items={[
          { key: 'kind', label: '群类型', children: mobileClientLabels[detail.data.client_kind] },
          { key: 'name', label: '群名称', children: <TableText value={detail.data.search_text} /> },
          { key: 'id', label: '目标 ID', children: <TableIdentifier value={detail.data.id} /> },
          { key: 'remark', label: '备注', children: <TableText value={detail.data.remark} /> },
          { key: 'state', label: '状态', children: detail.data.enabled ? '启用' : '停用' },
        ]} />
        {admin && <Button onClick={() => viewBindings(detail.data.id)}>查看候选绑定</Button>}
      </Space>}
    </Drawer>
    <Modal title={editing ? '编辑手机目标群' : '新增手机目标群'} open={open} confirmLoading={save.isPending} onCancel={closeForm} onOk={() => void form.validateFields().then(values => save.mutate(values)).catch(() => undefined)}>
      {save.error && <Alert type="error" title={save.error.message} />}
      <Form form={form} layout="vertical">
        <Form.Item name="client_kind" label="群类型" extra={editing ? '创建后不可修改群类型。' : undefined} rules={[{ required: true, message: '请选择企业微信或个人微信' }]}><Select disabled={Boolean(editing)} options={Object.entries(mobileClientLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="search_text" label="群名称" rules={[{ required: true, whitespace: true, message: '请填写群名称' }]}><Input /></Form.Item>
        {editing && <Form.Item label="状态"><Switch aria-label="目标状态" checked={editingEnabled} onChange={setEditingEnabled} checkedChildren="启用" unCheckedChildren="停用" /></Form.Item>}
        <Form.Item name="remark" label="备注" extra="不用于搜索"><Input.TextArea aria-label="管理备注（不用于搜索）" /></Form.Item>
      </Form>
    </Modal>
    <Modal title="存在相同群名称的目标" open={Boolean(pendingDuplicate)} confirmLoading={save.isPending} okText="仍作为独立目标新增" onCancel={() => setPendingDuplicate(undefined)} onOk={() => pendingDuplicate && save.mutate({ ...pendingDuplicate.input, duplicate_confirmation: pendingDuplicate.token })}>
      {save.error && <Alert type="error" title={save.error.message} />}
      相同群名称不代表同一真实群。确认后将新增独立记录。
    </Modal>
  </Card>
}
