import {DEFAULT_ADMIN_VIEW} from './navigation'
export function canonicalNavigation(params: URLSearchParams): URLSearchParams | null {
  const next = new URLSearchParams(params)
  if (!params.has('view')) {
    next.set('view', DEFAULT_ADMIN_VIEW)
  } else {
    return null
  }
  return next
}
