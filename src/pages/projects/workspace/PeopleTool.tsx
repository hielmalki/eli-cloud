import { useState, type FormEvent } from 'react'
import { useAuth } from '../../../auth/AuthContext'
import { initials } from '../../../components/initials'
import { useToast } from '../../../components/Toast'
import { api } from '../../platform/api'
import type { SetupProject } from '../setupModel'

const fullEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Props = {
  project: SetupProject
  onRefresh: () => void
}

/** Werkzeug "Who can open this": Personen einzeln hinzufügen und wieder entfernen. */
export function PeopleTool({ project, onRefresh }: Props) {
  const { user } = useAuth()
  const showToast = useToast()
  const [email, setEmail] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Die Liste kommt ohne den Owner, er steht als erste Zeile fest darüber.
  const people = project.details?.people ?? []
  const peopleCount = people.length === 0 ? 'Only you' : `You and ${people.length}`

  async function add(event: FormEvent) {
    event.preventDefault()
    const mail = email.trim()

    if (!fullEmail.test(mail)) {
      setInvalid(true)
      return
    }

    setBusy(true)
    setError('')

    try {
      const result = await api<{ alreadyGranted: boolean }>(
        `/api/projects/${project.id}/grants`,
        'POST',
        { email: mail },
      )
      showToast(result.alreadyGranted ? 'This person already has access.' : 'Access granted. The app will appear in their app list.')
      setEmail('')
      onRefresh()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(personId: string) {
    setBusy(true)
    setError('')

    try {
      await api(`/api/projects/${project.id}/grants/${personId}/revoke`, 'POST', {})
      showToast('Access removed.')
      onRefresh()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="eli-tool-body" aria-labelledby="aw-tool-title">
      <header className="eli-tool-intro">
        <h2 id="aw-tool-title">Who can open this</h2>
        <p>Add people one by one. They need an eli Cloud account.</p>
      </header>

      <div className="eli-tcard">
        <form className="eli-invite" onSubmit={event => void add(event)} noValidate>
          <label className="eli-hidden" htmlFor="aw-mail">Email</label>
          <input
            className={`eli-select aw-grow${invalid || error ? ' is-invalid' : ''}`}
            id="aw-mail"
            type="email"
            maxLength={254}
            autoComplete="off"
            placeholder="name@company.com"
            value={email}
            disabled={busy}
            aria-describedby={invalid || error ? 'aw-mail-error' : undefined}
            onChange={event => {
              setEmail(event.target.value)
              setInvalid(false)
              setError('')
            }}
          />
          <button className="eli-btn eli-btn-primary eli-btn-sm" type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add'}
          </button>
        </form>
        {invalid && (
          <span className="eli-error aw-small-error" id="aw-mail-error" role="alert">
            Enter a full email address, like jonas@company.com.
          </span>
        )}
        {error && <span className="eli-error aw-small-error" id="aw-mail-error" role="alert">{error}</span>}
      </div>

      <div className="eli-ttable aw-people" role="table" aria-label="People with access">
        <div className="eli-ttable-row is-head" role="row">
          <span role="columnheader">Person</span>
          <span role="columnheader">{peopleCount}</span>
        </div>
        <div className="eli-ttable-row" role="row">
          <span className="aw-person" role="cell">
            <span className="eli-avatar eli-avatar-sm" aria-hidden="true">{user?.initials}</span>
            <span>{user?.name || 'You'} (you)</span>
          </span>
          <span className="is-quiet" role="cell">Owner</span>
        </div>
        {people.map(person => {
          const name = person.name || person.email

          return (
            <div className="eli-ttable-row" role="row" key={person.id}>
              <span className="aw-person" role="cell">
                <span className="eli-avatar eli-avatar-sm eli-avatar-sage" aria-hidden="true">{initials(name)}</span>
                <span className="aw-ellipsis" title={person.email}>{name}</span>
              </span>
              <span role="cell">
                <button type="button" className="eli-tbtn" aria-label={`Remove ${name}`} disabled={busy} onClick={() => void remove(person.id)}>
                  Remove
                </button>
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
