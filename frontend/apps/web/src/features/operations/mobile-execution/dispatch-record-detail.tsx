import { Alert, Button, Card, Descriptions, Space, Tabs, Tag } from 'antd'
import { dispatchReasonLabel } from './task-model'
import {
  dispatchRecords,
  type DeliveryExchange,
  type DispatchCheck,
  type DispatchEvent,
  type DispatchIntake,
  type DispatchOperation,
} from './api'
import {
  Evidence,
  receptionLabels,
  RecordError,
  RecordPage,
  responseLabels,
  resultLabels,
  stageLabels,
  useDispatchRead,
} from './dispatch-record-components'
import {
  exchangeRecordHref,
  recordTimeZone,
  taskRecordHref,
  validRecordId,
  type DetailTab,
} from './dispatch-record-query'
import { formatDate } from '../../../shared/format-date'
import { TableIdentifier } from '../../../shared/table-text'
import { useLocation } from 'react-router-dom'

function Checks({ id, exchange = false }: { id: string; exchange?: boolean }) {
  return (
    <RecordPage<DispatchCheck>
      resource={`checks-${id}`}
      load={(query) =>
        exchange ? dispatchRecords.exchangeChecks(id, query) : dispatchRecords.checks(id, query)
      }
      columns={[
        { title: '检查时间', dataIndex: 'created_at', render: (value) => formatDate(value) },
        {
          title: '候选手机',
          dataIndex: 'device_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        { title: '检查项', dataIndex: 'check_kind' },
        { title: '决定', dataIndex: 'decision', render: (value) => resultLabels[value] ?? value },
        {
          title: '具体原因',
          render: (_, row) => (
            <>
              <div>{dispatchReasonLabel(row.reason_code, row.reason_label)}</div>
              <small>{row.reason_code}</small>
            </>
          ),
        },
        {
          title: '当时证据（未列出不代表已检查）',
          dataIndex: 'evidence',
          render: (value) => <Evidence value={value} />,
        },
      ]}
    />
  )
}

export function ExchangeFacts({ exchange }: { exchange: DeliveryExchange }) {
  const facts = [
    ['执行包', exchange.execution_id],
    ['原尝试', exchange.attempt_id],
    ['手机', exchange.device_id],
    ['传输协议', exchange.transport],
    ['连接 ID', exchange.connection_id],
    ['连接代次', exchange.connection_epoch],
    ['服务端响应观测', responseLabels[exchange.response_state] ?? exchange.response_state],
    ['接收与结果', receptionLabels[exchange.reception_state] ?? exchange.reception_state],
    ['推送时间', formatDate(exchange.created_at)],
    ['落盘接收确认', formatDate(exchange.accepted_at, '未观察到独立接收回执')],
    ['接收截止', formatDate(exchange.receipt_deadline_at, '未提供')],
    ['签名执行截止', formatDate(exchange.execute_before, '未提供')],
    ['结果等待截止', formatDate(exchange.result_deadline_at, '未提供')],
    ['结果收报', formatDate(exchange.result_received_at, '未观察到')],
    ['原改派原因', exchange.superseded_reason ?? '无'],
  ]
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <Alert type="info" title="服务端写出完成不代表手机收到；最终结果与独立接收回执分别展示" />
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={facts.map(([label, value]) => ({
          key: String(label),
          label,
          children: value ?? '未提供',
        }))}
      />
      <p>
        重放关系：
        {exchange.replay_of ? (
          <a href={`${exchangeRecordHref()}&exchange=${encodeURIComponent(exchange.replay_of)}`}>
            查看原传输记录 {exchange.replay_of}
          </a>
        ) : (
          '首次记录'
        )}
      </p>
      <Checks id={exchange.id} exchange />
    </Space>
  )
}

function Operations({ id }: { id: string }) {
  return (
    <RecordPage<DispatchOperation>
      resource={`operations-${id}`}
      filters
      load={(query) => dispatchRecords.operations(id, query)}
      columns={[
        { title: '开始时间', dataIndex: 'started_at', render: (value) => formatDate(value) },
        { title: '类型', dataIndex: 'kind' },
        { title: '轮次', dataIndex: 'round_no' },
        { title: '结果', dataIndex: 'result', render: (value) => resultLabels[value] ?? value },
        {
          title: '具体原因',
          render: (_, row) => (
            <>
              {dispatchReasonLabel(row.reason_code, row.reason_label)}
              <div>
                <small>{row.reason_code}</small>
              </div>
            </>
          ),
        },
        { title: '重试时间', dataIndex: 'retry_at', render: (value) => formatDate(value) },
      ]}
      expandable={{
        columnTitle: '逐候选检查',
        expandedRowRender: (row) => <Checks key={row.id} id={row.id} />,
      }}
    />
  )
}

function IntakeExchanges({ id }: { id: string }) {
  return (
    <RecordPage<DeliveryExchange>
      resource={`intake-exchanges-${id}`}
      base={{ intake_id: id }}
      load={dispatchRecords.exchanges}
      columns={[
        { title: '平台推送时间', dataIndex: 'created_at', render: (value) => formatDate(value) },
        {
          title: '手机',
          dataIndex: 'device_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        {
          title: '原尝试',
          dataIndex: 'attempt_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        {
          title: '执行包',
          dataIndex: 'execution_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        {
          title: '接收与结果',
          dataIndex: 'reception_state',
          render: (value) => receptionLabels[value] ?? value,
        },
        {
          title: '落盘接收确认',
          dataIndex: 'accepted_at',
          render: (value) => formatDate(value, '未观察到独立接收回执'),
        },
        {
          title: '结果收报',
          dataIndex: 'result_received_at',
          render: (value) => formatDate(value, '未观察到'),
        },
        { title: '原改派原因', dataIndex: 'superseded_reason' },
      ]}
      expandable={{
        columnTitle: '交付事实与检查',
        expandedRowRender: (row) => <ExchangeFacts key={row.id} exchange={row} />,
      }}
    />
  )
}

function Events({ id }: { id: string }) {
  return (
    <RecordPage<DispatchEvent>
      resource={`events-${id}`}
      filters
      load={(query) => dispatchRecords.events(id, query)}
      columns={[
        { title: '发生时间', dataIndex: 'created_at', render: (value) => formatDate(value) },
        { title: '事件', dataIndex: 'kind' },
        { title: '结果', dataIndex: 'result', render: (value) => resultLabels[value] ?? value },
        {
          title: '原因',
          render: (_, row) => (
            <>
              {dispatchReasonLabel(row.reason, row.reason_label)}
              <div>
                <small>{row.reason}</small>
              </div>
            </>
          ),
        },
        {
          title: '原尝试',
          dataIndex: 'attempt_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        {
          title: '执行包',
          dataIndex: 'execution_id',
          render: (value) => <TableIdentifier value={value} />,
        },
        { title: '事实证据', dataIndex: 'evidence', render: (value) => <Evidence value={value} /> },
      ]}
    />
  )
}

function Overview({ record }: { record: DispatchIntake }) {
  const facts = [
    ['责任记录', record.id],
    ['任务', record.task_id ?? '尚未创建'],
    ['消息', record.message_id],
    ['来源回执', record.receipt_id],
    ['配置', record.configuration_id],
    ['当前手机', record.device_name ?? record.device_id ?? '尚未选定'],
    [
      '当前结果',
      (
        { pending: '处理中', sent: '成功', failed: '失败', unknown: '不确定' } as Record<
          string,
          string
        >
      )[record.outcome] ?? record.outcome,
    ],
    ['尝试次数', record.attempt_no == null ? '尚未创建' : String(record.attempt_no)],
    ['当前尝试', record.attempt_id],
    ['当前执行包', record.execution_id],
    ['进入领域', formatDate(record.created_at)],
    ['执行包生成', formatDate(record.generated_at, '未观察到')],
    ['落盘接收确认', formatDate(record.received_at, '未观察到独立接收回执')],
    ['最近真实进展', formatDate(record.last_progress_at)],
    ['最近检查', formatDate(record.last_checked_at, '尚未检查')],
    ['观察时间', formatDate(record.observed_at, '未提供')],
    [
      '当前轮次',
      record.max_rounds
        ? `${Math.min((record.completed_rounds ?? 0) + 1, record.max_rounds)}/${record.max_rounds}`
        : '尚未调度',
    ],
    ['轮次截止', formatDate(record.round_deadline_at)],
    ['签名执行截止', formatDate(record.execute_before)],
    ['下次重评', formatDate(record.next_evaluation_at)],
    ['结果等待截止', formatDate(record.result_deadline_at)],
  ]
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <Card size="small" title="冻结业务意图">
        <p>目标群：{record.target_name}</p>
        <details>
          <summary>查看冻结正文</summary>
          <pre className="message-preview">{record.content ?? record.content_summary}</pre>
        </details>
      </Card>
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={facts.map(([label, value]) => ({
          key: String(label),
          label,
          children: value ?? '未提供',
        }))}
      />
      <small>时间显示于 {recordTimeZone()}；以上是摘要事实，不是完整事件流。</small>
    </Space>
  )
}

export function DispatchRecordDetail({
  id,
  tab,
  onTab,
  allowManual = false,
  expectedTaskId,
}: {
  id: string
  tab: DetailTab
  onTab: (tab: string) => void
  allowManual?: boolean
  expectedTaskId?: string
}) {
  const location = useLocation()
  const valid = validRecordId(id)
  const query = useDispatchRead('detail', { id }, () => dispatchRecords.detail(id), valid)
  const record = query.data
  if (!valid) return <Alert type="error" title="接入记录 ID 必须是有效的 UUID" />
  if (record && expectedTaskId && record.task_id !== expectedTaskId)
    return <Alert type="error" title="此责任记录不属于当前任务" />
  if (record?.source_kind === 'manual' && !allowManual)
    return (
      <Alert
        type="info"
        title="此记录属于手动任务，请在任务详情查看下发诊断"
        action={
          record.task_id ? (
            <Button href={taskRecordHref(record.task_id, record.id)}>查看手动任务诊断</Button>
          ) : undefined
        }
      />
    )
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <RecordError error={query.error} cached={!!record} retry={() => void query.refetch()} />
      {query.isPending && <p role="status">正在读取下发记录…</p>}
      {record && (
        <>
          <h3>{record.target_name} · 下发详情</h3>
          <TableIdentifier value={record.id} />
          <Alert
            type={
              record.outcome === 'failed'
                ? 'error'
                : record.stage === 'round_wait'
                  ? 'warning'
                  : 'info'
            }
            title={stageLabels[record.stage] ?? record.stage}
            description={
              <>
                <div>
                  {dispatchReasonLabel(record.reason_code, record.reason_label)}（{record.reason_code}）
                </div>
                <div>
                  下一步：{record.next_action}（
                  {record.owner === 'admin'
                    ? '系统管理员'
                    : record.owner === 'device'
                      ? '手机'
                      : '系统'}
                  ）
                </div>
                {!!record.candidate_reasons?.length && (
                  <details>
                    <summary>查看候选原因摘要</summary>
                    {record.candidate_reasons.map((candidate, index) => (
                      <div key={index}>
                        {candidate.device_name ?? candidate.device_id ?? '候选手机'}：
                        {dispatchReasonLabel(candidate.reason_code, candidate.reason_label)}（{candidate.reason_code}）
                      </div>
                    ))}
                  </details>
                )}
              </>
            }
          />
          <small>
            当前事实观察时间：{formatDate(record.observed_at, '未提供')} · {recordTimeZone()}
          </small>
          {record.historical_risk && (
            <Alert
              type="warning"
              title="原尝试存在未知风险，当前候选继续按授权调度；跨手机可能重复"
            />
          )}
          <Space wrap>
            {record.receipt_id && (
              <Button
                href={`/admin?view=source-automation-tasks&receipt=${encodeURIComponent(record.receipt_id)}`}
              >
                来源消息
              </Button>
            )}
            {record.task_id && (
              <Button
                href={`/admin?view=mobile-task-detail&task=${encodeURIComponent(record.task_id)}&return_to=${encodeURIComponent(`${location.pathname}${location.search}`)}`}
              >
                手机任务
              </Button>
            )}
            <Button href={exchangeRecordHref({ intake_id: record.id })}>手机执行包记录</Button>
            <Tag>只读查询，不补发</Tag>
          </Space>
          <Tabs
            activeKey={tab}
            onChange={onTab}
            destroyOnHidden
            items={[
              {
                key: 'overview',
                label: '概览',
                children: tab === 'overview' ? <Overview record={record} /> : null,
              },
              {
                key: 'operations',
                label: '处理与候选',
                children: tab === 'operations' ? <Operations key={id} id={id} /> : null,
              },
              {
                key: 'exchanges',
                label: '执行包与接收',
                children: tab === 'exchanges' ? <IntakeExchanges key={id} id={id} /> : null,
              },
              {
                key: 'events',
                label: '事件证据',
                children: tab === 'events' ? <Events key={id} id={id} /> : null,
              },
            ]}
          />
        </>
      )}
    </Space>
  )
}

export function DeliveryExchangeDetail({ id }: { id: string }) {
  const valid = validRecordId(id)
  const query = useDispatchRead('exchange', { id }, () => dispatchRecords.exchange(id), valid)
  if (!valid) return <Alert type="error" title="传输记录 ID 必须是有效的 UUID" />
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <RecordError error={query.error} cached={!!query.data} retry={() => void query.refetch()} />
      {query.isPending && <p role="status">正在读取执行包记录…</p>}
      {query.data && (
        <>
          <p>{dispatchReasonLabel(query.data.reason_code, query.data.reason_label)}</p>
          {query.data.intake_id ? (
            <IntakeLink id={query.data.intake_id} />
          ) : (
            <p>未关联目标，保留独立传输事实。</p>
          )}
          <ExchangeFacts exchange={query.data} />
        </>
      )}
    </Space>
  )
}

function IntakeLink({ id }: { id: string }) {
  const query = useDispatchRead(
    'linked-intake',
    { id },
    () => dispatchRecords.detail(id),
    true,
    false,
  )
  return (
    <>
      <RecordError error={query.error} retry={() => void query.refetch()} />
      {query.data && (
        <Button
          href={
            query.data.source_kind === 'manual' && query.data.task_id
              ? taskRecordHref(query.data.task_id, id)
              : `/admin?view=mobile-dispatch-records&intake=${encodeURIComponent(id)}`
          }
        >
          目标下发记录
        </Button>
      )}
    </>
  )
}
