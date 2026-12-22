import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { MobileTargets } from './targets'
import { api } from './api'
vi.mock('./api', () => ({mobileClientLabels:{wecom:'企业微信',wechat:'个人微信'},api: {targets: vi.fn(), bindings: vi.fn(), devices: vi.fn(),platformBindings:vi.fn(async()=>({items:[]}))}}))
afterEach(() => { cleanup(); vi.resetAllMocks() })
it('metadata-only rendering has no write controls, account registration or device resource calls', async () => {
  vi.mocked(api.targets).mockResolvedValue({ items: [{ client_kind:'wecom', id: 'target', search_text: '手机备注  家长群', remark: '', enabled: true, metadata_revision: 1, locator_revision: 1, archived_at: null }] })
  vi.mocked(api.bindings).mockResolvedValue({ items: [] })
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MobileTargets admin={false} /></QueryClientProvider></MemoryRouter>)
  expect(await screen.findByText('手机备注 家长群')).toBeTruthy()
  expect(screen.queryByText(/维护群类型、群名称和备注/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '手机目标群说明' }))
  expect(await screen.findByText(/维护群类型、群名称和备注/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '新增目标群' })).toBeNull()
  expect(screen.queryByRole('button', { name: '绑定设备' })).toBeNull()
  expect(api.devices).not.toHaveBeenCalled()
  await waitFor(() => expect(api.targets).toHaveBeenCalledWith(1, '', undefined, undefined))
})

it('system administrators create targets without a device grant or binding form', async () => {
  vi.mocked(api.targets).mockResolvedValue({ items: [] })
  vi.mocked(api.bindings).mockResolvedValue({ items: [] })
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MobileTargets admin /></QueryClientProvider></MemoryRouter>)
  expect(screen.queryByRole('link', {name: '前往默认手机群消息业务方案'})).toBeNull()
  expect(screen.queryByText('手机与目标群候选绑定')).toBeNull()
  expect(screen.queryByRole('button', {name: /^开\s*通$/})).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '新增目标群' }))
  expect(await screen.findByLabelText('群名称')).toBeTruthy()
  expect(screen.queryByLabelText('企业微信完整群名')).toBeNull()
  expect(screen.queryByLabelText('搜索词')).toBeNull()
  expect(screen.queryByLabelText('平台别名（不用于搜索）')).toBeNull()
  expect(screen.queryByText('同时绑定授权设备')).toBeNull()
  expect(screen.queryByRole('button', { name: '绑定设备' })).toBeNull()
  expect(api.devices).not.toHaveBeenCalled()
  expect(api.platformBindings).not.toHaveBeenCalled()
})

function NavigationProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return <><output aria-label="页面地址">{location.search}</output><button onClick={() => navigate(-1)}>浏览器返回</button></>
}

it('restores URL search, client type and page and resets pagination on search', async () => {
  vi.mocked(api.targets).mockResolvedValue({ items: [] })
  render(<MemoryRouter initialEntries={['/admin?view=mobile-targets&search=通知&client_kind=wechat&page=3']}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MobileTargets admin /><NavigationProbe /></QueryClientProvider></MemoryRouter>)
  await waitFor(() => expect(api.targets).toHaveBeenCalledWith(3, '通知', undefined, 'wechat'))
  const search = screen.getByLabelText('搜索手机目标群')
  fireEvent.change(search, { target: { value: '服务' } })
  fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' })
  await waitFor(() => expect(api.targets).toHaveBeenCalledWith(1, '服务', undefined, 'wechat'))
  expect(screen.getByLabelText('页面地址').textContent).not.toContain('page=3')
})

it('keeps request failures distinct from an empty target directory', async () => {
  vi.mocked(api.targets).mockRejectedValue(new Error('目标查询失败'))
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MobileTargets admin /></QueryClientProvider></MemoryRouter>)
  expect(await screen.findByText('目标查询失败')).toBeTruthy()
  expect(screen.queryByText(/暂无手机目标群/)).toBeNull()
  expect(api.platformBindings).not.toHaveBeenCalled()
})
