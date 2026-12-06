import { describe, it, expect, vi } from 'vitest'
import { createClient, queryString, type Transport } from '../src/http/client'
import {createMediaClient} from '../src/modules/media'
import {createWecomResourcesClient} from '../src/modules/wecom-resources'
import {createDeviceRegistryClient} from '../src/modules/device-registry'

const response = (body: unknown, status = 200) => ({
  status,
  headers: { 'content-type': 'application/vnd.api+json' },
  body,
})

it('injects independent resource clients without restoring Blob upload facades', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue(response({data: null}))
  const first = createClient(transport)
  const second = createClient(transport)
  first.setCsrf('first-session')
  const resources = createWecomResourcesClient(first)
  expect(resources).not.toHaveProperty('upload')
  await resources.mutate('groups/one', {name: '群'}, 'PATCH')
  await createDeviceRegistryClient(second).createDevice({name: '手机'}, 'registration')
  expect(transport.mock.calls[0][0].headers['X-CSRF-Token']).toBe('first-session')
  expect(transport.mock.calls[1][0].headers).not.toHaveProperty('X-CSRF-Token')
  expect(transport.mock.calls[1][0].headers['Idempotency-Key']).toBe('registration')
})

it('encodes query parameters consistently without DOM URLSearchParams', () => {
  expect(queryString({'page[number]': 2, search: "a b+!'()~*", omitted: undefined, enabled: false}))
    .toBe('page%5Bnumber%5D=2&search=a+b%2B%21%27%28%29%7E*&enabled=false')
})

describe('platform-independent clients', () => {
  it('isolates credentials and preserves raw binary bytes', async () => {
    const a = vi.fn<Transport>().mockResolvedValue(response({ data: null })),
      b = vi.fn<Transport>().mockResolvedValue(response({ data: null }))
    const browser = createClient(a),
      other = createClient(b)
    browser.setCsrf('browser-csrf')
    await browser.requestResource('/api/v1/profile', 'PUT', {
      display_name: 'A',
    })
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]).buffer
    await createMediaClient(other).upload(bytes)
    expect(a.mock.calls[0][0].headers['X-CSRF-Token']).toBe('browser-csrf')
    expect(b.mock.calls[0][0].headers).not.toHaveProperty('X-CSRF-Token')
    expect(b.mock.calls[0][0].body).toBe(bytes)
    expect(b.mock.calls[0][0].headers['Content-Type']).toBe('application/octet-stream')
  })
  it('rejects unsupported media paths and hostile paths before sending credentials', async () => {
    const transport = vi.fn<Transport>(),
      client = createClient(transport),
      media = createMediaClient(client)
    expect(() =>
      media.download('/api/v1/unsupported/media/00000000-0000-0000-0000-000000000001'),
    ).toThrow()
    for (const path of ['//evil.test/api', '/api/../evil', '/api/%2e%2e/evil', '/api/\\evil'])
      await expect(client.requestJson(path)).rejects.toThrow('same-origin')
    expect(transport).not.toHaveBeenCalled()
  })
  it('distinguishes HTTP errors, invalid documents, and cancellation', async () => {
    const transport = vi
        .fn<Transport>()
        .mockResolvedValue(
          response({ errors: [{ code: 'forbidden', detail: '没有执行此操作的权限' }] }, 403),
        ),
      client = createClient(transport)
    await expect(client.requestResource('/api/v1/platform/administrators')).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    })
    transport.mockResolvedValue(
      response({
        data: [{ type: 'groups', id: 'p', attributes: { id: 'wrong' } }],
      }),
    )
    await expect(client.requestCollection('/api/v1/wecom-distribution/groups')).rejects.toMatchObject({
      code: 'invalid_document',
    })
    const controller = new AbortController()
    controller.abort()
    await expect(
      client.requestResource('/api/v1/platform/administrators', 'GET', undefined, controller.signal),
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(transport).toHaveBeenCalledTimes(2)
  })
})
