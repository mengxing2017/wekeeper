import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { visibleNavigationKeys } from '../navigation'
import { AppShell, navigation } from './index'
import { helpHref, pageHelp } from './help'

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', TestResizeObserver)
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
})
afterEach(cleanup)
function show(platformAdmin = true, active = 'groups') {
  const onNavigate = vi.fn()
  const onLogout = vi.fn().mockResolvedValue(undefined)
  render(
    <MemoryRouter>
      <AppShell
        active={active}
        onNavigate={onNavigate}
        username="测试运营"
        platformAdmin={platformAdmin}
        allowedKeys={visibleNavigationKeys(platformAdmin)}
        onLogout={onLogout}
      >
        <p>分发内容</p>
      </AppShell>
    </MemoryRouter>,
  )
  return { onNavigate, onLogout }
}
it('shows role-appropriate navigation and routes business selections', () => {
  const { onNavigate } = show()
  expect(screen.getByRole('menuitem', { name: '客户群' }).getAttribute('aria-current')).toBe(
    'page',
  )
  fireEvent.click(screen.getByRole('menuitem', { name: '群发任务' }))
  expect(onNavigate).toHaveBeenCalledWith('broadcast-tasks')
  expect(screen.queryByRole('menuitem', { name: '历史手机发送任务' })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: '手动发送' }))
  expect(onNavigate).toHaveBeenCalledWith('mobile-manual-tasks')
  expect(screen.getByRole('menuitem', { name: '手机设备' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: '发送账号' })).toBeTruthy()
})
it('keeps material details under the material library without another visible entry',()=>{
 show(true,'ad-material-detail')
 expect(screen.getByRole('menuitem',{name:'广告素材库'}).getAttribute('aria-current')).toBe('page')
 expect(screen.queryByRole('menuitem',{name:'素材详情'})).toBeNull()
})
it('provides platform management and logout for an administrator', async () => {
  const { onLogout, onNavigate } = show(true)
  expect(screen.getByRole('menuitem', { name: '手机设备' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: '业务单位与分组' })).toBeNull()
  expect(screen.queryByRole('menuitem', { name: '广告序列轮询' })).toBeNull()
  const callers = screen.getByRole('menuitem', { name: '调用方凭据' })
  expect(callers.closest('.ant-menu-submenu')?.textContent).toContain('消息接收管理')
  expect(callers.closest('.ant-menu-submenu')?.textContent).not.toContain('系统管理')
  for (const [name, key] of [['消息分发路由', 'source-route-configurations'], ['广告素材库', 'ad-materials'], ['广告投放配置', 'ad-placements'], ['收件与回执', 'source-receipts'], ['敏感词拦截', 'keyword-rules']]) {
    const entry = screen.getByRole('menuitem', { name })
    expect(entry.closest('.ant-menu-submenu')?.textContent).toContain('消息接收管理')
    fireEvent.click(entry)
    expect(onNavigate).toHaveBeenLastCalledWith(key)
  }
  fireEvent.click(screen.getByRole('button', { name: '账号菜单' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '退出登录' }))
  expect(onLogout).toHaveBeenCalledTimes(1)
})
it('opens mobile navigation and closes it with Escape', () => {
  show()
  const toggle = screen.getByRole('button', { name: '打开导航' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
})
it('collapses the desktop sidebar while keeping the active page and account accessible', () => {
  show()
  fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }))
  expect(document.querySelector('.workspace-shell')?.classList.contains('is-collapsed')).toBe(true)
  expect(screen.getByRole('button', { name: '账号菜单' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }))
  expect(document.querySelector('.workspace-shell')?.classList.contains('is-collapsed')).toBe(false)
  expect(screen.getByRole('menuitem', { name: '客户群' }).getAttribute('aria-current')).toBe(
    'page',
  )
})

it('opens static help without changing the active page', () => {
  const { onNavigate } = show()
  expect(screen.getByRole('link', { name: '帮助中心' }).getAttribute('href')).toBe('/docs/')
  const help = screen.getByRole('link', { name: '使用说明' })
  expect(help.getAttribute('href')).toBe('/docs/guide/operator/groups-and-templates')
  expect(help.previousElementSibling).toBe(screen.getByRole('heading', { name: '客户群', level: 1 }))
  expect(help.textContent).toBe('')
  help.addEventListener('click', (event) => event.preventDefault(), { once: true })
  fireEvent.click(help)
  expect(onNavigate).not.toHaveBeenCalled()
})
it('shows the caller credentials help as an icon beside its title', () => {
  show(true, 'source-credentials')
  const title = screen.getByRole('heading', { name: '调用方凭据', level: 1 })
  const help = screen.getByRole('link', { name: '使用说明' })
  expect(title.nextElementSibling).toBe(help)
  expect(help.querySelector('svg')).toBeTruthy()
  expect(help.textContent).toBe('')
  expect(help.getAttribute('href')).toBe('/docs/guide/operator/source-access')
})
it('maps every navigation entry to a fixed manual without business parameters', () => {
  expect(Object.keys(pageHelp).sort()).toEqual(navigation.map((n) => n.key).sort())
  for (const item of navigation) {
    expect(helpHref(item.key)).toMatch(/^\/docs\/guide\/[a-z/-]+(?:#[a-z-]+)?$/)
  }
  expect(helpHref('unknown')).toBe('/docs/guide/')
})

it('puts statistics before every business group on desktop and mobile navigation',()=>{
 const {onNavigate}=show()
 const first=screen.getAllByRole('menuitem')[0]
 expect(first.textContent).toContain('统计分析')
 const overview=screen.getByRole('menuitem',{name:'统计概览'})
 fireEvent.click(overview)
 expect(onNavigate).toHaveBeenCalledWith('statistics-overview')
 fireEvent.click(screen.getByRole('button',{name:'打开导航'}))
 expect(screen.getAllByRole('menuitem')[0].textContent).toContain('统计分析')
 expect(screen.getByRole('link',{name:/WeKeeper/}).getAttribute('href')).toBe('/admin?view=statistics-overview')
})
