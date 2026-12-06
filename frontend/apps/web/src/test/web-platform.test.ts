import { expect, it } from 'vitest'

it('preserves cancellation when the DOM test environment constructs native requests', () => {
  const controller = new AbortController()
  const request = new Request('http://localhost/admin', { signal: controller.signal })
  const reason = new Error('navigation superseded')

  expect(request.signal).toBeInstanceOf(AbortSignal)
  expect(request.signal.aborted).toBe(false)
  controller.abort(reason)
  expect(request.signal.aborted).toBe(true)
  expect(request.signal.reason).toBe(reason)

  const aborted = new Request('http://localhost/admin', { signal: AbortSignal.abort(reason) })
  expect(aborted.signal.aborted).toBe(true)
  expect(aborted.signal.reason).toBe(reason)
})
