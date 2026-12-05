import type { DispatchQuery } from './api'

export type RecordResource = 'intakes' | 'exchanges'
export const intakeFields = [
  'target',
  'stage',
  'outcome',
  'from',
  'until',
  'intake_id',
  'message_id',
  'receipt_id',
  'task_id',
  'device_id',
  'configuration_id',
  'reason',
  'reason_scope',
] as const
export const exchangeFields = [
  'device_id',
  'intake_id',
  'execution_id',
  'result',
  'reason',
  'from',
  'until',
] as const
export const dispatchUrlKeys = [
  ...new Set([
    ...intakeFields,
    ...exchangeFields,
    'cursor',
    'intake',
    'exchange',
    'tab',
    'source_kind',
    'dispatch_cursors',
  ]),
]
export const detailTabs = ['overview', 'operations', 'exchanges', 'events'] as const
export type DetailTab = (typeof detailTabs)[number]

export function normalizeRecordQuery(query: DispatchQuery): DispatchQuery {
  return Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => value !== undefined && value !== '')
      .sort(([first], [second]) => first.localeCompare(second)),
  )
}

export function recordQuery(params: URLSearchParams, resource: RecordResource): DispatchQuery {
  const fields = resource === 'intakes' ? intakeFields : exchangeFields
  const query = Object.fromEntries(
    [...fields, 'cursor'].map((field) => [field, params.get(field)?.trim() || undefined]),
  )
  return normalizeRecordQuery({
    ...query,
    ...(resource === 'intakes' ? { source_kind: 'source_route' } : {}),
  })
}

export function recordTab(value: string | null): DetailTab {
  return detailTabs.includes(value as DetailTab) ? (value as DetailTab) : 'overview'
}

export function validRecordId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export function recordQueryError(query: DispatchQuery): string | undefined {
  for (const field of [
    'intake_id',
    'message_id',
    'receipt_id',
    'task_id',
    'device_id',
    'configuration_id',
    'execution_id',
    'cursor',
  ] as const) {
    if (query[field] && !validRecordId(query[field]))
      return `${recordFilterLabels[field]}必须是有效的 UUID`
  }
  for (const field of ['from', 'until'] as const) {
    if (query[field] && !Number.isFinite(Date.parse(query[field])))
      return `${recordFilterLabels[field]}无效`
  }
  if (query.from && query.until && Date.parse(query.from) > Date.parse(query.until))
    return '开始时间不能晚于结束时间'
  if (query.reason_scope && !['current', 'history'].includes(query.reason_scope))
    return '原因范围必须是当前原因或历史曾发生的原因'
  return undefined
}

export const recordFilterLabels: Record<string, string> = {
  target: '目标群',
  stage: '当前阶段',
  outcome: '最终结果',
  from: '开始时间',
  until: '结束时间',
  intake_id: '接入记录 ID',
  message_id: '消息 ID',
  receipt_id: '来源接收回执 ID',
  task_id: '任务 ID',
  device_id: '手机 ID',
  configuration_id: '配置 ID',
  execution_id: '执行包 ID',
  reason: '原因码',
  reason_scope: '原因范围',
  result: '处理结果',
  cursor: '分页游标',
}

export function localRecordTime(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    : ''
}

export function recordTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function taskRecordHref(taskId: string, intake?: string): string {
  const params = new URLSearchParams({
    view: 'mobile-task-detail',
    task: taskId,
    diagnostic: 'open',
  })
  if (intake) params.set('intake', intake)
  return `/admin?${params}`
}

export function exchangeRecordHref(
  query: Pick<DispatchQuery, 'intake_id' | 'device_id' | 'execution_id'> = {},
): string {
  const params = new URLSearchParams({ view: 'mobile-delivery-exchanges' })
  for (const [key, value] of Object.entries(normalizeRecordQuery(query)))
    params.set(key, String(value))
  return `/admin?${params}`
}
