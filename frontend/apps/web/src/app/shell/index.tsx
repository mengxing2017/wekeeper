import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar, Breadcrumb, Button, Dropdown, Menu } from 'antd'
import { MenuFoldOutlined, MenuUnfoldOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { navigation, navigationDomains, DEFAULT_ADMIN_URL } from '../navigation'
export { navigation } from '../navigation'
import { Link } from 'react-router-dom'
import { helpHref } from './help'

export function AppShell({
  children,
  active,
  onNavigate,
  username,
  platformAdmin,
  allowedKeys,
  onLogout,
  pageExtra,
}: {
  children: ReactNode
  active: string
  onNavigate: (key: string) => void
  username: string
  platformAdmin: boolean
  allowedKeys: string[]
  onLogout: () => Promise<void>
  pageExtra?: ReactNode
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const selectedKey = navigation.find(item => item.key === active)?.parentKey ?? active
  const current = navigation.find((item) => item.key === active) ?? {
    domain: 'support',
    label: '分发管理',
    description: '统一管理分发资源与任务。',
  }
  useEffect(() => {
    if (!open) return
    sidebar.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  return (
    <div className={`workspace-shell ${collapsed ? 'is-collapsed' : ''}`}>
      <a className="skip-link" href="#workspace-main">
        跳到主要内容
      </a>
      <header className="global-header">
        <Link className="header-brand" to={DEFAULT_ADMIN_URL}>
          <span className="brand-mark">W</span>
          <strong>WeKeeper</strong>
        </Link>
        <span className="header-workspace">运营工作台</span>
        <div className="header-actions">
          <a className="help-center-link" href="/docs/">
            帮助中心
          </a>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                {
                  key: 'role',
                  label: platformAdmin ? '系统管理员' : '未授权账号',
                  disabled: true,
                },
                { type: 'divider' },
                {
                  key: 'logout',
                  label: signingOut ? '退出中' : '退出登录',
                  danger: true,
                  disabled: signingOut,
                },
              ],
              onClick: async ({ key }) => {
                if (key === 'logout') {
                  setSigningOut(true)
                  try {
                    await onLogout()
                  } finally {
                    setSigningOut(false)
                  }
                }
              },
            }}
          >
            <Button type="text" className="account-trigger" aria-label="账号菜单">
              <Avatar size={28}>{username.trim().charAt(0).toUpperCase() || '?'}</Avatar>
              <span className="header-username">{username}</span>
            </Button>
          </Dropdown>
        </div>
      </header>
      <div className="mobile-bar">
        <Button
          type="text"
          ref={(instance) => {
            toggle.current = instance as HTMLButtonElement | null
          }}
          className="icon-button"
          aria-label="打开导航"
          aria-expanded={open}
          aria-controls="app-sidebar"
          onClick={() => setOpen(!open)}
          icon={<MenuUnfoldOutlined />}
        />
        <span>{current.domain === 'overview' ? '统计概览' : navigationDomains.find(d => d.key === current.domain)?.label}</span>
      </div>
      {open && (
        <Button
          className="nav-scrim"
          aria-label="关闭导航"
          onClick={() => {
            setOpen(false)
            toggle.current?.focus()
          }}
        />
      )}
      <aside ref={sidebar} id="app-sidebar" className={`app-sidebar ${open ? 'open' : ''}`}>
        <nav className="app-navigation" aria-label="运营导航">
          <Menu
            mode="inline"
            inlineCollapsed={collapsed && !open}
            selectedKeys={[selectedKey]}
            defaultOpenKeys={navigationDomains.map(({ key }) => key)}
            items={[...navigation.filter(item => item.topLevel && !item.hidden && allowedKeys.includes(item.key)).map(item => ({key:item.key,label:item.label,title:item.label,icon:<span aria-hidden="true">{item.icon}</span>,'aria-current':selectedKey === item.key ? ('page' as const) : undefined})), ...navigationDomains.flatMap(({ key: domain, label: domainLabel, icon }) => {
              const items = navigation.filter(
                (item) => !item.topLevel && !item.hidden && item.domain === domain && allowedKeys.includes(item.key),
              )
              return items.length
                ? [
                    {
                      key: domain,
                      label: domainLabel,
                      icon: <span aria-hidden="true">{icon}</span>,
                      children: items.map((item) => ({
                        key: item.key,
                        label: item.label,
                        title: item.label,
                        icon: <span aria-hidden="true">{item.icon}</span>,
                        'aria-current': selectedKey === item.key ? ('page' as const) : undefined,
                      })),
                    },
                  ]
                : []
            })]}
            onClick={({ key }) => {
              onNavigate(key)
              setOpen(false)
            }}
          />
        </nav>
        <div className="sidebar-footer">
          <Button
            type="text"
            block
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            onClick={() => setCollapsed(!collapsed)}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          >
            {!collapsed && '收起导航'}
          </Button>
        </div>
      </aside>
      <div className="workspace-content">
        <main id="workspace-main" className="page-content">
          <div className="page-header">
            <Breadcrumb
              className="breadcrumb"
              items={[{ title: '运营工作台' }, ...(current.domain === 'overview' ? [] : [{ title: navigationDomains.find(d => d.key === current.domain)?.label }]), { title: current.label }]}
            />
            <header className="page-heading">
              <div className="page-title">
                <h1>{current.label}</h1>
                <a className="page-help" href={helpHref(active)} aria-label="使用说明" title="使用说明"><QuestionCircleOutlined aria-hidden="true" /></a>
              </div>
              {pageExtra}
            </header>
          </div>
          <div className="page-body">{children}</div>
        </main>
      </div>
    </div>
  )
}
