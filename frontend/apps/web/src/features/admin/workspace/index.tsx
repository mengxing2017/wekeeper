import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import {MobileDispatchRecords} from '../../operations/mobile-execution/dispatch-records'
import {MobileDeliveryExchanges} from '../../operations/mobile-execution/delivery-exchanges'
import {MobileDeviceQueue} from '../../operations/mobile-execution/device-queue'
import {dispatchUrlKeys} from '../../operations/mobile-execution/dispatch-record-query'
import {SourceAutomationTasks} from '../../operations/source-access/automation'
import {ReceivingConfigurations} from '../../operations/receiving-configurations'
import {MaterialLibrary,PlacementList,MaterialDetail} from '../../operations/advertising'
import { KeywordRules } from '../../operations/source-access/keywords'
import { AssignedRoutes } from '../../operations/source-access/assigned'
import { RouteManagement } from '../../operations/source-access/route-management'
import { SourceAccess } from '../../operations/source-access'
import { OfficialSenders } from '../../operations/wecom-senders'
import { MobileExecutionTasks } from '../../operations/mobile-execution/tasks'
import { ManualTaskList } from '../../operations/mobile-execution/manual-task-list'
import { SharedMobileResources } from '../mobile-resources'
import { MobileTargets } from '../../operations/mobile-execution/targets'
import { TargetBindings } from '../mobile-resources/target-bindings'
import { navigation, visibleNavigationKeys, DEFAULT_ADMIN_VIEW, type NavigationPage } from '../../../app/navigation'
import { formatDate } from '../../../shared/format-date'
import { Disclosure } from '../../../shared/disclosure'
import { Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { canonicalNavigation } from '../../../app/navigation-location'
import { AppShell } from '../../../app/shell'
import { lazy, Suspense, useState } from 'react'
const StatisticsOverview = lazy(() => import('../../operations/message-statistics'))
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Input,
  Space,
  Table,
  Tag,
} from 'antd'
import { ExecutionDevices } from '../../admin/devices'
import BroadcastTasks from '../../operations/broadcast-tasks'
import { Directory } from './directory'
import { Assets, GroupPicker } from './assets'
import { Editor } from './editor'
import { Administrators } from './administrators'
import { AuditEvents } from '../audit'
import { workspace, type Row, type Json, type Resource, type User } from './api'
export { label } from '../../../shared/label'
import { label } from '../../../shared/label'
import { SessionGate } from '../../identity'
export { SessionGate } from '../../identity'
const states: Record<string, string> = {
  member: '普通成员',
  operator: '运营',
  admin: '分发管理员',
  revoked: '已撤销分发授权',
  client_reported_success: '客户端报告成功',
  client_reported_failure: '客户端报告失败',
  unknown: '结果不确定',
  cancelled: '已取消',
  operator_confirmed: '人工确认已发送',
  operator_rejected: '人工确认未发送',
}
export const stateLabel = (v: Json | undefined) => states[label(v)] ?? label(v)
export function Workspace() {
  const [params] = useSearchParams()
  const location = useLocation()
  const canonical = canonicalNavigation(params)
  if (canonical) return <Navigate replace to={{pathname: location.pathname, search: `?${canonical}`, hash: location.hash}} />
  return (
    <SessionGate showSessionBar={false}>
      {(user, logout) => <Admin user={user} logout={logout} />}
    </SessionGate>
  )
}
function Admin({ user, logout }: { user: User; logout: () => Promise<void> }) {
  const cache = useQueryClient()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const allowedKeys = visibleNavigationKeys(user.platform_admin)
  const tab = params.get('view') ?? DEFAULT_ADMIN_VIEW
  const knownPage = navigation.find(n => n.key === tab)
  const navigate = (view: string) => setParams(previous => {
    const next = new URLSearchParams(previous)
    if (view !== previous.get('view')) {
      if ([view, previous.get('view')].some(value => value === 'mobile-dispatch-records' || value === 'mobile-delivery-exchanges')) {
        for (const key of dispatchUrlKeys) next.delete(key)
      }
      if ([view, previous.get('view')].some(value => ['mobile-targets', 'mobile-target-bindings', 'execution-devices', 'mobile-device-queue'].includes(value ?? ''))) {
        for (const key of ['target_id', 'item_id', 'device_id', 'client_kind', 'search', 'page']) next.delete(key)
      }
      if ([view, previous.get('view')].some(value => value === 'source-receipts' || value === 'source-route-configurations')) {
        for (const key of ['route','return_to','route_list_page','rm_page','rm_search','rm_status','rm_caller']) next.delete(key)
      }
    }
    next.set('view', view)
    next.delete('subview')
    const statisticsViews = ['statistics-overview', 'statistics-receiving', 'statistics-sending', 'statistics-failures', 'statistics-units']
    if (!statisticsViews.includes(view) || !statisticsViews.includes(previous.get('view') ?? DEFAULT_ADMIN_VIEW)) {
      for (const key of [...next.keys()]) if (key.startsWith('stats_')) next.delete(key)
    } else next.delete('stats_tab')
    return next
  })
  const updateDeviceLocation = (key: 'device_id' | 'page', value?: string) => setParams(previous => {
    const next = new URLSearchParams(previous)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true })
  const refresh = async () => { await cache.invalidateQueries({queryKey:['business']}) }
  function renderPage(page: NavigationPage) {
    switch (page.kind) {
      case 'statistics-overview':
      case 'statistics-receiving':
      case 'statistics-sending':
      case 'statistics-failures':
      case 'statistics-units': return <Suspense fallback={<p role="status">正在加载统计…</p>}><StatisticsOverview /></Suspense>
      case 'mobile-dispatch-records': return <MobileDispatchRecords />
      case 'mobile-delivery-exchanges': return <MobileDeliveryExchanges />
      case 'mobile-device-queue': return <MobileDeviceQueue key={location.search} />
      case 'source-credentials': return <SourceAccess />
      case 'ad-materials': return <MaterialLibrary />
      case 'ad-placements': return <PlacementList />
      case 'ad-material-detail': return <MaterialDetail />
      case 'keyword-rules': return <KeywordRules />
      case 'source-automation-tasks': return <SourceAutomationTasks />
      case 'source-routes': return page.mode === 'receipts' ? <AssignedRoutes /> : <RouteManagement />
      case 'audit': return <AuditEvents />
      case 'receiving-configurations': return <ReceivingConfigurations key={page.channel} channel={page.channel} admin={user.platform_admin} platformAdmin={user.platform_admin}/>
      case 'mobile-manual-tasks': return <ManualTaskList />
      case 'mobile-manual-compose': return <MobileExecutionTasks admin mode="compose" />
      case 'mobile-task-detail': return <MobileExecutionTasks admin mode="detail" />
      case 'mobile-targets': return <MobileTargets admin />
      case 'mobile-target-bindings': return <TargetBindings />
      case 'wecom-senders': return <OfficialSenders />
      case 'broadcast-tasks': return <BroadcastTasks admin platformAdmin />
      case 'groups': return <Panel administrator platformAdmin resource="groups" refresh={refresh} />
      case 'execution-devices': return <ExecutionDevices
        selectedDeviceId={params.get('device_id') ?? ''}
        pageNumber={Math.max(1, Number(params.get('page')) || 1)}
        onPageChange={page => updateDeviceLocation('page', String(page))}
        onSelectDevice={id => updateDeviceLocation('device_id', id)}
      />
      case 'mobile-business-schemes': return <SharedMobileResources />
      case 'wecom-assets': return <Assets />
      case 'wecom-directory': return <Directory />
      case 'administrators': return <Administrators user={user} />
      default: {
        const unsupported: never = page
        throw new Error(`Unknown page: ${JSON.stringify(unsupported)}`)
      }
    }
  }
  const page = !user.platform_admin ? <Alert type="warning" title="当前账号没有此功能的访问权限" />
    : !knownPage ? <Alert type="warning" title="页面不存在" /> : renderPage(knownPage.page)
  return <AppShell active={tab} onNavigate={navigate} username={user.display_name} platformAdmin={user.platform_admin} allowedKeys={allowedKeys} onLogout={logout}>{page}</AppShell>
}
function Panel({
  resource,
  refresh,
  administrator,
  platformAdmin,
}: {
  platformAdmin: boolean
  administrator: boolean
  resource: Resource
  refresh: () => Promise<void>
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Row>()
  const [selectedId, setSelectedId] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [groupFooter,setGroupFooter] = useState<HTMLDivElement|null>(null)
  const [pickerActivity,setPickerActivity] = useState({dirty:false,busy:false})
  const [editorActivity,setEditorActivity] = useState({dirty:false,busy:false})
  const closeGroup = () => { if(pickerActivity.busy||editorActivity.busy)return; if((pickerActivity.dirty||editorActivity.dirty)&&!window.confirm('放弃未保存的客户群修改？'))return; setCreating(false);setEditing(undefined);setPickerActivity({dirty:false,busy:false});setEditorActivity({dirty:false,busy:false}) }
  const query = `?${new URLSearchParams({ 'page[number]': String(page), 'page[size]': '30', ...(search ? { search } : {}) })}`
  const q = useQuery({
    queryKey: ['business', resource, query],
    queryFn: ({ signal }) => workspace.list(resource, query, signal),
  })
  const mutation = async (path: string, body: unknown, method = 'POST') => {
    await workspace.mutate(path, body, method)
    await refresh()
  }
  return (
    <>
      {q.error && <Alert type="error" title={q.error.message} />}
      {resource === 'groups' && administrator && (
        <>
          {(creating || editing) && (
            <Drawer
              open
              size="large"
              title={editing ? '编辑客户群' : '关联客户群'}
              onClose={closeGroup}
              closable={!pickerActivity.busy && !editorActivity.busy}
              keyboard={!pickerActivity.busy && !editorActivity.busy}
              mask={{closable:!pickerActivity.busy && !editorActivity.busy}}
              footer={<DrawerFooter><Button disabled={pickerActivity.busy || editorActivity.busy} onClick={closeGroup}>取消</Button><div ref={setGroupFooter} style={{display:'contents'}} /></DrawerFooter>}
            >
              {!editing && <GroupPicker onSaved={refresh} footerTarget={groupFooter} onActivity={setPickerActivity} />}
              {(editing || platformAdmin) && (
                <Disclosure
                  title={<>{editing ? '编辑客户群' : '平台例外：手填已知群标识'}</>}
                  open={!!editing}
                >
                  <Editor
                    key={editing?.id ?? 'new'}
                    footerTarget={groupFooter}
                    onActivity={setEditorActivity}
                    fields={[
                      { name: 'name', title: '群名称', value: label(editing?.name) },
                      {
                        name: 'corp_id',
                        title: '企业 ID（与应用配置一致）',
                        readOnly: !!editing,
                        value: label(editing?.corp_id),
                      },
                      {
                        name: 'chat_id',
                        title: '客户群 ID（保存后不可更换）',
                        readOnly: !!editing,
                        value: label(editing?.chat_id),
                      },
                      {
                        name: 'active',
                        title: '启用状态',
                        value: editing ? String(editing.active) : 'true',
                        options: [
                          { value: 'true', label: '启用' },
                          { value: 'false', label: '撤销' },
                        ],
                      },
                    ]}
                    onSave={(v) =>
                      mutation('groups', {
                        ...v,
                        id: editing?.id,
                        revision: editing?.revision ?? 0,
                        active: v.active === 'true',
                      })
                    }
                  />
                </Disclosure>
              )}
            </Drawer>
          )}
        </>
      )}
      <Card
        title="查询结果"
        extra={<Space wrap><Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" onClick={() => q.refetch()} loading={q.isFetching} />{
          resource === 'groups' && administrator && (
            <Button
              type="primary"
              onClick={() => {
                setEditing(undefined)
                setCreating(true)
              }}
            >
              关联客户群
            </Button>
          )}</Space>}
      >
        <Input.Search aria-label="搜索内容" placeholder="搜索标题或正文" style={{width:'min(100%, 360px)',marginBottom:16}} onSearch={(v) => { setSearch(v); setPage(1) }} />
        <Table<Row>
          rowKey="id"
          loading={q.isFetching}
          dataSource={q.data?.items ?? []}
          pagination={false}
          scroll={{ x: 880 }}
          columns={[
            {
              title: '标题 / 名称',
              key: 'title',
              width: 240,
              render: (_, r) => (
                <Button className="record-title" type="link" onClick={() => setSelectedId(r.id)}>
                  {label(r.title ?? r.name ?? r.group_name ?? r.display_name ?? r.action) || r.id}
                </Button>
              ),
            },
            {
              title: '内容摘要',
              key: 'summary',
              ellipsis: true,
              render: (_, r) =>
                label(r.content ?? r.body ?? r.detail ?? r.contact ?? r.chat_id) || '—',
            },
            {
              title: '状态',
              key: 'status',
              width: 140,
              render: (_, r) => (
                <Tag
                  color={
                    r.active === true
                      ? 'success'
                      : r.active === false
                        ? 'error'
                        : 'processing'
                  }
                >
                  {stateLabel(
                    r.state ?? r.role ??
                      (r.active === true ? '启用' : r.active === false ? '停用' : r.kind),
                  )}
                </Tag>
              ),
            },
            {
              title: '创建时间',
              key: 'created',
              width: 180,
              render: (_, r) => formatDate(r.created_at),
            },
            {
              title: '操作',
              key: 'actions',
              width: 150,
              fixed: 'right',
              render: (_, r) => (
                <Space size={8} wrap>
                  <Button type="link" onClick={() => setSelectedId(r.id)}>
                    详情
                  </Button>
                  {resource === 'groups' && administrator && (
                    <Button type="link" onClick={() => setEditing(r)}>
                      编辑
                    </Button>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>
      {q.data?.items
        .filter((r) => r.id === selectedId)
        .map((r) => (
          <Drawer
            key={r.id}
            open
            size="large"
            title={label(r.title ?? r.name ?? r.action) || '记录详情'}
            onClose={() => setSelectedId(undefined)}
            footer={<DrawerFooter><Button onClick={() => setSelectedId(undefined)}>关闭</Button></DrawerFooter>}
          >
            <Descriptions
              title="基本信息"
              column={1}
              bordered
              items={[
                { key: 'id', label: '记录 ID', children: r.id },
                {
                  key: 'status',
                  label: '状态',
                  children: <Tag>{stateLabel(r.state ?? r.kind)}</Tag>,
                },
                { key: 'created', label: '创建时间', children: formatDate(r.created_at) },
              ]}
            />
            <section className="detail-section">
              {r.content && <p className="text-content">{label(r.content)}</p>}
              {r.body && <p className="text-content">{label(r.body)}</p>}
              {r.reconciliation && (
                <p>
                  核对结果：{stateLabel(r.reconciliation)} · {label(r.reconciliation_note)}
                </p>
              )}
              <small>
                {formatDate(r.created_at)} {r.id}
              </small>
              {r.detail && <pre>{label(r.detail)}</pre>}
              {r.url && (
                <p>
                  <a href={label(r.url)} target="_blank" rel="noreferrer">
                    查看资源链接
                  </a>
                </p>
              )}
              {resource === 'groups' && administrator && (
                <Button
                  type="primary"
                  onClick={() => {
                    setEditing(r)
                    setSelectedId(undefined)
                  }}
                >
                  编辑
                </Button>
              )}
            </section>
          </Drawer>
        ))}
    </>
  )
}
