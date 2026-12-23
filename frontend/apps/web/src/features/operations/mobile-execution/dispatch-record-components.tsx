import { PaginationActions } from '../../../shared/pagination-controls'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Space, Switch, Table } from 'antd'
import type { TableProps } from 'antd'
import type { DispatchPage, DispatchQuery } from './api'
import { normalizeRecordQuery } from './dispatch-record-query'
import { formatDate } from '../../../shared/format-date'
import './dispatch-records.css'

export const stageLabels: Record<string, string> = {
  registered: '已进入领域，尚未开始创建',
  processing: '任务创建中',
  retrying: '创建异常，等待重试',
  rejected: '任务创建失败',
  round_wait: '候选耗尽，等待轮次重评',
  waiting_resources: '等待资源，平台将自动重评',
  awaiting_dispatch: '等待平台选择并直接交付',
  awaiting_receipt: '包已生成，尚无落盘接收确认',
  executing: '手机已接收，等待最终结果',
  sent: '已发送',
  failed: '已结束：失败',
  unknown: '结果待核对',
  completed: '已发送',
  stopped: '已停止',
  confirmation_expired: '授权已到期',
  dispatch_failed: '下发失败，已停止自动下发',
  needs_review: '结果待核对',
}
export const resultLabels: Record<string, string> = {
  started: '处理未完成',
  created: '任务创建成功',
  retrying: '等待重试',
  rejected: '已拒绝',
  failed: '失败',
  passed: '检查通过',
  skipped: '已跳过',
  excluded: '不再选择该候选',
  assigned: '已分配',
  executing: '等待结果',
  waiting_resources: '等待资源',
  granted: '包已生成',
  idle: '未交付任务',
  waiting: '等待',
  interrupted: '处理中断',
  superseded: '分配已被替代',
}
export const responseLabels: Record<string, string> = {
  not_started: '尚未开始响应观测',
  response_started: '响应流处理中',
  server_write_completed: '服务端写出完成，未证明手机接收',
  server_write_interrupted: '服务端响应流中断',
  response_observation_unknown: '响应观测不完整',
}
export const receptionLabels: Record<string, string> = {
  awaiting_receipt: '等待接收确认',
  awaiting_result: '等待执行结果',
  receipt_timeout: '接收确认超时，是否收到未知',
  result_timeout: '执行结果超时',
  result_recorded: '已回报结果',
  delivery_failed: '交付失败',
}

const ReadContext = createContext<{ polling: boolean; deny: (error: Error) => void }>({
  polling: true,
  deny: () => undefined,
})

export function DispatchReadBoundary({ children }: { children: ReactNode }) {
  const [polling, setPolling] = useState(true)
  const [denied, setDenied] = useState<Error>()
  const cache = useQueryClient()
  function deny(error: Error) {
    setDenied(error)
    void cache
      .cancelQueries({ queryKey: ['mobile-dispatch'] })
      .then(() => cache.removeQueries({ queryKey: ['mobile-dispatch'] }))
  }
  if (denied)
    return (
      <Alert
        type="error"
        title="无法继续查询，身份或系统管理员权限已失效"
        description={denied.message}
      />
    )
  return (
    <ReadContext.Provider value={{ polling, deny }}>
      <Space className="dispatch-refresh" wrap>
        <Switch aria-label="自动刷新记录" checked={polling} onChange={setPolling} />
        <span>每 5 秒刷新 · 隐藏页面暂停 · 不影响平台调度</span>
      </Space>
      {children}
    </ReadContext.Provider>
  )
}

export function useDispatchRead<T>(
  resource: string,
  params: object,
  load: () => Promise<T>,
  enabled = true,
  polling = true,
) {
  const settings = useContext(ReadContext)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  const query = useQuery({
    queryKey: ['mobile-dispatch', resource, params],
    queryFn: load,
    enabled,
    refetchInterval: enabled && polling && visible && settings.polling ? 5000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: enabled && polling && settings.polling,
    refetchOnReconnect: enabled && polling && settings.polling,
    retry: false,
  })
  const error = query.error
  useEffect(() => {
    if (error && 'status' in error && (error.status === 401 || error.status === 403))
      settings.deny(error)
  }, [error, settings])
  return query
}

export function RecordError({
  error,
  cached,
  retry,
}: {
  error: unknown
  cached?: boolean
  retry: () => void
}) {
  return error ? (
    <Alert
      type="error"
      title={cached ? '同步失败，显示上次读取结果' : '记录读取失败，不能据此判断没有下发记录'}
      description={error instanceof Error ? error.message : String(error)}
      action={<Button onClick={retry}>重试读取</Button>}
    />
  ) : null
}

export function Evidence({ value }: { value: Record<string, unknown> }) {
  return (
    <details className="dispatch-evidence">
      <summary>查看原始证据</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  )
}

export function RecordPager({
  more,
  next,
  previous,
  first,
  count,
  page,
  busy = false,
  subject = '记录',
}: {
  more: boolean
  next: () => void
  previous?: () => void
  first?: () => void
  count?: number
  page?: number
  busy?: boolean
  subject?: string
}) {
  return (
    <>
      {first && <div className="pagination-recovery">分页历史不可用，<Button type="link" onClick={first}>重新查询</Button></div>}
      <PaginationActions subject={subject} busy={busy} description={<>{page ? `第 ${page} 页（游标） · ` : ''}本页 {count ?? 0} 条，不代表全量记录数</>} canPrevious={!!previous} canNext={more} onPrevious={() => previous?.()} onNext={next} />
    </>
  )
}

export function RecordPage<T extends { id: string | number }>({
  resource,
  base = {},
  load,
  columns,
  expandable,
  filters = false,
}: {
  resource: string
  base?: DispatchQuery
  load: (query: DispatchQuery) => Promise<DispatchPage<T>>
  columns: TableProps<T>['columns']
  expandable?: TableProps<T>['expandable']
  filters?: boolean
}) {
  const [cursors, setCursors] = useState<string[]>([])
  const [filter, setFilter] = useState<DispatchQuery>({})
  const params = normalizeRecordQuery({ ...base, ...filter, cursor: cursors.at(-1) })
  const query = useDispatchRead(resource, params, () => load(params))
  function change(name: keyof DispatchQuery, value: string) {
    setFilter((old) => ({ ...old, [name]: value || undefined }))
    setCursors([])
  }
  return (
    <Space orientation="vertical" className="dispatch-stack">
      <Space wrap>
        <Input.Search
          aria-label={`${resource}原因筛选`}
          placeholder="原因码"
          onSearch={(value) => change('reason', value)}
        />
        <Input.Search
          aria-label={`${resource}处理结果筛选`}
          placeholder="处理结果码"
          onSearch={(value) => change('result', value)}
        />
        {filters && (
          <>
            <Input.Search
              aria-label={`${resource}事件类型筛选`}
              placeholder="处理/事件类型"
              onSearch={(value) => change('kind', value)}
            />
            <Input.Search
              aria-label={`${resource}轮次筛选`}
              placeholder="轮次（正整数）"
              onSearch={(value) => {
                if (!value || /^[1-9]\d*$/.test(value)) {
                  setFilter((old) => ({ ...old, round_no: value ? Number(value) : undefined }))
                  setCursors([])
                }
              }}
            />
          </>
        )}
      </Space>
      <RecordError error={query.error} cached={!!query.data} retry={() => void query.refetch()} />
      {query.data && <small>观察时间：{formatDate(query.data.observed_at)}</small>}
      {(!query.error || query.data) && (
        <Table<T>
          rowKey="id"
          loading={query.isPending}
          dataSource={query.data?.items ?? []}
          columns={columns}
          pagination={false}
          expandable={
            expandable
              ? {
                  ...expandable,
                  expandedRowRender: (record, index, indent, expanded) =>
                    expanded
                      ? expandable.expandedRowRender?.(record, index, indent, expanded)
                      : null,
                }
              : undefined
          }
          scroll={{ x: 780 }}
          locale={{ emptyText: query.isPending ? '正在读取记录…' : '当前范围下暂无记录' }}
        />
      )}
      <RecordPager
        subject={resource.startsWith('checks-') ? '候选检查' : resource.startsWith('operations-') ? '处理操作' : resource.startsWith('events-') ? '事件' : '执行包'}
        count={query.data?.items.length}
        busy={query.isFetching}
        more={!!query.data?.has_more && !!query.data?.next_cursor && !query.error}
        next={() => {
          if (query.data?.next_cursor) setCursors((old) => [...old, query.data!.next_cursor!])
        }}
        previous={cursors.length ? () => setCursors((old) => old.slice(0, -1)) : undefined}
      />
    </Space>
  )
}
