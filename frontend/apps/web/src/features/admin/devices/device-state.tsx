import { useRef, useState } from 'react'
import { Alert, Popconfirm, Switch } from 'antd'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { api, type Device } from './api'

export function DeviceStateControl({ device, refresh }: { device: Device; refresh: () => Promise<unknown> }) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function change() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const latest = await api.device(device.id)
      if (latest.revision !== device.revision) {
        setError('设备信息已更新，请核对最新状态后重新操作。')
        await refresh()
        return
      }
      await api.updateDevice(device.id, {
        expected_revision: latest.revision,
        enabled: !latest.enabled,
      }, createIdempotencyKey())
      await refresh()
    } catch (e) {
      if ((e as { code?: string }).code === 'revision_conflict') {
        setError('设备信息已更新，请刷新并核对最新状态后重新操作。')
        try { await refresh() } catch { /* Keep the conflict visible. */ }
      } else {
        setError((e as Error).message)
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <>
    <Popconfirm title={device.enabled ? '确认停用此设备？' : '确认启用此设备？'}
      description={device.enabled ? '停用后设备连接验证和执行会被拒绝。' : '启用后仍需满足业务授权和任务确认。'}
      okText="确认" cancelText="取消" onConfirm={() => void change()}>
      <Switch aria-label={`${device.name}启用状态`} checked={device.enabled} checkedChildren="启用" unCheckedChildren="停用" loading={busy} disabled={busy} />
    </Popconfirm>
    {error && <Alert type="error" title={error} showIcon />}
  </>
}
