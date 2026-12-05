import { useEffect, useState } from 'react'

export function useMaintenanceReturn<Value>(scope: string) {
  const key = `mobile-maintenance:${scope}:${window.location.pathname}${window.location.search}`
  const [restored] = useState<Value | undefined>(() => {
    try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? undefined } catch { return undefined }
  })
  useEffect(() => { sessionStorage.removeItem(key) }, [key])
  return { restored, preserve: (value: Value) => sessionStorage.setItem(key, JSON.stringify(value)) }
}

export function candidateMaintenanceHref(targetId: string) {
  const params = new URLSearchParams({ view: 'mobile-target-bindings', target_id: targetId, return_to: window.location.pathname + window.location.search })
  return `/admin?${params}`
}
