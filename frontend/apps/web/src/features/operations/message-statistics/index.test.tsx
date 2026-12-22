import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import StatisticsOverview from './index'
import { messageStatistics, businessDirectory, type StatisticsOverview as Overview, type StatisticsModule, type StatisticsSnapshot } from './api'
vi.mock('../../../shared/charts/echart', () => ({ EChart: () => <div aria-label="图表" /> }))
vi.mock('./api', () => ({
  messageStatistics: { create: vi.fn(), details: vi.fn(), export: vi.fn() },
  businessDirectory: { platforms: vi.fn(), units: vi.fn() },
  receiptReasonLabels: {},
}))
const zero = { total: '0', sent: '0', failed: '0', unknown: '0', pending: '0' }
const fixture: Overview = {
  id: 'snapshot',
  metric_version: 'message-statistics/1',
  generated_at: '2026-11-18T02:00:00Z',
  expires_at: '2026-11-18T02:30:00Z',
  timezone: 'Asia/Shanghai',
  basis: 'cohort',
  filter: {
    start: '2026-11-01',
    end: '2026-11-18',
    grain: 'day',
    platform_id: null,
    business_unit_id: null,
    route_id: null,
    source_kind: 'all',
    channel: null,
    client_kind: null,
  },
  summary: {
    received: '1',
    dispatched: '1',
    not_dispatched: '0',
    partial_channel_failure: '0',
    processing: '1',
    incomplete: '0',
    historical_risk: '0',
    targets: { ...zero, total: '1', pending: '1' },
    responsibilities: { ...zero, total: '3', pending: '3' },
    attention: { ...zero, total: '1', pending: '1' },
  },
  cards: [
    {
      key: 'day',
      start: '2026-11-17T16:00:00Z',
      end: '2026-11-18T02:00:00Z',
      comparison_start: '2026-11-16T16:00:00Z',
      comparison_end: '2026-11-17T02:00:00Z',
      count: '1',
      previous: '0',
    },
  ],
  trend: [
    {
      start: '2026-11-17T16:00:00Z',
      received: '1',
      targets: { ...zero, total: '1', pending: '1' },
    },
  ],
  channels: [],
  units: [],
  failures: [],
  unclassified: '0',
}
function snapshot(module: StatisticsModule, model = fixture): StatisticsSnapshot {
  const { summary, cards, trend, channels, failures, units, unclassified, ...metadata } = model
  const content = {
    overview: summary,
    'receiving-periods': { cards },
    'receiving-trend': { trend },
    'sending-channels': { channels, unclassified },
    'sending-targets': { targets: summary.targets },
    'sending-responsibilities': { responsibilities: summary.responsibilities },
    'sending-trend': { trend },
    'failure-summary': { ...summary, failed: summary.targets.failed, unknown: summary.targets.unknown },
    'failure-reasons': { failures },
    units: { units },
    attention: { attention: summary.attention },
  }
  return { ...metadata, id: `${model.id}:${module}`, module, data: content[module] } as StatisticsSnapshot
}
function mockModules(model = fixture) {
  vi.mocked(messageStatistics.create).mockImplementation(async module => snapshot(module, model))
}
class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserver)
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }),
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function show(entry = '/admin?view=statistics-overview') {
  vi.mocked(businessDirectory.platforms).mockResolvedValue({ items: [], has_more: false })
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[entry]}>
        <StatisticsOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
it('places the statistics explanation in the filter header without a timestamp row', async () => {
  mockModules()
  show()

  const explanation = await screen.findByRole('button', { name: '统计口径说明' })
  const header = screen.getByText('统计筛选').closest('.ant-card-head')
  expect(header).not.toBeNull()
  expect(within(header as HTMLElement).getByRole('button', { name: '统计口径说明' })).toBe(explanation)
  expect(screen.queryByText(/^统计时间：/)).toBeNull()

  fireEvent.click(explanation)
  expect(await screen.findByText(/指标版本：message-statistics\/1/)).toBeTruthy()
})

it('shows the channel counting note only when opening the icon beside the sending metric', async () => {
  mockModules()
  show('/admin?view=statistics-sending')

  const metric = await screen.findByRole('combobox', { name: '发送比较指标' })
  const controls = metric.closest('.ant-space') as HTMLElement
  const note = '同一来源消息可涉及多个发送途径，途径消息数不可直接相加'
  expect(screen.queryByText(note)).toBeNull()

  fireEvent.click(within(controls).getByRole('button', { name: '发送途径统计口径说明' }))
  expect(await screen.findByText(note)).toBeTruthy()
})

it('shows the unit ranking note only when opening the icon beside the unit metric', async () => {
  mockModules()
  show('/admin?view=statistics-units')

  const metric = await screen.findByRole('combobox', { name: '单位比较指标' })
  const controls = metric.closest('.ant-space') as HTMLElement
  const note = '按群目标结果排序，显示前 0 / 共 0 个业务单位。完整范围见下方数据表。'
  expect(screen.queryByText(note)).toBeNull()

  fireEvent.click(within(controls).getByRole('button', { name: '业务单位排序说明' }))
  expect(await screen.findByText(note)).toBeTruthy()
})

it('puts the failure counting notes in the unknown results card header', async () => {
  mockModules({
    ...fixture,
    summary: { ...fixture.summary, historical_risk: '3' },
  })
  show('/admin?view=statistics-failures')

  const header = (await screen.findByText('未知结果')).closest('.ant-card-head') as HTMLElement
  const history = '历史未知风险涉及 3 个目标，与当前结果桶有交集，不加入失败合计。'
  const units = '未下发、最终失败和失败尝试是不同计数单位；超时或尚无反馈不等于确定未发送。'
  expect(screen.queryByText(history)).toBeNull()
  expect(screen.queryByText(units)).toBeNull()

  fireEvent.click(within(header).getByRole('button', { name: '失败与核对统计口径说明' }))
  expect(await screen.findByText(history)).toBeTruthy()
  expect(screen.getByText(units)).toBeTruthy()
})

it.each([
  ['未下发消息', 'message', 'not_dispatched', '2', '条'],
  ['最终失败', 'target', 'failed', '3', '项'],
  ['未知结果', 'target', 'unknown', '4', '项'],
])('shows the %s count and opens its matching details', async (label, object, outcome, value, unit) => {
  mockModules({
    ...fixture,
    summary: {
      ...fixture.summary,
      not_dispatched: '2',
      targets: { ...zero, total: '7', failed: '3', unknown: '4' },
    },
  })
  vi.mocked(messageStatistics.details).mockRejectedValue(new Error('明细已更新'))
  show('/admin?view=statistics-failures')

  const card = (await screen.findByText(label)).closest('.ant-card') as HTMLElement
  expect(within(card).getByText(value)).toBeTruthy()
  expect(within(card).getByText(unit)).toBeTruthy()
  fireEvent.click(within(card).getByRole('button', { name: `查看${label}明细` }))
  await waitFor(() =>
    expect(messageStatistics.details).toHaveBeenCalledWith(
      'snapshot:failure-summary',
      expect.objectContaining({ object, outcome, page: 1 }),
      expect.anything(),
    ),
  )
  expect(await within(screen.getByRole('dialog')).findByRole('button', { name: '刷新' })).toBeTruthy()
})

it('keeps targets and independent phone responsibilities separate and drills into the same version', async () => {
  mockModules()
  vi.mocked(messageStatistics.details).mockResolvedValue({
    items: [],
    has_more: false,
    snapshot_id: 'snapshot',
  })
  show('/admin?view=statistics-sending')
  expect(await screen.findByText('应执行责任 3 项')).toBeTruthy()
  expect(screen.getByText('群目标 1 项；成功/全部目标 0%，成功/明确结果 —')).toBeTruthy()
  fireEvent.click(screen.getByText('处理中 3').closest('button')!)
  await waitFor(() =>
    expect(messageStatistics.details).toHaveBeenCalledWith(
      'snapshot:sending-responsibilities',
      expect.objectContaining({ object: 'responsibility', outcome: 'pending', page: 1 }),
      expect.anything(),
    ),
  )
  expect(
    screen.getByText('与图表使用同一查询版本。原记录展示最新业务状态，可能较统计时间更新。'),
  ).toBeTruthy()
})
it('shows a compact overview and moves detailed analysis to its own view', async () => {
  mockModules()
  show()
  expect(await screen.findByText('接收消息（条）')).toBeTruthy()
  expect(screen.getByText('最终失败目标（项）')).toBeTruthy()
  expect(await screen.findByText('当前关注（不限所选日期）')).toBeTruthy()
  expect(screen.queryByText('应执行责任 3 项')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '发送分析' }))
  expect(await screen.findByText('应执行责任 3 项')).toBeTruthy()
})
it('renders the receiving trend without waiting for a slow overview and isolates its error', async () => {
  let rejectOverview!: (error: Error) => void
  vi.mocked(messageStatistics.create).mockImplementation(async module => {
    if (module === 'overview') return new Promise((_, reject) => { rejectOverview = reject })
    return snapshot(module)
  })
  show()
  expect(await screen.findByRole('region', { name: '接收消息趋势图' })).toBeTruthy()
  expect(screen.queryByText('接收消息（条）')).toBeNull()
  rejectOverview(new Error('数据库暂不可用'))
  expect(await screen.findByText('期间概况统计查询失败：数据库暂不可用')).toBeTruthy()
  expect(screen.getByRole('region', { name: '接收消息趋势图' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy()
  vi.mocked(messageStatistics.create).mockClear()
  mockModules()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('接收消息（条）')).toBeTruthy()
  expect(vi.mocked(messageStatistics.create).mock.calls.map(([module]) => module)).toEqual(['overview'])
})

it('shows a statistics timeout without returning zero counts or automatically retrying', async () => {
  vi.mocked(messageStatistics.create).mockRejectedValue(new Error('统计查询超时，请稍后重试'))
  show('/admin?view=statistics-units')
  expect(await screen.findByText('业务单位统计查询失败：统计查询超时，请稍后重试')).toBeTruthy()
  expect(screen.queryByText('应执行责任 0 项')).toBeNull()
  expect(messageStatistics.create).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy()
})

it('waits for a matching channel snapshot before drilling down and preserves the result identity', async () => {
  const channel = {
    id: 'mobile:wechat',
    name: 'mobile:wechat',
    platform_name: null,
    received: '1',
    targets: { ...zero, total: '1', sent: '1' },
    responsibilities: { ...zero, total: '3', sent: '3' },
  }
  let finish: (value: StatisticsSnapshot) => void = () => {}
  vi.mocked(messageStatistics.create).mockImplementation(async (module, filter) => {
    if (module !== 'sending-channels') return snapshot(module)
    if (!filter.channel) return snapshot(module, { ...fixture, channels: [channel] })
    return new Promise((resolve) => { finish = resolve })
  })
  vi.mocked(messageStatistics.details).mockResolvedValue({
    items: [],
    has_more: false,
    snapshot_id: 'channel-snapshot',
  })
  show('/admin?view=statistics-sending&stats_client_kind=wechat')
  await screen.findByText('应执行责任 3 项')
  const summaries = screen.getAllByText('查看数据表（精确数值与明细操作）')
  fireEvent.click(summaries[0])
  const details = summaries[0].closest('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  await waitFor(() => expect(details.querySelector('table')).not.toBeNull())
  fireEvent.click(
    Array.from(details.querySelectorAll('button')).find((b) => b.textContent === '1')!,
  )
  await waitFor(() =>
    expect(messageStatistics.create).toHaveBeenCalledWith(
      'sending-channels',
      expect.objectContaining({ channel: 'mobile', client_kind: 'wechat' }),
      expect.anything(),
    ),
  )
  expect(messageStatistics.details).not.toHaveBeenCalled()
  finish(snapshot('sending-channels', {
    ...fixture,
    id: 'channel-snapshot',
    filter: { ...fixture.filter, channel: 'mobile', client_kind: 'wechat' },
    channels: [channel],
  }))
  await waitFor(() =>
    expect(messageStatistics.details).toHaveBeenCalledWith(
      'channel-snapshot:sending-channels',
      expect.objectContaining({ object: 'target', outcome: 'sent' }),
      expect.anything(),
    ),
  )
})
