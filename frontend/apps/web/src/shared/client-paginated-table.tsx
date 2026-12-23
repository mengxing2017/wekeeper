import { useEffect, useState } from 'react'
import { Table, type TableProps } from 'antd'
import { PaginationActions } from './pagination-controls'

type ClientPagination = { pageSize?: number; current?: number; onChange?: (page: number) => void; hideOnSinglePage?: boolean }
type Props<T extends object> = Omit<TableProps<T>, 'pagination'> & { pagination?: ClientPagination; subject?: string }

export function ClientPaginatedTable<T extends object>({ dataSource, pagination, subject = '记录', ...props }: Props<T>) {
  const [localPage, setLocalPage] = useState(1)
  const pageSize = pagination?.pageSize ?? 10
  const total = dataSource?.length ?? 0
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const requestedPage = pagination?.current ?? localPage
  const page = Math.min(requestedPage, lastPage)
  const busy = typeof props.loading === 'object' ? props.loading.spinning !== false : !!props.loading
  const onChange = pagination?.onChange
  useEffect(() => {
    if (busy || dataSource === undefined || requestedPage <= lastPage) return
    if (pagination?.current === undefined) setLocalPage(lastPage)
    else onChange?.(lastPage)
  }, [busy, dataSource, requestedPage, lastPage, pagination?.current, onChange])
  const change = (next: number) => { setLocalPage(next); pagination?.onChange?.(next) }
  return <>
    <Table<T> {...props} dataSource={dataSource?.slice((page - 1) * pageSize, page * pageSize)} pagination={false}/>
    {(!pagination?.hideOnSinglePage || total > pageSize) && <PaginationActions subject={subject} busy={busy} canPrevious={page > 1} canNext={page * pageSize < total} onPrevious={() => change(page - 1)} onNext={() => change(page + 1)}/>}
  </>
}
