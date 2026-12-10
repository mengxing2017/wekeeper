import {expect, it} from 'vitest'
import fixture from '../fixtures/mobile-resource-queue-statuses.json'
import type {SharedExecutionStatus, SharedResourceWaitReason} from '../src/modules/mobile-execution/shared-send/v2'

it('shares automatic capacity and fairness waiting states with Rust', () => {
  const statuses: SharedExecutionStatus[] = fixture.map(status => ({...status, phase: 'waiting'}))
  const reasons: SharedResourceWaitReason[] = ['device_capacity_wait', 'fairness_queue_wait']
  expect(statuses).toEqual(fixture)
  expect(statuses.map(status => status.conditions[0]?.code)).toEqual(reasons)
  expect(statuses.every(status => status.phase === 'waiting' && status.conditions[0]?.automatic)).toBe(true)
})
