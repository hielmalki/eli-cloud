import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { SortIndicator } from '../../components/SortIndicator'
import { initials } from '../../components/initials'
import { ProjectStatus } from './ProjectViews'
import type { Row } from './LivePlatform'

type Props = {
  section: 'users' | 'projects'
  rows: Row[]
  meId: string
  busy: boolean
  disabled: boolean
  onAction: (row: Row) => void
  onRetryDeletion: (row: Row) => void
}

export function AdminOverview({ section, rows, meId, busy, disabled, onAction, onRetryDeletion }: Props) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState<'name' | 'status'>('name')
  const [descending, setDescending] = useState(false)
  const users = section === 'users'
  const title = users ? 'Users' : 'Projects'
  const name = (row: Row) => users ? row.display_name || row.email || row.id : row.name || row.id
  const state = (row: Row) => users ? row.status || '' : row.access_status || ''
  const q = query.trim().toLowerCase()
  const list = rows.filter(row => `${name(row)} ${users ? row.email || '' : ''}`.toLowerCase().includes(q) && (filter === 'all' || state(row) === filter))
    .sort((a, b) => (sort === 'name' ? name(a).localeCompare(name(b)) : state(a).localeCompare(state(b))) * (descending ? -1 : 1))
  function sortBy(value: 'name' | 'status') {
    if (sort === value) setDescending(old => !old)
    else { setSort(value); setDescending(false) }
  }
  const accessLabels: Record<string, string> = { enabled: 'Enabled', blocked: 'Blocked', archived: 'Archived', deleting: 'Deleting' }
  return <section className="card" aria-labelledby="admin-overview-title">
    <div className="card-head"><div><h2 className="card-title" id="admin-overview-title">{title} <span className="count">({rows.length})</span></h2><p className="card-sub">{users ? 'Registered platform accounts. Suspend or restore account access.' : 'Project metadata and operating status. Block access or request a stop. Open a project to delete it.'} Search and filters cover loaded entries.</p></div></div>
    <div className="toolbar">
      <div className="search"><Icon name="search" /><label className="visually-hidden" htmlFor="admin-search">Search {section}</label><input className="input" id="admin-search" type="search" placeholder={users ? 'Search by name or email' : 'Search projects'} value={query} onChange={event => setQuery(event.target.value)} /></div>
      <div className="select"><label className="visually-hidden" htmlFor="admin-filter">Filter {section}</label><select id="admin-filter" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">{users ? 'All users' : 'All projects'}</option>
        {users ? <><option value="active">Active</option><option value="suspended">Suspended</option></> : <><option value="enabled">Enabled</option><option value="blocked">Blocked</option><option value="archived">Archived</option><option value="deleting">Deleting</option></>}
      </select><Icon name="chevron-down" /></div>
    </div>
    <div className="table-area"><div className="table-scroll admin-table-scroll"><div className="table table-admin" role="table" aria-label={`Administration ${section}`}>
      <div className="tr th" role="row">
        <div role="columnheader" aria-sort={sort === 'name' ? descending ? 'descending' : 'ascending' : 'none'}><button className="sort-btn" onClick={() => sortBy('name')}>{users ? 'Person' : 'Name'}<SortIndicator direction={sort === 'name' ? descending ? 'desc' : 'asc' : null} /></button></div>
        <div role="columnheader">{users ? 'Platform role' : 'Runtime'}</div>
        <div role="columnheader" aria-sort={sort === 'status' ? descending ? 'descending' : 'ascending' : 'none'}><button className="sort-btn" onClick={() => sortBy('status')}>{users ? 'Status' : 'Access'}<SortIndicator direction={sort === 'status' ? descending ? 'desc' : 'asc' : null} /></button></div>
        <div role="columnheader">{users ? 'Joined' : 'Last updated'}</div><div role="columnheader">Actions</div>
      </div>
      {list.map(row => {
        const date = users ? row.created_at : row.updated_at
        const self = users && row.id === meId
        const blocked = !users && row.access_status === 'blocked'
        const deleting = !users && row.access_status === 'deleting'
        const deletionFailed = deleting && row.deletion_status === 'failed'
        return <div className="tr" role="row" key={row.id}>
          <div role="cell" className={users ? 'person' : 'cell-name'}>{users ? <><span className="avatar av-1" aria-hidden="true">{initials(name(row))}</span><span className="person-text"><span className="person-name">{name(row)}{self ? ' (You)' : ''}</span><span className="person-mail">{row.email}</span></span></> : <><Link className="person-name" to={`/projects/${row.id}`}>{name(row)}</Link><span className="cell-meta">Metadata only · App contents restricted</span></>}</div>
          <div role="cell">{users ? row.platform_role === 'platform_admin' ? 'Platform admin' : 'Platform user' : <ProjectStatus project={row} />}</div>
          <div role="cell"><span className={`badge ${users && row.status === 'active' ? 'badge-running' : 'badge-neutral'}`}>{users ? row.status === 'active' ? 'Active' : 'Suspended' : accessLabels[row.access_status || ''] || 'Unknown'}</span></div>
          <div role="cell" className="cell-muted">{date ? new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(date)) : '—'}</div>
          <div role="cell">
            {deleting ? <>
              <span className="cell-muted">{deletionFailed ? 'Deletion failed' : 'Deleting…'}</span>
              <button className="btn btn-secondary btn-sm" disabled={busy || disabled} onClick={() => onRetryDeletion(row)}>Retry deletion</button>
            </> : <>
              <button className="btn btn-secondary btn-sm" disabled={busy || disabled || self || blocked} title={self ? 'Your own account cannot be suspended here.' : blocked ? 'Access is already blocked.' : undefined} onClick={() => onAction(row)}>{users ? row.status === 'active' ? 'Suspend' : 'Reactivate' : blocked ? 'Access blocked' : 'Block and request stop'}</button>
            </>}
          </div>
        </div>
      })}
    </div></div>
    {rows.length === 0 || list.length === 0 ? <div className="empty"><Icon name={users ? 'team' : 'projects'} large /><p className="empty-title">{rows.length === 0 ? `No ${section} yet` : `No matching ${section}`}</p><p className="empty-text">{rows.length === 0 ? `Registered ${section} will appear here.` : 'Try another search or change the filter.'}</p></div> : null}
    </div>
  </section>
}
