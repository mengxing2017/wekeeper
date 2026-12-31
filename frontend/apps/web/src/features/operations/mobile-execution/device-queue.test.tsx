import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { dispatchRecords } from './api'
import { MobileDeviceQueue } from './device-queue'
import { receivingUnits } from '../receiving-configurations/api'

vi.mock('./api', () => ({ dispatchRecords: { deviceQueue: vi.fn() } }))
vi.mock('../receiving-configurations/api', () => ({ receivingUnits: vi.fn().mockResolvedValue([]) }))
afterEach(cleanup)

it('keeps real phone occupancy visible and opens the deduplicated waiting target', async () => {
  const time = '2026-12-15T00:00:00Z'
  const queue = {
    observed_at: time,
    has_more: false,
    waiting_targets: 1,
    device_count: 1,
    occupied_devices: 1,
    offline_devices: 0,
    waiting: [],
    summary: { in_progress: 0, capacity_waiting: 1, business_waiting: 0 },
    devices: [{
      id: 'phone', name: '手机 A', presence: 'online', waiting_count: 1,
      occupancy: {
        execution_id: 'execution', item_id: 'other-item', task_id: 'other-task', attempt_id: 'other-attempt',
        target_name: '当前占用群', business_unit_id: 'other-unit', business_unit_name: '乙单位', client_kind: 'wecom' as const,
        authorization_kind: 'manual' as const, intake_id: null, configuration_id: null, assigned_at: time, execute_before: time,
        receipt_deadline_at: time, result_deadline_at: time, accepted_at: time, state: 'active', kind: 'send', matches_filter: false, reported_busy: false,
      },
      waiting: [{
        item_id: 'item', task_id: 'task', attempt_id: 'attempt', accepted_at: time, position: 0,
        business_unit_id: 'unit', business_unit_name: '甲单位', client_kind: 'wechat' as const, target_name: '接收群甲',
        authorization_kind: 'source_route' as const, reason: 'device_capacity_wait', evaluated_at: time,
        eligible_after: null, interval_source: null, state_updated_at: time, capacity_recheck_pending: false, wait_detail: null,
        next_retry_at: time, completed_rounds: 0, candidate_ids: ['phone'], intake_id: 'intake', configuration_id: 'config',
      }],
    }],
  }
  vi.mocked(dispatchRecords.deviceQueue).mockImplementation(async filter => ({ ...queue, waiting: filter?.all_waiting ? queue.devices[0].waiting : [] }))
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/admin?device_id=phone']}>
    <MobileDeviceQueue />
  </MemoryRouter></QueryClientProvider>)
  expect(await screen.findByRole('button', { name: /手机 A/ })).toBeTruthy()
  expect(dispatchRecords.deviceQueue).toHaveBeenCalledWith({ device_id: 'phone', item_id: undefined })
  const summary = screen.getByRole('region', { name: '筛选结果概览' })
  expect(within(summary).getByText('筛选后的等待目标')).toBeTruthy()
  expect(within(summary).getByText('当前占用手机')).toBeTruthy()
  const devices = screen.getByRole('region', { name: '设备队列列表' })
  expect(within(devices).getByText('当前占用群')).toBeTruthy()
  fireEvent.click(within(devices).getByRole('button', { name: '全部目标' }))
  const target = await within(devices).findByRole('row', { name: /接收群甲/ })
  expect(dispatchRecords.deviceQueue).toHaveBeenCalledWith(expect.objectContaining({ all_waiting: true, waiting_page: 1 }))
  fireEvent.click(within(target).getByRole('button', { name: '查看投递详情' }))
  expect(await screen.findByText('投递详情')).toBeTruthy()
  expect(screen.getByText('计划重评')).toBeTruthy()
  expect(screen.getByText('已用轮次')).toBeTruthy()
  expect(screen.queryByText('本次等待消耗轮询')).toBeNull()
  expect(screen.getByRole('link', { name: '自动下发记录' }).getAttribute('href')).toBe('/admin?view=mobile-dispatch-records&intake=intake')
})

it('distinguishes a round waiting for recovery from an available phone', async () => {
  const time = '2026-12-15T00:00:00Z'
  const waiting = [{
    item_id: 'item', task_id: 'task', attempt_id: 'attempt', accepted_at: time, position: 0,
    business_unit_id: 'unit', business_unit_name: '甲单位', client_kind: 'wechat' as const, target_name: '接收群甲',
    authorization_kind: 'manual' as const, reason: 'awaiting_round_deadline', evaluated_at: time,
    eligible_after: null, interval_source: null, state_updated_at: time, capacity_recheck_pending: false, wait_detail: null,
    next_retry_at: time, completed_rounds: 1, candidate_ids: ['phone'], intake_id: null, configuration_id: null,
  }]
  vi.mocked(dispatchRecords.deviceQueue).mockResolvedValue({
    observed_at: time, has_more: false, waiting_targets: 1, device_count: 1, occupied_devices: 0, offline_devices: 0,
    summary: { in_progress: 0, capacity_waiting: 0, business_waiting: 0 }, waiting: [],
    devices: [{ id: 'phone', name: '手机 A', presence: 'online', occupancy: null, waiting_count: 1, waiting }],
  })
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <MobileDeviceQueue />
  </MemoryRouter></QueryClientProvider>)

  expect(await screen.findByText('在线 · 无执行占用')).toBeTruthy()
  expect(screen.getByText('等待候选恢复')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '查看投递详情' }))
  expect(await screen.findByText(/手机恢复后可提前重评/)).toBeTruthy()
  expect(screen.queryByText('本次等待消耗轮询')).toBeNull()
})

it.each([
  ['2026-12-31T06:49:52Z', '同一任务的跨目标发送间隔尚未结束。'],
  ['2026-12-31T06:49:58Z', '时间已到，待后台重评。'],
])('shows the time gate separately from the scheduled reevaluation at %s', async (observedAt, description) => {
  const time = '2026-12-31T06:44:11Z'
  const waiting = [{
    item_id: 'item', task_id: 'task', attempt_id: 'attempt', accepted_at: time, position: 1,
    business_unit_id: 'unit', business_unit_name: '甲单位', client_kind: 'wechat' as const, target_name: '接收群甲',
    authorization_kind: 'source_route' as const, reason: 'business_interval', evaluated_at: time,
    eligible_after: '2026-12-31T06:49:57Z', interval_source: 'task_send_interval' as const, state_updated_at: time, capacity_recheck_pending: false, wait_detail: null,
    next_retry_at: '2026-12-31T06:50:01Z', completed_rounds: 0, candidate_ids: ['phone'], intake_id: null, configuration_id: null,
  }]
  vi.mocked(dispatchRecords.deviceQueue).mockResolvedValue({
    observed_at: observedAt, has_more: false, waiting_targets: 1, device_count: 1, occupied_devices: 0, offline_devices: 0,
    summary: { in_progress: 0, capacity_waiting: 0, business_waiting: 1 }, waiting,
    devices: [{ id: 'phone', name: '手机 A', presence: 'online', occupancy: null, waiting_count: 1, waiting }],
  })
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><MobileDeviceQueue /></MemoryRouter></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: '查看投递详情' }))
  expect(await screen.findByText(description)).toBeTruthy()
  expect(screen.getByText('最早允许发送')).toBeTruthy()
  expect(screen.getByText('任务跨目标间隔')).toBeTruthy()
  expect(screen.getByText('计划重评')).toBeTruthy()
})

it('shows a vacant seat due for reevaluation separately from a business quota block', async () => {
  const time = '2026-12-31T08:55:18Z'
  const capacity = {
    item_id: 'capacity', task_id: 'task', attempt_id: 'attempt', accepted_at: time, position: 0,
    business_unit_id: 'unit', business_unit_name: '甲单位', client_kind: 'wecom' as const,
    target_name: '企业微信目标', authorization_kind: 'source_route' as const, reason: 'device_capacity_wait',
    evaluated_at: null, state_updated_at: time, capacity_recheck_pending: true, wait_detail: null,
    eligible_after: null, interval_source: null, next_retry_at: time, completed_rounds: 0,
    candidate_ids: ['phone', 'other-phone'], intake_id: null, configuration_id: null,
  }
  const quota = {
    ...capacity, item_id: 'quota', target_name: '个人微信目标', client_kind: 'wechat' as const,
    reason: 'quota_wait', capacity_recheck_pending: false,
    wait_detail: { reason: 'quota_daily_exhausted' as const, scope: 'device' as const, policy: 'frozen' as const, eligible_after: time },
  }
  const waiting = [capacity, quota]
  vi.mocked(dispatchRecords.deviceQueue).mockResolvedValue({
    observed_at: time, has_more: false, waiting_targets: 2, device_count: 1, occupied_devices: 0, offline_devices: 0,
    summary: { in_progress: 0, capacity_waiting: 1, business_waiting: 1 }, waiting,
    devices: [{ id: 'phone', name: '手机 A', presence: 'online', occupancy: null, waiting_count: 2, waiting }],
  })
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><MobileDeviceQueue /></MemoryRouter></QueryClientProvider>)
  expect(await screen.findByText('手机已空闲，重评已到期')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '全部目标' }))
  expect(await screen.findByText('有候选席位已空出，重评已到期')).toBeTruthy()
  const quotaRow = screen.getByText('当日额度已用尽').closest('tr')!
  fireEvent.click(within(quotaRow).getByRole('button', { name: '查看投递详情' }))
  expect(await screen.findByText('受理时冻结的方案')).toBeTruthy()
  expect(screen.getByText('该条件预计解除下限（额度不变时）')).toBeTruthy()
  expect(screen.getByText('尚未完成评估')).toBeTruthy()
})

it('shows and searches the full business unit name in the queue filter', async () => {
  const name = '综合教育服务与协同调度管理平台 / 城东教育集团第一实验学校综合教学分校'
  vi.mocked(receivingUnits).mockResolvedValueOnce([{ id: 'long-unit', name }, { id: 'other-unit', name: '其他学校' }])
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <MobileDeviceQueue />
  </MemoryRouter></QueryClientProvider>)

  const filter = screen.getByRole('combobox', { name: '业务单位' })
  fireEvent.mouseDown(filter)
  expect(await screen.findByRole('option', { name })).toBeTruthy()
  fireEvent.change(filter, { target: { value: '综合教学分校' } })
  expect(screen.queryByRole('option', { name: '其他学校' })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name }))
  expect(within(screen.getByRole('region', { name: '手机设备队列' })).getByTitle(name).textContent).toBe(name)
  await waitFor(() => expect(dispatchRecords.deviceQueue).toHaveBeenCalledWith(expect.objectContaining({ business_unit_id: 'long-unit' })))
})
