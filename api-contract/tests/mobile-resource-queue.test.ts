import {expect, it} from 'vitest'
import fixture from '../fixtures/mobile-resource-queue-statuses.json'
import interval from '../fixtures/mobile-device-queue-interval.json'
import type {DeviceQueueTarget} from '../src/modules/mobile-execution/shared-send/dispatch-records'
import type {SharedExecutionStatus, SharedResourceWaitReason} from '../src/modules/mobile-execution/shared-send/v2'

it('shares automatic capacity and fairness waiting states with Rust', () => {
  const statuses: SharedExecutionStatus[] = fixture.map(status => ({...status, phase: 'waiting'}))
  const reasons: SharedResourceWaitReason[] = ['device_capacity_wait', 'fairness_queue_wait']
  expect(statuses).toEqual(fixture)
  expect(statuses.map(status => status.conditions[0]?.code)).toEqual(reasons)
  expect(statuses.every(status => status.phase === 'waiting' && status.conditions[0]?.automatic)).toBe(true)
})

it('shares separate nullable schedule fields with the Rust queue projection', () => {
  type Timing = Pick<DeviceQueueTarget, 'eligible_after' | 'interval_source'>
  const timed: Timing = {...interval, interval_source: 'task_send_interval'}
  const untimed: Timing = {eligible_after: null, interval_source: null}
  expect(timed).toEqual(interval)
  expect(Date.parse(timed.eligible_after ?? '')).toBeGreaterThan(0)
  expect(untimed).toEqual({eligible_after: null, interval_source: null})
})
