import { ReloadOutlined } from '@ant-design/icons'
import { formatDate } from '../../../shared/format-date'
import { TableText, TableIdentifier } from '../../../shared/table-text'
import { ControlStatus, useControlFreshness } from './control-status'
import { DeviceDrawer } from './device-drawer'
import { createIdempotencyKey as key } from '../../../shared/idempotency-key'
import { DeviceStateControl } from './device-state'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Switch,
  Table,
  Space,
} from 'antd'
import { PaginationControls } from '../../../shared/pagination-controls'
import { api } from './api'
import { invalidateMobileResources } from '../../operations/mobile-execution/resource-queries'


export function ExecutionDevices({ selectedDeviceId, onSelectDevice, pageNumber, onPageChange }: {
  selectedDeviceId?: string
  onSelectDevice?: (id: string) => void
  pageNumber?: number
  onPageChange?: (page: number) => void
} = {}) {
  const [localPage, setLocalPage] = useState(1),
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
  const cache = useQueryClient()
  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: ['mobile', 'platform'] }, { throwOnError: true })
    await invalidateMobileResources(cache)
  }
  return (
    <section className="management-stack">
      {[devices.error].map(
        (e, i) => e && <Alert key={i} type="error" title={e.message} />,
      )}
      {deviceDetail.error && <Alert type="error" title={deviceDetail.error.message} action={<Button onClick={() => setDeviceId('')}>关闭设备详情</Button>} />}
      <Card
        className="data-panel"
        title="手机设备列表"
        extra={
          <Space wrap>
            <Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" onClick={() => void refresh()} />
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
              render: (_, d) => <DeviceStateControl device={d} refresh={refresh} />,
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
      {selectedDevice && <DeviceDrawer key={selectedDevice.id} device={selectedDevice} close={() => setDeviceId('')} refresh={refresh} />}
    </section>
  )
}
