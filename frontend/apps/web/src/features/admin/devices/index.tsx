import { formatDate } from '../../../shared/format-date'
import { TableText, TableIdentifier } from '../../../shared/table-text'
import { ControlStatus, useControlFreshness } from './control-status'
import { DeviceControlPanel } from './device-control'
import { createIdempotencyKey as key } from '../../../shared/idempotency-key'
import { DeviceStateEditor } from './device-state'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  Modal,
  Switch,
  Table,
  Space,
  Tag,
  Typography,
} from 'antd'
import { Editor } from '../workspace/editor'
import { PaginationControls } from '../../../shared/pagination-controls'
import { api } from './api'
import { invalidateMobileResources } from '../../operations/mobile-execution/resource-queries'


function useActions(scope: string) {
  const cache = useQueryClient(),
    lock = useRef(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function run(action: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      await cache.invalidateQueries({ queryKey: ['mobile', scope] })
      await invalidateMobileResources(cache)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, run, error }
}

export function ExecutionDevices({ selectedDeviceId, onSelectDevice, onViewBindings, pageNumber, onPageChange }: {
  selectedDeviceId?: string
  onSelectDevice?: (id: string) => void
  onViewBindings?: (id: string) => void
  pageNumber?: number
  onPageChange?: (page: number) => void
} = {}) {
  const [localPage, setLocalPage] = useState(1),
    [pairing, setPairing] = useState<{ code: string; expiresAt: string; name: string } | null>(
      null,
    ),
    [localDeviceId, setLocalDeviceId] = useState(''),
    [registerOpen, setRegisterOpen] = useState(false),
    [registerBusy, setRegisterBusy] = useState(false),
    [registerError, setRegisterError] = useState('')
  const [registerForm] = Form.useForm<{name:string;enabled:boolean}>()
  const registrationKey = useRef<string | null>(null)
  const registrationLock = useRef(false)
  const page = pageNumber ?? localPage
  const setPage = onPageChange ?? setLocalPage
  const deviceId = selectedDeviceId ?? localDeviceId
  const setDeviceId = onSelectDevice ?? setLocalDeviceId
  const devices = useQuery({
    queryKey: ['mobile', 'platform', 'devices', page],
    queryFn: () => api.devices(page),
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
  })
  const devicesFresh = useControlFreshness(devices.dataUpdatedAt, devices.isError)
  const deviceDetail = useQuery({ queryKey: ['mobile', 'platform', 'device', deviceId], queryFn: () => api.device(deviceId), enabled: Boolean(deviceId) && !devices.data?.items.some(device => device.id === deviceId) })
  const selectedDevice = devices.data?.items.find(device => device.id === deviceId) ?? deviceDetail.data
  const cache = useQueryClient(),
    actions = useActions('platform')
  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: ['mobile', 'platform'] })
    await invalidateMobileResources(cache)
  }
  return (
    <section className="management-stack">
      {[devices.error].map(
        (e, i) => e && <Alert key={i} type="error" title={e.message} />,
      )}
      {actions.error && <Alert type="error" title={actions.error} />}
      {deviceDetail.error && <Alert type="error" title={deviceDetail.error.message} action={<Button onClick={() => setDeviceId('')}>关闭设备详情</Button>} />}
      {pairing && (
        <Alert
          type="warning"
          title={`${pairing.name} · 一次性配对码`}
          description={
            <>
              <p>
                <Typography.Text strong copyable={{ text: pairing.code }}>
                  {pairing.code.slice(0, 4)} {pairing.code.slice(4)}
                </Typography.Text>
              </p>
              <p>
                在 Otter 输入这 8 位数字即可，无需输入设备 ID。有效期至{' '}
                {new Date(pairing.expiresAt).toLocaleString()}，使用一次或重新生成后失效。
              </p>
              <Button onClick={() => setPairing(null)}>关闭</Button>
            </>
          }
        />
      )}

      <Card
        className="data-panel"
        title="手机设备列表"
        extra={
          <Space wrap>
            <Button href="/admin?view=mobile-business-schemes">前往默认手机群消息业务方案</Button>
            <Button onClick={() => void refresh()}>刷新</Button>
            <Button type="primary" onClick={() => {registerForm.resetFields();registrationKey.current=null;setRegisterError('');setRegisterOpen(true)}}>登记</Button>
          </Space>
        }
      >
        <Table tableLayout="fixed" scroll={{x:920}}
          rowKey="id"
          loading={devices.isFetching}
          dataSource={devices.data?.items ?? []}
          pagination={false}

          columns={[
            { title: '名称', dataIndex:'name', render:value=><TableText value={value}/> },
            { title: '设备 ID',width:220, dataIndex: 'id', render:value=><TableIdentifier value={value}/> },
            {
              title: '启用状态', width:104,
              render: (_, d) => (
                <Tag color={d.enabled ? 'success' : 'default'}>
                  {d.enabled ? '已启用' : '已停用'}
                </Tag>
              ),
            },
            { title: '控制连接', width:144, render: (_, d) => <ControlStatus state={d.control?.state} fresh={devicesFresh} /> },
            { title: '最近控制心跳', width:180, render: (_, d) => formatDate(d.control?.last_control_heartbeat_at, '尚未收到心跳') },
            {
              title: '操作', width:88,
              render: (_, d) => (
                <Button type="link" onClick={() => setDeviceId(d.id)}>
                  管理
                </Button>
              ),
            },
          ]}
        />
        <PaginationControls
          page={page}
          more={devices.data?.page?.has_more}
          change={setPage}
          subject="设备"
        />
      </Card>
      <Modal title="登记手机" open={registerOpen} onCancel={() => setRegisterOpen(false)} onOk={() => registerForm.submit()} okText="登记" cancelText="取消" confirmLoading={registerBusy} closable={!registerBusy} mask={{closable:!registerBusy}} keyboard={!registerBusy} cancelButtonProps={{disabled:registerBusy}} destroyOnHidden>
        <Form form={registerForm} layout="vertical" initialValues={{name:'',enabled:true}} disabled={registerBusy} onValuesChange={() => {registrationKey.current=null;setRegisterError('')}} onFinish={async values => {
          if(registrationLock.current)return
          registrationLock.current=true
          setRegisterBusy(true);setRegisterError('')
          const requestKey=registrationKey.current??key();registrationKey.current=requestKey
          try {await api.createDevice({name:values.name.trim(),enabled:values.enabled},requestKey);setRegisterOpen(false);await refresh()}
          catch(error){setRegisterError((error as Error).message)}
          finally{registrationLock.current=false;setRegisterBusy(false)}
        }}>
          {registerError&&<Alert type="error" title={registerError} showIcon/>}
          <Form.Item name="name" label="名称" rules={[{required:true,whitespace:true,message:'请填写设备名称'}]}><Input aria-label="设备名称" /></Form.Item>
          <Form.Item name="enabled" label="启用状态" valuePropName="checked"><Switch aria-label="启用状态" checkedChildren="启用" unCheckedChildren="停用" /></Form.Item>
        </Form>
      </Modal>
      {[selectedDevice]
        .filter((device) => device !== undefined)
        .map((d) => (
          <Drawer open size="large" key={d.id} title="设备管理" onClose={() => setDeviceId('')}>
            <Card
              key={d.id}
              title={d.name}
              extra={<Tag>{d.enabled ? '已启用' : '已停用'}</Tag>}
            >
              <p>
                设备 ID：{d.id} · 最近业务接触：{d.last_seen_at ?? '尚未连接'}
              </p>
              <Space wrap>
                <Button href={onViewBindings ? undefined : `/admin?view=mobile-target-bindings&device_id=${encodeURIComponent(d.id)}`} onClick={() => onViewBindings?.(d.id)}>查看候选绑定</Button>
                <Button href={`/admin?view=mobile-delivery-exchanges&device_id=${encodeURIComponent(d.id)}`}>查看执行包记录</Button>
                <Button href={`/admin?view=mobile-device-queue&device_id=${encodeURIComponent(d.id)}`}>查看设备队列</Button>
                <Button
                  disabled={actions.busy}
                  onClick={() =>
                    void actions.run(async () => {
                      const result = await api.enrollment(
                        d.id,
                        { expected_revision: d.revision },
                        key(),
                      )
                      if (!result.code) {
                        setPairing(null)
                        throw new Error('配对码无法重放，请重新生成')
                      }
                      setPairing({
                        code: result.code,
                        expiresAt: result.expires_at,
                        name: d.name,
                      })
                    })
                  }
                >
                  生成配对码
                </Button>
              </Space>
              {!d.enabled && <Alert type="warning" title="此设备已停用"
                description="可以配对，但连接验证和执行会被拒绝。请确认管理意图，需要恢复时在下方启用设备。" />}
              <DeviceControlPanel deviceId={d.id} />
              <DeviceStateEditor key={`state-${d.id}`} device={d} refresh={refresh} />

              <Editor
                key={`revoke-${d.revision}`}
                submit="撤销设备凭据"
                fields={[{ name: 'reason', title: '撤销原因（将使现有凭据失效）' }]}
                onSave={async (v) => {
                  await api.revoke(
                    d.id,
                    { expected_revision: d.revision, reason: v.reason },
                    key(),
                  )
                  await refresh()
                }}
              />
            </Card>
          </Drawer>
        ))}
    </section>
  )
}
