import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DeviceStateControl } from './device-state'
import { api, type Device } from './api'

vi.mock('./api', () => ({ api: { device: vi.fn(), updateDevice: vi.fn() } }))
const device: Device = {
  id: 'phone', name: '测试手机', enabled: true, revision: 1, credential_generation: 1,
  client_instance_id: null, last_seen_at: null, created_at: '2026-10-31T00:00:00Z',
}
beforeEach(() => {
  vi.resetAllMocks()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({
    matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }) })
  vi.mocked(api.device).mockResolvedValue(device)
  vi.mocked(api.updateDevice).mockResolvedValue({ ...device, enabled: false, revision: 2 })
})
afterEach(cleanup)

async function confirmChange() {
  fireEvent.click(screen.getByRole('switch', { name: '测试手机启用状态' }))
  const dialog = await screen.findByRole('tooltip')
  fireEvent.click(within(dialog).getByRole('button', { name: /^确\s*认$/ }))
}

it('changes the device state from the list without a reason', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined)
  render(<DeviceStateControl device={device} refresh={refresh} />)
  await confirmChange()
  await waitFor(() => expect(api.updateDevice).toHaveBeenCalledExactlyOnceWith('phone', {
    expected_revision: 1, enabled: false,
  }, expect.any(String)))
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText('变更原因')).toBeNull()
})

it('refreshes without changing state when the device revision has advanced', async () => {
  vi.mocked(api.device).mockResolvedValue({ ...device, revision: 2 })
  const refresh = vi.fn().mockResolvedValue(undefined)
  render(<DeviceStateControl device={device} refresh={refresh} />)
  await confirmChange()
  expect(await screen.findByText(/设备信息已更新/)).toBeTruthy()
  expect(api.updateDevice).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('does not replay a conflicting update and refreshes the state', async () => {
  vi.mocked(api.updateDevice).mockRejectedValue(Object.assign(new Error('冲突'), { code: 'revision_conflict' }))
  const refresh = vi.fn().mockResolvedValue(undefined)
  render(<DeviceStateControl device={device} refresh={refresh} />)
  await confirmChange()
  expect(await screen.findByText(/设备信息已更新/)).toBeTruthy()
  expect(api.updateDevice).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('does not update when the current device cannot be read', async () => {
  vi.mocked(api.device).mockRejectedValue(new Error('网络中断'))
  render(<DeviceStateControl device={device} refresh={vi.fn()} />)
  await confirmChange()
  expect(await screen.findByText('网络中断')).toBeTruthy()
  expect(api.updateDevice).not.toHaveBeenCalled()
})
