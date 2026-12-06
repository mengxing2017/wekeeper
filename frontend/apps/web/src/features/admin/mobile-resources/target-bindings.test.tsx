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

beforeEach(() => {
  vi.mocked(api.targets).mockResolvedValue({ items: [target] })
  vi.mocked(api.target).mockResolvedValue(target)
  vi.mocked(api.platformDevices).mockResolvedValue({ items: [{ id: 'phone-a', name: '候选手机A', enabled: true, last_seen_at: null }], page: { number: 1, size: 30, has_more: true } })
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

it('creates a relation with paginated cross-page device selection and no hidden constraint writes', async () => {
  vi.mocked(api.platformDevices).mockImplementation(async page => page === 2
    ? { items: [{ id: 'phone-b', name: '候选手机B', enabled: true, last_seen_at: null }] }
    : { items: [{ id: 'phone-a', name: '候选手机A', enabled: true, last_seen_at: null }], page: { number: 1, size: 30, has_more: true } })
  mount('/admin?view=mobile-target-bindings&target_id=target-a')
  fireEvent.click(await screen.findByRole('button', { name: '新增候选绑定' }))
  const modal = await screen.findByRole('dialog')
  expect(within(modal).queryByLabelText('绑定累计调用上限')).toBeNull()
  fireEvent.mouseDown(within(modal).getByLabelText('选择候选手机'))
  fireEvent.click(await screen.findByText('候选手机A · phone-a', { selector: '.ant-select-item-option-content' }))
  fireEvent.click(within(modal).getByRole('button', { name: '下一页候选手机选项' }))
  await waitFor(() => expect(api.platformDevices).toHaveBeenCalledWith(2))
  fireEvent.mouseDown(within(modal).getByLabelText('选择候选手机'))
  fireEvent.click(await screen.findByText('候选手机B · phone-b', { selector: '.ant-select-item-option-content' }))
  fireEvent.click(within(modal).getByRole('button', { name: '建立绑定' }))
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
  fireEvent.mouseDown(within(modal).getByLabelText('选择候选手机'))
  fireEvent.click(await screen.findByText('候选手机A · phone-a', { selector: '.ant-select-item-option-content' }))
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

it('identifies same-name targets by client type and UUID and keeps disabled phones unavailable for new bindings', async () => {
  vi.mocked(api.targets).mockResolvedValue({ items: [target, { ...target, id: 'target-b' }] })
  vi.mocked(api.platformDevices).mockResolvedValue({ items: [{ id: 'phone-off', name: '停用手机', enabled: false, last_seen_at: null }] })
  mount('/admin?view=mobile-target-bindings&target_id=target-a')
  fireEvent.click(await screen.findByRole('button', { name: '新增候选绑定' }))
  const modal = await screen.findByRole('dialog')
  fireEvent.mouseDown(within(modal).getByLabelText('选择目标群'))
  expect(await screen.findByText('同名群 · 个人微信 · target-b', { selector: '.ant-select-item-option-content' })).toBeTruthy()
  fireEvent.mouseDown(within(modal).getByLabelText('选择候选手机'))
  expect(await screen.findByText('停用手机 · phone-off（已停用）', { selector: '.ant-select-item-option-content' })).toBeTruthy()
  expect(within(modal).getByRole('button', { name: '建立绑定' })).toHaveProperty('disabled', true)
  expect(api.bind).not.toHaveBeenCalled()
})
