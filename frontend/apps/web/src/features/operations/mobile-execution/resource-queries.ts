import type { QueryClient } from '@tanstack/react-query'

export function invalidateMobileResources(cache: QueryClient) {
  return Promise.all([
    cache.invalidateQueries({ queryKey: ['mobile-execution'] }),
    cache.invalidateQueries({ queryKey: ['receiving-resources'] }),
  ])
}
