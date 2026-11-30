import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Outlet } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { Icon } from '../components/Icon'
import { Sidebar } from './Sidebar'

const COLLAPSED_KEY = 'ssc.sidebar.collapsed'

function readCollapsed() {
  try {
    return sessionStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  const wasOpen = useRef(false)

  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

  // Move focus into the drawer, then back to its trigger after inert is removed.
  useEffect(() => {
    if (drawerOpen) closeButtonRef.current?.focus()
    else if (wasOpen.current) openButtonRef.current?.focus()
    wasOpen.current = drawerOpen
  }, [drawerOpen])

  // Hide the drawer above the menu breakpoint defined in tokens.css.
  useEffect(() => {
    const bp = getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-menu').trim()
    const mq = window.matchMedia(`(min-width: ${bp})`)
    const onChange = () => mq.matches && setDrawerOpen(false)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  function toggleCollapse() {
    setCollapsed((c) => {
      try {
        sessionStorage.setItem(COLLAPSED_KEY, c ? '0' : '1')
      } catch {
        /* Keep state in memory. */
      }
      return !c
    })
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') closeDrawer()
  }

  return (
    <div className="app eli-app-frame" onKeyDown={onKeyDown}>
      <header className="topbar" inert={drawerOpen}>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Open menu"
          onClick={() => setDrawerOpen(true)}
          ref={openButtonRef}
        >
          <Icon name="menu" large />
        </button>
        <Brand />
      </header>

      {drawerOpen && <div className="drawer-scrim" onClick={closeDrawer} />}

      <div className="app-body">
        <Sidebar
          key={drawerOpen ? 'drawer' : 'static'}
          collapsed={collapsed}
          drawerOpen={drawerOpen}
          onToggleCollapse={toggleCollapse}
          onCloseDrawer={closeDrawer}
          closeButtonRef={closeButtonRef}
        />
        <main className="main eli-main" id="ssc-main" inert={drawerOpen}>
          <div className="eli-page-fill">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
