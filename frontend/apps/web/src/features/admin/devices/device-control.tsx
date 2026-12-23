import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Space } from 'antd'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { api, type DeviceControlKind } from './api'
import { ControlStatus, useControlFreshness } from './control-status'
import { formatDate } from '../../../shared/format-date'
const commands: Record<DeviceControlKind, string> = { request_status: '查询状态', configuration_changed: '配置通知', cancel_execution: '取消执行' }
const receipts: Record<string, string> = { queued: '等待投递', delivered: '等待接收确认', accepted: '设备已落盘', completed: '控制动作已完成', rejected: '设备已拒绝', expired: '已过期' }
export function DeviceControlPanel({ deviceId, active = true }: { deviceId: string; active?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const query = useQuery({ queryKey: ['mobile', 'platform', 'control', deviceId], queryFn: () => api.controlPresence(deviceId), enabled: active, refetchInterval: active ? 5000 : false, refetchOnWindowFocus: 'always' })
  const value = query.data
  const fresh = useControlFreshness(query.dataUpdatedAt, query.isError)
  async function send(kind: DeviceControlKind) {
    if (busy) return
    setBusy(true); setError('')
    try { await api.controlCommand(deviceId, kind, createIdempotencyKey()); await query.refetch() }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <section>
    <h3>设备控制连接</h3>
    {query.error && <Alert type="error" title={query.error.message} />}
    {value && <><ControlStatus state={value.state} fresh={fresh} />
      {!fresh && <p>状态获取失败或已过期，上次确认于：{new Date(query.dataUpdatedAt).toLocaleString()}</p>}
      <p>控制通道：{value.transport ?? '尚未建立'}{value.transport_connected === false ? '（正在恢复连接）' : ''} · 最近心跳：{formatDate(value.last_control_heartbeat_at, '尚未连接')}</p>
      <p>在线不代表已获准发送；离线指令将等待设备恢复后确认。</p>
      <Space wrap><Button disabled={busy} onClick={() => void send('request_status')}>请求状态</Button></Space>
      <p>平台只管理业务调度与指定执行取消，连接状态不代表手机当前可执行。</p>
      <details><summary>最近控制指令</summary><ul>{value.commands.slice(0, 10).map((c) => <li key={c.id}>{commands[c.kind] ?? '历史控制指令'} · {receipts[c.state] ?? c.state}{c.result_code ? ` · ${c.result_code}` : ''}</li>)}</ul></details>
    </>}
    {error && <Alert type="error" title={error} />}
  </section>
}
