import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { api } from './api'

type Props = {
  projectId: string
  /** Nur das Symbol, für die Adresszeile der Vorschau. */
  iconOnly?: boolean
}

export function OpenApp({ projectId, iconOnly = false }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function open() {
    setError('')
    // Open during the click so the browser can treat it as a user action.
    const tab = window.open('about:blank', '_blank')
    if (!tab) {
      setError('Allow pop-ups for this site, then try again.')
      return
    }
    tab.opener = null
    tab.document.title = 'Opening app…'
    tab.document.body.textContent = 'Opening app…'
    setBusy(true)
    try {
      const { ticket, url } = await api<{ ticket: string; url: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/launch`, 'POST', {},
      )
      // A form sends the one-time ticket without putting it in the address bar.
      if (tab.closed) return
      const form = tab.document.createElement('form')
      form.method = 'POST'
      form.action = url
      const input = tab.document.createElement('input')
      input.type = 'hidden'
      input.name = 'ticket'
      input.value = ticket
      form.append(input)
      tab.document.body.append(form)
      form.submit()
    } catch (cause) {
      tab.close()
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <>
    {iconOnly ? (
      <button className="eli-btn eli-btn-ghost eli-btn-icon" type="button" aria-label="Open in a new tab" disabled={busy} onClick={() => void open()}>
        <Icon name="external" />
      </button>
    ) : (
      <button className="eli-btn eli-btn-primary" type="button" disabled={busy} onClick={() => void open()}>
        {busy ? 'Opening…' : 'Open app'}
      </button>
    )}
    {error && <p role="alert">{error}</p>}
  </>
}
