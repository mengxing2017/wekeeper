import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ExecutionDevices } from './index'
import { api } from './api'
vi.mock('./api', () => ({
  api: {
    devices: vi.fn(),
    device: vi.fn(),
    createDevice: vi.fn(),
    enrollment: vi.fn(),
    controlPresence: vi.fn(),
    controlCommand: vi.fn(),
    revoke: vi.fn(),
  },
}))
class Resize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', Resize)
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
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})
it.each([undefined, {}])('registers a phone without Web Crypto (%s)', async (crypto) => {
  vi.stubGlobal('crypto', crypto)
  vi.mocked(api.devices).mockResolvedValue({ items: [] })
  vi.mocked(api.createDevice).mockResolvedValue({
    id: 'device', revision: 1, name: '测试手机', enabled: true,
    credential_generation: 0, client_instance_id: null, last_seen_at: null,
    created_at: '2026-10-30T00:00:00Z',
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExecutionDevices />
    </QueryClientProvider>,
  )
  expect(screen.queryByRole('link', {name: '前往默认手机群消息业务方案'})).toBeNull()
  expect(screen.queryByRole('tab', {name: '业务使用开通'})).toBeNull()
  expect(screen.queryByRole('button', {name: /^开\s*通$/})).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: /登\s*记/ }))
  const dialog=await screen.findByRole('dialog', {name:'登记手机'})
  fireEvent.change(within(dialog).getByRole('textbox', { name: '设备名称' }), { target: { value: '测试手机' } })
  expect(within(dialog).getByRole('switch', {name:'启用状态'}).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(within(dialog).getByRole('button', { name: /登\s*记/ }))
  await waitFor(()=>expect(api.createDevice).toHaveBeenCalledTimes(1))
  expect(api.createDevice).toHaveBeenCalledExactlyOnceWith(
    { name: '测试手机', enabled:true },
    expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
  )
})
it('shows a grouped short code and explains that device ID entry is unnecessary', async () => {
  vi.mocked(api.devices).mockResolvedValue({ items: [{
    id: 'device', revision: 1, name: '测试手机', enabled: true,
    credential_generation: 0, client_instance_id: null, last_seen_at: null,
    created_at: '2026-10-30T00:00:00Z',
  }] })
  vi.mocked(api.device).mockResolvedValue({id:'device', revision:1, name:'测试手机', enabled:true, credential_generation:0, client_instance_id:null, last_seen_at:null, created_at:'2026-10-30T00:00:00Z'})
  vi.mocked(api.enrollment).mockResolvedValue({ id:'pairing', device_id:'device', code:'00123456', expires_at:new Date(Date.now()+600000).toISOString() })
  vi.mocked(api.controlPresence).mockResolvedValue({id:'device',state:'online',transport:'wss',last_control_heartbeat_at:null,credential_expires_at:null,commands:[]})
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExecutionDevices /></QueryClientProvider>)
  const deviceRow = (await screen.findByText('测试手机')).closest('tr')!
  expect(within(deviceRow).getByRole('switch', { name: '测试手机启用状态' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(within(deviceRow).getByRole('button', { name: /^管\s*理$/ }))
  expect(screen.queryByLabelText('变更原因')).toBeNull()
  fireEvent.click(await screen.findByRole('tab', { name: '配对' }))
  fireEvent.click(await screen.findByRole('button', { name: '生成配对码' }))
  await screen.findByText('0012 3456')
  expect(screen.getByText(/无需输入设备 ID/)).toBeTruthy()
  expect(api.enrollment).toHaveBeenCalledWith('device', { expected_revision: 1 }, expect.any(String))
  fireEvent.click(screen.getByRole('button', { name: /^关\s*闭$/ }))
  expect(screen.queryByText('0012 3456')).toBeNull()
})

it('opens a device deep link without cross-domain links', async () => {
  vi.mocked(api.devices).mockResolvedValue({ items: [] })
  vi.mocked(api.controlPresence).mockResolvedValue({id:'off-page-phone',state:'disabled',transport:'wss',last_control_heartbeat_at:null,credential_expires_at:null,commands:[]})
  vi.mocked(api.device).mockResolvedValue({
    id: 'off-page-phone', revision: 1, name: '深链手机', enabled: false,
    credential_generation: 0, client_instance_id: null, last_seen_at: null,
    created_at: '2026-10-30T00:00:00Z',
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExecutionDevices selectedDeviceId="off-page-phone" /></QueryClientProvider>)
  expect(await screen.findByText('深链手机')).toBeTruthy()
  expect(screen.queryByRole('link', { name: '查看候选绑定' })).toBeNull()
  expect(api.device).toHaveBeenCalledWith('off-page-phone')
})

it('registers a disabled phone from the modal', async () => {
  vi.mocked(api.devices).mockResolvedValue({items:[]})
  vi.mocked(api.createDevice).mockResolvedValue({id:'device',revision:1,name:'停用手机',enabled:false,credential_generation:0,client_instance_id:null,last_seen_at:null,created_at:'2026-10-30T00:00:00Z'})
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExecutionDevices /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button',{name:/登\s*记/}))
  const dialog=await screen.findByRole('dialog',{name:'登记手机'})
  fireEvent.change(within(dialog).getByRole('textbox',{name:'设备名称'}),{target:{value:'停用手机'}})
  fireEvent.click(within(dialog).getByRole('switch',{name:'启用状态'}))
  fireEvent.click(within(dialog).getByRole('button',{name:/登\s*记/}))
  await waitFor(()=>expect(api.createDevice).toHaveBeenCalledWith({name:'停用手机',enabled:false},expect.any(String)))
})
