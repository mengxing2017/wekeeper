import {DEFAULT_ADMIN_VIEW} from './navigation'
export function canonicalNavigation(params: URLSearchParams): URLSearchParams | null {
  const next = new URLSearchParams(params)
  let changed = false
  if (!params.has('view')) { next.set('view', DEFAULT_ADMIN_VIEW); changed = true }
  const tab = next.get('stats_tab')
  if (next.get('view') === DEFAULT_ADMIN_VIEW && tab && ['overview','receiving','sending','failures','units'].includes(tab)) {
    next.set('view', tab === 'overview' ? DEFAULT_ADMIN_VIEW : `statistics-${tab}`)
    next.delete('stats_tab')
    changed = true
  }
  return changed ? next : null
}
