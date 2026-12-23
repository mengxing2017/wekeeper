import {cleanup,render,screen} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {afterEach,expect,it,vi} from 'vitest'
import {AssignedRoutes} from './assigned'
const api=vi.hoisted(()=>({assigned:vi.fn()}))
vi.mock('./api',()=>({sourceRouting:api}))
vi.mock('./receipts',()=>({SourceReceipts:({route,backHref}:{route:string;backHref:string})=><div>完整收件页面 {route} <a href={backHref}>返回</a></div>}))
afterEach(()=>{cleanup();vi.resetAllMocks();window.history.replaceState({},'','/')})
function mount(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><AssignedRoutes/></QueryClientProvider>)}
it('opens a route as a page without loading the route directory or opening a drawer',async()=>{
 window.history.replaceState({},'','/admin?view=source-receipts&route=route-1&return_to=%2Fadmin%3Fview%3Dsource-route-configurations')
 mount()
 expect(screen.getByText(/完整收件页面 route-1/)).toBeTruthy()
 expect(screen.queryByRole('dialog')).toBeNull();expect(api.assigned).not.toHaveBeenCalled()
 expect(screen.getByRole('link',{name:'返回'}).getAttribute('href')).toBe('/admin?view=source-route-configurations')
})
it('links the route directory to the same page',async()=>{
 window.history.replaceState({},'','/admin?view=source-receipts')
 api.assigned.mockResolvedValue({items:[{id:'route-1',caller_name:'调用方',route_name:'单位',status:'active'}]})
 mount()
 const link=await screen.findByRole('link',{name:'收件与回执'})
 expect(link.getAttribute('href')).toContain('view=source-receipts')
 expect(link.getAttribute('href')).toContain('route=route-1')
})
