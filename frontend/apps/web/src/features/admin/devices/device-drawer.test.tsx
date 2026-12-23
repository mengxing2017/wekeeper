import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DeviceDrawer } from './device-drawer'
import { api, type Device } from './api'
vi.mock('./api', () => ({api:{device:vi.fn(), enrollment:vi.fn(), revoke:vi.fn(), controlPresence:vi.fn(), controlCommand:vi.fn()}}))
const device:Device={id:'phone',name:'测试手机',enabled:true,revision:1,credential_generation:1,client_instance_id:null,last_seen_at:null,created_at:'2026-10-31T00:00:00Z'}
function mount(refresh=vi.fn().mockResolvedValue(undefined), selected=device){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});return render(<QueryClientProvider client={client}><DeviceDrawer device={selected} close={vi.fn()} refresh={refresh}/></QueryClientProvider>)}
beforeEach(()=>{vi.resetAllMocks();vi.mocked(api.device).mockResolvedValue(device);vi.mocked(api.controlPresence).mockResolvedValue({id:'phone',state:'online',transport:'wss',last_control_heartbeat_at:null,credential_expires_at:null,commands:[]})})
afterEach(cleanup)
it('confirms revocation and sends the reason and revision',async()=>{
 vi.mocked(api.revoke).mockResolvedValue({...device,enabled:false,revision:2})
 mount();fireEvent.click(screen.getByRole('tab',{name:'凭据'}));fireEvent.click(screen.getByRole('button',{name:'撤销凭据'}))
 const dialog=(await screen.findByLabelText('撤销原因')).closest('[role=dialog]') as HTMLElement
 expect(within(dialog).getByText(/执行包可能继续本地执行/)).toBeTruthy()
 const confirm=within(dialog).getByRole('button',{name:'确认撤销'}) as HTMLButtonElement
 expect(confirm.disabled).toBe(true)
 fireEvent.change(within(dialog).getByLabelText('撤销原因'),{target:{value:' 设备遗失 '}});fireEvent.click(confirm)
 await waitFor(()=>expect(api.revoke).toHaveBeenCalledExactlyOnceWith('phone',{expected_revision:1,reason:'设备遗失'},expect.any(String)))
 expect(await screen.findByText('设备凭据已撤销，设备已停用。')).toBeTruthy()
})
it('keeps the reason and requires confirmation again when the revision changed',async()=>{
 vi.mocked(api.device).mockResolvedValue({...device,revision:2})
 mount();fireEvent.click(screen.getByRole('tab',{name:'凭据'}));fireEvent.click(screen.getByRole('button',{name:'撤销凭据'}))
 const dialog=(await screen.findByLabelText('撤销原因')).closest('[role=dialog]') as HTMLElement;fireEvent.change(within(dialog).getByLabelText('撤销原因'),{target:{value:'设备遗失'}});fireEvent.click(within(dialog).getByRole('button',{name:'确认撤销'}))
 expect(await screen.findByText(/设备信息已更新，请核对最新状态后再次确认/)).toBeTruthy()
 expect(api.revoke).not.toHaveBeenCalled();expect((within(dialog).getByLabelText('撤销原因') as HTMLInputElement).value).toBe('设备遗失')
})
it('does not show a pairing code after the drawer unmounts',async()=>{
 let resolve!: (value: Awaited<ReturnType<typeof api.enrollment>>) => void
 vi.mocked(api.enrollment).mockReturnValue(new Promise(r=>{resolve=r}))
 const view=mount();fireEvent.click(screen.getByRole('tab',{name:'配对'}));fireEvent.click(screen.getByRole('button',{name:'生成配对码'}))
 await waitFor(()=>expect(api.enrollment).toHaveBeenCalledTimes(1));view.unmount();resolve({id:'pair',device_id:'phone',code:'12345678',expires_at:new Date(Date.now()+600000).toISOString()})
 await waitFor(()=>expect(screen.queryByText('1234 5678')).toBeNull())
})
it('prevents pairing when the device is disabled',async()=>{
 mount(undefined,{...device,enabled:false});fireEvent.click(screen.getByRole('tab',{name:'配对'}))
 expect((screen.getByRole('button',{name:'生成配对码'}) as HTMLButtonElement).disabled).toBe(true)
 expect(screen.getByText(/请先在手机设备列表中启用/)).toBeTruthy()
 expect(api.enrollment).not.toHaveBeenCalled()
})
it('preserves the reason when revocation fails and distinguishes a refresh failure after success',async()=>{
 vi.mocked(api.revoke).mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue({...device,enabled:false,revision:2})
 mount(vi.fn().mockRejectedValueOnce(new Error('刷新失败')).mockResolvedValue(undefined));fireEvent.click(screen.getByRole('tab',{name:'凭据'}));fireEvent.click(screen.getByRole('button',{name:'撤销凭据'}))
 const dialog=(await screen.findByLabelText('撤销原因')).closest('[role=dialog]') as HTMLElement
 fireEvent.change(within(dialog).getByLabelText('撤销原因'),{target:{value:'设备遗失'}});fireEvent.click(within(dialog).getByRole('button',{name:'确认撤销'}))
 expect(await screen.findByText('网络中断')).toBeTruthy();expect((within(dialog).getByLabelText('撤销原因') as HTMLInputElement).value).toBe('设备遗失')
 fireEvent.click(within(dialog).getByRole('button',{name:'确认撤销'}))
 expect(await screen.findByText('撤销已成功，状态刷新失败，请重试刷新。')).toBeTruthy()
 expect(vi.mocked(api.revoke).mock.calls[0][2]).toBe(vi.mocked(api.revoke).mock.calls[1][2])
 fireEvent.click(screen.getByRole('button',{name:'重试刷新'}))
 expect(await screen.findByText('状态已刷新。')).toBeTruthy()
})
