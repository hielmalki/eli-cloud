import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { SetupView } from '../projects/SetupView'
import { ProjectStatusView } from '../projects/ProjectStatusView'
import type { SetupProject } from '../projects/setupModel'
import { clearProjectReturn } from '../../auth/returnTo'
import { api } from './api'
import { OpenApp } from './OpenApp'
export function ProjectSetup() {
  const { id } = useParams()
  return <ProjectPage key={id} id={id} />
}
function ProjectPage({ id }: { id?: string }) {
  const sharedLink = useLocation().pathname.startsWith('/shared/')
  const [project, setProject] = useState<SetupProject | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  // Merkt, dass das Projekt gerade abgebaut wird. Wird es danach gelöscht, ist ein 403 beim Nachladen
  // das erwartete Ende und kein Fehler. Die Seite wechselt dann selbst (siehe ProjectStatusView).
  const deletingRef = useRef(false)
  useEffect(() => {
    let current = true
    let loading = false
    const refresh = async (manual=false) => {
      if (loading || (!manual && document.visibilityState === 'hidden')) return
      loading = true
      try {
        const item = await api<SetupProject>(`/api/projects/${encodeURIComponent(id || '')}`)
        if (current) { clearProjectReturn(); deletingRef.current = item.access_status === 'deleting'; setProject(item); setError('') }
      } catch (e) { if (current && !deletingRef.current) { setProject(null); setError((e as Error).message) } }
      finally { loading = false }
    }
    void refresh(revision>0)
    const backgroundRefresh=()=>{void refresh()}
    const timer = window.setInterval(backgroundRefresh, 5000)
    document.addEventListener('visibilitychange', backgroundRefresh)
    return () => { current = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', backgroundRefresh) }
  }, [id, revision])
  if (error) return <div className="eli-page app-panel"><h1 className="page-title">App unavailable</h1><section className="card"><div className="card-body"><p role="alert">{error}</p><button className="btn btn-secondary" onClick={() => setRevision(v => v+1)}>Try again</button></div></section><Link to="/projects">Back to home</Link></div>
  if (!project) return <p className="eli-page" role="status">Loading app…</p>
  // Projekt im Abbau oder Platform-Admin auf einem fremden Projekt: Ansicht ohne Setup.
  if (project.access_status === 'deleting' || project.is_admin_view) return <div className="eli-page"><ProjectStatusView project={project} onRefresh={() => setRevision(v => v+1)} /></div>
  if (sharedLink || !project.can_setup) return <div className="eli-page app-panel">
    <Link className="back-link" to="/projects">Back to home</Link>
    <header className="list-head"><h1 className="page-title">{project.name}</h1></header>
    <div className="platform-section">
      <section className="method placeholder" aria-labelledby="shared-project-title">
        <h2 className="section-h" id="shared-project-title">Shared app</h2>
        <p className="lead">{project.is_ready
          ? project.can_launch ? 'Your app access is confirmed.' : 'App access is unavailable in this environment.'
          : 'You have access to this app. The owner is still setting up the app.'}</p>
        {project.can_launch && <OpenApp projectId={project.id} />}
      </section>
    </div>
  </div>
  if (!project.setup) return <p role="alert">App setup is temporarily unavailable. Please refresh the page.</p>
  return <SetupView project={{ ...project, setup: project.setup }} onRefresh={() => setRevision(v => v+1)} />
}
