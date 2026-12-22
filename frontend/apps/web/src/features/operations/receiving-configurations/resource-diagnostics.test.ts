// @vitest-environment node
import { expect, it } from 'vitest'
import type { ReceivingConfigurationInput, ReceivingResources } from './api'
import { resourceDiagnostics } from './resource-diagnostics'
import { shortResourceId } from '../../../shared/short-resource-id'

const input: ReceivingConfigurationInput = { client_kind: 'wechat', name: '关闭自动发送', enabled: false, target_selection_mode: 'all', device_dispatch_mode: 'round_robin', target_ids: ['target-a'], device_ids: ['phone'], sender_ids: [] }
const resources: ReceivingResources = { targets: [{ id: 'target-a', name: '同名群', client_kind: 'wechat', enabled: true, archived_at: null }, { id: 'target-b', name: '同名群', client_kind: 'wechat', enabled: true, archived_at: null }], devices: [{ id: 'phone', name: '手机', enabled: true }], senders: [], directory_groups: [], bindings: [{ id: 'binding', target_id: 'target-b', device_id: 'phone', enabled: true }] }

it('只按UUID诊断，不把同名群的绑定借给所选群', () => {
  expect(resourceDiagnostics(input, resources)).toEqual(['同名群 / 手机：尚未绑定候选手机'])
  expect(resourceDiagnostics({ ...input, target_ids: ['target-b'] }, resources)).toEqual([])
})

it('停用关系、设备与归档目标分别说明，不暗示启用自动发送可以修复', () => {
  const current: ReceivingResources = { ...resources, targets: [{ ...resources.targets[0], archived_at: '2026-12-06T00:00:00Z' }], devices: [{ ...resources.devices[0], enabled: false }], bindings: [{ ...resources.bindings[0], target_id: 'target-a', enabled: false }] }
  expect(resourceDiagnostics(input, current)).toEqual(['同名群：目标群已归档', '手机：手机已停用', '同名群 / 手机：候选绑定已停用，请显式编辑原关系'])
  expect(resourceDiagnostics(input, { ...current, targets: [{ ...current.targets[0], enabled: false, archived_at: null }] })).toContain('同名群：目标群已停用')
})

it('短ID碰撞时延长至可以区分，选择值仍使用完整UUID', () => {
  const ids = ['12345678-ab', '12345678-ac']
  expect(shortResourceId(ids[0], ids)).toBe('12345678-ab')
  expect(shortResourceId(ids[1], ids)).toBe('12345678-ac')
  expect(shortResourceId('12345678-unique', ['other'])).toBe('12345678')
})

it('大型候选范围不在界面同步遍历全部组合，也不声称已经检查', () => {
  const targets = Array.from({length: 201}, (_, i) => `target-${i}`)
  const devices = Array.from({length: 100}, (_, i) => `phone-${i}`)
  expect(resourceDiagnostics({...input, target_ids: targets, device_ids: devices}, resources))
    .toEqual(['所选范围较大，未逐一检查候选绑定；请按群查看。'])
})

it('没有候选手机时也限制大量缺失目标的诊断输出', () => {
  const targets = Array.from({length: 100}, (_, i) => `missing-${i}`)
  const issues = resourceDiagnostics({...input, target_ids: targets, device_ids: []}, resources)
  expect(issues).toHaveLength(21)
  expect(issues.at(-1)).toBe('还有其他关联问题，请按群查看候选绑定。')
})
