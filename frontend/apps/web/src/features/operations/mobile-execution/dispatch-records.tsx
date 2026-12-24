import { ReloadOutlined } from '@ant-design/icons'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { useRef } from 'react'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Grid,
  Input,
  Popover,
  Select,
  Space,
  Table,
  Tag,
} from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import { dispatchRecords, type DispatchIntake, type DispatchQuery } from './api'
import { dispatchReasonLabel } from './task-model'
import {
  DispatchReadBoundary,
  RecordError,
  RecordPager,
  stageLabels,
  resultLabels,
  useDispatchRead,
} from './dispatch-record-components'
import { DispatchRecordDetail } from './dispatch-record-detail'
import { useRecordLocation } from './dispatch-record-location'
import {
  exchangeFields,
  intakeFields,
  localRecordTime,
  recordFilterLabels,
  recordQueryError,
  recordTab,
  type RecordResource,
} from './dispatch-record-query'
import { formatDate } from '../../../shared/format-date'

export function RecordFilters({
  resource,
  query,
  filter,
  clear,
}: {
  resource: RecordResource
  query: DispatchQuery
  filter: (key: string, value?: string) => void
  clear: () => void
}) {
  const automatic = resource === 'intakes'
  const fields = automatic ? intakeFields : exchangeFields
  function search(name: keyof DispatchQuery) {
    const value = String(query[name] ?? '')
    return (
      <label className="dispatch-field" key={name} htmlFor={`dispatch-filter-${name}`}>
        {recordFilterLabels[name]}
        <Input.Search
          id={`dispatch-filter-${name}`}
          key={value}
          aria-label={recordFilterLabels[name]}
          defaultValue={value}
          placeholder={`${recordFilterLabels[name]}（Enter 查询）`}
          onSearch={(next) => filter(name, next)}
        />
      </label>
    )
  }
  const mainFields = automatic
    ? ['target', 'stage', 'outcome', 'from', 'until']
    : ['device_id', 'result', 'from', 'until']
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <div className="dispatch-filter-grid">
        {search(automatic ? 'target' : 'device_id')}
        <label className="dispatch-field">
          {automatic ? '当前阶段' : '处理结果'}
          <Select
            aria-label={automatic ? '当前阶段' : '处理结果'}
            allowClear
            placeholder="全部"
            value={automatic ? query.stage : query.result}
            onChange={(value) => filter(automatic ? 'stage' : 'result', value)}
            options={Object.entries(automatic ? stageLabels : resultLabels).map(
              ([value, label]) => ({ value, label }),
            )}
          />
        </label>
        {automatic && (
          <label className="dispatch-field">
            最终结果
            <Select
              aria-label="最终结果"
              allowClear
              placeholder="全部结果"
              value={query.outcome}
              onChange={(value) => filter('outcome', value)}
              options={[
                { value: 'pending', label: '处理中' },
                { value: 'sent', label: '成功' },
                { value: 'failed', label: '失败' },
                { value: 'unknown', label: '不确定' },
              ]}
            />
          </label>
        )}
        {(['from', 'until'] as const).map((name) => (
          <label key={name} className="dispatch-field">
            {recordFilterLabels[name]}
            <Input
              type="datetime-local"
              aria-label={recordFilterLabels[name]}
              value={localRecordTime(query[name])}
              onChange={(event) => {
                const value = event.target.value
                if (!value || Number.isFinite(Date.parse(value)))
                  filter(name, value ? new Date(value).toISOString() : undefined)
              }}
            />
          </label>
        ))}
      </div>
      <div className="dispatch-filter-actions"><details className="dispatch-advanced">
        <summary>高级筛选</summary>
        <div className="dispatch-filter-grid">
          {fields
            .filter((name) => !mainFields.includes(name))
            .map((name) =>
              name === 'reason_scope' ? (
                <label key={name} className="dispatch-field">
                  原因范围
                  <Select
                    aria-label="原因范围"
                    value={query.reason_scope ?? 'current'}
                    onChange={(value) => filter('reason_scope', value)}
                    options={[
                      { value: 'current', label: '当前原因' },
                      { value: 'history', label: '历史曾发生的原因' },
                    ]}
                  />
                </label>
              ) : (
                search(name)
              ),
            )}
        </div>
      </details><Button onClick={clear}>清空筛选</Button></div>
      {fields.some((name) => query[name]) && <Space wrap>
        {fields
          .filter((name) => query[name])
          .map((name) => (
            <Tag
              key={name}
              closable
              onClose={(event) => {
                event.preventDefault()
                filter(name)
              }}
            >
              {recordFilterLabels[name]}：
              {name === 'stage'
                ? (stageLabels[query[name]!] ?? query[name])
                : name === 'reason_scope'
                  ? query[name] === 'history'
                    ? '历史曾发生'
                    : '当前原因'
                  : query[name]}
            </Tag>
          ))}
      </Space>}
    </Space>
  )
}

function RecordSummary({ record }: { record: DispatchIntake }) {
  return (
    <>
      <strong>{stageLabels[record.stage] ?? record.stage}</strong>
      <div>{dispatchReasonLabel(record.reason_code, record.reason_label)}</div>
      <small>{record.reason_code}</small>
    </>
  )
}

export function IntakeList({
  records,
  loading,
  open,
  emptyText = '当前筛选下没有自动下发记录',
}: {
  records: DispatchIntake[]
  loading: boolean
  open: (id: string, button: HTMLElement) => void
  emptyText?: string
}) {
  const screens = Grid.useBreakpoint()
  const columns = [
    {
      title: '进入时间',
      dataIndex: 'created_at',
      render: (value: string) => formatDate(value),
      width: 160,
    },
    {
      title: '目标群 / 正文摘要',
      render: (_: unknown, row: DispatchIntake) => (
        <>
          <strong>{row.target_name}</strong>
          <div className="dispatch-summary" title={row.content_summary}>
            {row.content_summary}
          </div>
        </>
      ),
    },
    {
      title: '当前阶段 / 原因',
      render: (_: unknown, row: DispatchIntake) => <RecordSummary record={row} />,
    },
    {
      title: '当前手机',
      render: (_: unknown, row: DispatchIntake) => row.device_name ?? row.device_id ?? '尚未选定',
    },
    {
      title: '下一步',
      render: (_: unknown, row: DispatchIntake) => (
        <>
          {row.next_action}
          {row.next_evaluation_at && <div>重评：{formatDate(row.next_evaluation_at)}</div>}
          {row.execute_before && <div>签名执行截止：{formatDate(row.execute_before)}</div>}
          {row.result_deadline_at && <div>结果等待截止：{formatDate(row.result_deadline_at)}</div>}
        </>
      ),
    },
    {
      title: '操作',
      render: (_: unknown, row: DispatchIntake) => (
        <Space wrap><Button onClick={(event) => open(row.id, event.currentTarget)}>查看详情</Button>{row.item_id && <Button href={`/admin?view=mobile-device-queue&item_id=${encodeURIComponent(row.item_id)}`}>查看队列</Button>}</Space>
      ),
    },
  ]
  if (screens.md === false)
    return (
      <div className="dispatch-card-grid">
        {loading ? (
          <p role="status">正在读取下发记录…</p>
        ) : records.length ? (
          records.map((row) => (
            <Card
              key={row.id}
              size="small"
              title={row.target_name}
              extra={
                <Button onClick={(event) => open(row.id, event.currentTarget)}>查看详情</Button>
              }
            >
              <Descriptions
                column={1}
                items={[
                  { key: 'time', label: '进入时间', children: formatDate(row.created_at) },
                  { key: 'message', label: '正文摘要', children: row.content_summary },
                  {
                    key: 'stage',
                    label: '当前阶段 / 原因',
                    children: <RecordSummary record={row} />,
                  },
                  {
                    key: 'device',
                    label: '当前手机',
                    children: row.device_name ?? row.device_id ?? '尚未选定',
                  },
                  {
                    key: 'next',
                    label: '下一步',
                    children: (
                      <>
                        {row.next_action}
                        {row.next_evaluation_at && (
                          <div>重评：{formatDate(row.next_evaluation_at)}</div>
                        )}
                        {row.execute_before && <div>签名执行截止：{formatDate(row.execute_before)}</div>}
                        {row.result_deadline_at && (
                          <div>结果等待截止：{formatDate(row.result_deadline_at)}</div>
                        )}
                      </>
                    ),
                  },
                ]}
              />
            </Card>
          ))
        ) : (
          <p>{emptyText}</p>
        )}
      </div>
    )
  return (
    <Table<DispatchIntake>
      rowKey="id"
      columns={columns}
      loading={loading}
      dataSource={records}
      pagination={false}
      scroll={{ x: 1000 }}
      locale={{ emptyText: loading ? '正在读取下发记录…' : emptyText }}
    />
  )
}

export function MobileDispatchRecords() {
  return (
    <DispatchReadBoundary>
      <AutomaticRecords />
    </DispatchReadBoundary>
  )
}

function AutomaticRecords() {
  const location = useRecordLocation('intakes')
  const error = recordQueryError(location.query)
  const query = useDispatchRead(
    'intakes',
    location.query,
    () => dispatchRecords.list(location.query),
    !error,
    !location.selected,
  )
  const trigger = useRef<HTMLElement | null>(null)
  const screens = Grid.useBreakpoint()
  return (
    <Card
      title={<Space size={4}>自动任务下发记录<Popover trigger="click" content={<div style={{ maxWidth: 320 }}>按目标责任项查看自动分发；任务尚未创建也保留记录。查询不会补发消息。</div>}><Button type="text" aria-label="自动任务下发记录说明" icon={<InfoCircleOutlined />} /></Popover></Space>}
      extra={
        <Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" disabled={!!error} onClick={() => void query.refetch()} />
      }
    >
      <Space orientation="vertical" className="dispatch-stack">
        <RecordFilters
          resource="intakes"
          query={location.query}
          filter={location.filter}
          clear={location.clear}
        />
        {error && <Alert type="error" title={error} />}
        <RecordError error={query.error} cached={!!query.data} retry={() => void query.refetch()} />
        {!error && (!query.error || query.data) && (
          <IntakeList
            records={query.data?.items ?? []}
            loading={query.isPending}
            open={(id, button) => {
              trigger.current = button
              location.select(id)
            }}
          />
        )}
        <RecordPager
          subject="自动任务下发记录"
          count={query.data?.items.length}
          page={location.page}
          busy={query.isFetching}
          more={!error && !!query.data?.has_more && !!query.data?.next_cursor}
          next={() => location.next(query.data?.next_cursor ?? null)}
          previous={location.hasPrevious ? location.previous : undefined}
          first={location.query.cursor && !location.hasPrevious ? location.previous : undefined}
        />
        <small>同群不同手机责任项不合并；历史未知风险不阻止授权候选继续调度。</small>
      </Space>
      <Drawer
        className="dispatch-detail"
        title="目标下发详情"
        open={!!location.selected}
        onClose={() => location.select()}
        size={screens.md === false ? '100%' : 880}
        styles={{ wrapper: { maxWidth: '100vw' } }}
        destroyOnHidden
        footer={<DrawerFooter><Button onClick={() => location.select()}>关闭</Button></DrawerFooter>}
        afterOpenChange={(open) => {
          if (!open) trigger.current?.focus()
        }}
      >
        {location.selected &&
          query.data &&
          !query.data.items.some((record) => record.id === location.selected) && (
            <Alert
              type="info"
              title="当前记录不在本页列表中，仍按原 ID 查看详情；可能已不符合当前筛选"
            />
          )}
        {location.selected && (
          <DispatchRecordDetail
            key={location.selected}
            id={location.selected}
            tab={recordTab(location.params.get('tab'))}
            onTab={location.tab}
          />
        )}
      </Drawer>
    </Card>
  )
}

export function TaskDispatchDiagnostics({ taskId }: { taskId: string }) {
  return (
    <DispatchReadBoundary>
      <ManualDiagnostics taskId={taskId} />
    </DispatchReadBoundary>
  )
}

function ManualDiagnostics({ taskId }: { taskId: string }) {
  const location = useRecordLocation('intakes')
  const params: DispatchQuery = {
    source_kind: 'manual',
    task_id: taskId,
    cursor: location.query.cursor,
  }
  const error = recordQueryError(params)
  const query = useDispatchRead(
    'manual-intakes',
    params,
    () => dispatchRecords.list(params),
    !error,
  )
  const selected = location.selected
  return (
    <Space orientation="vertical" className="dispatch-stack">
      {error && <Alert type="error" title={error} />}
      <RecordError error={query.error} cached={!!query.data} retry={() => void query.refetch()} />
      {query.data && <small>任务内下发诊断 · 观察时间：{formatDate(query.data.observed_at)}</small>}
      {!error && (!query.error || query.data) && (
        <IntakeList
          records={query.data?.items ?? []}
          loading={query.isPending}
          open={location.select}
          emptyText="当前任务暂无下发责任记录"
        />
      )}
      <RecordPager
        subject="任务下发记录"
        busy={query.isFetching}
        more={!error && !!query.data?.has_more && !!query.data?.next_cursor}
        count={query.data?.items.length}
        page={location.page}
        next={() => location.next(query.data?.next_cursor ?? null)}
        previous={location.hasPrevious ? location.previous : undefined}
        first={location.query.cursor && !location.hasPrevious ? location.previous : undefined}
      />
      {selected && (
        <DispatchRecordDetail
          key={selected}
          id={selected}
          expectedTaskId={taskId}
          allowManual
          tab={recordTab(location.params.get('tab'))}
          onTab={location.tab}
        />
      )}
    </Space>
  )
}
