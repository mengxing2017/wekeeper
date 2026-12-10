import { expect, it } from 'vitest'
import { attemptFailureReason, dispatchReasonLabel } from './task-model'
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

it.each([
  ['device_capacity_wait', '等待授权手机空闲'],
  ['fairness_queue_wait', '等待更早合法目标先取得同手机'],
  ['device_busy', '本次跳过并检查下一授权候选'],
])('explains %s as resource competition, not execution failure', (reason, label) => {
  expect(dispatchReasonLabel(reason, '旧的故障说明')).toContain(label)
  expect(dispatchReasonLabel(reason)).toContain('不消耗目标共享轮次')
  expect(attemptFailureReason(reason)).toContain(label)
  expect(attemptFailureReason(reason)).toContain(`原因码：${reason}`)
  expect(dispatchReasonLabel(reason)).not.toMatch(/重新确认|执行失败|失败一次/)
})

it('keeps backend labels and unknown diagnostic codes outside resource reasons', () => {
  expect(dispatchReasonLabel('future_reason', '服务端说明')).toBe('服务端说明')
  expect(dispatchReasonLabel('future_reason', '')).toBe('future_reason')
  expect(dispatchReasonLabel('constructor')).toBe('constructor')
  expect(dispatchReasonLabel(null, '服务端说明')).toBe('服务端说明')
  expect(dispatchReasonLabel(null)).toBe('未提供具体原因')
  expect(dispatchReasonLabel('device_busy')).toContain('不关闭该手机后续资格')
})
