import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { SharedAttempt } from './api'
import { AttemptObservation } from './attempt-observation'
it('does not turn a later inbox receipt into an execution receipt', () => {
  const attempt = { id: 'attempt-A', execution_id: 'execution-A', inbox_received_at: '2026-11-17T17:41:50Z', result_received_at: '2026-11-17T17:41:38Z' } as SharedAttempt
  render(<AttemptObservation attempt={attempt}/>)
  expect(screen.getByText(/任务列表同步回执（平台记录）/)).toBeTruthy()
  expect(screen.getByText(/执行结果收报（平台记录）/)).toBeTruthy()
  expect(screen.getByText(/结果已收到，未单独记录落盘确认/)).toBeTruthy()
  expect(screen.getByText(/UTC\+08:00/)).toBeTruthy()
  expect(screen.queryByText(/执行包落盘确认（平台记录）/)).toBeNull()
  expect(screen.getByText(/execution-A/)).toBeTruthy()
})
it('shows persisted signing and result deadlines separately without extending old attempts', () => {
  const attempt = { id: 'attempt-deadlines', execution_assigned_at: '2026-12-10T00:00:00Z', execute_before: '2026-12-10T00:03:30Z', result_deadline_at: '2026-12-10T00:05:02Z' } as SharedAttempt
  render(<AttemptObservation attempt={attempt}/>)
  expect(screen.getByText(/执行包签发（平台记录）/)).toBeTruthy()
  expect(screen.getByText(/签名执行截止/)).toBeTruthy()
  expect(screen.getByText(/结果等待截止/)).toBeTruthy()
  expect(screen.getByText(/5 秒安全余量/)).toBeTruthy()
  expect(screen.getByText(/08:03:30/)).toBeTruthy()
  expect(screen.getByText(/08:05:02/)).toBeTruthy()
})
