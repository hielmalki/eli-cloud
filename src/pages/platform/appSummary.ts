// Was eine Kachel über eine App sagt. Alles stammt aus GET /api/platform/overview.
import { timeAgo } from '../projects/projectDate'
import type { Collaborator, ProjectRow } from './ProjectViews'

export type Badge = { text: string; tone: 'live' | 'building' | 'failed' | 'neutral' }

export function appBadge(project: ProjectRow): Badge {
  if (project.access_status === 'deleting') {
    const failed = project.deletion_status === 'failed'
    return failed ? { text: 'Deletion failed', tone: 'failed' } : { text: 'Deleting…', tone: 'neutral' }
  }
  if (project.access_status === 'blocked') return { text: 'Blocked', tone: 'failed' }
  if (project.access_status === 'archived') return { text: 'Archived', tone: 'neutral' }
  if (project.setup_state === 'building') return { text: 'Building', tone: 'building' }
  if (project.setup_state === 'failed') return { text: 'Failed', tone: 'failed' }
  if (project.setup_state === 'ready' || project.active_deployment_id) return { text: 'Live', tone: 'live' }
  if (project.setup_state === 'disconnected') return { text: 'Disconnected', tone: 'neutral' }
  if (project.setup_state === 'connected') return { text: 'Connected', tone: 'neutral' }
  return { text: 'Not live', tone: 'neutral' }
}

export function appMeta(project: ProjectRow, people: Collaborator[], meId: string) {
  const own = people.filter(person => person.project_id === project.id)
  const owner = own.find(person => person.is_owner)
  const members = own.filter(person => !person.is_owner).length
  const shared = Boolean(project.owner_user_id) && project.owner_user_id !== meId

  if (shared) {
    if (!project.can_open) return 'Setup pending'
    return owner ? `Shared with you by ${owner.display_name || owner.email}` : 'Shared with you'
  }

  const access = members === 0 ? 'Only you' : `${members + 1} people`
  if (project.setup_state === 'building') {
    return project.latest_version ? `Version ${project.latest_version} is building` : 'Your app is building'
  }
  if (project.setup_state === 'failed') return `${access} · The build didn’t finish`
  const updated = timeAgo(project.updated_at)
  return updated ? `${access} · Updated ${updated}` : access
}
