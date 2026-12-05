import { useEffect, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { dispatchUrlKeys, recordQuery, type RecordResource } from './dispatch-record-query'

interface RecordHistory {
  cursors?: string[]
  scope?: string
  scroll?: number
}

export function useRecordLocation(resource: RecordResource) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const query = recordQuery(params, resource)
  const selectedKey = resource === 'intakes' ? 'intake' : 'exchange'
  const selected = params.get(selectedKey) || undefined
  const history = (location.state?.dispatchRecords ?? {}) as RecordHistory
  const scope = params.toString()
  const cursors = history.scope === scope && Array.isArray(history.cursors) ? history.cursors : []
  const scroll = useRef(0)
  const restore = useRef(location.key)
  useEffect(() => {
    const remember = () => {
      scroll.current = window.scrollY
    }
    window.addEventListener('scroll', remember, { passive: true })
    if (restore.current !== location.key && history.scroll !== undefined && history.scroll > 0)
      window.scrollTo(0, history.scroll)
    restore.current = location.key
    return () => window.removeEventListener('scroll', remember)
  }, [location.key, history.scroll])

  function update(next: URLSearchParams, nextCursors = cursors, replace = false) {
    setParams(next, {
      replace,
      preventScrollReset: true,
      state: {
        ...location.state,
        dispatchRecords: { cursors: nextCursors, scope: next.toString(), scroll: scroll.current },
      },
    })
  }
  function filter(name: string, value?: string) {
    const next = new URLSearchParams(params)
    if (value?.trim()) next.set(name, value.trim())
    else next.delete(name)
    next.delete('cursor')
    next.delete('dispatch_cursors')
    update(next, [])
  }
  function clear() {
    const next = new URLSearchParams(params)
    for (const key of dispatchUrlKeys) if (![selectedKey, 'tab'].includes(key)) next.delete(key)
    update(next, [])
  }
  function select(id?: string) {
    const next = new URLSearchParams(params)
    if (id) next.set(selectedKey, id)
    else {
      next.delete(selectedKey)
      next.delete('tab')
    }
    update(next)
  }
  function tab(value: string) {
    const next = new URLSearchParams(params)
    next.set('tab', value)
    update(next)
  }
  function next(cursor: string | null) {
    if (!cursor) return
    const next = new URLSearchParams(params)
    next.set('cursor', cursor)
    update(next, [...cursors, query.cursor ?? ''])
  }
  function previous() {
    const stack = [...cursors]
    const cursor = stack.pop()
    const next = new URLSearchParams(params)
    if (cursor) next.set('cursor', cursor)
    else next.delete('cursor')
    update(next, stack)
  }
  return {
    params,
    query,
    selected,
    filter,
    clear,
    select,
    tab,
    next,
    previous,
    hasPrevious: cursors.length > 0,
    page: query.cursor && cursors.length === 0 ? undefined : cursors.length + 1,
  }
}
