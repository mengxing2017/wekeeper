import {DEFAULT_ADMIN_VIEW} from './navigation'
/** Historical addresses resolve to one visible business page. */
export function canonicalNavigation(params: URLSearchParams): URLSearchParams | null {
  const next = new URLSearchParams(params)
  if (!params.has('view')) {
    next.set('view', DEFAULT_ADMIN_VIEW)
  } else if (params.get('view') === 'advertisement-rotations' || params.get('view') === 'advertisements') {
    next.set('view', 'ad-materials')
  } else if (params.get('view') === 'mobile-execution-tasks') {
    next.set('view', params.has('task') ? 'mobile-task-detail' : 'mobile-manual-tasks')
  } else {
    return null
  }
  return next
}
