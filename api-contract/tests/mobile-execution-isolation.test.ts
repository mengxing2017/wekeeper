import {client} from './transport'
import { afterEach, expect, test, vi } from 'vitest'
import {createMobileExecutionClient} from '../src/modules/mobile-execution'

const mobileExecutionApi=createMobileExecutionClient(client)
const setCsrf=client.setCsrf

afterEach(() => { vi.unstubAllGlobals(); setCsrf('') })
test('binding filters encode exact target identity independently of search and device', async () => {
  const attributes = { target_id: 'target-one', device_id: 'phone-one', client_kind: 'wechat', enabled: true, revision: 4, used_calls: 12, max_calls: null, valid_until: null }
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ data: [{ type: 'mobile-target-bindings', id: 'binding', attributes }], meta: { page: { number: 2, size: 30, has_more: true } } }, { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  const result = await mobileExecutionApi.platformBindings(2, '同名 & 群', 'phone/one', 'target/one')
  const query = new URL(String(fetcher.mock.calls[0][0]), 'https://example.test').searchParams
  expect(query.get('target_id')).toBe('target/one')
  expect(query.get('device_id')).toBe('phone/one')
  expect(query.get('search')).toBe('同名 & 群')
  expect(query.get('page[number]')).toBe('2')
  expect(result.items[0]).toMatchObject({ id: 'binding', ...attributes })
  expect(result.page?.has_more).toBe(true)
  await mobileExecutionApi.platformBindings()
  expect(String(fetcher.mock.calls[1][0])).not.toContain('target_id=')
})
test('phone search passes the keyword and page to the existing device list', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ data: [] }, { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  await mobileExecutionApi.platformDevices(2, '候选手机 & A+')
  await mobileExecutionApi.platformDevices()
  const [filtered, defaults] = fetcher.mock.calls.map(([path]) => new URL(String(path), 'https://example.test'))
  expect(filtered.pathname).toBe('/api/v1/platform/mobile-execution/devices')
  expect(filtered.searchParams.get('page[number]')).toBe('2')
  expect(filtered.searchParams.get('page[size]')).toBe('30')
  expect(filtered.searchParams.get('search')).toBe('候选手机 & A+')
  expect(defaults.searchParams.get('page[number]')).toBe('1')
  expect(defaults.searchParams.get('search')).toBe('')
})
test.each(['wecom','wechat'] as const)('independent %s targets preserve exact search text and explicit type', async client_kind => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: { type: 'mobile-targets', id: 'target', attributes: { client_kind, search_text: '备注  群🦦' } } }), { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  await mobileExecutionApi.createTarget({client_kind, search_text: '备注  群🦦' }, 'stable-key')
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/mobile-execution/targets')
  const request = fetcher.mock.calls[0][1]
  expect(JSON.parse(String(request?.body))).toEqual({ data: { type: 'mobile-targets', attributes: { client_kind, search_text: '备注  群🦦' } } })
  expect(request?.headers).toMatchObject({ 'Idempotency-Key': 'stable-key' })
})
test('shared binding selects devices for a target without additional group names', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: { type: 'mobile-target-bindings', id: 'binding', attributes: {} } }), { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  await mobileExecutionApi.bind({ target_id: 'target', device_ids: ['phone'] }, 'key')
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/platform/mobile-execution/target-bindings')
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ data: { type: 'mobile-target-bindings', attributes: { target_id: 'target', device_ids: ['phone'] } } })
})
test('enabling and disabling a binding use revisioned platform writes', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ data: { type: 'mobile-target-bindings', id: 'binding', attributes: {} } }), { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  await mobileExecutionApi.updateBinding('binding', { expected_revision: 3, enabled: true, max_calls:null, valid_until:null }, 'edit')
  await mobileExecutionApi.unbind('binding', 4, '维护', 'disable')
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/platform/mobile-execution/target-bindings/binding')
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).data.attributes).toEqual({ expected_revision: 3, enabled: true, max_calls:null, valid_until:null })
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/platform/mobile-execution/target-bindings/binding/revocations')
})
