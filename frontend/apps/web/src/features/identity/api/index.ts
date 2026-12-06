import {createClient, type Transport} from '@wekeeper/api-contract/client'
import {createIdentityClient} from '@wekeeper/api-contract/identity'

export type {User} from '@wekeeper/api-contract/identity'

export function createBrowserSession() {
  const listeners = new Set<() => void>()
  const transport: Transport = async (request) => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    if (request.signal?.aborted) cancel()
    request.signal?.addEventListener('abort', cancel, {once: true})
    try {
      const response = await globalThis.fetch(request.path, {
        method: request.method,
        credentials: 'same-origin',
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
      })
      let body: unknown
      try {
        body = request.binary && response.ok ? await response.arrayBuffer() : await response.json()
      } catch {
        body = undefined
      }
      if (response.status === 401 && !controller.signal.aborted) {
        client.setCsrf('')
        listeners.forEach(listener => listener())
      }
      return {status: response.status, headers: Object.fromEntries(response.headers.entries()), body}
    } finally {
      request.signal?.removeEventListener('abort', cancel)
    }
  }
  const client = createClient(transport)
  return {
    client,
    subscribeUnauthorized(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

const session = createBrowserSession()
export const browserClient = session.client
export const subscribeUnauthorized = session.subscribeUnauthorized
export const identity = createIdentityClient(browserClient)
