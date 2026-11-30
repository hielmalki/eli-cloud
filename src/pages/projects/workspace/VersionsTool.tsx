import { useState } from 'react'
import { api } from '../../platform/api'
import { projectDate } from '../projectDate'
import { agentName } from '../publication'
import type { Deployment, SetupProject } from '../setupModel'

const statusLabels: Record<string, string> = {
  queued: 'Queued',
  building: 'Building',
  deploying: 'Preparing',
  ready: 'Not published',
  succeeded: 'Replaced',
  failed: 'Failed',
  rolled_back: 'Rolled back',
}

function badgeTone(deployment: Deployment, active: boolean) {
  if (active) {
    return 'live'
  }
  if (deployment.status === 'failed') {
    return 'failed'
  }
  return ['queued', 'building', 'deploying'].includes(deployment.status) ? 'building' : 'neutral'
}

type Props = {
  project: SetupProject
  onRefresh: () => void
}

/** Werkzeug "Versions": jedes Hochladen aus dem KI-Werkzeug, die neueste fertige ist live. */
export function VersionsTool({ project, onRefresh }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const activeId = project.setup?.activeDeploymentId
  const latest = project.setup?.deployment
  const deployments = project.details?.deployments || (latest ? [latest] : [])
  const active = deployments.find(item => item.id === activeId)

  // Zurück geht es nur zu einer früheren Version, die erfolgreich war.
  const canRollBack = Boolean(
    project.capabilities?.publishing
    && active
    && deployments.some(deployment => deployment.status === 'succeeded' && deployment.version < active.version),
  )

  async function rollBack() {
    setBusy(true)
    setError('')

    try {
      await api(`/api/projects/${project.id}/rollback`, 'POST', {})
      onRefresh()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="eli-tool-body" aria-labelledby="aw-tool-title">
      <header className="eli-tool-intro">
        <h2 id="aw-tool-title">Versions</h2>
        <p>Every publish from your AI tool. The newest one that finished is live.</p>
      </header>

      {deployments.length > 0 ? (
        <div className="eli-ttable aw-versions" role="table" aria-label="Published versions">
          <div className="eli-ttable-row is-head" role="row">
            <span role="columnheader">Version</span>
            <span role="columnheader">Published</span>
            <span role="columnheader">State</span>
          </div>
          {deployments.map(deployment => {
            const isActive = deployment.id === activeId
            const own = deployment.releaseId && deployment.releaseId === project.releaseReview?.id

            let label = statusLabels[deployment.status] || deployment.status
            if (deployment.id === project.preview?.id) {
              label = 'Preview'
            }
            if (isActive) {
              label = 'Live'
            }

            const details = [projectDate.format(new Date(deployment.startedAt))]
            if (own) {
              details.push(agentName(project), `${project.releaseReview!.fileCount} files`)
            }

            return (
              <div className="eli-ttable-row" role="row" key={deployment.id}>
                <b className="aw-medium" role="cell">v{deployment.version}</b>
                <span className="is-quiet" role="cell" title={deployment.id}>{details.join(' · ')}</span>
                <span role="cell">
                  <span className={`eli-badge eli-badge-${badgeTone(deployment, isActive)}`}>{label}</span>
                </span>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="eli-tnote">No version yet. Your first publish shows up here.</div>
      )}

      {canRollBack && (
        <button type="button" className="eli-btn eli-btn-quiet eli-btn-sm aw-start" disabled={busy} onClick={() => void rollBack()}>
          {busy ? 'Switching…' : 'Roll back to the previous version'}
        </button>
      )}
      {error && <p className="eli-error" role="alert">{error}</p>}
    </section>
  )
}
