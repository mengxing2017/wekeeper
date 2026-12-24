import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { useRef } from 'react'
import { Alert, Button, Card, Drawer, Grid, Popover, Space, Table } from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { dispatchRecords, type DeliveryExchange } from './api'
import { dispatchReasonLabel } from './task-model'
import {
  DispatchReadBoundary,
  receptionLabels,
  RecordError,
  RecordPager,
  responseLabels,
  resultLabels,
  useDispatchRead,
} from './dispatch-record-components'
import { DeliveryExchangeDetail } from './dispatch-record-detail'
import { useRecordLocation } from './dispatch-record-location'
import { recordQueryError } from './dispatch-record-query'
import { RecordFilters } from './dispatch-records'
import { formatDate } from '../../../shared/format-date'
import { TableIdentifier } from '../../../shared/table-text'

export function MobileDeliveryExchanges() {
  return (
    <DispatchReadBoundary>
      <DeliveryExchanges />
    </DispatchReadBoundary>
  )
}

function DeliveryExchanges() {
  const location = useRecordLocation('exchanges')
  const error = recordQueryError(location.query)
  const query = useDispatchRead(
    'exchanges',
    location.query,
    () => dispatchRecords.exchanges(location.query),
    !error,
    !location.selected,
  )
  const screens = Grid.useBreakpoint()
  const trigger = useRef<HTMLElement | null>(null)
  function open(id: string, button: HTMLElement) {
    trigger.current = button
    location.select(id)
  }
  const columns = [
    { title: '推送时间', dataIndex: 'created_at', render: (value: string) => formatDate(value) },
    {
      title: '手机 ID',
      dataIndex: 'device_id',
      render: (value: string) => <TableIdentifier value={value} />,
    },
    {
      title: '目标关联',
      render: (_: unknown, row: DeliveryExchange) =>
        row.intake_id ? <TableIdentifier value={row.intake_id} /> : '未关联目标',
    },
    {
      title: '执行包',
      dataIndex: 'execution_id',
      render: (value: string) => <TableIdentifier value={value} />,
    },
    {
      title: '传输 / 接收 / 结果',
      render: (_: unknown, row: DeliveryExchange) => (
        <>
          <strong>{receptionLabels[row.reception_state] ?? row.reception_state}</strong>
          <div>
            {resultLabels[row.result] ?? row.result} · {dispatchReasonLabel(row.reason_code, row.reason_label)}
          </div>
          <small>{responseLabels[row.response_state] ?? row.response_state}</small>
        </>
      ),
    },
    {
      title: '操作',
      render: (_: unknown, row: DeliveryExchange) => (
        <Button onClick={(event) => open(row.id, event.currentTarget)}>查看详情</Button>
      ),
    },
  ]
  return (
    <Card
      title={<Space size={4}>手机执行包记录<Popover trigger="click" content={<div style={{ maxWidth: 320 }}>按执行包传输事实查询，服务端写出不代表手机接收。与自动业务记录独立筛选；查询不会补发。</div>}><Button type="text" aria-label="手机执行包记录说明" icon={<InfoCircleOutlined />} /></Popover></Space>}
      extra={
        <Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" disabled={!!error} onClick={() => void query.refetch()} />
      }
    >
      <Space orientation="vertical" className="dispatch-stack">
        <RecordFilters
          resource="exchanges"
          query={location.query}
          filter={location.filter}
          clear={location.clear}
        />
        {error && <Alert type="error" title={error} />}
        <RecordError error={query.error} cached={!!query.data} retry={() => void query.refetch()} />
        {!error &&
          (!query.error || query.data) &&
          (screens.md === false ? (
            <div className="dispatch-card-grid">
              {query.isPending ? (
                <p role="status">正在读取执行包记录…</p>
              ) : query.data?.items.length ? (
                query.data.items.map((row) => (
                  <Card
                    size="small"
                    key={row.id}
                    title={row.device_id}
                    extra={
                      <Button onClick={(event) => open(row.id, event.currentTarget)}>
                        查看详情
                      </Button>
                    }
                  >
                    <p>推送时间：{formatDate(row.created_at)}</p>
                    <p>目标关联：{row.intake_id ?? '未关联目标'}</p>
                    <p>执行包：{row.execution_id ?? '未生成'}</p>
                    <p>{receptionLabels[row.reception_state] ?? row.reception_state}</p>
                    <p>{dispatchReasonLabel(row.reason_code, row.reason_label)}</p>
                    <small>{responseLabels[row.response_state] ?? row.response_state}</small>
                  </Card>
                ))
              ) : (
                <p>当前筛选下没有执行包记录</p>
              )}
            </div>
          ) : (
            <Table<DeliveryExchange>
              rowKey="id"
              dataSource={query.data?.items ?? []}
              loading={query.isPending}
              columns={columns}
              pagination={false}
              scroll={{ x: 1000 }}
              locale={{
                emptyText: query.isPending ? '正在读取执行包记录…' : '当前筛选下没有执行包记录',
              }}
            />
          ))}
        <RecordPager
          subject="执行包记录"
          count={query.data?.items.length}
          page={location.page}
          busy={query.isFetching}
          more={!error && !!query.data?.has_more && !!query.data?.next_cursor}
          next={() => location.next(query.data?.next_cursor ?? null)}
          previous={location.hasPrevious ? location.previous : undefined}
          first={location.query.cursor && !location.hasPrevious ? location.previous : undefined}
        />
      </Space>
      <Drawer
        className="dispatch-detail"
        title="执行包传输详情"
        size={screens.md === false ? '100%' : 880}
        styles={{ wrapper: { maxWidth: '100vw' } }}
        open={!!location.selected}
        onClose={() => location.select()}
        destroyOnHidden
        footer={<DrawerFooter><Button onClick={() => location.select()}>关闭</Button></DrawerFooter>}
        afterOpenChange={(visible) => {
          if (!visible) trigger.current?.focus()
        }}
      >
        {location.selected && (
          <DeliveryExchangeDetail key={location.selected} id={location.selected} />
        )}
      </Drawer>
    </Card>
  )
}
