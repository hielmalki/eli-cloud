import { stateLabels } from '../projects/setupModel'
import { useState } from 'react'
import { AppGlyph } from '../../components/AppGlyph'
import { Icon } from '../../components/Icon'
import { initials } from '../../components/initials'

export type ProjectRow = { latest_version?: number | null; setup_state?: import('../projects/setupModel').SetupState; id: string; name?: string; description?: string; owner_user_id?: string; created_by_user_id?: string; updated_at?: string; active_deployment_id?: string | null; access_status?: string; observed_runtime_state?: string; can_open?: boolean; can_setup?: boolean; is_ready?: boolean; can_share?: boolean; can_delete?: boolean; deletion_status?: string | null; deletion_error?: string | null }
export type Collaborator = { project_id: string; user_id: string; email: string; display_name: string | null; status: string; granted_at: string; is_owner: boolean }
export function ProjectStatus({ project }: { project: ProjectRow }) {
  const value = project.observed_runtime_state
  const labels: Record<string, string> = { running: 'Running', provisioning: 'Preparing', stopped: 'Stopped', failed: 'Failed' }
  const label = project.setup_state ? (project.access_status === 'blocked' ? 'Blocked' : project.access_status === 'archived' ? 'Archived' : stateLabels[project.setup_state]) : project.access_status === 'archived' ? 'Archived' : project.active_deployment_id === null ? 'Not deployed' : labels[value || ''] || 'Awaiting deployment'
  const tone = ['Running','Ready','Connected'].includes(label) ? 'badge-running' : label === 'Failed' ? 'badge-failed' : ['Preparing','Building'].includes(label) ? 'badge-building' : 'badge-neutral'
  return <span className={`badge ${tone}`}><span className="dot" />{label}</span>
}
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="empty"><Icon name="projects" large /><p className="empty-title">{title}</p><p className="empty-text">{children}</p></div>
}
type CollaboratorProps = {
  projects: ProjectRow[]
  people: Collaborator[]
  meId: string
  busy: boolean
  /** Aus einem Link wie /people?project=…: nur Personen dieser App. */
  initialProjectId?: string
  onRevoke: (person: Collaborator) => void
}

const personTones = [' eli-avatar-sage', ' eli-avatar-peach', '']

export function CollaboratorOverview({ projects, people, meId, busy, onRevoke, initialProjectId }: CollaboratorProps) {
  const [managing, setManaging] = useState('')
  const projectsById = new Map(projects.map(project => [project.id, project]))
  const contacts = new Map<string, Collaborator[]>()

  for (const person of people) {
    if (person.user_id === meId || !projectsById.has(person.project_id)) continue
    if (initialProjectId && person.project_id !== initialProjectId) continue
    contacts.set(person.user_id, [...(contacts.get(person.user_id) ?? []), person])
  }

  const rows = [...contacts.values()].sort(([a], [b]) => a.email.localeCompare(b.email))

  return (
    <>
      {rows.length === 0 ? (
        <div className="eli-empty">
          <b>Nobody else yet</b>
          <span>People appear here when you add them with an app’s Share button.</span>
        </div>
      ) : (
        <div className="eli-card">
          <div className="eli-rows people-rows" role="table" aria-label="People with access to your apps">
            <div className="eli-row eli-row-head" role="row">
              <span role="columnheader">Person</span>
              <span role="columnheader">Can open</span>
              <span role="columnheader"><span className="eli-hidden">Action</span></span>
            </div>
            {rows.map((grants, index) => {
              const person = grants[0]
              const removable = grants.some(grant => projectsById.get(grant.project_id)?.can_share && !grant.is_owner)
              const open = managing === person.user_id

              return (
                <div className="eli-row" role="row" key={person.user_id}>
                  <span className="people-person" role="cell">
                    <span className={`eli-avatar${personTones[index % personTones.length]}`} aria-hidden="true">{initials(person.display_name || person.email)}</span>
                    <span className="eli-person-text">
                      <b>{person.display_name || person.email}</b>
                      <span>{person.email}{person.status === 'suspended' && ' · Suspended'}</span>
                    </span>
                  </span>
                  <span className="eli-chips" role="cell">
                    {grants.map(grant => {
                      const project = projectsById.get(grant.project_id)!

                      return (
                        <span className="people-chip" key={grant.project_id}>
                          <AppGlyph id={project.id} name={project.name} />
                          {project.name}
                          {grant.is_owner && <span className="eli-muted">· Owner</span>}
                          {open && project.can_share && !grant.is_owner && (
                            <button
                              type="button"
                              className="eli-btn eli-btn-ghost eli-btn-icon"
                              aria-label={`Remove ${person.email} from ${project.name}`}
                              disabled={busy}
                              onClick={() => onRevoke(grant)}
                            >
                              <Icon name="close" />
                            </button>
                          )}
                        </span>
                      )
                    })}
                  </span>
                  <span className="people-action" role="cell">
                    {removable && (
                      <button type="button" className="eli-btn eli-btn-ghost eli-btn-sm" aria-expanded={open} aria-label={`Manage ${person.email}`} onClick={() => setManaging(open ? '' : person.user_id)}>
                        {open ? 'Done' : 'Manage'}
                      </button>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      <p className="people-note">
        <Icon name="lock" />
        <span>People need an eli Cloud account to open an app. Access is by invitation for now. Removing someone from an app takes effect on their next click.</span>
      </p>
    </>
  )
}

export function PlatformUsersOverview({ users: allUsers, meId }: { users: { id: string; email?: string; display_name?: string; platform_role?: string; status?: string; created_at?: string }[]; meId: string }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const users = allUsers.filter(user => user.id !== meId)
  const list = users.filter(user => `${user.display_name || ''} ${user.email || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (a.email || '').localeCompare(b.email || ''))
  return <section className="card" aria-labelledby="platform-users-title">
    <div className="card-head"><div><h2 className="card-title" id="platform-users-title">Users <span className="count">({users.length})</span></h2><p className="card-sub">Registered accounts, including users without shared apps. Search covers loaded users.</p></div></div>
    <div className="toolbar"><div className="search"><Icon name="search" /><label className="visually-hidden" htmlFor="user-search">Search users</label><input className="input" id="user-search" type="search" placeholder="Search by name or email" value={query} onChange={event => setQuery(event.target.value)} /></div></div>
    <div className="table-area"><div className="table-scroll"><div className="table table-team" role="table" aria-label="Platform users">
      <div className="tr th" role="row"><div role="columnheader">Person</div><div role="columnheader">Platform role</div><div role="columnheader">Status</div><div role="columnheader">Joined</div><div role="columnheader"></div></div>
      {list.map(user => <div className="tr" role="row" key={user.id}>
        <div className="person" role="cell"><span className="avatar av-1" aria-hidden="true">{initials(user.display_name || user.email || '?')}</span><span className="person-text"><span className="person-name">{user.display_name || user.email}</span><span className="person-mail">{user.email}</span></span></div>
        <div role="cell">{user.platform_role === 'platform_admin' ? 'Platform admin' : 'Platform user'}</div>
        <div role="cell"><span className={`badge ${user.status === 'active' ? 'badge-running' : 'badge-neutral'}`}><span className="dot" />{user.status === 'active' ? 'Active' : 'Suspended'}</span></div>
        <div className="cell-muted" role="cell">{user.created_at ? new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(user.created_at)) : '—'}</div>
        <div className="cell-muted" role="cell"></div>
      </div>)}
    </div></div>{users.length === 0 ? <Empty title="No other users yet">Other registered accounts will appear here.</Empty> : list.length === 0 && <Empty title="No matching users">Try another name or email, or load more users.</Empty>}</div>
  </section>
}
