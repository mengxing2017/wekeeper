import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { TableIdentifier, TableText } from '../../../shared/table-text'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Drawer, Input, Space, Table } from 'antd'
import { auditEvents, type AuditEvent } from './api'
import { PaginationControls } from '../../../shared/pagination-controls'
import { formatDate } from '../../../shared/format-date'

export function AuditEvents() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<AuditEvent>()
  const query = `?${new URLSearchParams({ 'page[number]': String(page), 'page[size]': '30', ...(search ? { search } : {}) })}`
  const records = useQuery({ queryKey: ['audit-events', query], queryFn: ({ signal }) => auditEvents.list(query, signal) })
  return <section className="efficient-page">
    <Card title="审计记录" extra={<Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" onClick={() => void records.refetch()} loading={records.isFetching} />}>
      <Space orientation="vertical" style={{width:'100%'}}>
      {records.error && <Alert type="error" title={records.error.message} />}
      <Input.Search aria-label="搜索审计记录" placeholder="搜索操作、执行人、对象或请求标识" style={{width:'min(100%, 360px)'}} onSearch={value => { setSearch(value); setPage(1) }} />
      <Table<AuditEvent> tableLayout="fixed" scroll={{x:820}} rowKey="id" loading={records.isFetching} dataSource={records.data?.items ?? []} pagination={false}  columns={[
        { title: '操作', width:200, dataIndex: 'action', render:value=><TableText value={value} limit={28} label="操作"/> },
        { title: '执行账号标识', width:180, dataIndex: 'actor_id', render:value=>value?<TableIdentifier value={value}/>:'系统' },
        { title: '对象', dataIndex: 'object_id', render:value=><TableIdentifier value={value}/> },
        { title: '时间', width:180, dataIndex: 'created_at', render: value => formatDate(value) },
        { title: '详情', width:88, render: (_, record) => <Button type="link" onClick={() => setSelected(record)}>详情</Button> },
      ]} />
      <PaginationControls subject="操作审计" page={page} more={records.data?.page?.has_more} busy={records.isFetching} change={setPage} />
      </Space>
    </Card>
    <Drawer className="efficient-page" title="审计详情" open={!!selected} onClose={() => setSelected(undefined)} size="large" footer={<DrawerFooter><Button onClick={() => setSelected(undefined)}>关闭</Button></DrawerFooter>}>
      {selected && <div className="page-stack"><Descriptions column={1} size="small" items={[
        {key:'action',label:'操作',children:selected.action},{key:'actor',label:'执行账号标识',children:selected.actor_id?<TableIdentifier value={selected.actor_id}/>:'系统'},
        {key:'object',label:'对象',children:<TableIdentifier value={selected.object_id}/>},{key:'request',label:'请求标识',children:<TableIdentifier value={selected.request_id}/>},{key:'time',label:'时间',children:formatDate(selected.created_at)},
      ]}/><section><h3>记录内容摘要</h3><Descriptions column={1} size="small" items={Object.entries(selected.detail??{}).slice(0,6).map(([key,value])=>({key,label:key,children:<TableText value={typeof value==='object'?JSON.stringify(value):value} label="审计记录内容"/>}))}/><small>摘要最多显示 6 项，完整记录见原始证据。</small></section><details className="evidence-disclosure"><summary>原始 JSON 证据</summary><pre className="text-content">{JSON.stringify(selected.detail,null,2)}</pre></details></div>}
    </Drawer>
  </section>
}
