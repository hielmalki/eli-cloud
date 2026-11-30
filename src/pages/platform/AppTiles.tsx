import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { initials } from '../../components/initials'
import { useInDevelopment } from '../../components/useInDevelopment'
import { appBadge, appMeta } from './appSummary'
import type { Collaborator, ProjectRow } from './ProjectViews'

type Filter = 'all' | 'mine' | 'shared'

const filters: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'mine', label: 'Yours' },
  { id: 'shared', label: 'Shared with you' },
]

const thumbTones = ['', ' is-sand', ' is-sage', ' is-connect']
const avatarTones = ['', ' eli-avatar-sage', ' eli-avatar-peach']
/** So viele Kacheln zeigt Home, alles Weitere steht unter Apps. */
const homeLimit = 8

type Props = {
  variant: 'home' | 'apps'
  projects: ProjectRow[]
  people: Collaborator[]
  meId: string
  adminMode: boolean
}

/** Gezeichneter Platzhalter statt Bildschirmfoto: eli Cloud speichert noch keine Vorschaubilder. */
function Thumbnail({ project, live }: { project: ProjectRow; live: boolean }) {
  const sum = [...project.id].reduce((total, character) => total + character.charCodeAt(0), 0)
  const shape = sum % 3

  return (
    <div className={`eli-thumb${thumbTones[sum % thumbTones.length]}`} aria-hidden="true">
      <div className="eli-thumb-page">
        {live ? (
          <>
            <b>{project.name}</b>
            {shape === 0 && <><i className="bar-long" /><i className="bar-mid" /><i className="bar-short" /></>}
            {shape === 1 && <span className="thumb-blocks"><i /><i /><i /></span>}
            {shape === 2 && <><i className="bar-field" /><i className="bar-long" /><i className="bar-mid" /></>}
          </>
        ) : <span className="eli-thumb-quiet">Not live yet</span>}
      </div>
    </div>
  )
}

function Tile({ project, people, meId, adminMode, variant }: Omit<Props, 'projects'> & { project: ProjectRow }) {
  const deleting = project.access_status === 'deleting'
  const owned = project.owner_user_id === meId
  // Platform-Admins öffnen jedes Projekt. Alle anderen öffnen ihre eigenen und geteilte Projekte.
  // Auch ein Projekt im Abbau lässt sich öffnen, dort steht der Stand des Abbaus.
  const canView = adminMode || project.can_setup || project.can_open || (deleting && owned)
  const badge = appBadge(project)
  const members = people.filter(person => person.project_id === project.id)
  const badgeElement = <span className={`eli-badge eli-badge-${badge.tone}`}>{badge.text}</span>
  let meta = appMeta(project, people, meId)
  if (adminMode) meta = project.updated_at ? `Metadata only · Updated ${new Date(project.updated_at).toLocaleDateString('en')}` : 'Metadata only'

  return (
    <li className={`eli-app-card app-tile${variant === 'home' ? ' is-tile' : ''}`}>
      <Thumbnail project={project} live={badge.tone === 'live' || badge.tone === 'building'} />
      {variant === 'home' && <span className="eli-thumb-badge">{badgeElement}</span>}
      <div className="eli-app-card-body">
        <div className="eli-app-card-row">
          {canView
            ? <Link className="eli-app-card-name name-link" to={`/projects/${project.id}`}>{project.name || project.id}</Link>
            : <strong className="eli-app-card-name">{project.name || project.id}</strong>}
          {variant === 'apps' && badgeElement}
        </div>
        <div className="eli-app-card-meta">
          {variant === 'apps' && !adminMode && members.length > 1 && (
            <span className="eli-avatar-stack" aria-hidden="true">
              {members.slice(0, 3).map((person, index) => (
                <span className={`eli-avatar eli-avatar-sm${avatarTones[index]}`} key={person.user_id}>{initials(person.display_name || person.email)}</span>
              ))}
            </span>
          )}
          <span>{meta}</span>
        </div>
      </div>
    </li>
  )
}

export function AppTiles({ variant, projects, people, meId, adminMode }: Props) {
  const notify = useInDevelopment()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [showArchived, setShowArchived] = useState(false)

  const visibleProjects = projects.filter(project => showArchived || project.access_status !== 'archived')
  const ownedCount = visibleProjects.filter(project => project.owner_user_id === meId).length
  const counts = { all: visibleProjects.length, mine: ownedCount, shared: visibleProjects.length - ownedCount }
  const archivedCount = projects.filter(project => project.access_status === 'archived').length
  const search = query.trim().toLowerCase()
  const matches = visibleProjects
    .filter(project => filter === 'all' || (project.owner_user_id === meId) === (filter === 'mine'))
    .filter(project => `${project.name || ''} ${project.description || ''}`.toLowerCase().includes(search))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '') || (a.name || '').localeCompare(b.name || ''))
  // Die Suche durchsucht immer alle Apps, nur die ungefilterte Startseite ist gekürzt.
  const shortened = variant === 'home' && !search && matches.length > homeLimit
  const rows = shortened ? matches.slice(0, homeLimit) : matches

  const filterButtons = adminMode ? <span /> : (
    <div className={variant === 'home' ? 'eli-filters' : 'eli-segmented app-filter-switch'} role="group" aria-label="Filter apps">
      {filters.map(option => (
        <button type="button" className={variant === 'home' ? 'eli-filter' : 'eli-tab'} key={option.id} aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>
          {option.label} <span>{counts[option.id]}</span>
        </button>
      ))}
    </div>
  )

  return (
    <section className="home-apps" aria-label="Your apps">
      {variant === 'home' && <h2 className="eli-page-title">{adminMode ? 'All platform apps' : 'Apps'}</h2>}
      <div className="home-apps-bar">
        {filterButtons}
        <div className="home-apps-end">
          <label className="eli-search">
            <Icon name="search" />
            <span className="eli-hidden">Search apps</span>
            <input type="search" placeholder="Search apps" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          {variant === 'home' && (
            <div className="eli-segmented view-switch" role="group" aria-label="View">
              <button type="button" className="eli-tab" aria-pressed="true" aria-label="Tiles"><Icon name="projects" /></button>
              <button type="button" className="eli-tab" aria-pressed="false" aria-label="List" onClick={() => notify('The list view')}><Icon name="list" /></button>
            </div>
          )}
        </div>
      </div>

      {rows.length > 0 && (
        <ul className={`eli-app-grid${variant === 'home' ? ' is-tiles' : ''}`} aria-label="Apps">
          {rows.map(project => (
            <Tile key={project.id} project={project} people={people} meId={meId} adminMode={adminMode} variant={variant} />
          ))}
        </ul>
      )}
      {variant === 'home' && rows.length > 0 && (
        <p className="home-note">Showing your latest apps. <Link className="eli-text-link" to="/apps">All apps</Link></p>
      )}
      {archivedCount > 0 && (
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-sm" onClick={() => setShowArchived(value => !value)}>
          {showArchived ? 'Hide archived apps' : `Show archived apps (${archivedCount})`}
        </button>
      )}
      {projects.length === 0 ? (
        <div className="eli-empty">
          <h3 className="eli-app-card-name">No apps yet</h3>
          {!adminMode && <p>Bring your first one. It stays private until you share it.</p>}
          {!adminMode && <Link className="eli-btn eli-btn-primary" to="/projects/new">Bring your first app</Link>}
        </div>
      ) : rows.length === 0 && (
        <div className="eli-empty">
          <b>No matching apps</b>
          <button type="button" className="eli-btn eli-btn-secondary" onClick={() => { setQuery(''); setFilter('all') }}>Show all apps</button>
        </div>
      )}
    </section>
  )
}
