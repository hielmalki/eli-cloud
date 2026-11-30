import { useEffect, useState } from 'react'
import { api } from '../platform/api'

const refreshMs = 3000

type Overview = { projects: { id: string; can_setup?: boolean }[] }

export async function ownProjectIds() {
  const { projects } = await api<Overview>('/api/platform/overview')
  return projects.filter(project => project.can_setup).map(project => project.id)
}

/**
 * Wartet darauf, dass das KI-Werkzeug eine neue App anlegt. `known` sind die Apps, die es beim
 * Kopieren schon gab; null heißt, dass gerade nicht gewartet wird.
 */
export function useNewProject(known: string[] | null) {
  const [projectId, setProjectId] = useState('')

  useEffect(() => {
    if (!known || projectId) return
    let current = true
    const timer = window.setInterval(() => {
      ownProjectIds()
        .then(ids => {
          const created = ids.find(id => !known.includes(id))
          if (current && created) setProjectId(created)
        })
        // Ein einzelner Fehlschlag ist unwichtig, der nächste Durchlauf versucht es erneut.
        .catch(() => {})
    }, refreshMs)
    return () => {
      current = false
      window.clearInterval(timer)
    }
  }, [known, projectId])

  return projectId
}
