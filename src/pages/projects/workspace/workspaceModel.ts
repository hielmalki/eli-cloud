// Gemeinsame Ableitungen für den Arbeitsbereich der App-Seite. Alles stammt aus der Antwort
// von GET /api/projects/:id, nichts wird im Browser geschätzt.
import { projectDate } from '../projectDate'
import { done, type Publication } from '../publication'
import type { SetupProject } from '../setupModel'

export type Tool = 'publish' | 'domains' | 'versions' | 'people' | 'settings'

export const tools: Tool[] = ['publish', 'domains', 'versions', 'people', 'settings']

/**
 * Wer die App öffnen darf. Das Backend kennt bisher nur "private". Die beiden anderen Modi
 * stehen im Entwurf und lassen sich auswählen, ändern aber noch nichts.
 */
export type AccessMode = 'private' | 'password' | 'public'

export const accessModeNames: Record<AccessMode, string> = {
  private: 'Private',
  password: 'Password',
  public: 'Public',
}

export function isLive(project: SetupProject) {
  return Boolean(project.setup?.activeDeploymentId) || project.setup?.state === 'ready'
}

/** Die Adresse ohne https://, so wie sie im Entwurf steht. */
export function hostOf(url: string | null | undefined) {
  return url ? url.replace(/^https?:\/\//, '').replace(/\/$/, '') : null
}

const activityLabels: Record<string, string> = {
  'project.created': 'App created',
  'project.access_granted': 'Access granted',
  'project.access_revoked': 'Access removed',
  'mcp.handshake': 'AI tool connected',
}

export type HistoryEntry = { id: string; what: string; when: string }

/** Verlauf aus Aktivität und veröffentlichten Versionen, das Neueste zuerst. */
export function historyOf(project: SetupProject): HistoryEntry[] {
  const events = (project.details?.activity ?? [])
    .filter(event => activityLabels[event.action])
    .map(event => ({
      id: event.id,
      what: activityLabels[event.action],
      when: event.createdAt,
    }))

  const versions = (project.details?.deployments ?? [])
    .filter(deployment => deployment.status === 'succeeded')
    .map(deployment => ({
      id: deployment.id,
      what: `Version ${deployment.version} published`,
      when: deployment.finishedAt ?? deployment.startedAt,
    }))

  return [...events, ...versions].sort((a, b) => b.when.localeCompare(a.when))
}

/** Gezeigt wird die offene Vorschau, ohne eine solche die veröffentlichte Version. */
export function shownVersion(project: SetupProject) {
  if (project.preview) {
    return project.preview
  }

  const activeId = project.setup?.activeDeploymentId
  return project.details?.deployments.find(item => item.id === activeId) ?? null
}

export function statusText(project: SetupProject, publication: Publication) {
  const live = isLive(project)
  const { step, failed, running, waitingForBuild, version } = publication

  if (failed) {
    return live ? 'The last publish failed · the earlier version stays live' : 'The last publish failed'
  }
  if (running) {
    return `Building version ${version}`
  }
  if (waitingForBuild) {
    return 'Release uploaded · waiting for the build'
  }
  if (project.preview) {
    const previewVersion = project.preview.version
    return live
      ? `Version ${previewVersion} is ready to preview · the earlier version stays live`
      : `Version ${previewVersion} is ready to preview · not published yet`
  }
  if (live && step === done) {
    const active = project.details?.deployments.find(item => item.id === project.setup?.activeDeploymentId)
    const when = active?.finishedAt
    return when ? `Published ${projectDate.format(new Date(when))}` : 'Live'
  }

  return step === 1 ? 'Not published yet · your AI tool is connected' : 'Not published yet'
}
