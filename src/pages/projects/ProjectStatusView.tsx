import { useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { useToast } from '../../components/Toast'
import { api } from '../platform/api'
import { DeleteSection } from './DeleteSection'
import { DeletionLogs } from './DeletionLogs'
import type { SetupProject } from './setupModel'

const tabs = ['Overview', 'Logs', 'Settings']

type Props = {
  project: SetupProject
  onRefresh: () => void
}

/**
 * Projektseite ohne Setup: für Platform-Admins, die ein fremdes Projekt öffnen,
 * und für jedes Projekt, das gerade abgebaut wird.
 * Ein Projekt im Abbau bleibt hier sichtbar, bis AWS vollständig leer ist (HTTP 204).
 */
export function ProjectStatusView({ project, onRefresh }: Props) {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const showToast = useToast()
  const deleting = project.access_status === 'deleting'
  const tab = tabs.find(label => label.toLowerCase() === searchParams.get('tab')) || 'Overview'
  const failed = project.deletion?.status === 'failed'

  useEffect(() => {
    if (!deleting) return
    let current = true
    const check = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const state = await api<unknown>(`/api/projects/${encodeURIComponent(project.id)}/deletion`)
        // 204: Alles in AWS und in der Datenbank ist weg. Erst jetzt verlässt die Oberfläche das Projekt.
        if (current && state === undefined) {
          showToast('App deleted. All cloud resources were removed.')
          navigate('/projects', { replace: true })
        }
      } catch {
        // Ein einzelner Fehler beim Nachfragen ändert nichts. Der nächste Versuch kommt in wenigen Sekunden.
      }
    }
    const timer = window.setInterval(() => void check(), 5000)
    return () => { current = false; window.clearInterval(timer) }
  }, [deleting, project.id, navigate, showToast])

  return (
    <>
      <Link className="back-link" to="/projects"><Icon name="arrow-left" />Home</Link>
      <header className="head">
        <div>
          <div className="head-title">
            <h1 className="page-title">{project.name}</h1>
            {deleting && <span className="badge badge-neutral">{failed ? 'Deletion failed' : 'Deleting…'}</span>}
          </div>
        </div>
      </header>
      <nav className="tabs release-tabs" aria-label="App views">
        {tabs.map(label => (
          <button
            key={label}
            className={`tab${tab === label ? ' is-active' : ''}`}
            aria-current={tab === label ? 'page' : undefined}
            onClick={() => {
              const next = new URLSearchParams(searchParams)
              if (label === 'Overview') next.delete('tab')
              else next.set('tab', label.toLowerCase())
              setSearchParams(next)
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="layout">
        <div className="layout-main">
          {tab === 'Overview' && (
            <section className="method" aria-label="Overview">
              <h2 className="section-h">{deleting ? 'This app is being deleted' : 'App overview'}</h2>
              <p className="lead">
                {deleting
                  ? 'Its cloud resources are removed in the background. The app disappears from your list once everything is gone. Details are in the Logs tab.'
                  : 'You see this app as platform administrator. Administration does not grant access to app contents.'}
              </p>
              <p className="help">{project.access_status && `Access: ${project.access_status}`}</p>
            </section>
          )}
          {tab === 'Logs' && (
            deleting
              ? <DeletionLogs projectId={project.id} deletion={project.deletion} canRetry={Boolean(project.is_admin_view)} onRetried={onRefresh} />
              : (
                <section className="method" aria-label="Logs">
                  <h2 className="section-h">Logs</h2>
                  <p className="lead">Build and runtime logs are unavailable in this environment.</p>
                </section>
              )
          )}
          {tab === 'Settings' && (
            deleting
              ? <section className="method" aria-label="Settings"><h2 className="section-h">Settings</h2><p className="lead">This app is already being deleted.</p></section>
              : project.can_delete && <DeleteSection project={project} onDeleted={onRefresh} />
          )}
        </div>
      </div>
    </>
  )
}
