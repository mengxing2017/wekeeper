import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Form, Input, Modal, Space, Tabs, Tag, Typography } from 'antd'
import { formatDate } from '../../../shared/format-date'
import { TableIdentifier } from '../../../shared/table-text'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { DeviceControlPanel } from './device-control'
import { api, type Device } from './api'

type Pairing = { code: string; expiresAt: string }
export function DeviceDrawer({ device, close, refresh }: { device: Device; close: () => void; refresh: () => Promise<unknown> }) {
  const [tab, setTab] = useState('overview')
  const [snapshot, setSnapshot] = useState(device)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [ready, setReady] = useState(true)
  const lock = useRef(false)
  const alive = useRef(true)
  const requestKey = useRef<string | null>(null)
  const latest = device.revision > snapshot.revision ? device : snapshot
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!pairing) return
    const delay = Date.parse(pairing.expiresAt) - Date.now()
    if (!Number.isFinite(delay) || delay <= 0) { setPairing(null); return }
    const timer = window.setTimeout(() => setPairing(null), delay)
    return () => window.clearTimeout(timer)
  }, [pairing])
  const presence = useQuery({ queryKey: ['mobile', 'platform', 'control', device.id], queryFn: () => api.controlPresence(device.id), enabled: tab === 'credentials', refetchInterval: tab === 'credentials' ? 5000 : false })
  async function refreshAfter(action: string) {
    try { await refresh(); if (alive.current && action === '状态已刷新') setNotice('状态已刷新。') }
    catch { if (alive.current) setNotice(`${action}，状态刷新失败，请重试刷新。`) }
  }
  async function generate() {
    if (lock.current || !latest.enabled) return
    lock.current = true; setBusy(true); setError(''); setNotice(''); setPairing(null)
    try {
      const current = await api.device(device.id)
      if (!alive.current) return
      if (current.revision !== latest.revision || !current.enabled) {
        if (alive.current) { setSnapshot(current); setError('设备信息已更新，请核对最新状态后重新操作。') }
        await refreshAfter('设备信息已更新')
        return
      }
      const result = await api.enrollment(device.id, { expected_revision: current.revision }, createIdempotencyKey())
      if (!alive.current) return
      if (!result.code) { setError('配对码无法重放，请重新生成。'); return }
      setPairing({ code: result.code, expiresAt: result.expires_at })
      await refreshAfter('配对码已生成')
    } catch (e) { if (alive.current) setError((e as Error).message) }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  async function revoke() {
    if (lock.current || !reason.trim() || !ready) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const current = await api.device(device.id)
      if (!alive.current) return
      if (current.revision !== latest.revision) {
        if (alive.current) { setSnapshot(current); setError('设备信息已更新，请核对最新状态后再次确认。'); requestKey.current = null }
        await refreshAfter('设备信息已更新')
        return
      }
      const key = requestKey.current ?? createIdempotencyKey(); requestKey.current = key
      const updated = await api.revoke(device.id, { expected_revision: current.revision, reason: reason.trim() }, key)
      if (!alive.current) return
      setSnapshot(updated); setPairing(null); setRevokeOpen(false); setReason(''); requestKey.current = null
      setNotice('设备凭据已撤销，设备已停用。')
      await refreshAfter('撤销已成功')
    } catch (e) {
      if (!alive.current) return
      if ((e as { code?: string }).code === 'revision_conflict') {
        setReady(false); requestKey.current = null
        try { const current = await api.device(device.id); if (alive.current) { setSnapshot(current); setReady(true); setError('设备信息已更新，请核对最新状态后再次确认。') }; await refreshAfter('设备信息已更新') }
        catch { if (alive.current) setError('设备信息已更新，读取最新状态失败，请重试。') }
      } else setError((e as Error).message)
    } finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  async function reload() {
    setBusy(true)
    try { const current = await api.device(device.id); if (alive.current) { setSnapshot(current); setReady(true); setError('请核对最新状态后再次确认。') }; await refreshAfter('设备信息已更新') }
    catch (e) { if (alive.current) setError((e as Error).message) }
    finally { if (alive.current) setBusy(false) }
  }
  return <Drawer open size="large" title="设备管理" onClose={close} footer={<DrawerFooter><Button onClick={close}>关闭</Button></DrawerFooter>}>
    <Typography.Title level={5}>{latest.name}</Typography.Title><div>设备 ID：<TableIdentifier value={latest.id}/></div>
    {notice && <Alert type="success" title={notice} action={notice.includes('刷新失败') ? <Button title="重试刷新" icon={<ReloadOutlined />} aria-label="重试刷新" onClick={() => void refreshAfter('状态已刷新')} /> : undefined}/>}
    {!revokeOpen && error && <Alert type="error" title={error}/>}
    <Tabs activeKey={tab} onChange={setTab} items={[
      { key: 'overview', label: '概览与连接', children: <><Space wrap><span>启用状态：<Tag>{latest.enabled ? '已启用' : '已停用'}</Tag></span><span>最近业务接触：{formatDate(latest.last_seen_at, '尚未连接')}</span></Space><DeviceControlPanel deviceId={device.id} active={tab === 'overview'}/></> },
      { key: 'pair', label: '配对', children: <Space orientation="vertical" style={{width:'100%'}}><Typography.Text>在手机的 keeper-otter 中输入一次性配对码，完成设备配对。</Typography.Text>{!latest.enabled && <Alert type="warning" title="设备当前已停用，请先在手机设备列表中启用，再进行配对。"/>}<Button type="primary" disabled={!latest.enabled || busy} loading={busy} onClick={() => void generate()}>生成配对码</Button>{pairing && <Alert type="info" title="一次性配对码" description={<><p><Typography.Text strong copyable={{text:pairing.code}}>{pairing.code.slice(0,4)} {pairing.code.slice(4)}</Typography.Text></p><p>在 Otter 输入这 8 位数字即可，无需输入设备 ID。有效期至 {formatDate(pairing.expiresAt)}；使用一次或重新生成后失效。</p></>}/>}</Space> },
      { key: 'credentials', label: '凭据', children: <Space orientation="vertical" style={{width:'100%'}}><p>凭据到期时间：{presence.isError ? '读取失败' : presence.data ? formatDate(presence.data.credential_expires_at, '无有效凭据') : '正在读取'}</p>{presence.isError && <Button onClick={() => void presence.refetch()}>重试</Button>}<p>设备状态：{latest.enabled ? '已启用' : '已停用'}</p><Typography.Title level={5}>撤销设备凭据</Typography.Title><p>适用于设备遗失或凭据疑似泄露。撤销会使当前凭据失效并停用设备。</p><p>恢复使用时，请先在列表启用设备，再生成配对码重新配对。</p><Button danger onClick={() => {setError('');setReady(true);setRevokeOpen(true)}}>撤销凭据</Button></Space> },
    ]}/>
    <Modal title="撤销设备凭据？" open={revokeOpen} onCancel={() => {if (!busy) {setRevokeOpen(false);setError('');setReason('');requestKey.current=null}}} onOk={() => void revoke()} okText="确认撤销" okButtonProps={{danger:true,disabled:!reason.trim() || !ready}} cancelText="取消" confirmLoading={busy} closable={!busy} mask={{closable:!busy}} keyboard={!busy} cancelButtonProps={{disabled:busy}}>
      <p>设备：{latest.name}</p><p>撤销后，当前凭据与未使用的配对码失效，设备同时停用。已经交付到手机的执行包可能继续本地执行。</p><p>恢复使用需在列表重新启用设备，并重新生成配对码完成配对。</p>
      <Form layout="vertical"><Form.Item label="撤销原因" required><Input aria-label="撤销原因" maxLength={1000} value={reason} disabled={busy} onChange={e => {setReason(e.target.value);requestKey.current=null}}/></Form.Item></Form>
      {error && <Alert type="error" title={error} action={!ready ? <Button disabled={busy} onClick={() => void reload()}>重试</Button> : undefined}/>}
    </Modal>
  </Drawer>
}
