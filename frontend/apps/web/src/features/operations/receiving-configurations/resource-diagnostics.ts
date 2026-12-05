import type { ReceivingConfigurationInput, ReceivingResources } from './api'

export function resourceDiagnostics(input: ReceivingConfigurationInput, resources: ReceivingResources) {
  const issues: string[] = []
  for (const targetId of input.target_ids ?? []) {
    const target = resources.targets.find(row => row.id === targetId)
    const label = target?.name ?? targetId
    if (!target) issues.push(`${label}：目标不在当前资源中`)
    else if (target.archived_at) issues.push(`${label}：目标群已归档`)
    else if (!target.enabled) issues.push(`${label}：目标群已停用`)
    for (const deviceId of input.device_ids ?? []) {
      const device = resources.devices.find(row => row.id === deviceId)
      const binding = resources.bindings.find(row => row.target_id === targetId && row.device_id === deviceId)
      if (!device) issues.push(`${deviceId}：手机不在当前资源中`)
      else if (!device.enabled) issues.push(`${device.name}：手机已停用`)
      if (!binding) issues.push(`${label} / ${device?.name ?? deviceId}：尚未绑定候选手机`)
      else if (!binding.enabled) issues.push(`${label} / ${device?.name ?? deviceId}：候选绑定已停用，请显式编辑原关系`)
    }
  }
  return [...new Set(issues)]
}
