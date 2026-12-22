import type { ReceivingConfigurationInput, ReceivingResources } from './api'

export function resourceDiagnostics(input: ReceivingConfigurationInput, resources: ReceivingResources) {
  const checks = input.client_rules?.length
    ? input.client_rules.reduce((sum, rule) => sum + rule.target_ids.length * rule.device_ids.length, 0)
    : (input.target_ids?.length ?? 0) * (input.device_ids?.length ?? 0)
  if (checks > 20_000) return ['所选范围较大，未逐一检查候选绑定；请按群查看。']
  const issues = new Set<string>()
  const targets = new Map(resources.targets.map(target => [target.id, target]))
  const devices = new Map(resources.devices.map(device => [device.id, device]))
  const bindings = new Map(resources.bindings.map(binding => [`${binding.target_id}:${binding.device_id}`, binding]))
  const ruleDevices = new Map(input.client_rules?.flatMap(rule => rule.target_ids.map(id => [id, rule.device_ids] as const)))
  for (const targetId of input.target_ids ?? []) {
    const target = targets.get(targetId)
    const label = target?.name ?? targetId
    if (!target) issues.add(`${label}：目标不在当前资源中`)
    else if (target.archived_at) issues.add(`${label}：目标群已归档`)
    else if (!target.enabled) issues.add(`${label}：目标群已停用`)
    if (issues.size > 20) return [...issues].slice(0, 20).concat('还有其他关联问题，请按群查看候选绑定。')
    for (const deviceId of ruleDevices.get(targetId) ?? input.device_ids ?? []) {
      const device = devices.get(deviceId)
      const binding = bindings.get(`${targetId}:${deviceId}`)
      if (!device) issues.add(`${deviceId}：手机不在当前资源中`)
      else if (!device.enabled) issues.add(`${device.name}：手机已停用`)
      if (!binding) issues.add(`${label} / ${device?.name ?? deviceId}：尚未绑定候选手机`)
      else if (!binding.enabled) issues.add(`${label} / ${device?.name ?? deviceId}：候选绑定已停用，请显式编辑原关系`)
      if (issues.size > 20) return [...issues].slice(0, 20).concat('还有其他关联问题，请按群查看候选绑定。')
    }
  }
  return [...issues]
}
