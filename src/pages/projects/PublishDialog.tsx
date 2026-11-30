import { useEffect, useState } from 'react'
import { Dialog } from '../../components/Dialog'
import { Icon } from '../../components/Icon'
import { api } from '../platform/api'
import { deployMessage, setupMessage, withoutApprovalCommand } from './agentMessage'
import { clock } from './projectDate'
import { done, publicationOf } from './publication'
import { PublishProgress } from './PublishProgress'
import type { SetupProject } from './setupModel'
import { useCopyMessage } from './useCopyMessage'
import { ownProjectIds, useNewProject } from './useNewProject'
import { useProject } from './useProject'

type Props = {
  /** Fehlt bei einer neuen App. Die legt das KI-Werkzeug selbst an. */
  existing?: SetupProject
  /** Direkt den Stand zeigen, ohne zuerst die Nachricht anzubieten. */
  showProgress?: boolean
  onClose: () => void
}

/** Was beim Kopieren schon da war. Alles Neuere gehört zu diesem Durchgang. */
type Copied = { at: number; reviewId: string; connected: boolean }

function hasStarted(project: SetupProject, copied: Copied) {
  const newUpload = Boolean(project.releaseReview && project.releaseReview.id !== copied.reviewId)
  const newConnection = !copied.connected && !copied.reviewId && project.setup?.state === 'connected'
  return newUpload || newConnection
}

function StuckHelp() {
  return (
    <details className="cm-stuck">
      <summary>Stuck?</summary>
      <ul>
        <li><b>Your tool asks for approval.</b> Allow the command in its terminal.</li>
        <li><b>“Could not resolve host”.</b> Give your tool network access, then run it again.</li>
        <li><b>Sign-in link expired.</b> Ask your tool for a new one.</li>
        <li><b>Skip the approval prompts.</b> Start Claude Code with <code>{withoutApprovalCommand.claude}</code> or Codex with <code>{withoutApprovalCommand.codex}</code></li>
      </ul>
    </details>
  )
}

/**
 * Ein Fenster für den ganzen Weg: Nachricht kopieren, auf das Werkzeug warten
 * und danach, im selben Fenster, die Spur bis zur laufenden App.
 */
export function PublishDialog({ existing, showProgress = false, onClose }: Props) {
  const [copied, setCopied] = useState<Copied | null>(null)
  const [knownApps, setKnownApps] = useState<string[] | null>(null)
  const [now, setNow] = useState(Date.now)
  const [buildBusy, setBuildBusy] = useState(false)
  const [buildError, setBuildError] = useState('')
  const [again, setAgain] = useState(false)
  const { error, copyMessage } = useCopyMessage()
  const createdId = useNewProject(knownApps)
  const loaded = useProject(existing?.id ?? createdId)
  const project = loaded.project ?? existing ?? null
  const publication = project ? publicationOf(project) : null
  const building = Boolean(project && (copied ? hasStarted(project, copied) : showProgress && !again))
  // Der alte Stand zählt nicht, solange der neue Upload noch nicht angekommen ist.
  const awaitingUpload = Boolean(copied?.reviewId && project?.releaseReview?.id === copied.reviewId)
  const shown = publication && awaitingUpload ? { ...publication, step: 1, failed: false, running: false, error: null, previewReady: false, version: publication.version + 1 } : publication
  const message = existing ? deployMessage(existing) : setupMessage()
  const finished = Boolean(shown && (shown.failed || shown.step === done))
  const startedAt = copied?.at ?? (project?.releaseReview ? Date.parse(project.releaseReview.createdAt) : null)

  useEffect(() => {
    if (!building || finished) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [building, finished])

  async function copy() {
    const before: Copied = {
      at: Date.now(),
      reviewId: project?.releaseReview?.id ?? '',
      connected: project?.setup?.state === 'connected',
    }
    // Auch ohne Zwischenablage läuft das Warten: Die Nachricht lässt sich von Hand kopieren.
    await copyMessage(message)
    setNow(Date.now())
    setAgain(false)
    setCopied(before)

    if (!existing && !knownApps) {
      ownProjectIds().then(setKnownApps).catch(() => {})
    }
  }

  // Nur für Umgebungen ohne automatischen Build.
  async function startBuild() {
    if (!project?.releaseReview) return
    setBuildBusy(true)
    setBuildError('')
    try {
      await api(`/api/projects/${project.id}/releases/${project.releaseReview.id}/build`, 'POST', {})
      loaded.refresh()
    } catch (cause) {
      setBuildError((cause as Error).message)
    } finally {
      setBuildBusy(false)
    }
  }

  const title = building && project ? project.name : 'Connect your AI tool'
  const canStartBuild = Boolean(shown?.waitingForBuild && project?.capabilities?.releaseBuild && !project.releaseBuild)
  const unavailable = project?.capabilities?.mcp === false

  return (
    <Dialog className="cm" labelledBy="publish-title" onClose={onClose} initialFocus="[data-primary]">
      <div className="cm-head">
        <h2 id="publish-title">{title}</h2>
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-icon" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      {!building && (
        <>
          {unavailable ? <div className="cm-body"><p>AI connections are unavailable in this environment.</p></div> : (
            <div className="cm-body">
              <div className={`cm-step${copied ? ' is-done' : ''}`}>
                <span className="cm-num" aria-hidden="true">1</span>
                <div className="cm-step-body">
                  <span className="cm-step-title">Copy this message</span>
                  <div className="eli-message" aria-label="Message for your AI tool" role="group">{message}</div>
                  <button type="button" className="eli-btn eli-btn-primary eli-btn-lg eli-btn-block" data-primary onClick={() => void copy()}>
                    <Icon name="copy" />
                    {copied ? 'Copied. Copy again' : 'Copy message'}
                  </button>
                  {error && <p className="error-text" role="alert">{error}</p>}
                </div>
              </div>
              <div className="cm-step">
                <span className="cm-num" aria-hidden="true">2</span>
                <div className="cm-step-body">
                  <span className="cm-step-title">Paste it into Claude Code or Codex</span>
                  <span className="cm-step-text">In your app’s folder. Your tool sends you a link to sign in once, then it stays connected.</span>
                </div>
              </div>
            </div>
          )}
          <div className="cm-foot">
            {copied
              ? <span className="cm-waiting" role="status"><span className="eli-pulse" aria-hidden="true" />Waiting for Claude Code or Codex…</span>
              : <span className="cm-note">Nobody can open your app until you publish it and add them.</span>}
            <StuckHelp />
          </div>
        </>
      )}

      {building && project && shown && (
        <>
          <div className="cm-build">
            <PublishProgress project={project} publication={shown} startedAt={startedAt} now={now} onSeeApp={onClose} />
            {canStartBuild && (
              <button type="button" className="eli-btn eli-btn-primary" disabled={buildBusy} onClick={() => void startBuild()}>
                {buildBusy ? 'Starting build…' : 'Start build'}
              </button>
            )}
            {buildError && <p className="error-text" role="alert">{buildError}</p>}
            {(shown.failed || shown.step === 1) && (
              <button type="button" className="eli-btn eli-btn-secondary" onClick={() => { setCopied(null); setAgain(true) }}>
                Copy the message again
              </button>
            )}
          </div>
          {!finished && (
            <div className="cm-foot">
              <span className="cm-note">
                {startedAt && `Elapsed ${clock((now - startedAt) / 1000)}. `}You can close this window, the build keeps going.
              </span>
            </div>
          )}
        </>
      )}
      {loaded.error && <p className="error-text cm-load-error" role="alert">{loaded.error}</p>}
    </Dialog>
  )
}
