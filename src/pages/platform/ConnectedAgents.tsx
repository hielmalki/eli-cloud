import { useCallback, useEffect, useState } from 'react'
import { projectDate } from '../projects/projectDate'
import { api } from './api'

type Agent = { id: string; clientName: string; createdAt: string; lastUsedAt: string | null }

/** Alle KI-Werkzeuge, die mit diesem Konto angemeldet sind. */
export function ConnectedAgents() {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(() => {
    api<{ agents: Agent[] }>('/api/connect/agents')
      .then(result => setAgents(result.agents))
      .catch(cause => setError((cause as Error).message))
  }, [])

  useEffect(load, [load])

  async function remove(id: string) {
    setBusy(id)
    setError('')
    try {
      await api(`/api/connect/agents/${id}/revoke`, 'POST', {})
      load()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      {error && <p className="error-text" role="alert">{error}</p>}
      {agents && agents.length === 0 && <p className="eli-help">No AI tool is connected yet.</p>}
      {agents && agents.length > 0 && (
        <ul className="connection-list" aria-label="Connected AI tools">
          {agents.map(agent => (
            <li className="connection-row" key={agent.id}>
              <div>
                <strong>{agent.clientName}</strong>
                <p className="eli-help">
                  Connected {projectDate.format(new Date(agent.createdAt))}
                  {agent.lastUsedAt && `, last used ${projectDate.format(new Date(agent.lastUsedAt))}`}
                </p>
              </div>
              <button type="button" className="eli-btn eli-btn-secondary eli-btn-sm" disabled={busy !== ''} onClick={() => void remove(agent.id)}>
                {busy === agent.id ? 'Removing…' : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
