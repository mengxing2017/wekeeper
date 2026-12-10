import { expect, it } from 'vitest'
import {
  exchangeRecordHref,
  normalizeRecordQuery,
  recordQuery,
  recordQueryError,
  recordTab,
  taskRecordHref,
} from './dispatch-record-query'

const identity = '10000000-0000-0000-0000-000000000001'
it('uses explicit automatic scope and endpoint-specific parameter whitelists', () => {
  const params = new URLSearchParams({
    source_kind: 'manual',
    receipt_id: identity,
    device_id: identity,
    stage: 'sent',
    result: 'granted',
    from: '2026-12-05T00:00:00Z',
    intake: identity,
    tab: 'events',
  })
  expect(recordQuery(params, 'intakes')).toEqual({
    source_kind: 'source_route',
    receipt_id: identity,
    device_id: identity,
    stage: 'sent',
    from: '2026-12-05T00:00:00Z',
  })
  expect(recordQuery(params, 'exchanges')).toEqual({
    device_id: identity,
    result: 'granted',
    from: '2026-12-05T00:00:00Z',
  })
})
it('normalizes empty values and rejects invalid identifiers and dates', () => {
  expect(normalizeRecordQuery({ reason: '', cursor: undefined, target: '群' })).toEqual({
    target: '群',
  })
  expect(recordQueryError({ receipt_id: identity })).toBeUndefined()
  expect(recordQueryError({ receipt_id: 'invalid' })).toContain('UUID')
  expect(recordQueryError({ from: 'bad' })).toContain('开始时间无效')
  expect(recordQueryError({ from: '2026-12-06', until: '2026-12-05' })).toBe(
    '开始时间不能晚于结束时间',
  )
})
it.each(['device_capacity_wait', 'fairness_queue_wait', 'device_busy'])(
  'accepts resource reason %s without introducing a reason whitelist',
  (reason) => {
    const params = new URLSearchParams({ reason })
    expect(recordQuery(params, 'intakes')).toEqual({ source_kind: 'source_route', reason })
    expect(recordQuery(params, 'exchanges')).toEqual({ reason })
    expect(recordQueryError({ reason })).toBeUndefined()
  },
)
it('builds narrowly scoped cross-page links and falls back to the overview for unknown tabs', () => {
  const link = new URL(exchangeRecordHref({ intake_id: identity }), 'http://localhost')
  expect([...link.searchParams.keys()]).toEqual(['view', 'intake_id'])
  expect(recordTab('events')).toBe('events')
  expect(recordTab('unknown')).toBe('overview')
  expect(taskRecordHref(identity, identity)).toContain('diagnostic=open')
})
