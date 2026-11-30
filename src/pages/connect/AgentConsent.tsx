// Die beiden Seiten, auf denen der Nutzer einem KI-Werkzeug Zugriff gibt:
//   /connect/authorize  ein Werkzeug meldet sich selbst an (OAuth)
//   /connect/approve    ein Werkzeug hat dem Nutzer einen Link gegeben (Login-Ticket)
import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { clearProjectReturn } from '../../auth/returnTo'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../platform/api'

type Outcome = 'authorized' | 'denied' | null

/** Lädt die Angaben zur Anfrage. Ein Fehler heißt: Der Link ist ungültig oder abgelaufen. */
function useRequest<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    // Die Rückkehr nach der Anmeldung ist erledigt, die nächste Anmeldung soll nicht wieder hier landen.
    clearProjectReturn()
    let current = true
    api<T>(path)
      .then(result => { if (current) setData(result) })
      .catch(cause => { if (current) setError((cause as Error).message) })
    return () => { current = false }
  }, [path])

  return { data, error }
}

function ConsentCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="eli-page eli-page-narrow">
      <div className="eli-card eli-card-pad settings-stack">
        <h1 className="eli-page-title">{title}</h1>
        {children}
      </div>
    </main>
  )
}

type DecisionProps = {
  clientName: string
  note: ReactNode
  onDecide: (approve: boolean) => Promise<void>
}

function Decision({ clientName, note, onDecide }: DecisionProps) {
  const { user } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function decide(approve: boolean) {
    setBusy(true)
    setError('')
    try {
      await onDecide(approve)
    } catch (cause) {
      setError((cause as Error).message)
      setBusy(false)
    }
  }

  return (
    <>
      <p>
        <b>{clientName}</b> wants to access your eli Cloud account <b>{user?.email}</b>. It can see your apps,
        create new ones and upload versions. You still decide what gets published.
      </p>
      {note}
      <p className="eli-help">Only allow this if you just asked your AI tool to connect. You can remove it in Settings.</p>
      <div className="settings-actions">
        <button type="button" className="eli-btn eli-btn-primary" disabled={busy} onClick={() => void decide(true)}>Allow access</button>
        <button type="button" className="eli-btn eli-btn-secondary" disabled={busy} onClick={() => void decide(false)}>Cancel</button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  )
}

export function AuthorizeAgent() {
  const [searchParams] = useSearchParams()
  const query = searchParams.toString()
  const { data, error } = useRequest<{ clientName: string; redirectHost: string }>(`/api/connect/authorization?${query}`)

  async function decide(approve: boolean) {
    const { redirectTo } = await api<{ redirectTo: string }>('/api/connect/authorization', 'POST', {
      params: Object.fromEntries(searchParams),
      approve,
    })
    // Zurück zum Werkzeug, meist eine Adresse auf diesem Rechner.
    window.location.assign(redirectTo)
  }

  return (
    <ConsentCard title="Connect your AI tool">
      {error && <p className="error-text" role="alert">{error}</p>}
      {!data && !error && <p role="status">Checking the request…</p>}
      {data && (
        <Decision
          clientName={data.clientName}
          note={<p>Afterwards you return to <code>{data.redirectHost}</code>.</p>}
          onDecide={decide}
        />
      )}
    </ConsentCard>
  )
}

export function ApproveAgent() {
  const [searchParams] = useSearchParams()
  const request = searchParams.get('request') ?? ''
  const { data, error } = useRequest<{ clientName: string; userCode: string }>(
    `/api/connect/login-request?request=${encodeURIComponent(request)}`,
  )
  const [outcome, setOutcome] = useState<Outcome>(null)

  async function decide(approve: boolean) {
    const result = await api<{ status: Outcome }>('/api/connect/login-request', 'POST', { request, approve })
    setOutcome(result.status)
  }

  return (
    <ConsentCard title="Connect your AI tool">
      {outcome === 'authorized' && <p role="status">Your AI tool is connected. Go back to it, it continues by itself.</p>}
      {outcome === 'denied' && <p role="status">Access was not allowed. You can close this page.</p>}
      {!outcome && error && <p className="error-text" role="alert">{error}</p>}
      {!outcome && !data && !error && <p role="status">Checking the request…</p>}
      {!outcome && data && (
        <Decision
          clientName={data.clientName}
          note={<p>Check that your tool shows the same code: <code>{data.userCode}</code></p>}
          onDecide={decide}
        />
      )}
    </ConsentCard>
  )
}
