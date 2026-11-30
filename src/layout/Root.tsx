import { useEffect } from 'react'
import { Outlet, useMatches } from 'react-router-dom'
import { ToastProvider } from '../components/Toast'

const SITE_NAME = 'eli Cloud'

export type RouteHandle = { title?: string }

export function Root() {
  const matches = useMatches()
  const title = [...matches].reverse().map((m) => (m.handle as RouteHandle | undefined)?.title).find(Boolean)

  useEffect(() => {
    document.title = title ? `${title} – ${SITE_NAME}` : SITE_NAME
  }, [title])

  return (
    <div className="eli eli-app" data-theme="light" id="ssc-top">
      <ToastProvider>
        <Outlet />
      </ToastProvider>
    </div>
  )
}
