import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../platform/api'

type Props = {
  projectId: string
  /** Die Version, die gezeigt wird: die offene Vorschau oder die veröffentlichte. */
  deploymentId: string
  version: number
}

/**
 * Die App selbst, klickbar in einem Rahmen. Sie läuft auf ihrer eigenen Domain. Dorthin kommt sie
 * wie beim Öffnen im neuen Tab: Ein Formular schickt ein Einmal-Ticket per POST in den Rahmen.
 * Für eine andere Version und zum Neuladen setzt die aufrufende Seite einen neuen `key`.
 */
export function AppPreview({ projectId, deploymentId, version }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const frameName = `app-preview-${useId()}`
  const [sent, setSent] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true

    api<{ ticket: string; url: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/launch`, 'POST', { deploymentId },
    )
      .then(({ ticket, url }) => {
        if (!current || !frame.current) return
        const form = document.createElement('form')
        form.method = 'POST'
        form.action = url
        form.target = frame.current.name
        const input = document.createElement('input')
        input.type = 'hidden'
        input.name = 'ticket'
        input.value = ticket
        form.append(input)
        document.body.append(form)
        form.submit()
        form.remove()
        setSent(true)
      })
      .catch(cause => { if (current) setError((cause as Error).message) })

    return () => { current = false }
  }, [projectId, deploymentId])

  return (
    <>
      {error && (
        <div className="eli-preview-empty">
          <b>The preview could not be opened.</b>
          <span className="preview-note" role="alert">{error}</span>
        </div>
      )}
      {!error && !loaded && (
        <div className="eli-preview-empty">
          <span className="eli-spin" aria-hidden="true" />
          <span className="preview-note" role="status">Loading version {version}…</span>
        </div>
      )}
      {/* Ohne allow-top-navigation kann die App die Plattform nicht auf eine andere Seite lenken. */}
      <iframe
        ref={frame}
        name={frameName}
        className="app-frame"
        title={`Preview of version ${version}`}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
        hidden={Boolean(error) || !loaded}
        onLoad={() => { if (sent) setLoaded(true) }}
      />
    </>
  )
}
