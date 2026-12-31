import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Descriptions, Drawer, Empty, Input, Select, Space, Tag } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { formatDate, parseDate } from '../../../shared/format-date'
import { PaginationControls } from '../../../shared/pagination-controls'
import { receivingUnits } from '../receiving-configurations/api'
import { dispatchRecords, type DeviceQueueDelivery, type DeviceQueueOccupancy, type DeviceQueueQuery, type DeviceQueueTarget } from './api'
import './device-queue.css'

const clientLabels = { wechat: '个人微信', wecom: '企业微信' }
const sourceLabels = { manual: '手动发送', source_route: '自动接收' }
const presenceLabels: Record<string, string> = { online: '在线 · 无执行占用', offline: '离线', disabled: '已停用', unauthorized: '凭据不可用', connecting: '连接中', suspect: '连接待确认' }
const filterSelectProps = {
  allowClear: true,
  virtual: false,
  classNames: { content: 'device-queue-filter-value', popup: { root: 'device-queue-filter-popup', listItem: 'device-queue-filter-option' } },
}
const waitStates: Record<string, { label: string; description: string }> = {
  device_capacity_wait: { label: '等待手机空闲', description: '上次检查时授权候选手机的席位不可用；系统会自动重评。' },
  fairness_queue_wait: { label: '等待较早目标', description: '较早受理且符合条件的目标优先使用该手机。' },
  business_interval: { label: '等待发送间隔', description: '发送间隔尚未满足，到期后自动重评。' },
  business_scheme_wait: { label: '等待业务条件', description: '当前业务条件尚未满足，系统将按计划重评。' },
  quota_wait: { label: '等待额度', description: '当前额度不足，系统将按计划重评。' },
  awaiting_round_deadline: { label: '等待候选恢复', description: '本轮候选暂不可用。手机恢复后可提前重评；若仍未恢复，则按本轮故障时间结算。' },
  no_available_authorized_candidate: { label: '等待下一轮评估', description: '本轮已结束，系统将重新评估尚可尝试的授权候选。' },
}

type QueueEntry = DeviceQueueTarget | DeviceQueueOccupancy
type BusinessWait = NonNullable<DeviceQueueTarget['wait_detail']>

const businessLabels: Record<BusinessWait['reason'], string> = {
  execution_paused: '业务方案暂停', outside_allowed_window: '未到允许发送时段', quota_cooldown: '额度冷却中',
  quota_window_exhausted: '滚动额度已用尽', quota_daily_exhausted: '当日额度已用尽', resource_budget_unavailable: '绑定累计额度或有效期不可用',
}
const businessScopes = { unit: '业务单位', device: '手机', target: '目标群', binding: '设备与目标绑定' }

const intervalSources: Record<NonNullable<DeviceQueueTarget['interval_source']>, { label: string; description: string }> = {
  source_not_before: { label: '来源时间', description: '来源指定的最早发送时间尚未到达。' },
  attempt_not_before: { label: '尝试时间', description: '本次尝试的最早发送时间尚未到达。' },
  task_send_interval: { label: '任务跨目标间隔', description: '同一任务的跨目标发送间隔尚未结束。' },
}

function entryStatus(entry: QueueEntry, singleDevice?: boolean, observedAt?: string) {
  if ('reason' in entry) {
    if (entry.capacity_recheck_pending) {
      const retry = parseDate(entry.next_retry_at)
      const observed = parseDate(observedAt)
      const overdue = retry && observed && retry <= observed
      return {
        label: `${singleDevice ? '手机已空闲' : '有候选席位已空出'}，${overdue ? '重评已到期' : '待后台重评'}`,
        description: '席位状态已变化。系统仍需重查连接、授权及业务条件；空闲不代表可以发送。',
      }
    }
    if (entry.wait_detail) return {
      label: businessLabels[entry.wait_detail.reason],
      description: '这是已核实的一项阻塞；下次重评时仍需检查其他条件。',
    }
    return waitStates[entry.reason] ?? { label: '等待重评', description: '系统将自动检查等待条件。' }
  }
  if (entry.reported_busy) return { label: '等待手机交还', description: '手机报告旧执行包仍持有本机席位；收到交还反馈或达到兜底时限后重新评估。' }
  if (entry.state === 'superseded') return { label: '旧执行包仍占用手机', description: '收到最终结果或执行包有效期结束后释放席位。' }
  return entry.accepted_at
    ? { label: '已收件 · 等待执行结果', description: '手机已确认收件，平台正在等待最终结果。' }
    : { label: '已签发 · 等待收件', description: '执行包已签发，平台正在等待手机确认收件。' }
}

function entryName(entry: QueueEntry) {
  return entry.target_name || ('kind' in entry && entry.kind === 'inspection' ? '手机检查' : '当前投递')
}

function deliveryMetadata(entry: DeviceQueueDelivery) {
  return [entry.business_unit_name ?? entry.business_unit_id, entry.client_kind && clientLabels[entry.client_kind], entry.authorization_kind && sourceLabels[entry.authorization_kind]].filter(Boolean)
}

function occupancyDeadline(entry: DeviceQueueOccupancy) {
  if (entry.reported_busy) return { label: '占席兜底截止', time: entry.execute_before }
  if (entry.state === 'superseded') return { label: '执行包有效期截止', time: entry.execute_before }
  return entry.accepted_at ? { label: '结果等待截止', time: entry.result_deadline_at } : { label: '接收确认截止', time: entry.receipt_deadline_at }
}

export function MobileDeviceQueue() {
  const [params] = useSearchParams()
  const [filter, setFilter] = useState<DeviceQueueQuery>(() => ({ device_id: params.get('device_id') ?? undefined, item_id: params.get('item_id') ?? undefined }))
  const [activeId, setActiveId] = useState<string>()
  const [allWaiting, setAllWaiting] = useState(false)
  const [waitingPage, setWaitingPage] = useState(1)
  const [selected, setSelected] = useState<{ deviceId?: string; deviceName?: string; entry: QueueEntry }>()
  const units = useQuery({ queryKey: ['receiving-business-units'], queryFn: receivingUnits })
  const query = useQuery({ queryKey: ['mobile-device-queue', filter], queryFn: () => dispatchRecords.deviceQueue(filter), refetchInterval: 5_000 })
  const activeDevice = query.data?.devices.find(device => device.id === activeId) ?? query.data?.devices[0]
  const waitingFilter = allWaiting
    ? { ...filter, page: 1, all_waiting: true, waiting_page: waitingPage }
    : { ...filter, page: 1, device_id: activeDevice?.id, waiting_page: waitingPage }
  const fetchWaiting = allWaiting || (!!activeDevice && waitingPage > 1)
  const deviceQuery = useQuery({
    queryKey: ['mobile-device-queue-waiting', waitingFilter],
    queryFn: () => dispatchRecords.deviceQueue(waitingFilter),
    enabled: fetchWaiting,
    refetchInterval: 5_000,
  })
  const update = (patch: Partial<DeviceQueueQuery>) => {
    setFilter(current => ({ ...current, page: 1, ...patch }))
    setWaitingPage(1)
  }
  const isDenied = [query.error, fetchWaiting && deviceQuery.error].some(error => error && 'status' in error && (error.status === 401 || error.status === 403))
  const snapshot = isDenied ? undefined : query.data
  const selectedDevice = snapshot?.devices.find(device => device.id === selected?.deviceId)
  const waitingRows = allWaiting ? deviceQuery.data?.waiting : waitingPage > 1 ? deviceQuery.data?.devices[0]?.waiting : activeDevice?.waiting
  const waitingObservedAt = fetchWaiting ? deviceQuery.data?.observed_at : snapshot?.observed_at
  const waitingCount = allWaiting ? snapshot?.waiting_targets : activeDevice?.waiting_count
  const selectedEntry = selected?.entry
  const latestEntry = selectedEntry && ('execution_id' in selectedEntry
    ? (selectedDevice?.occupancy?.execution_id === selectedEntry.execution_id ? selectedDevice.occupancy : undefined)
    : waitingRows?.find(target => target.item_id === selectedEntry.item_id))
  const detail = isDenied ? undefined : latestEntry ?? selectedEntry
  const detailObservedAt = detail && 'reason' in detail ? waitingObservedAt : snapshot?.observed_at
  const occupancy = snapshot && activeDevice?.occupancy
  const refresh = () => {
    void query.refetch()
    if (fetchWaiting) void deviceQuery.refetch()
  }

  return <section className="device-queue page-stack" aria-label="手机设备队列">
    <div className="device-queue-toolbar">
      <span>查看手机占用、等待目标与下一步处理。</span>
      <Space wrap>
        <span className="device-queue-meta">最近刷新 {formatDate(snapshot?.observed_at, '—')}</span>
        <Button title="刷新快照" icon={<ReloadOutlined />} aria-label="刷新快照" loading={query.isFetching} onClick={refresh} />
      </Space>
    </div>
    <section className="device-queue-summary" aria-label="筛选结果概览" aria-live="polite">
      <div>当前占用手机<strong>{snapshot?.occupied_devices ?? '—'}</strong><small>匹配的设备共 {snapshot?.device_count ?? '—'} 台</small></div>
      <div>筛选后的等待目标<strong>{snapshot?.waiting_targets ?? '—'}</strong><small>同一目标跨候选手机只计一次</small></div>
      <div>离线手机<strong>{snapshot?.offline_devices ?? '—'}</strong><small>按设备最新快照统计</small></div>
    </section>
    <div className="device-queue-filters">
      <label>业务单位<Select {...filterSelectProps} aria-label="业务单位" placeholder="全部单位" value={filter.business_unit_id} showSearch={{ optionFilterProp: 'label' }} loading={units.isPending} options={units.data?.map(unit => ({ value: unit.id, label: unit.name }))} onChange={business_unit_id => update({ business_unit_id })} /></label>
      <label>客户端<Select {...filterSelectProps} aria-label="客户端" placeholder="全部客户端" value={filter.client_kind} options={Object.entries(clientLabels).map(([value, label]) => ({ value, label }))} onChange={client_kind => update({ client_kind })} /></label>
      <label>任务来源<Select {...filterSelectProps} aria-label="任务来源" placeholder="全部来源" value={filter.source_kind} options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} onChange={source_kind => update({ source_kind })} /></label>
      <label>等待原因<Select {...filterSelectProps} aria-label="等待原因" placeholder="全部原因" value={filter.reason} options={Object.entries(waitStates).map(([value, state]) => ({ value, label: state.label }))} onChange={reason => update({ reason })} /></label>
      <Button onClick={() => { setFilter({}); setWaitingPage(1) }}>清空筛选</Button>
    </div>
    {filter.item_id && <div><Button onClick={() => update({ item_id: undefined })}>清除目标定位</Button></div>}
    {query.error && <Alert type="error" title="队列读取失败" description={query.error.message} />}
    {query.isPending && <p role="status">正在读取设备队列…</p>}
    {units.error && <Alert type="warning" title="业务单位目录读取失败" />}
    {snapshot && <section className="device-queue-grid" aria-label="设备队列列表">
      <Card size="small" title="手机设备">
        <Input.Search aria-label="搜索手机" placeholder="搜设备名称或编号" key={filter.device_search ?? ''} defaultValue={filter.device_search} allowClear onSearch={value => update({ device_id: undefined, device_search: value.trim() || undefined })} />
        {filter.device_id && <Button type="link" onClick={() => update({ device_id: undefined })}>清除手机定位</Button>}
        <div className="device-queue-list">
          {snapshot.devices.map(device => <button key={device.id} type="button" aria-current={activeDevice?.id === device.id} onClick={() => { setActiveId(device.id); setAllWaiting(false); setWaitingPage(1) }}>
            <span className="device-queue-toolbar"><strong>{device.name}</strong><Tag color={device.occupancy ? 'processing' : device.presence === 'online' ? 'success' : 'default'}>{device.occupancy ? '占用' : presenceLabels[device.presence] ?? '连接状态未知'}</Tag></span>
            <small>{device.id} · {device.waiting_count} 个等待目标</small>
          </button>)}
        </div>
        {!snapshot.devices.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的手机" />}
        {((filter.page ?? 1) > 1 || snapshot.has_more) && <PaginationControls page={filter.page ?? 1} more={snapshot.has_more} busy={query.isPending} change={page => update({ page })} subject="手机" />}
        <small>同一目标可关联多台授权候选手机。</small>
      </Card>
      <div className="page-stack device-queue-content">
        <Card size="small" title="当前占用" extra={<small>按实机展示 · 独立于等待筛选</small>}>
          {activeDevice && occupancy ? <OccupancyEntry entry={occupancy} open={() => setSelected({ deviceId: activeDevice.id, deviceName: activeDevice.name, entry: occupancy })} /> : <div className="device-queue-entry">{activeDevice ? `${activeDevice.name}当前没有执行占用。` : '没有可查看的手机。'}</div>}
        </Card>
        <Card size="small" title={<div>等待目标 <small className="device-queue-meta">{allWaiting ? '按目标去重' : activeDevice?.name} · {waitingCount ?? 0} 项</small></div>} extra={<Space wrap>
          <Button size="small" aria-pressed={!allWaiting} type={!allWaiting ? 'primary' : 'default'} onClick={() => { setAllWaiting(false); setWaitingPage(1) }}>所选手机</Button>
          <Button size="small" aria-pressed={allWaiting} type={allWaiting ? 'primary' : 'default'} onClick={() => { setAllWaiting(true); setWaitingPage(1) }}>全部目标</Button>
        </Space>}>
          {fetchWaiting && deviceQuery.error && <Alert type="error" title="等待读取失败" description={deviceQuery.error.message} />}
          {fetchWaiting && deviceQuery.isPending && <p role="status">正在读取等待目标…</p>}
          {!!waitingRows?.length && <div className="device-queue-table"><table>
            <thead><tr><th scope="col">目标群 / 单位</th><th scope="col">客户端 / 来源</th><th scope="col">等待原因</th><th scope="col">受理时间</th><th scope="col">操作</th></tr></thead>
            <tbody>{waitingRows.map(entry => <tr key={entry.item_id}>
              <td><strong>{entryName(entry)}</strong><small>{entry.business_unit_name ?? entry.business_unit_id ?? '—'}</small></td>
              <td>{clientLabels[entry.client_kind]}<small>{sourceLabels[entry.authorization_kind]}</small></td>
              <td><Tag color="warning">{entryStatus(entry, !allWaiting, waitingObservedAt).label}</Tag></td><td>{formatDate(entry.accepted_at)}</td>
              <td><Button type="link" onClick={() => setSelected({ deviceId: allWaiting ? undefined : activeDevice?.id, deviceName: allWaiting ? undefined : activeDevice?.name, entry })}>查看投递详情</Button></td>
            </tr>)}</tbody>
          </table></div>}
          {(!fetchWaiting || deviceQuery.isSuccess) && !waitingRows?.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前范围内没有匹配的等待目标" />}
          {((waitingCount ?? 0) > 20 || waitingPage > 1) && <PaginationControls page={waitingPage} more={(waitingCount ?? 0) > waitingPage * 20} busy={fetchWaiting && deviceQuery.isPending} change={setWaitingPage} subject="等待目标" />}
          <Alert type="info" title="同一台手机串行执行，空出后优先处理较早且当前可发的目标。容量、发送间隔和额度等待不消耗故障轮次。" />
        </Card>
      </div>
    </section>}
    <Drawer title="投递详情" open={!!detail} onClose={() => setSelected(undefined)} footer={<DrawerFooter><Button onClick={() => setSelected(undefined)}>关闭</Button></DrawerFooter>}>
      {detail && <DeliveryDetail entry={detail} deviceName={selected?.deviceName} occupancy={selectedDevice?.occupancy} historical={!latestEntry} observedAt={detailObservedAt} />}
    </Drawer>
  </section>
}

function OccupancyEntry({ entry, open }: { entry: DeviceQueueOccupancy; open: () => void }) {
  const status = entryStatus(entry)
  const deadline = occupancyDeadline(entry)
  return <article className="device-queue-entry">
    <div className="device-queue-toolbar">
      <Space wrap><strong>{entryName(entry)}</strong><Tag color="processing">{status.label}</Tag></Space>
      <Button size="small" onClick={open}>查看执行尝试</Button>
    </div>
    <p>{deliveryMetadata(entry).join(' · ')}</p>
    <small className="device-queue-meta">{entry.attempt_id && `尝试 ${entry.attempt_id} · `}{deadline.label} {formatDate(deadline.time)}</small>
  </article>
}

function DeliveryDetail({ entry, deviceName, occupancy, historical, observedAt }: { entry: QueueEntry; deviceName?: string; occupancy?: DeviceQueueOccupancy | null; historical: boolean; observedAt?: string }) {
  const waiting = 'reason' in entry
  const status = entryStatus(entry, !!deviceName, observedAt)
  const business = waiting ? entry.wait_detail : null
  const interval = waiting && entry.reason === 'business_interval'
  const intervalSource = interval && entry.interval_source ? intervalSources[entry.interval_source] : undefined
  const intervalElapsed = interval && entry.eligible_after && observedAt && Date.parse(entry.eligible_after) <= Date.parse(observedAt)
  const description = intervalElapsed ? '时间已到，待后台重评。' : intervalSource?.description ?? status.description
  const execution = waiting ? occupancy : entry
  return <div className="page-stack">
    {historical && <Alert type="info" title="当前筛选快照已更新，以下为打开详情时的记录。" />}
    <Descriptions column={1} items={[
      { key: 'target', label: '投递目标', children: entryName(entry) },
      { key: 'metadata', label: '业务单位 / 客户端 / 来源', children: deliveryMetadata(entry).join(' · ') || '—' },
      { key: 'device', label: '当前查看设备', children: deviceName },
      { key: 'status', label: '当前状态', children: status.label },
      { key: 'reason', label: '状态说明', children: description },
      ...(waiting ? [
        { key: 'rounds', label: '已用轮次', children: entry.completed_rounds },
        { key: 'accepted', label: '受理时间', children: formatDate(entry.accepted_at) },
        { key: 'evaluated', label: '最近完成评估', children: formatDate(entry.evaluated_at, '尚未完成评估') },
        { key: 'state-updated', label: '等待状态更新', children: formatDate(entry.state_updated_at) },
        ...(business?.scope ? [{ key: 'business-scope', label: '受限维度', children: businessScopes[business.scope] }] : []),
        ...(business?.policy ? [{ key: 'business-policy', label: '限制来源', children: business.policy === 'frozen' ? '受理时冻结的方案' : '当前业务方案' }] : []),
        ...(business?.eligible_after ? [{ key: 'business-time', label: '该条件预计解除下限（额度不变时）', children: formatDate(business.eligible_after) }] : []),
        ...(interval ? [{ key: 'eligible', label: '最早允许发送', children: formatDate(entry.eligible_after) }] : []),
        ...(intervalSource ? [{ key: 'interval-source', label: '时间门槛来源', children: intervalSource.label }] : []),
        { key: 'retry', label: '计划重评', children: formatDate(entry.next_retry_at) },
        { key: 'candidates', label: '授权候选手机', children: entry.candidate_ids.join('、') },
      ] : [
        { key: 'assigned', label: '签发时间', children: formatDate(entry.assigned_at) },
        { key: 'deadline', label: occupancyDeadline(entry).label, children: formatDate(occupancyDeadline(entry).time) },
      ]),
      { key: 'attempt', label: '尝试 ID', children: entry.attempt_id ?? '—' },
    ]} />
    <Space wrap>
      {entry.task_id && <Button href={`/admin?view=mobile-task-detail&task=${encodeURIComponent(entry.task_id)}`}>查看任务</Button>}
      {entry.intake_id && entry.authorization_kind === 'source_route' && <Button href={`/admin?view=mobile-dispatch-records&intake=${encodeURIComponent(entry.intake_id)}`}>自动下发记录</Button>}
      {entry.configuration_id && entry.business_unit_id && <Button href={`/admin?view=mobile-receiving-configurations&unit=${encodeURIComponent(entry.business_unit_id)}&configuration=${encodeURIComponent(entry.configuration_id)}`}>接收配置</Button>}
      {execution && <Button href={`/admin?view=mobile-delivery-exchanges&execution_id=${encodeURIComponent(execution.execution_id)}`}>查看{waiting ? '占用中的' : ''}执行包</Button>}
    </Space>
  </div>
}
