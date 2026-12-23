import { ClientPaginatedTable } from '../../../shared/client-paginated-table'
import { TableText } from '../../../shared/table-text'
import { TableRowActions } from '../../../shared/table-row-actions'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Input, Modal, Popconfirm, Popover, Space, Switch } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { identity, type Administrator, type User } from './api'

export function Administrators({ user }: { user: User }) {
  const cache = useQueryClient()
  const [search, setSearch] = useState('')
  const [keyword, setKeyword] = useState('')
  const query = useQuery({ queryKey: ['administrators', search], queryFn: () => identity.administrators(search) })
  const [editor, setEditor] = useState<{ row?: Administrator }>()
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [initialPassword, setInitialPassword] = useState('')
  const [deleting, setDeleting] = useState<Administrator>()
  const [selected, setSelected] = useState<Administrator>()
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const statusLock = useRef(false)
  const refresh = () => cache.invalidateQueries({ queryKey: ['administrators'] })
  const save = useMutation({
    mutationFn: () => editor?.row
      ? identity.updateAdministrator(editor.row.id, { display_name: name.trim() })
      : identity.createAdministrator({ username: username.trim(), display_name: name.trim(), password: initialPassword }),
    onSuccess: async () => {
      const current = editor?.row?.id === user.id
      setNotice(editor?.row ? '管理员已更新' : '管理员已新增')
      setEditor(undefined); setInitialPassword('')
      await refresh()
      if (current) await cache.invalidateQueries({ queryKey: ['session'] })
    },
  })
  const status = useMutation({
    mutationFn: async (row: Administrator) => {
      if (row.id === user.id) throw new Error('不能停用当前登录管理员')
      if (statusLock.current) throw new Error('状态更新正在进行')
      statusLock.current = true
      try { return await identity.updateAdministrator(row.id, { active: !row.active }) }
      finally { statusLock.current = false }
    },
    onSuccess: async (_, row) => { setNotice(row.active ? '管理员已停用' : '管理员已启用'); await refresh() },
    onError: async () => { await refresh() },
  })
  const remove = useMutation({
    mutationFn: () => identity.deleteAdministrator(deleting!.id),
    onSuccess: async () => { setDeleting(undefined); setNotice('管理员已删除，该账号已停用'); await refresh() },
  })
  const reset = useMutation({ mutationFn: () => identity.resetAdministrator(selected!.id, password), onSuccess: async () => {
    const current = selected?.id === user.id
    setSelected(undefined); setPassword(''); setNotice('密码已重设，该账号的现有会话已失效')
    if (current) {
      await cache.cancelQueries()
      cache.setQueryData(['session'], null)
      cache.removeQueries({ predicate: query => query.queryKey[0] !== 'session' })
    }
    else await refresh()
  } })
  const openEditor = (row?: Administrator) => {
    save.reset(); setEditor({ row }); setUsername(row?.username ?? ''); setName(row?.display_name ?? '')
    setInitialPassword('')
  }
  return <Card title={<Space size={4}>系统管理员<Popover trigger="click" content={<div style={{maxWidth:320}}>维护系统管理员账号、姓名和启用状态。停用或删除后该账号不能登录，现有会话立即失效。</div>}><Button type="text" aria-label="系统管理员说明" icon={<InfoCircleOutlined />} /></Popover></Space>}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Space wrap>
        <Input.Search aria-label="查询管理员" placeholder="按账号或姓名查询" value={keyword} maxLength={100} allowClear enterButton="查询" onChange={e => setKeyword(e.target.value)} onSearch={value => setSearch(value.trim())} />
        <Button onClick={() => { setKeyword(''); setSearch('') }}>重置</Button>
        <Button type="primary" onClick={() => openEditor()}>新增</Button>
      </Space>
      {notice && <Alert type="success" title={notice} closable onClose={() => setNotice('')} />}
      {query.error && <Alert type="error" title={query.error.message} />}
      {status.error && <Alert type="error" title={status.error.message} closable onClose={() => status.reset()} />}
      <ClientPaginatedTable<Administrator> subject="管理员" rowKey="id" dataSource={query.data ?? []} loading={query.isFetching} tableLayout="fixed" scroll={{x:520}} locale={{ emptyText: '暂无匹配的管理员' }} columns={[
        { title: '账号', dataIndex: 'username', render:value=><TableText value={value} limit={24}/> }, { title: '姓名', dataIndex: 'display_name', render:value=><TableText value={value} limit={24}/> },
        { title: '状态', width:110, render: (_, row) => <Popconfirm title={row.active ? '确认停用该管理员？' : '确认启用该管理员？'} description={row.active ? '停用后该账号不能登录，现有会话立即失效。' : '启用后该账号可以重新登录。'} okText="确认" cancelText="取消" onConfirm={() => status.mutate(row)}><Switch aria-label={`${row.username}启用状态`} title={row.id === user.id ? '不能停用当前登录管理员' : undefined} checked={row.active} checkedChildren="启用" unCheckedChildren="停用" disabled={row.id === user.id || status.isPending || query.isFetching} loading={status.isPending && status.variables?.id === row.id} /></Popconfirm> },
        { title: '操作', width:144, render: (_, row) => <TableRowActions rowLabel={row.username} actions={[
          {key:'edit',label:'编辑',onClick:()=>openEditor(row)},
          {key:'password',label:'重设密码',onClick:()=>{reset.reset();setSelected(row);setPassword('')}},
          {key:'delete',label:'删除',danger:true,disabled:row.id===user.id,onClick:()=>{remove.reset();setDeleting(row)}},
        ]}/> },
      ]} />
    </Space>
    <Modal title={editor?.row ? '编辑管理员' : '新增管理员'} okText="保存" cancelText="取消" open={!!editor} confirmLoading={save.isPending} okButtonProps={{ disabled: !username.trim() || !name.trim() || (!editor?.row && new TextEncoder().encode(initialPassword).length < 12) }} onCancel={() => { setEditor(undefined); setInitialPassword('') }} onOk={() => save.mutate()}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <label>账号<Input aria-label="管理员账号" autoComplete="off" maxLength={100} disabled={!!editor?.row} value={username} onChange={e => setUsername(e.target.value)} /></label>
        <label>姓名<Input aria-label="管理员姓名" maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        {!editor?.row && <label>初始密码<Input.Password aria-label="管理员初始密码" autoComplete="new-password" maxLength={128} value={initialPassword} onChange={e => setInitialPassword(e.target.value)} /><span>密码须为 12–128 字节。</span></label>}
        {save.error && <Alert type="error" title={save.error.message} />}
      </Space>
    </Modal>
    <Modal title="删除管理员" okText="确认删除" cancelText="取消" open={!!deleting} confirmLoading={remove.isPending} okButtonProps={{ danger: true }} onCancel={() => setDeleting(undefined)} onOk={() => remove.mutate()}>
      <p>确认删除管理员“{deleting?.username}”？删除后撤销管理员身份、停用账号并注销所有会话，历史任务和审计记录保留。</p>
      {remove.error && <Alert type="error" title={remove.error.message} />}
    </Modal>
    <Modal title="重设管理员密码" okText="确认重设密码" cancelText="取消" open={!!selected} confirmLoading={reset.isPending} okButtonProps={{ disabled: password.length < 12 }} onCancel={() => setSelected(undefined)} onOk={() => reset.mutate()}>
      <Input.Password aria-label="新密码" autoComplete="new-password" maxLength={128} value={password} onChange={e => setPassword(e.target.value)} />
      {reset.error && <Alert type="error" title={reset.error.message} />}
    </Modal>
  </Card>
}
