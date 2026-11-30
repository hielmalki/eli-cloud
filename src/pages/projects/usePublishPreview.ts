import { useState } from 'react'
import { api } from '../platform/api'
import type { SetupProject } from './setupModel'

/** Veröffentlicht die offene Vorschau. */
export function usePublishPreview(project: SetupProject, onPublished: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  /** Liefert `true`, wenn die Vorschau jetzt live ist. */
  async function publish() {
    if (!project.preview || busy) return false
    setBusy(true)
    setError('')
    try {
      await api(`/api/projects/${project.id}/deployments/${project.preview.id}/publish`, 'POST', {})
      onPublished()
      return true
    } catch (cause) {
      setError((cause as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, publish }
}

export type PublishPreview = ReturnType<typeof usePublishPreview>
