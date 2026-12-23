import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { TargetBindings } from './target-bindings'
import { MobileTargets } from '../../operations/mobile-execution/targets'
import { api, type MobileTarget, type TargetBinding } from './api'

vi.mock('./api', () => ({
  mobileClientLabels: { wecom: '企业微信', wechat: '个人微信' },
  api: { platformBindings: vi.fn(), targets: vi.fn(), target: vi.fn(), platformDevices: vi.fn(), bind: vi.fn(), updateBinding: vi.fn(), unbind: vi.fn(), devices: vi.fn() },
}))
vi.mock('../../operations/mobile-execution/api', async () => import('./api'))

const target: MobileTarget = { id: 'target-a', client_kind: 'wechat', search_text: '同名群', remark: '', enabled: true, metadata_revision: 1, locator_revision: 1, archived_at: null }
const binding: TargetBinding = { id: 'binding-a', device_id: 'phone-a', target_id: target.id, device_name: '候选手机A', search_text: target.search_text, client_kind: 'wechat', enabled: true, revision: 7, locator_revision: 1, used_calls: 12, max_calls: 100, valid_until: null }
const phone = { id: 'phone-a', name: '候选手机A', enabled: true, last_seen_at: null }

beforeEach(() => {
  vi.mocked(api.targets).mockResolvedValue({ items: [target] })
  vi.mocked(api.target).mockResolvedValue(target)
  vi.mocked(api.platformDevices).mockResolvedValue({ items: [phone] })
  vi.mocked(api.platformBindings).mockResolvedValue({ items: [binding], page: { number: 1, size: 30, has_more: true } })
  vi.mocked(api.updateBinding).mockResolvedValue(binding)
  vi.mocked(api.bind).mockResolvedValue({ id: 'batch', target_id: target.id, bindings: [binding] })
  vi.mocked(api.unbind).mockResolvedValue(binding)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

function Harness() {
  const location = useLocation()
  const navigate = useNavigate()
  return <>
    {new URLSearchParams(location.search).get('view') === 'mobile-targets' ? <MobileTargets admin /> : <TargetBindings />}
    <output aria-label="当前地址">{location.search}</output>
    <button onClick={() => navigate(-1)}>浏览器返回</button>
    <button onClick={() => navigate(1)}>浏览器前进</button>
  </>
}

function mount(entry = '/admin?view=mobile-target-bindings') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return { ...render(<MemoryRouter initialEntries={[entry]}><QueryClientProvider client={client}><Harness /></QueryClientProvider></MemoryRouter>), client }
}

it('uses exact target, device, search and page from the URL and paginates on the server', async () => {
  mount('/admin?view=mobile-target-bindings&target_id=target-a&device_id=phone-a&search=同名&page=2')
  await waitFor(() => expect(api.platformBindings).toHaveBeenCalledWith(2, '同名', 'phone-a', 'target-a'))
  expect(await screen.findByText('12 / 100')).toBeTruthy()
  expect(screen.queryByText(/维护手机与目标群的候选关系/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '手机候选绑定说明' }))
  expect(await screen.findByText(/维护手机与目标群的候选关系/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '绑定状态说明' }))
  expect(await screen.findByText(/启用状态仅表示候选关系/)).toBeTruthy()
  expect(screen.queryByText('可发送')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下一页候选绑定' }))
  await waitFor(() => expect(api.platformBindings).toHaveBeenCalledWith(3, '同名', 'phone-a', 'target-a'))
  fireEvent.click(screen.getByRole('button', { name: '清除关联条件' }))
  await waitFor(() => expect(api.platformBindings).toHaveBeenCalledWith(1, '同名', undefined, undefined))
})

it('preserves revision, null constraints and cumulative consumption during edits', async () => {
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '编辑约束' }))
  const drawer = await screen.findByRole('dialog', { name: '编辑候选绑定' })
  const footer = within(drawer).getByRole('button', {name:'保存约束'}).closest('.ant-drawer-footer')!
  expect(footer).toBeTruthy()
  expect(within(footer as HTMLElement).getByRole('button', {name:/^取\s*消$/})).toBeTruthy()
  fireEvent.change(within(drawer).getByLabelText('绑定累计调用上限'), { target: { value: '' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存约束' }))
  await waitFor(() => expect(api.updateBinding).toHaveBeenCalledWith('binding-a', { expected_revision: 7, enabled: true, max_calls: null, valid_until: null }, expect.any(String)))
  expect(api.bind).not.toHaveBeenCalled()
  expect(await screen.findByText('12 / 100')).toBeTruthy()
})

it('retains a conflicting draft without retrying or adopting a new revision silently', async () => {
  vi.mocked(api.updateBinding).mockRejectedValue(new Error('revision_conflict'))
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '编辑约束' }))
  const drawer = await screen.findByRole('dialog', { name: '编辑候选绑定' })
  fireEvent.change(within(drawer).getByLabelText('绑定累计调用上限'), { target: { value: '200' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存约束' }))
  expect(await within(drawer).findByText('revision_conflict')).toBeTruthy()
  expect((within(drawer).getByLabelText('绑定累计调用上限') as HTMLInputElement).value).toBe('200')
  expect(api.updateBinding).toHaveBeenCalledTimes(1)
})

it('loads more phones on scroll, retries a failed batch and retains selections across searches', async () => {
  const second = { ...phone, id: 'phone-b', name: '候选手机B' }
  let nextAttempts = 0
  vi.mocked(api.platformDevices).mockImplementation(async (page, keyword) => {
    if (keyword === '其他') return { items: [] }
    if (keyword === '手机B' || page === 2) {
      if (page === 2 && nextAttempts++ === 0) throw new Error('续载失败')
      return { items: [second] }
    }
    return { items: [phone, ...Array.from({ length: 4 }, (_, index) => ({ ...phone, id: `extra-${index}`, name: `值班手机 ${index}` }))], page: { number: 1, size: 30, has_more: true } }
  })
  mount('/admin?view=mobile-target-bindings&target_id=target-a')
  fireEvent.click(await screen.findByRole('button', { name: '新增候选绑定' }))
  const drawer = await screen.findByRole('dialog', { name: '新增候选绑定' })
  const draft = within(drawer)
  expect(draft.queryByLabelText('绑定累计调用上限')).toBeNull()
  expect(draft.queryByRole('button', { name: /上一页|下一页/ })).toBeNull()
  fireEvent.click(await draft.findByRole('checkbox', { name: /候选手机A/ }))
  fireEvent.scroll(draft.getByRole('group', { name: '候选手机' }))
  expect(await draft.findByText('续载失败')).toBeTruthy()
  expect(draft.getByRole('checkbox', { name: /候选手机A/ })).toHaveProperty('checked', true)
  expect(nextAttempts).toBe(1)
  fireEvent.click(draft.getByRole('button', { name: '重试候选手机' }))
  expect(await draft.findByRole('checkbox', { name: /候选手机B/ })).toBeTruthy()
  expect(nextAttempts).toBe(2)
  const search = draft.getByRole('textbox', { name: '搜索候选手机' })
  fireEvent.change(search, { target: { value: ' 手机B ' } })
  await waitFor(() => expect(api.platformDevices).toHaveBeenCalledWith(1, '手机B'))
  fireEvent.click(await draft.findByRole('checkbox', { name: /候选手机B/ }))
  fireEvent.change(search, { target: { value: '其他' } })
  expect(await draft.findByText('没有匹配的候选手机')).toBeTruthy()
  expect(draft.getByText('已选：候选手机A · phone-a、候选手机B · phone-b')).toBeTruthy()
  fireEvent.change(search, { target: { value: '' } })
  expect(await draft.findByRole('checkbox', { name: /候选手机A/ })).toHaveProperty('checked', true)
  fireEvent.click(draft.getByRole('button', { name: '建立绑定' }))
  await waitFor(() => expect(api.bind).toHaveBeenCalledWith({ target_id: 'target-a', device_ids: ['phone-a', 'phone-b'] }, expect.any(String)))
  expect(api.updateBinding).not.toHaveBeenCalled()
})

it('revokes only the selected revisioned relation and requires a reason', async () => {
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '候选手机A / 同名群的更多操作' }))
  fireEvent.click(await screen.findByText('停用绑定', { selector: 'span' }))
  const modal = await screen.findByRole('dialog')
  expect(within(modal).getByRole('button', { name: '停用绑定' })).toHaveProperty('disabled', true)
  fireEvent.change(within(modal).getByLabelText('停用绑定理由'), { target: { value: '停止使用该关系' } })
  fireEvent.click(within(modal).getByRole('button', { name: '停用绑定' }))
  await waitFor(() => expect(api.unbind).toHaveBeenCalledWith('binding-a', 7, '停止使用该关系', expect.any(String)))
})

it('navigates by ID and restores target search, type, detail and page on return', async () => {
  mount('/admin?view=mobile-targets&search=同名&client_kind=wechat&page=3&target_id=target-a')
  const detail = await screen.findByRole('dialog', { name: '手机目标群详情' })
  fireEvent.click(await within(detail).findByRole('button', { name: '查看候选绑定' }))
  await waitFor(() => expect(api.platformBindings).toHaveBeenCalledWith(1, '', undefined, 'target-a'))
  expect(screen.getByLabelText('当前地址').textContent).not.toContain('search=')
  fireEvent.click(screen.getByRole('button', { name: '返回目标群' }))
  await waitFor(() => expect(screen.getByLabelText('当前地址').textContent).toContain('page=3'))
  expect(screen.getByLabelText('当前地址').textContent).toContain('client_kind=wechat')
  expect(await screen.findByRole('dialog', { name: '手机目标群详情' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '浏览器前进' }))
  await waitFor(() => expect(screen.getByLabelText('当前地址').textContent).toContain('mobile-target-bindings'))
})

it('does not show a failed request as an empty binding list', async () => {
  vi.mocked(api.platformBindings).mockRejectedValue(new Error('绑定查询失败'))
  mount()
  expect(await screen.findByText('绑定查询失败')).toBeTruthy()
  expect(screen.queryByText(/暂无候选绑定/)).toBeNull()
})

it('retries creation with the same key and explicitly edits disabled returned relations without restoring consumption', async () => {
  const disabled = { ...binding, enabled: false }
  vi.mocked(api.bind).mockRejectedValueOnce(new Error('响应不明')).mockResolvedValue({ id: 'batch', target_id: target.id, bindings: [disabled] })
  const { client } = mount('/admin?view=mobile-target-bindings&target_id=target-a')
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  fireEvent.click(await screen.findByRole('button', { name: '新增候选绑定' }))
  const modal = await screen.findByRole('dialog')
  expect(within(modal).getByText(/新增不会启用已有停用关系/)).toBeTruthy()
  fireEvent.click(await within(modal).findByRole('checkbox', { name: /候选手机A/ }))
  fireEvent.click(within(modal).getByRole('button', { name: '建立绑定' }))
  await within(modal).findByText('响应不明')
  fireEvent.click(within(modal).getByRole('button', { name: '建立绑定' }))
  await screen.findByText('已有候选绑定仍为停用；新增不会启用')
  expect(api.updateBinding).not.toHaveBeenCalled()
  expect(vi.mocked(api.bind).mock.calls[0]).toEqual(vi.mocked(api.bind).mock.calls[1])
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['mobile-execution'] })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['receiving-resources'] })
  fireEvent.click(screen.getByText(/查看 \d+ 条停用关系/))
  fireEvent.click(screen.getByRole('button', { name: '显式编辑约束：候选手机A' }))
  const drawer = await screen.findByRole('dialog', { name: '编辑候选绑定' })
  expect(within(drawer).getByRole('switch').getAttribute('aria-checked')).toBe('false')
  expect(within(drawer).getByText(/已累计调用：12/)).toBeTruthy()
  fireEvent.click(within(drawer).getByRole('switch'))
  fireEvent.click(within(drawer).getByRole('button', { name: '保存约束' }))
  await waitFor(() => expect(api.updateBinding).toHaveBeenCalledWith('binding-a', { expected_revision: 7, enabled: true, max_calls: 100, valid_until: null }, expect.any(String)))
})

it('searches targets in one field, skips a sparse first batch and requires an eligible target', async () => {
  vi.mocked(api.target).mockResolvedValue({ ...target, enabled: false })
  const second = { ...target, id: 'target-b' }
  vi.mocked(api.targets).mockImplementation(async (page, keyword) => {
    if (keyword !== '同名') return { items: [] }
    if (page === 1) return { items: [{ ...target, enabled: false }], page: { number: 1, size: 30, has_more: true } }
    return { items: [second, second, { ...second, id: 'target-c', client_kind: 'wecom' }] }
  })
  vi.mocked(api.platformDevices).mockResolvedValue({ items: [{ id: 'phone-off', name: '停用手机', enabled: false, last_seen_at: null }] })
  mount('/admin?view=mobile-target-bindings&target_id=target-a')
  fireEvent.click(await screen.findByRole('button', { name: '新增候选绑定' }))
  const drawer = within(await screen.findByRole('dialog', { name: '新增候选绑定' }))
  expect(await drawer.findByText('关联目标群已停用或归档，请选择其他目标群。')).toBeTruthy()
  const group = drawer.getByRole('combobox', { name: '目标群' })
  fireEvent.mouseDown(group)
  fireEvent.change(group, { target: { value: ' 同名 ' } })
  await waitFor(() => expect(api.targets).toHaveBeenCalledWith(2, '同名'))
  const option = await screen.findByRole('option', { name: '同名群 · 个人微信 · target-b' })
  expect(screen.getByRole('option', { name: '同名群 · 企业微信 · target-c' })).toBeTruthy()
  expect(screen.queryByRole('option', { name: /target-a/ })).toBeNull()
  fireEvent.click(option)
  expect(await drawer.findByText('同名群 · 个人微信 · target-b')).toBeTruthy()
  expect(await drawer.findByRole('checkbox', { name: /停用手机 · phone-off/ })).toHaveProperty('disabled', true)
  expect(drawer.getByRole('button', { name: '建立绑定' })).toHaveProperty('disabled', true)
  expect(api.bind).not.toHaveBeenCalled()
})

it('confirms discarding a draft, restores entry focus and reopens with its initial target', async () => {
  mount('/admin?view=mobile-target-bindings&target_id=target-a&page=2')
  const trigger = await screen.findByRole('button', { name: '新增候选绑定' })
  fireEvent.click(trigger)
  const draft = within(await screen.findByRole('dialog', { name: '新增候选绑定' }))
  fireEvent.click(await draft.findByRole('checkbox', { name: /候选手机A/ }))
  fireEvent.click(draft.getByRole('button', { name: /^取\s*消$/ }))
  const confirmation = (await screen.findByText('放弃未保存的候选绑定？')).closest<HTMLElement>('[role="dialog"]')!
  fireEvent.click(within(confirmation).getByRole('button', { name: /^放\s*弃$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '新增候选绑定' })).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  expect(screen.getByLabelText('当前地址').textContent).toContain('page=2')
  fireEvent.click(trigger)
  const reopened = within(await screen.findByRole('dialog', { name: '新增候选绑定' }))
  expect(await reopened.findByTitle('同名群 · 个人微信 · target-a')).toBeTruthy()
  expect(await reopened.findByRole('checkbox', { name: /候选手机A/ })).toHaveProperty('checked', false)
})
