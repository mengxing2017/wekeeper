import {expect,it} from 'vitest'
import {canonicalNavigation} from './navigation-location'
it('normalizes only missing pages and preserves statistics filters and explicit deep links',()=>{
 expect(canonicalNavigation(new URLSearchParams('stats_tab=units&stats_grain=month'))?.toString()).toBe('stats_tab=units&stats_grain=month&view=statistics-overview')
 expect(canonicalNavigation(new URLSearchParams('view=broadcast-tasks&task=one'))).toBeNull()
 expect(canonicalNavigation(new URLSearchParams('view=missing'))).toBeNull()
})
it('routes old mobile addresses to a list or the exact task without dropping parameters',()=>{
 expect(canonicalNavigation(new URLSearchParams('view=mobile-execution-tasks&manual_search=notice'))?.get('view')).toBe('mobile-manual-tasks')
 const result=canonicalNavigation(new URLSearchParams('view=mobile-execution-tasks&task=one&manual_search=notice'))
 expect(result?.get('view')).toBe('mobile-task-detail')
 expect(result?.get('task')).toBe('one')
 expect(result?.get('manual_search')).toBe('notice')
})
it('normalizes both historical advertising entries to the material library',()=>{
 for(const view of ['advertisements','advertisement-rotations'])expect(canonicalNavigation(new URLSearchParams({view}))?.get('view')).toBe('ad-materials')
})
