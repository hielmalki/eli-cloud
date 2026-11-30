import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { AppGlyph } from '../components/AppGlyph'
import { useInDevelopment } from '../components/useInDevelopment'
import { useSidebarData } from '../pages/platform/useRecentApps'
import { Icon, type IconName } from '../components/Icon'

type NavEntry = { path: string; label: string; icon: IconName }

const NAV: NavEntry[] = [
  { path: '/projects', label: 'Home', icon: 'home' },
  { path: '/apps', label: 'Apps', icon: 'projects' },
  { path: '/people', label: 'People', icon: 'team' },
  { path: '/settings', label: 'Settings', icon: 'settings' },
]

type Props = {
  collapsed: boolean
  drawerOpen: boolean
  onToggleCollapse: () => void
  onCloseDrawer: () => void
  closeButtonRef: React.RefObject<HTMLButtonElement | null>
}

export function Sidebar({ collapsed, drawerOpen, onToggleCollapse, onCloseDrawer, closeButtonRef }: Props) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { recent, appCount, isAdmin } = useSidebarData()
  const notify = useInDevelopment()
  const entries: NavEntry[] = isAdmin ? [...NAV, { path: '/admin', label: 'Administration', icon: 'lock' }] : NAV
  const [menuOpen, setMenuOpen] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const asideRef = useRef<HTMLElement>(null)
  const userButtonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [menuOpen])

  function closeMenu(returnFocus = true) {
    setMenuOpen(false)
    if (returnFocus) userButtonRef.current?.focus()
  }

  function go(path: string) {
    setMenuOpen(false)
    onCloseDrawer()
    navigate(path)
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus()
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus()
    else if (e.key === 'Home') items[0]?.focus()
    else if (e.key === 'End') items[items.length - 1]?.focus()
    else if (e.key === 'Escape') {
      e.stopPropagation()
      closeMenu()
    } else if (e.key === 'Tab') closeMenu(false)
    else return
    if (e.key !== 'Tab') e.preventDefault()
  }

  /** Keep Tab focus inside the open drawer. */
  function onAsideKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!drawerOpen || e.key !== 'Tab') return
    const focusable = Array.from(
      asideRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])') ?? [],
    ).filter((el) => el.offsetParent !== null || el === document.activeElement)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const cls = ['sidebar', 'eli-side', collapsed ? 'is-collapsed' : '', drawerOpen ? 'is-drawer' : ''].filter(Boolean).join(' ')

  return (
    <aside className={cls} aria-label="Sidebar" ref={asideRef} onKeyDown={onAsideKeyDown}>
      <div className="eli-side-top">
        <button type="button" className="eli-side-space" aria-label="Workspace: Personal" onClick={() => notify('Switching workspaces')}>
          <span className="eli-mark eli-mark-xs" aria-hidden="true" />
          <span><b>Personal</b><small>eli Cloud</small></span>
          <Icon name="chevron-updown" className="eli-ic" />
        </button>
        <button
          type="button"
          className="eli-btn eli-btn-ghost eli-btn-icon sidebar-collapse-btn"
          aria-label="Toggle sidebar"
          aria-expanded={!collapsed}
          onClick={onToggleCollapse}
        >
          <Icon name="sidebar" className="eli-ic" />
        </button>
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-icon" aria-label="Search" onClick={() => notify('Search across eli Cloud')}>
          <Icon name="search" className="eli-ic" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-icon-sm drawer-close"
          aria-label="Close menu"
          onClick={onCloseDrawer}
          ref={closeButtonRef}
        >
          <Icon name="close" />
        </button>
      </div>

      <button type="button" className="eli-btn eli-btn-quiet eli-side-new" aria-label="Bring an app" onClick={() => go('/projects/new')}>
        <Icon name="plus" className="eli-ic" />
        <span className="nav-label">Bring an app</span>
      </button>

      <nav className="eli-side-nav" aria-label="Main navigation">
        {entries.map(item => {
          // Die Seite einer einzelnen App gehört zu keinem der vier Orte.
          const active = item.path === '/projects'
            ? pathname === '/projects' || pathname === '/projects/new'
            : pathname === item.path || pathname.startsWith(item.path + '/')

          return (
            <button
              key={item.path}
              type="button"
              className={`eli-side-item${active ? ' is-active' : ''}`}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              onClick={() => go(item.path)}
            >
              <Icon name={item.icon} className="eli-ic" />
              <span className="nav-label">{item.label}</span>
              {item.path === '/apps' && appCount > 0 && <span className="eli-count">{appCount}</span>}
            </button>
          )
        })}
      </nav>

      {recent.length > 0 && (
        <details className="eli-side-recent" open>
          <summary className="eli-side-label">
            Recent
            <Icon name="chevron-right" className="eli-ic" />
          </summary>
          {recent.map(project => {
            const active = pathname === `/projects/${project.id}`

            return (
              <Link
                className={`eli-side-app${active ? ' is-active' : ''}`}
                key={project.id}
                to={`/projects/${project.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={onCloseDrawer}
              >
                <AppGlyph id={project.id} name={project.name} />
                <span>{project.name}</span>
              </Link>
            )
          })}
        </details>
      )}

      <div className="sidebar-foot eli-side-foot eli-side-user">
        {signOutError && <p className="error-text" role="alert">{signOutError}</p>}
        {menuOpen && (
          <>
            <div className="dismiss" onClick={() => closeMenu(false)} />
            <div className="menu menu-up" role="menu" aria-label="User menu" ref={menuRef} onKeyDown={onMenuKeyDown}>
              <button type="button" className="menu-item" role="menuitem" onClick={() => go('/settings')}>
                <Icon name="settings" />
                Settings
              </button>
              <button type="button" className="menu-item" role="menuitem" onClick={() => go('/billing')}>
                <Icon name="billing" />
                Plans
              </button>
              <button type="button" className="menu-item" role="menuitem" onClick={() => go('/contact?source=footer')}>
                <Icon name="external" />
                Contact us
              </button>
              <div className="menu-sep" />
              <button
                type="button"
                className="menu-item"
                role="menuitem"
                onClick={async () => {
                  setMenuOpen(false)
                  onCloseDrawer()
                  try {
                    await signOut()
                    navigate('/sign-in')
                  } catch (e) { setSignOutError((e as Error).message) }
                }}
              >
                <Icon name="logout" />
                Sign out
              </button>
            </div>
          </>
        )}
        <button
          type="button"
          className="user-button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`User menu: ${user?.name ?? ''}`}
          onClick={() => setMenuOpen((o) => !o)}
          ref={userButtonRef}
        >
          <span className="eli-avatar eli-avatar-sm" aria-hidden="true">{user?.initials}</span>
          <span className="user-name">{user?.name}</span>
        </button>
        <Link
          className="eli-btn eli-btn-ghost eli-btn-icon sidebar-settings"
          to="/settings"
          aria-label="Account settings"
          onClick={onCloseDrawer}
        >
          <Icon name="settings" className="eli-ic" />
        </Link>
      </div>
    </aside>
  )
}
