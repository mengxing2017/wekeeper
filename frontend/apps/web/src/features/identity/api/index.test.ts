import {afterEach, expect, it, vi} from 'vitest'
import {createBrowserSession} from './index'

afterEach(() => vi.unstubAllGlobals())

it('expires only this browser session, clears CSRF and supports unsubscribe', async () => {
  const session = createBrowserSession()
  const other = createBrowserSession()
  const expired = vi.fn()
  const otherExpired = vi.fn()
  const unsubscribe = session.subscribeUnauthorized(expired)
  other.subscribeUnauthorized(otherExpired)
  const fetcher = vi.fn().mockResolvedValue(new Response('', {status: 401}))
  vi.stubGlobal('fetch', fetcher)
  session.client.setCsrf('expired-csrf')
  await expect(session.client.requestResource('/api/v1/auth/session')).rejects.toMatchObject({status: 401})
  expect(expired).toHaveBeenCalledTimes(1)
  expect(otherExpired).not.toHaveBeenCalled()
  await expect(session.client.requestResource('/api/v1/auth/session')).rejects.toMatchObject({status: 401})
  expect(fetcher.mock.calls[0][1].headers['X-CSRF-Token']).toBe('expired-csrf')
  expect(fetcher.mock.calls[1][1].headers['X-CSRF-Token']).toBeUndefined()
  unsubscribe()
  await expect(session.client.requestResource('/api/v1/auth/session')).rejects.toMatchObject({status: 401})
  expect(expired).toHaveBeenCalledTimes(2)
})

it.each([403, 500])('does not expire sessions for HTTP %s', async status => {
  const session = createBrowserSession()
  const expired = vi.fn()
  session.subscribeUnauthorized(expired)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', {status})))
  await expect(session.client.requestResource('/api/v1/auth/session')).rejects.toMatchObject({status})
  expect(expired).not.toHaveBeenCalled()
})

it('preserves binary bytes, same-origin credentials and cancellation cleanup', async () => {
  const session = createBrowserSession()
  const controller = new AbortController()
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  const bytes = new Uint8Array([137, 80, 0, 255]).buffer
  const fetcher = vi.fn().mockResolvedValue(new Response(bytes))
  vi.stubGlobal('fetch', fetcher)
  expect(await session.client.requestBinary('/api/v1/wecom-distribution/media/one', controller.signal)).toEqual(bytes)
  expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({credentials: 'same-origin'}))
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})

it('propagates aborted requests without notifying session expiry', async () => {
  const session = createBrowserSession()
  const controller = new AbortController()
  const expired = vi.fn()
  session.subscribeUnauthorized(expired)
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  vi.stubGlobal('fetch', vi.fn((_path, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })))
  const request = session.client.requestResource('/api/v1/auth/session', 'GET', undefined, controller.signal)
  controller.abort()
  await expect(request).rejects.toMatchObject({status: 0, code: 'cancelled'})
  expect(expired).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})
