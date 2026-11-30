// Wo eine Veröffentlichung gerade steht. Alles stammt aus der Antwort von GET /api/projects/:id,
// nichts wird im Browser geschätzt.
import { clock } from './projectDate'
import type { SetupProject } from './setupModel'

/** Die vier Schritte der Spur. */
export const steps = ['Connect', 'Upload', 'Build', 'Preview'] as const
export const done = steps.length

export type Publication = {
  /** Index des laufenden Schritts, `done` wenn alle fertig sind. */
  step: number
  failed: boolean
  /** Hochgeladen, aber der Build startet hier nicht von selbst. */
  waitingForBuild: boolean
  /** Ein Upload wird gerade verarbeitet. */
  running: boolean
  version: number
  error: string | null
  /** Der letzte Upload ist fertig und wartet als Vorschau auf das Veröffentlichen. */
  previewReady: boolean
}

function releaseDeployment(project: SetupProject) {
  const review = project.releaseReview
  const deployments = project.details?.deployments ?? []
  if (!review) return project.setup?.deployment ?? null

  const own = deployments.find(item => item.releaseId === review.id)
  if (own) return own
  // Ältere Antworten nennen keine Release-ID. Dann zählt das Deployment nur, wenn es nach dem Upload begann.
  const latest = project.setup?.deployment
  return latest && Date.parse(latest.startedAt) >= Date.parse(review.createdAt) ? latest : null
}

function currentStep(project: SetupProject): { step: number; failed: boolean; waitingForBuild?: boolean } {
  const review = project.releaseReview
  const job = project.releaseJob
  const build = project.releaseBuild?.status
  const deployment = releaseDeployment(project)
  const publishing = job?.step === 'publish_version' || job?.step === 'activate_alias'

  if (job?.status === 'failed' || job?.status === 'dead') return { step: publishing ? 3 : 2, failed: true }
  if (deployment?.status === 'failed') return { step: 3, failed: true }
  if (deployment?.status === 'ready' || deployment?.status === 'succeeded' || job?.status === 'done') {
    return { step: done, failed: false }
  }
  if (job?.status === 'queued' || job?.status === 'running') return { step: publishing ? 3 : 2, failed: false }
  if (deployment?.status === 'deploying') return { step: 3, failed: false }
  if (deployment?.status === 'building' || deployment?.status === 'queued') return { step: 2, failed: false }
  if (build === 'failed' || build === 'unknown') return { step: 2, failed: true }
  if (build === 'building' || build === 'starting') return { step: 2, failed: false }
  if (build === 'succeeded') return { step: 3, failed: false }
  if (review) {
    return { step: 2, failed: false, waitingForBuild: !project.capabilities?.automaticReleaseImage }
  }
  if (project.setup?.state === 'ready') return { step: done, failed: false }

  return { step: project.setup?.state === 'connected' ? 1 : 0, failed: false }
}

export function publicationOf(project: SetupProject): Publication {
  const { step, failed, waitingForBuild = false } = currentStep(project)
  const deployment = releaseDeployment(project)
  const earlier = Math.max(0, ...(project.details?.deployments ?? []).map(item => item.version))
  let error: string | null = null
  if (failed) error = project.releaseJob?.lastError ?? null

  return {
    step,
    failed,
    waitingForBuild,
    running: Boolean(project.releaseReview || deployment) && !failed && !waitingForBuild && step > 1 && step < done,
    version: deployment?.version ?? earlier + 1,
    error,
    previewReady: Boolean(deployment && project.preview?.id === deployment.id),
  }
}

export function agentName(project: SetupProject) {
  return project.releaseReview?.clientName || 'your AI tool'
}

export type StepRow = { label: string; state: '' | 'is-done' | 'is-now' | 'is-failed'; time: string }

/** Die Zeilen unter der Spur. `startedAt` ist der Moment, in dem die Nachricht kopiert wurde. */
export function stepRows(project: SetupProject, publication: Publication, startedAt: number | null, now: number): StepRow[] {
  const { step, failed, version, waitingForBuild } = publication
  const review = project.releaseReview
  const deployment = releaseDeployment(project)
  const uploadedAt = review ? Date.parse(review.createdAt) : null
  const connectedAt = project.setup?.connectedAt
  const since = (end: number | null, start: number | null) => (end && start && end >= start ? clock((end - start) / 1000) : '')
  const files = review ? ` · ${review.fileCount} files` : ''
  const agent = agentName(project)

  const labels = [
    [`Connect ${agent}`, `Waiting for ${agent}`, `Connected to ${agent}`],
    ['Upload your app', 'Waiting for the upload', `Upload received${files}`],
    [`Build version ${version}`, waitingForBuild ? 'Release uploaded' : `Building version ${version}`, `Built version ${version}`],
    [
      'Prepare the preview',
      `Preparing version ${version}`,
      publication.previewReady ? `Version ${version} is ready to preview` : `Version ${version} is live`,
    ],
  ]
  const times = [
    since(connectedAt ? Date.parse(connectedAt) : null, startedAt),
    since(uploadedAt, startedAt),
    '',
    since(deployment?.finishedAt ? Date.parse(deployment.finishedAt) : null, uploadedAt),
  ]

  return labels.map(([waiting, running, finished], index) => {
    if (index < step) return { label: finished, state: 'is-done', time: times[index] }
    if (index > step) return { label: waiting, state: '', time: '' }
    if (failed) return { label: index === 2 ? 'Build failed' : `${steps[index]} failed`, state: 'is-failed', time: '' }
    const elapsed = index >= 2 && uploadedAt && !waitingForBuild ? since(now, uploadedAt) : ''
    return { label: running, state: 'is-now', time: elapsed }
  })
}
