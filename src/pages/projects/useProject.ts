import { useCallback, useEffect, useState } from 'react'
import { api } from '../platform/api'
import type { SetupProject } from './setupModel'

const refreshMs = 5000

/** Lädt ein Projekt und hält es aktuell, solange eine ID bekannt ist. */
export function useProject(projectId: string) {
  const [project, setProject] = useState<SetupProject | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!projectId) return
    let current = true
    const load = () => {
      api<SetupProject>(`/api/projects/${encodeURIComponent(projectId)}`)
        .then(item => {
          if (!current) return
          setProject(item)
          setError('')
        })
        .catch(cause => { if (current) setError((cause as Error).message) })
    }

    load()
    const timer = window.setInterval(load, refreshMs)
    return () => {
      current = false
      window.clearInterval(timer)
    }
  }, [projectId, revision])

  const refresh = useCallback(() => setRevision(value => value + 1), [])

  return { project, error, refresh }
}
