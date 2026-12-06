import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { OfficialUsageManager } from './usage-manager'
import { product } from './api'
import { selectOption } from '../../../test/select-option'

vi.mock('./api', () => ({
  product: { officialUsage: { options: vi.fn(), preview: vi.fn(), confirm: vi.fn() } },
}))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('previews the selected scope before confirmation and keeps the complete group range accessible', async () => {
  vi.mocked(product.officialUsage.options).mockResolvedValue({
    generation: 'generation-1',
    members: [
      { id: 'member-1', name: '官方成员甲', verified: true, bound_account_id: 'account-1' },
    ],
    accounts: [{ id: 'account-1', name: '登录账号甲' }],
    groups: [{ id: 'group-1', name: '客户群甲', owner_member_id: 'member-1' }],
  } as never)
  vi.mocked(product.officialUsage.preview).mockResolvedValue({
    id: 'preview-1',
    digest: 'scope-digest',
    summary: {
      effects: { bind_identity: true, enable_qualification: true, restore_group_ids: [] },
    },
  } as never)
  vi.mocked(product.officialUsage.confirm).mockResolvedValue({} as never)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <OfficialUsageManager />
    </QueryClientProvider>,
  )
  await waitFor(() => expect(product.officialUsage.options).toHaveBeenCalled())
  await selectOption(screen.getByLabelText('官方成员'), '官方成员甲 · 尚未关联账号')
  await selectOption(screen.getByLabelText('使用客户群'), '客户群甲')
  expect(product.officialUsage.confirm).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '核对使用范围' }))
  await screen.findByText(/本次将关联账号与成员身份/)
  const range = screen.getByText('完整使用范围 · 1 个客户群').closest('details')!
  expect(range.open).toBe(false)
  fireEvent.click(screen.getByText('完整使用范围 · 1 个客户群'))
  expect(range.textContent).toContain('group-1')
  const confirm = screen.getByRole('button', { name: '确认授权' })
  expect(confirm.parentElement?.contains(screen.getByRole('button', { name: '返回修改' }))).toBe(
    true,
  )
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(product.officialUsage.confirm).toHaveBeenCalledWith({
      preview_id: 'preview-1',
      digest: 'scope-digest',
    }),
  )
  client.clear()
})
