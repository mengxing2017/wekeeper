import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { DispatchReadBoundary, useDispatchRead } from './dispatch-record-components'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  focusManager.setFocused(undefined)
})

it('polls only visible active resources and respects the read-only refresh switch', async () => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  const load = vi.fn(async () => ({ value: 'record' }))
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function Probe({ active }: { active: boolean }) {
    const query = useDispatchRead('polling-test', {}, load, true, active)
    return <span>{query.data?.value}</span>
  }
  const content = (active: boolean) => (
    <QueryClientProvider client={client}>
      <DispatchReadBoundary>
        <Probe active={active} />
      </DispatchReadBoundary>
    </QueryClientProvider>
  )
  const view = render(content(true))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(load).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(load).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('switch', { name: '自动刷新记录' }))
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(load).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('switch', { name: '自动刷新记录' }))
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(load).toHaveBeenCalledTimes(3)
  visibility.mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(load).toHaveBeenCalledTimes(3)
  visibility.mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(load.mock.calls.length).toBeGreaterThan(3)
  view.rerender(content(false))
  const previous = load.mock.calls.length
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(load).toHaveBeenCalledTimes(previous)
  client.clear()
})
