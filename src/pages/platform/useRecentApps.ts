import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from './api'
import type { ProjectRow } from './ProjectViews'

const RECENT_LIMIT = 3

/** Daten für die Seitenleiste. Fehler bleiben still: Die Seite selbst meldet sie. */
export function useSidebarData() {
  const { pathname } = useLocation()
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [isAdmin, setIsAdmin] = useState(false)

  useEffect(() => {
    let current = true

    api<{ platformRole: string }>('/api/platform/me')
      .then(me => { if (current) setIsAdmin(me?.platformRole === 'platform_admin') })
      .catch(() => {})
    api<{ projects: ProjectRow[] }>('/api/platform/overview')
      .then(data => { if (current) setProjects(data?.projects ?? []) })
      .catch(() => {})

    return () => { current = false }
  }, [pathname])

  const active = projects.filter(project => project.access_status !== 'archived' && project.access_status !== 'deleting')
  const recent = [...active]
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))
    .slice(0, RECENT_LIMIT)

  return { recent, appCount: active.length, isAdmin }
}
