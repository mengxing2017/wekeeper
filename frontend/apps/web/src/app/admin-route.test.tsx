import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppRoutes } from './routes'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('registers candidate bindings separately and clears resource filters when switching pages', async () => {
  const targetId = '00000000-0000-4000-8000-000000000001'
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    const reply = (type: string, attributes: unknown) => Response.json({ data: { type, id: 'current', attributes } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    if (url.endsWith('/auth/session')) return reply('sessions', { csrf: 'csrf', user: { id: 'admin', username: 'admin', display_name: '系统管理员', platform_admin: true, wecom_authenticated: false } })
    if (url.includes(`/mobile-execution/targets/${targetId}`)) return reply('mobile-targets', { id: targetId, client_kind: 'wecom', search_text: '同名群', remark: '', enabled: true, metadata_revision: 1, locator_revision: 1, archived_at: null })
    if (url.includes('/mobile-execution/target-bindings') || url.includes('/mobile-execution/targets?')) return Response.json({ data: [], meta: { page: { number: 1, size: 30, has_more: false } } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    throw new Error(`Unexpected request: ${url}`)
  }))
  const router = createMemoryRouter([{ path: '*', element: <AppRoutes /> }], { initialEntries: [`/admin?view=mobile-target-bindings&target_id=${targetId}&search=群&page=2`] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: '手机候选绑定', level: 1 }, { timeout: 15000 })
  await waitFor(() => expect(requests.some(url => url.includes('target-bindings?') && url.includes(`target_id=${targetId}`))).toBe(true))
  fireEvent.click(screen.getByRole('menuitem', { name: '手机目标群' }))
  await screen.findByRole('heading', { name: '手机目标群', level: 1 })
  expect(new URLSearchParams(router.state.location.search).get('target_id')).toBeNull()
  expect(new URLSearchParams(router.state.location.search).get('search')).toBeNull()
  expect(new URLSearchParams(router.state.location.search).get('page')).toBeNull()
  expect(requests.some(url => /workspace|school/.test(url))).toBe(false)
  await act(async () => { await router.navigate(-1) })
  await screen.findByRole('heading', { name: '手机候选绑定', level: 1 })
  expect(new URLSearchParams(router.state.location.search).get('target_id')).toBe(targetId)
  expect(new URLSearchParams(router.state.location.search).get('page')).toBe('2')
  router.dispose()
})

it('registers a separate execution-package page and does not carry automatic record filters across navigation', async () => {
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    const reply = (type: string, attributes: unknown) => Response.json({ data: { type, id: 'current', attributes } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    if (url.endsWith('/auth/session')) return reply('sessions', { csrf: 'csrf', user: { id: 'admin', username: 'admin', display_name: '系统管理员', platform_admin: true, wecom_authenticated: false } })
    if (url.includes('/mobile-dispatch/')) return reply('mobile-dispatch-records', { items: [], has_more: false, next_cursor: null, observed_at: '2026-12-06T00:00:00Z', version: 'v1' })
    if (url.includes('/business-platforms')) return reply('business-platforms', { items: [], has_more: false })
    throw new Error(`Unexpected request: ${url}`)
  }))
  const router = createMemoryRouter([{ path: '*', element: <AppRoutes /> }], { initialEntries: ['/admin?view=mobile-dispatch-records&stage=sent&reason=sent'] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: '自动任务下发记录', level: 1 }, { timeout: 15000 })
  expect(requests.some(url => url.includes('/delivery-exchanges'))).toBe(false)
  fireEvent.click(screen.getByRole('menuitem', { name: '手机执行包记录' }))
  await screen.findByRole('heading', { name: '手机执行包记录', level: 1 }, { timeout: 15000 })
  await waitFor(() => expect(requests.some(url => url.includes('/delivery-exchanges'))).toBe(true))
  expect(router.state.location.search).toBe('?view=mobile-delivery-exchanges')
  expect(screen.getByRole('link', { name: '使用说明' }).getAttribute('href')).toContain('delivery-exchanges')
  client.clear()
  router.dispose()
})

it('does not query execution-package records for a non-administrator', async () => {
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    if (url.endsWith('/auth/session')) return Response.json({ data: { type: 'sessions', id: 'current', attributes: { csrf: 'csrf', user: { id: 'user', username: 'user', display_name: '用户', platform_admin: false, wecom_authenticated: false } } } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    throw new Error(`Unexpected request: ${url}`)
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/admin?view=mobile-delivery-exchanges']}><AppRoutes /></MemoryRouter></QueryClientProvider>)
  await screen.findByText('当前账号没有此功能的访问权限')
  expect(requests.some(url => url.includes('/mobile-dispatch/'))).toBe(false)
  client.clear()
})

it('loads the actual admin entry and displays login when unauthenticated', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    errors: [{ status: '401', code: 'unauthorized', detail: '请先登录' }],
  }, { status: 401 })))
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/admin?view=groups']}><AppRoutes /></MemoryRouter></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: '登录管理后台' }, { timeout: 15000 })).toBeTruthy()
  expect(screen.queryByText('页面暂时无法加载')).toBeNull()
})

it('loads authenticated global administrator entry', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/auth/session')) return Response.json({ data: {
      type: 'sessions', id: 'current', attributes: { csrf: 'csrf', user: {
        id: 'admin', username: 'admin', display_name: '系统管理员', platform_admin: true, wecom_authenticated: false,
      } },
    } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    if (url.includes('/wecom-distribution/groups')) return Response.json({ data: [] }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
    throw new Error(`Unexpected request: ${url}`)
  }))
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/admin?view=groups']}><AppRoutes /></MemoryRouter></QueryClientProvider>)
  expect(await screen.findByRole('heading', { name: '客户群' }, { timeout: 15000 })).toBeTruthy()
  expect(screen.queryByLabelText('企业微信分发工作空间')).toBeNull()
  expect(screen.queryByRole('button', { name: '新建企业微信工作空间' })).toBeNull()
  expect(screen.queryByText('页面暂时无法加载')).toBeNull()
})

it.each([
  {old: 'advertisement-rotations', canonical: 'ad-materials', title: '广告素材库', button: '新增素材'},
  {old: 'advertisements', canonical: 'ad-materials', title: '广告素材库', button: '新增素材'},
])('replaces legacy $old before rendering, including browser history and navigation state', async ({old, canonical, title, button}) => {
  const requests: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    const reply = (attributes: unknown) => Response.json({data: {type: 'result', id: 'result', attributes}}, {headers: {'Content-Type': 'application/vnd.api+json'}})
    if (url.endsWith('/auth/session')) return reply({csrf: 'csrf', user: {
      id: 'admin', username: 'admin', display_name: '系统管理员', platform_admin: true, wecom_authenticated: false,
    }})
    if (url.includes('/wecom-distribution/groups')) return Response.json({data: []}, {headers: {'Content-Type': 'application/vnd.api+json'}})
    if (/\/(ad-materials|ad-placements|business-platforms)(\?|$)/.test(url)) return reply({items: [], has_more: false})
    throw new Error(`Unexpected request: ${url}`)
  }))
  const router = createMemoryRouter([{path: '*', element: <AppRoutes />}], {
    initialEntries: ['/admin?view=groups', `/admin?view=${old}&keep=value%20with%20space#section`], initialIndex: 1,
  })
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}}})
  render(<QueryClientProvider client={cache}><RouterProvider router={router}/></QueryClientProvider>)
  expect(await screen.findByRole('heading', {name: title, level: 1}, {timeout: 15000})).toBeTruthy()
  expect(new URLSearchParams(router.state.location.search).get('view')).toBe(canonical)
  expect(new URLSearchParams(router.state.location.search).get('subview')).toBeNull()
  expect(new URLSearchParams(router.state.location.search).get('keep')).toBe('value with space')
  expect(router.state.location.hash).toBe('#section')
  expect(router.state.historyAction).toBe('REPLACE')
  expect(screen.getByRole('menuitem', {name: title}).getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('button', {name: new RegExp(button.split('').join('\\s*'))})).toBeTruthy()
  expect(screen.queryByText('页面不存在')).toBeNull()
  expect(screen.queryByRole('menuitem', {name: '广告序列轮询'})).toBeNull()
  expect(requests.some(url => url.includes('/devices'))).toBe(false)
  fireEvent.click(screen.getByRole('button', {name: '收起侧栏'}))
  fireEvent.click(screen.getByRole('button', {name: '打开导航'}))
  expect(screen.getByRole('button', {name: '关闭导航'})).toBeTruthy()
  await waitFor(() => expect(screen.getByRole('menuitem', {name: title}).getAttribute('aria-current')).toBe('page'))
  fireEvent.keyDown(window, {key: 'Escape'})
  await act(async () => { await router.navigate(-1) })
  expect(await screen.findByRole('heading', {name: '客户群', level: 1})).toBeTruthy()
  expect(router.state.location.search).toBe('?view=groups')
  await act(async () => { await router.navigate(1) })
  await waitFor(() => expect(screen.getByRole('heading', {name: title, level: 1})).toBeTruthy())
  expect(new URLSearchParams(router.state.location.search).get('view')).toBe(canonical)
  router.dispose()
})

it.each(['/','/admin'])('defaults %s to the statistics overview without loading the former default',async(entry)=>{
 const requests:string[]=[]
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  requests.push(url)
  const reply=(type:string,attributes:unknown)=>Response.json({data:{type,id:'current',attributes}},{headers:{'Content-Type':'application/vnd.api+json'}})
  if(url.endsWith('/auth/session'))return reply('sessions',{csrf:'csrf',user:{id:'admin',username:'admin',display_name:'系统管理员',platform_admin:true,wecom_authenticated:false}})
  if(url.includes('/business-platforms'))return reply('business-platforms',{items:[],has_more:false})
  if(url.includes('/message-statistics/queries'))return Response.json({errors:[{status:'503',code:'unavailable',detail:'统计暂不可用'}]},{status:503,headers:{'Content-Type':'application/vnd.api+json'}})
  throw new Error(`Unexpected request: ${url}`)
 }))
 const router=createMemoryRouter([{path:'*',element:<AppRoutes/>}],{initialEntries:[entry]})
 const cache=new QueryClient({defaultOptions:{queries:{retry:false}}})
 render(<QueryClientProvider client={cache}><RouterProvider router={router}/></QueryClientProvider>)
 expect(await screen.findByRole('heading',{name:'统计概览',level:1},{timeout:15000})).toBeTruthy()
 expect(router.state.location.search).toBe('?view=statistics-overview')
 expect(screen.getByRole('menuitem',{name:'统计概览'}).getAttribute('aria-current')).toBe('page')
 expect(await screen.findByText('统计查询失败：统计暂不可用', {}, {timeout:15000})).toBeTruthy()
 expect(requests.some(url=>url.includes('/mobile-dispatch-records'))).toBe(false)
 expect(screen.getByRole('menuitem',{name:'群发任务'})).toBeTruthy()
 router.dispose()
})
