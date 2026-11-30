import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from './api'
import { AdminOverview } from './AdminOverview'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { CollaboratorOverview, PlatformUsersOverview, type Collaborator, type ProjectRow } from './ProjectViews'
import { AppTiles } from './AppTiles'
import { Account } from './Account'
import { Icon } from '../../components/Icon'
import { HomeEntries } from './HomeEntries'

export type Me = { id: string; email: string; displayName: string | null; platformRole: string; status: string }
export type Row = ProjectRow & {
  email?: string
  display_name?: string
  status?: string
  platform_role?: string
  created_at?: string
}
type Overview = { projects: Row[]; collaborators?: Collaborator[] }
type View = 'home' | 'apps' | 'people' | 'settings' | 'admin'
type Tab = 'users' | 'projects'
export function LivePlatform({ view }: { view: View }) {
  const [tab, setTab] = useState<Tab>('users')
  return <PlatformView key={`${view}:${tab}`} view={view} tab={tab} setTab={setTab} />
}
function PlatformView({ view, tab, setTab }: { view: View; tab: Tab; setTab: (tab: Tab) => void }) {
  // Home und Apps zeigen dieselben Projekte, Home zusätzlich die drei Wege hinein.
  const showsApps = view === 'home' || view === 'apps'
  const [searchParams] = useSearchParams()
  const [me, setMe] = useState<Me | null>(null)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [removing, setRemoving] = useState<Collaborator | null>(null)
  useEffect(() => {
    let current = true
    api<Me>('/api/platform/me').then(async user => {
      const allProjects = showsApps && user.platformRole === 'platform_admin'
      const allUsers = view === 'people' && user.platformRole === 'platform_admin'
      const data = view === 'settings' ? null : view === 'admin' || allProjects || allUsers
        ? await api<{ items: Row[]; nextCursor: string | null }>(`/api/admin/${allProjects ? 'projects' : allUsers ? 'users' : tab}`)
        : await api<Overview>('/api/platform/overview')
      if (!current) return
      setError(''); setMe(user)
      if (!data) return
      if ('items' in data) {
        if (allProjects) setOverview({ projects: data.items })
        else setRows(data.items)
        setCursor(data.nextCursor)
      } else setOverview(data)
    }).catch(e => { if (current) { setMe(null); setRows([]); setOverview(null); setError(e.message) } })
    return () => { current = false }
  }, [view, showsApps, tab, revision])
  useEffect(() => {
    if (!showsApps) return
    const refresh = () => {
      if (document.visibilityState !== 'hidden') setRevision(n => n + 1)
    }
    const timer = window.setInterval(refresh, 5000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [showsApps])
  async function action(row: Row) {
    const stopping = tab === 'projects'
    const next = row.status === 'active' ? 'suspended' : 'active'
    if (!window.confirm(stopping ? 'Block access and request an app stop? The stop request will remain pending until execution is available.' : `Set this user to ${next}?`)) return
    setBusy(true); setError(''); setMessage('')
    try {
      await api(`/api/admin/${tab}/${row.id}/${stopping ? 'stop' : 'status'}`, stopping ? 'POST' : 'PATCH', stopping ? {} : { status: next }, stopping ? { 'Idempotency-Key': crypto.randomUUID() } : {})
      setMessage(stopping ? 'Access blocked. Stop request pending; execution is not available yet.' : 'Status updated.')
      setRevision(n => n + 1)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function retryDeletion(row: Row) {
    setBusy(true); setError(''); setMessage('')
    try {
      await api(`/api/admin/projects/${row.id}/deletion/retry`, 'POST', {})
      setMessage('Deletion restarted. The cloud resources are being removed.')
      setRevision(n => n + 1)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function loadMore() {
    setBusy(true); setError('')
    try {
      const data = await api<{ items: Row[]; nextCursor: string | null }>(`/api/admin/${showsApps ? 'projects' : view === 'people' ? 'users' : tab}?after=${cursor}`)
      if (showsApps) setOverview(old => old ? { ...old, projects: [...old.projects, ...data.items] } : old)
      else setRows(old => [...old, ...data.items])
      setCursor(data.nextCursor)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const title = { home: 'Home', apps: 'Apps', people: 'People', settings: 'Settings', admin: 'Platform administration' }[view]
  const admin = me?.platformRole === 'platform_admin'
  const description = {
    home: '',
    apps: admin ? 'All platform apps and their operating status.' : 'The apps you brought, and the ones shared with you.',
    people: admin ? 'Registered accounts across the platform.' : 'Everyone who can open one of your apps. Add people with an app’s Share button.',
    settings: '',
    admin: 'Manage account access and project operating status.',
  }[view]
  const firstName = me?.displayName?.trim().split(/\s+/)[0] ?? ''

  return <div className={view === 'settings' ? 'eli-page eli-page-narrow' : 'eli-page'}>
    {view === 'home' ? <HomeEntries name={firstName} /> : (
      <header className="eli-page-head">
        <div>
          <h1 className="eli-page-title">{title}</h1>
          {description && <p className="eli-muted">{description}</p>}
        </div>
        {view === 'apps' && me && <Link className="eli-btn eli-btn-primary" to="/projects/new"><Icon name="plus" />Bring an app</Link>}
      </header>
    )}
    {removing && <ConfirmDialog title={`Remove access for ${removing.email}?`} text="This person will lose access to this app. Access to other apps will stay unchanged." confirmLabel="Remove access" onClose={() => { if (!busy) setRemoving(null) }} onConfirm={async () => {
      if (busy) return
      setBusy(true); setError('')
      try { await api(`/api/projects/${removing.project_id}/grants/${removing.user_id}/revoke`, 'POST', {}); setRemoving(null); setMessage('Access removed.'); setRevision(n => n + 1) }
      catch (e) { setError((e as Error).message); setRemoving(null) }
      finally { setBusy(false) }
    }} />}
    {error && <div role="alert"><p>{error}</p><button className="btn btn-ghost" onClick={() => setRevision(n => n + 1)}>Retry</button></div>}
    {!me && !error && <p role="status">Loading…</p>}
    {message && <p role="status">{message}</p>}
    {me && <div className="app-panel">
      {view === 'settings' && <Account me={me} />}
      {view === 'people' && me.platformRole === 'platform_admin' && <PlatformUsersOverview users={rows} meId={me.id} />}
      {view === 'people' && cursor && <button className="btn btn-secondary" disabled={busy} onClick={loadMore}>Load more users</button>}
      {view === 'people' && me.platformRole !== 'platform_admin' && <CollaboratorOverview key={searchParams.get('project')} initialProjectId={searchParams.get('project') || undefined} projects={overview?.projects || []} people={overview?.collaborators || []} meId={me.id} busy={busy} onRevoke={setRemoving} />}
      {showsApps && <AppTiles variant={view === 'home' ? 'home' : 'apps'} people={overview?.collaborators || []} adminMode={me.platformRole === 'platform_admin'} projects={overview?.projects || []} meId={me.id} />}
      {showsApps && cursor && <button className="btn btn-secondary" disabled={busy} onClick={loadMore}>Load more apps</button>}
      {view === 'admin' && <>
        <p className="page-desc">Manage account access and project operating status. Administration does not grant access to app contents.</p>
        <div className="segmented" role="group" aria-label="Administration sections">{(['users', 'projects'] as const).map(value => <button key={value} aria-pressed={tab === value} disabled={busy} onClick={() => setTab(value)}>{value === 'users' ? 'Users' : 'Projects'}</button>)}</div>
        <AdminOverview section={tab} rows={rows} meId={me.id} busy={busy} disabled={!!error} onAction={action} onRetryDeletion={retryDeletion} />
        {cursor && <button className="btn btn-ghost" disabled={busy} onClick={loadMore}>Load more</button>}
      </>}
    </div>}
  </div>
}
export function UnavailableProjectAction() {
  return <><h1 className="page-title">App setup</h1><p>This workflow is not available yet.</p><Link to="/projects">Back to home</Link></>
}
