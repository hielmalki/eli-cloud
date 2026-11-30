import { useState } from 'react'
import { Dialog } from '../../components/Dialog'
import { api } from './api'

type Props = {
  project: { id: string; name?: string }
  onClose: () => void
  onDeleted: () => void
}

/**
 * Asks for a deliberate confirmation before a project is deleted for good.
 * The backend checks the typed name again, so this dialog is a safeguard for people, not for the API.
 */
export function DeleteProject({ project, onClose, onDeleted }: Props) {
  const [typedName, setTypedName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const name = project.name || ''
  const confirmed = name !== '' && typedName === name

  const close = () => { if (!busy) onClose() }

  async function remove() {
    if (!confirmed || busy) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/projects/${project.id}`, 'DELETE', { confirmName: typedName })
      onDeleted()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return <Dialog role="alertdialog" labelledBy="delete-title" describedBy="delete-text" onClose={close} initialFocus="#delete-name">
    <form onSubmit={event => { event.preventDefault(); void remove() }}>
      <div className="dialog-head"><h2 className="dialog-title" id="delete-title">Delete {name} permanently?</h2></div>
      <div className="dialog-body" id="delete-text">
        <p><strong>This cannot be undone.</strong> The app is deleted for good and cannot be restored.</p>
        <ul>
          <li>The app stops being available immediately, for everyone.</li>
          <li>All access, connections and versions of the app are removed.</li>
          <li>Every cloud resource created for this app is deleted automatically: the running app, its images, logs, access roles and stored releases. Nothing is left behind that could keep causing costs.</li>
        </ul>
        <div className="field">
          <label className="label" htmlFor="delete-name">Type the app name <code>{name}</code> to confirm</label>
          <input className="input" id="delete-name" autoComplete="off" spellCheck={false} value={typedName} disabled={busy} onChange={event => setTypedName(event.target.value)} aria-describedby={error ? 'delete-error' : undefined} />
        </div>
        {error && <p className="error-text" id="delete-error" role="alert">{error}</p>}
      </div>
      <div className="dialog-foot">
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="btn btn-danger" type="submit" disabled={!confirmed || busy}>{busy ? 'Deleting…' : 'Delete app permanently'}</button>
      </div>
    </form>
  </Dialog>
}
