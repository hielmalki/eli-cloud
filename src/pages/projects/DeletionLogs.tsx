import { useState } from 'react'
import { api } from '../platform/api'
import { projectDate } from './projectDate'
import type { ProjectDeletion } from './setupModel'

type Props = {
  projectId: string
  deletion: ProjectDeletion | null | undefined
  // Nur Platform-Admins dürfen den Abbau sofort neu starten.
  canRetry: boolean
  onRetried: () => void
}

/**
 * Inhalt des Logs-Tabs während eines Abbaus: Stand, Versuche und der letzte Fehler.
 * Fehlertexte aus AWS gehören hierher und nicht in die Projektliste.
 */
export function DeletionLogs({ projectId, deletion, canRetry, onRetried }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function retry() {
    setBusy(true)
    setError('')
    try {
      await api(`/api/admin/projects/${projectId}/deletion/retry`, 'POST', {})
      onRetried()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!deletion) {
    return (
      <section className="method" aria-label="Logs">
        <h2 className="section-h">Logs</h2>
        <p className="lead">No deletion has been requested for this app.</p>
      </section>
    )
  }

  const failed = deletion.status === 'failed'

  return (
    <section className="method" aria-label="Logs">
      <h2 className="section-h">Deletion log</h2>
      <dl className="release-facts">
        <dt>Status</dt>
        <dd>{failed ? 'Failed after repeated attempts' : deletion.status === 'running' ? 'Removing cloud resources' : 'Waiting for the next attempt'}</dd>
        <dt>Attempts</dt>
        <dd>{deletion.attemptCount}</dd>
        {!failed && deletion.nextAttemptAt && (
          <>
            <dt>Next attempt</dt>
            <dd>{projectDate.format(new Date(deletion.nextAttemptAt))}</dd>
          </>
        )}
      </dl>
      {deletion.lastError ? (
        <>
          <h3 className="aside-title">Last error</h3>
          <p className="error-text" role="alert">{deletion.lastError}</p>
        </>
      ) : <p className="lead">No error so far.</p>}
      {canRetry && (
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void retry()}>
          {busy ? 'Restarting…' : 'Retry deletion'}
        </button>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  )
}
