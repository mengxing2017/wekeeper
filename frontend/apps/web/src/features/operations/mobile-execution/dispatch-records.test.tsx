import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { MobileDispatchRecords, TaskDispatchDiagnostics } from './dispatch-records'
import { MobileDeliveryExchanges } from './delivery-exchanges'
import { dispatchRecords, type DispatchIntake, type DeliveryExchange } from './api'

vi.mock('./api', () => ({
  dispatchRecords: {
    list: vi.fn(),
    detail: vi.fn(),
    operations: vi.fn(),
    checks: vi.fn(),
    events: vi.fn(),
    exchanges: vi.fn(),
    exchange: vi.fn(),
    exchangeChecks: vi.fn(),
  },
}))
const intakeId = '10000000-0000-0000-0000-000000000001'
const taskId = '10000000-0000-0000-0000-000000000002'
const deviceId = '10000000-0000-0000-0000-000000000003'
const exchangeId = '10000000-0000-0000-0000-000000000004'
const cursorId = '10000000-0000-0000-0000-000000000005'
const receiptId = '10000000-0000-0000-0000-000000000006'
const empty = {
  items: [],
  has_more: false,
  next_cursor: null,
  version: 'v1',
  observed_at: '2026-12-06T06:00:00Z',
}
const intake: DispatchIntake = {
  id: intakeId,
  source_kind: 'source_route',
  message_id: null,
  receipt_id: receiptId,
  configuration_id: null,
  target_id: null,
  target_name: '冻结群',
  task_id: null,
  item_id: null,
  created_at: empty.observed_at,
  creation_state: 'rejected',
  content_summary: '消息摘要',
  device_id: null,
  device_name: null,
  attempt_id: null,
  attempt_no: null,
  execution_id: null,
  generated_at: null,
  execute_before: null,
  received_at: null,
  result_deadline_at: null,
  round_deadline_at: null,
  completed_rounds: null,
  max_rounds: null,
  next_evaluation_at: null,
  outcome: 'failed',
  stage: 'rejected',
  reason_code: 'mobile_candidates_missing',
  reason_label: '冻结授权候选为空',
  last_progress_at: empty.observed_at,
  last_checked_at: null,
  historical_risk: false,
  version: 'v1',
  owner: 'admin',
  next_action: '查看具体校验原因；不自动重放旧消息',
}
const exchange: DeliveryExchange = {
  execute_before: null,
  id: exchangeId,
  device_id: deviceId,
  generation: 1,
  key_digest: 'digest',
  replay_of: null,
  intake_id: null,
  attempt_id: null,
  execution_id: null,
  result: 'idle',
  reason_code: 'idle',
  reason_label: '未交付任务',
  response_state: 'not_started',
  created_at: empty.observed_at,
  finished_at: null,
  response_at: null,
  transport: 'wss',
  connection_id: null,
  connection_epoch: null,
  accepted_at: null,
  receipt_deadline_at: null,
  result_deadline_at: null,
  result_received_at: null,
  superseded_reason: null,
  reception_state: 'awaiting_receipt',
}
const clients: QueryClient[] = []
function show(entry = '/admin?view=mobile-dispatch-records', content = <MobileDispatchRecords />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  clients.push(client)
  const router = createMemoryRouter([{ path: '/admin', element: content }], {
    initialEntries: [entry],
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { client, router }
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(dispatchRecords.list).mockResolvedValue({ ...empty, items: [intake] })
  vi.mocked(dispatchRecords.detail).mockResolvedValue({ ...intake, content: '冻结正文' })
  vi.mocked(dispatchRecords.operations).mockResolvedValue(empty)
  vi.mocked(dispatchRecords.events).mockResolvedValue(empty)
  vi.mocked(dispatchRecords.exchanges).mockResolvedValue({ ...empty, items: [exchange] })
  vi.mocked(dispatchRecords.exchange).mockResolvedValue(exchange)
  vi.mocked(dispatchRecords.checks).mockResolvedValue(empty)
  vi.mocked(dispatchRecords.exchangeChecks).mockResolvedValue(empty)
})
afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

it.each([
  ['device_capacity_wait', '等待授权手机空闲'],
  ['fairness_queue_wait', '等待更早合法目标先取得同手机'],
  ['device_busy', '本次跳过并检查下一授权候选'],
])('shows resource reason %s in the list and detail without a false failure label', async (reason, label) => {
  const waiting = { ...intake, creation_state: 'created', stage: 'waiting_resources', outcome: 'pending', reason_code: reason, reason_label: '旧的故障说明', completed_rounds: 1, max_rounds: 3 }
  vi.mocked(dispatchRecords.list).mockResolvedValue({ ...empty, items: [waiting] })
  vi.mocked(dispatchRecords.detail).mockResolvedValue({ ...waiting, content: '冻结正文' })
  show()
  expect(await screen.findByText(new RegExp(label))).toBeTruthy()
  expect(screen.queryByText('旧的故障说明')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看详情' }))
  await waitFor(() => expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(1))
  expect(screen.queryByText('旧的故障说明')).toBeNull()
  expect(screen.getByText('2/3')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '确认发送' })).toBeNull()
})

it('loads only automatic responsibility items, not device transport or hidden evidence', async () => {
  show(`/admin?view=mobile-dispatch-records&receipt_id=${receiptId}`)
  await screen.findByText('冻结授权候选为空')
  expect(screen.queryByText(/按目标责任项查看自动分发/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '自动任务下发记录说明' }))
  expect(await screen.findByText(/按目标责任项查看自动分发/)).toBeTruthy()
  expect(dispatchRecords.list).toHaveBeenCalledWith({
    source_kind: 'source_route',
    receipt_id: receiptId,
  })
  expect(dispatchRecords.exchanges).not.toHaveBeenCalled()
  expect(dispatchRecords.operations).not.toHaveBeenCalled()
  expect(dispatchRecords.events).not.toHaveBeenCalled()
  expect(screen.queryByText('设备执行包推送记录')).toBeNull()
  expect(screen.queryByRole('button', { name: '确认发送' })).toBeNull()
})

it('opens a pre-task intake in one drawer and lazily reads only the visible evidence tab', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: '查看详情' }))
  expect((await screen.findAllByText('尚未创建')).length).toBeGreaterThan(0)
  expect(screen.getByText('未观察到独立接收回执')).toBeTruthy()
  expect(dispatchRecords.events).not.toHaveBeenCalled()
  expect(dispatchRecords.exchanges).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: '事件证据' }))
  await waitFor(() =>
    expect(dispatchRecords.events).toHaveBeenCalledWith(intakeId, expect.anything()),
  )
  expect(dispatchRecords.operations).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: '执行包与接收' }))
  await waitFor(() =>
    expect(dispatchRecords.exchanges).toHaveBeenCalledWith(
      expect.objectContaining({ intake_id: intakeId }),
    ),
  )
  expect(dispatchRecords.exchangeChecks).not.toHaveBeenCalled()
  expect(screen.getAllByRole('dialog').length).toBe(1)
  expect(screen.queryByRole('button', { name: '重新发送' })).toBeNull()
})

it('requests candidate checks only when a processing row is expanded', async () => {
  vi.mocked(dispatchRecords.operations).mockResolvedValue({
    ...empty,
    items: [
      {
        id: taskId,
        intake_id: intakeId,
        kind: 'evaluate',
        round_no: 1,
        attempt_id: null,
        result: 'waiting',
        reason_code: 'device_offline',
        reason_label: '手机离线',
        started_at: empty.observed_at,
        finished_at: null,
        retry_at: null,
      },
    ],
  })
  const { client } = show(`/admin?view=mobile-dispatch-records&intake=${intakeId}&tab=operations`)
  await screen.findByText('手机离线')
  expect(dispatchRecords.checks).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Expand row|展开行/ }))
  await waitFor(() =>
    expect(dispatchRecords.checks).toHaveBeenCalledWith(taskId, expect.anything()),
  )
  expect(screen.getAllByRole('dialog').length).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: /Collapse row|收起行/ }))
  await waitFor(() =>
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ['mobile-dispatch', `checks-${taskId}`], exact: false })
        ?.getObserversCount(),
    ).toBe(0),
  )
})

it('passes reasons to the server, follows cursors and resets the cursor on a date change', async () => {
  vi.mocked(dispatchRecords.list).mockResolvedValue({
    ...empty,
    items: [intake],
    has_more: true,
    next_cursor: cursorId,
  })
  const { router } = show()
  await screen.findByText('冻结授权候选为空')
  fireEvent.click(screen.getByText('高级筛选'))
  fireEvent.change(screen.getByLabelText('原因码'), { target: { value: 'device_busy' } })
  fireEvent.keyDown(screen.getByLabelText('原因码'), { key: 'Enter', code: 'Enter' })
  await waitFor(() =>
    expect(dispatchRecords.list).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'device_busy' }),
    ),
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '下一页自动任务下发记录' })).toHaveProperty('disabled', false),
  )
  fireEvent.click(screen.getByRole('button', { name: '下一页自动任务下发记录' }))
  await waitFor(() =>
    expect(dispatchRecords.list).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: cursorId }),
    ),
  )
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-12-01T00:00' } })
  await waitFor(() => expect(router.state.location.search).not.toContain('cursor='))
  expect(dispatchRecords.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ from: new Date('2026-12-01T00:00').toISOString() }),
  )
  expect(dispatchRecords.list).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ cursor: cursorId }),
  )
})

it('restores cursor and drawer selection through browser history and returns focus on close', async () => {
  vi.mocked(dispatchRecords.list).mockResolvedValue({
    ...empty,
    items: [intake],
    has_more: true,
    next_cursor: cursorId,
  })
  const { router } = show()
  await screen.findByText('冻结授权候选为空')
  fireEvent.click(screen.getByRole('button', { name: '下一页自动任务下发记录' }))
  await waitFor(() => expect(router.state.location.search).toContain('cursor='))
  const trigger = await screen.findByRole('button', { name: '查看详情' })
  fireEvent.click(trigger)
  await screen.findByRole('dialog')
  await act(() => router.navigate(-1))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(router.state.location.search).toContain(`cursor=${cursorId}`)
  await act(() => router.navigate(1))
  await screen.findByRole('dialog')
  fireEvent.click(screen.getByRole('button', { name: /Close|关闭/ }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

it('reports reading failure without claiming an empty list or a failed delivery', async () => {
  vi.mocked(dispatchRecords.list).mockRejectedValue(new Error('服务暂不可用'))
  show()
  expect(await screen.findByText('服务暂不可用')).toBeTruthy()
  expect(screen.queryByText('当前筛选下没有自动下发记录')).toBeNull()
  expect(screen.getByRole('button', { name: '重试读取' })).toBeTruthy()
})

it('retains cached rows when background refresh fails', async () => {
  show()
  await screen.findByText('冻结授权候选为空')
  expect(screen.queryByText(/本页观察时间/)).toBeNull()
  expect(screen.queryByText(/时间显示于/)).toBeNull()
  vi.mocked(dispatchRecords.list).mockRejectedValue(new Error('同步网络中断'))
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await screen.findByText('同步失败，显示上次读取结果')
  expect(screen.getByText('冻结授权候选为空')).toBeTruthy()
})

it('removes cached evidence after administrator access is revoked', async () => {
  const { client } = show()
  await screen.findByText('冻结授权候选为空')
  vi.mocked(dispatchRecords.list).mockRejectedValue(
    Object.assign(new Error('账号已停用'), { status: 403 }),
  )
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await screen.findByText('无法继续查询，身份或系统管理员权限已失效')
  expect(screen.queryByText('冻结授权候选为空')).toBeNull()
  await waitFor(() =>
    expect(client.getQueryCache().findAll({ queryKey: ['mobile-dispatch'] })).toHaveLength(0),
  )
})

it('does not merge separate phone responsibilities for the same message and group', async () => {
  vi.mocked(dispatchRecords.list).mockResolvedValue({
    ...empty,
    items: [intake, { ...intake, id: taskId, device_id: deviceId, device_name: '指定手机 B' }],
  })
  show()
  await waitFor(() => expect(screen.getAllByRole('button', { name: '查看详情' })).toHaveLength(2))
})

it('rejects invalid IDs and reversed time ranges before querying', async () => {
  const { router } = show('/admin?view=mobile-dispatch-records&receipt_id=invalid')
  await screen.findByText('来源接收回执 ID必须是有效的 UUID')
  expect(dispatchRecords.list).not.toHaveBeenCalled()
  await act(() =>
    router.navigate(
      '/admin?view=mobile-dispatch-records&from=2026-12-06T00:00:00Z&until=2026-12-05T00:00:00Z',
    ),
  )
  await screen.findByText('开始时间不能晚于结束时间')
  expect(dispatchRecords.list).not.toHaveBeenCalled()
})

it('preserves historical risk and a final result without treating a missing receipt as no delivery', async () => {
  vi.mocked(dispatchRecords.detail).mockResolvedValue({
    ...intake,
    stage: 'sent',
    outcome: 'sent',
    reason_code: 'sent',
    reason_label: '手机已回报成功',
    historical_risk: true,
  })
  show(`/admin?view=mobile-dispatch-records&intake=${intakeId}&tab=not-a-tab`)
  expect(await screen.findByText('手机已回报成功（sent）')).toBeTruthy()
  expect(screen.getByText(/原尝试存在未知风险/)).toBeTruthy()
  expect(screen.getByRole('tab', { name: '概览' }).getAttribute('aria-selected')).toBe('true')
  expect(screen.queryByText('手机未收到')).toBeNull()
})

it('keeps device filtering independent and invalidates the whole query on date changes', async () => {
  const { router } = show(
    `/admin?view=mobile-delivery-exchanges&device_id=${deviceId}&receipt_id=${receiptId}&stage=sent`,
    <MobileDeliveryExchanges />,
  )
  await screen.findByText(/未关联目标/)
  expect(screen.queryByText(/时间显示于/)).toBeNull()
  expect(screen.queryByText(/本页观察时间/)).toBeNull()
  expect(screen.queryByText(/按执行包传输事实查询/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '手机执行包记录说明' }))
  expect(await screen.findByText(/按执行包传输事实查询/)).toBeTruthy()
  expect(dispatchRecords.exchanges).toHaveBeenCalledWith({ device_id: deviceId })
  expect(dispatchRecords.list).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-12-01T00:00' } })
  await waitFor(() =>
    expect(dispatchRecords.exchanges).toHaveBeenCalledWith({
      device_id: deviceId,
      from: new Date('2026-12-01T00:00').toISOString(),
    }),
  )
  expect(router.state.location.search).toContain('from=')
})

it('shows an unlinked exchange and the real replay relationship without adding send actions', async () => {
  vi.mocked(dispatchRecords.exchange).mockResolvedValue({ ...exchange, replay_of: cursorId })
  show('/admin?view=mobile-delivery-exchanges', <MobileDeliveryExchanges />)
  fireEvent.click(await screen.findByRole('button', { name: '查看详情' }))
  await screen.findByText('未关联目标，保留独立传输事实。')
  const dialog = screen.getByRole('dialog')
  expect(
    within(dialog)
      .getByRole('link', { name: `查看原传输记录 ${cursorId}` })
      .getAttribute('href'),
  ).toContain(`exchange=${cursorId}`)
  expect(within(dialog).queryByRole('button', { name: '重新发送' })).toBeNull()
})

it('ignores removed manual query parameters without displaying a migration prompt', async () => {
  show(`/admin?view=mobile-dispatch-records&source_kind=manual&task_id=${taskId}`)
  await screen.findByText('冻结授权候选为空')
  expect(dispatchRecords.list).toHaveBeenCalledWith({source_kind: 'source_route', task_id: taskId})
  expect(screen.queryByText('手动任务诊断已移至任务详情，当前列表只查询自动来源')).toBeNull()
  expect(screen.queryByRole('link', {name: '查看手动任务诊断'})).toBeNull()
})

it('rejects manual intake details on the automatic page without mixing the automatic list', async () => {
  vi.mocked(dispatchRecords.detail).mockResolvedValue({
    ...intake,
    source_kind: 'manual',
    task_id: taskId,
  })
  show(`/admin?view=mobile-dispatch-records&intake=${intakeId}`)
  const link = await screen.findByRole('link', { name: '查看手动任务诊断' })
  expect(link.getAttribute('href')).toContain('view=mobile-task-detail')
  expect(link.getAttribute('href')).toContain(`task=${taskId}`)
  expect(dispatchRecords.list).toHaveBeenCalledWith({ source_kind: 'source_route' })
  expect(dispatchRecords.operations).not.toHaveBeenCalled()
})

it('reads every manual responsibility in task scope, not the automatic source list', async () => {
  vi.mocked(dispatchRecords.list).mockResolvedValue({
    ...empty,
    items: [{ ...intake, source_kind: 'manual', task_id: taskId }],
  })
  show(
    `/admin?view=mobile-task-detail&task=${taskId}&diagnostic=open`,
    <TaskDispatchDiagnostics taskId={taskId} />,
  )
  await screen.findByText('冻结授权候选为空')
  expect(dispatchRecords.list).toHaveBeenCalledWith({
    source_kind: 'manual',
    task_id: taskId,
    cursor: undefined,
  })
  expect(dispatchRecords.detail).not.toHaveBeenCalled()
  expect(dispatchRecords.exchanges).not.toHaveBeenCalled()
})

it('offers a home action for an isolated cursor URL rather than inventing random page numbers', async () => {
  const { router } = show(`/admin?view=mobile-dispatch-records&cursor=${cursorId}`)
  fireEvent.click(await screen.findByRole('button', { name: '重新查询' }))
  await waitFor(() => expect(router.state.location.search).not.toContain('cursor='))
})
