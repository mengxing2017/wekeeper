import { expect, it } from 'vitest'
import { attemptFailureReason } from './task-model'
it('distinguishes final candidate failures from exhausted retry rounds',()=>{
 expect(attemptFailureReason('authorized_candidates_failed')).toContain('均已回报最终失败')
 expect(attemptFailureReason('candidate_execution_finished')).toContain('不再自动下发')
 expect(attemptFailureReason('wecom_not_logged_in')).toContain('企业微信当前未登录')
 expect(attemptFailureReason('dispatch_round_limit_exceeded')).toContain('已遍历 3 轮')
})
it('preserves safe diagnostic codes for known, unknown and missing reasons', () => {
  expect(attemptFailureReason('device_unavailable')).toContain('本次暂不可执行')
  expect(attemptFailureReason('device_unavailable')).toContain('原因码：device_unavailable')
  expect(attemptFailureReason('future_reason')).toContain('原因码：future_reason')
  expect(attemptFailureReason('constructor')).toContain('手机未完成本次执行')
  expect(attemptFailureReason(null)).toBe('未提供具体原因')
  expect(attemptFailureReason(' \n\u202e ')).toBe('未提供具体原因')
  expect(attemptFailureReason('a'.repeat(300))).not.toContain('a'.repeat(201))
  expect(attemptFailureReason('receipt_timeout')).toContain('60 秒')
  expect(attemptFailureReason('result_timeout')).toContain('10 分钟')
})
