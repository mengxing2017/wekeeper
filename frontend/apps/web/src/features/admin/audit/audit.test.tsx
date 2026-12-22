import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuditEvents } from './index'
import { auditEvents } from './api'

vi.mock('./api', () => ({ auditEvents: { list: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('keeps request identifiers and complete JSON in accessible evidence without workspace controls', async () => {
  vi.mocked(auditEvents.list).mockResolvedValue({
    items: [
      {
        id: 'audit-1',
        action: 'mobile.confirm',
        actor_id: null,
        object_id: 'task-1',
        request_id: 'request-evidence-1',
        detail: { reason: '已核对', target_count: 2 },
        created_at: '2026-12-06T00:00:00Z',
      },
    ],
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AuditEvents />
    </QueryClientProvider>,
  )
  await screen.findByText('mobile.confirm')
  const card = screen.getByText('审计记录').closest('.ant-card')!
  expect(card.contains(screen.getByLabelText('搜索审计记录'))).toBe(true)
  expect(card.contains(screen.getByRole('button', { name: /^刷\s*新$/ }))).toBe(true)
  expect(screen.queryByText('request-evidence-1')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByText('系统')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^详\s*情$/ }))
  const detail = within(await screen.findByRole('dialog'))
  expect(detail.getByText('request-evidence-1')).toBeTruthy()
  expect(detail.getByText('已核对')).toBeTruthy()
  const disclosure = detail.getByText('原始 JSON 证据').closest('details')!
  expect(disclosure.open).toBe(false)
  fireEvent.click(detail.getByText('原始 JSON 证据'))
  expect(disclosure.open).toBe(true)
  expect(disclosure.textContent).toContain('"target_count": 2')
  client.clear()
})
