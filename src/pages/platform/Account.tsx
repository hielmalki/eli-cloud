import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { Icon, type IconName } from '../../components/Icon'
import { InDevelopment } from '../../components/InDevelopment'
import { useInDevelopment } from '../../components/useInDevelopment'
import { ConnectedAgents } from './ConnectedAgents'
import type { Me } from './LivePlatform'

function Section({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section className="settings-section" aria-labelledby={id}>
      <div>
        <h2 id={id}>{title}</h2>
        <p>{text}</p>
      </div>
      <div className="settings-content">{children}</div>
    </section>
  )
}

type PlannedProps = { icon: IconName; title: string; text: string; action: string; feature: string }

function PlannedCard({ icon, title, text, action, feature }: PlannedProps) {
  const notify = useInDevelopment()

  return (
    <div className="eli-card eli-card-pad settings-card">
      <span className="eli-event-icon"><Icon name={icon} /></span>
      <span className="settings-card-text"><b>{title}</b><span>{text}</span></span>
      <InDevelopment />
      <button type="button" className="eli-btn eli-btn-ghost eli-btn-sm" onClick={() => notify(feature)}>{action}</button>
    </div>
  )
}

export function Account({ me }: { me: Me }) {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const notify = useInDevelopment()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function endSession() {
    setBusy(true)
    setError('')
    try {
      await signOut()
      navigate('/sign-in')
    } catch (cause) {
      setError((cause as Error).message)
      setBusy(false)
    }
  }

  return (
    <div>
      <Section id="account-title" title="Account" text="How you sign in to eli Cloud.">
        <div className="eli-field">
          <label className="eli-label" htmlFor="account-name">Name</label>
          <input className="eli-input" id="account-name" readOnly value={me.displayName ?? ''} placeholder="No name stored" />
        </div>
        <div className="eli-field">
          <span className="eli-label">Email</span>
          <p>{me.email}</p>
          <span className="eli-help">Your email address can’t be changed here.</span>
        </div>
        <div className="settings-actions">
          <button type="button" className="eli-btn eli-btn-primary" onClick={() => notify('Changing your name')}>Save</button>
          <button type="button" className="eli-btn eli-btn-secondary" onClick={() => notify('Changing your password here')}>Change password</button>
        </div>
      </Section>

      <Section id="mfa-title" title="Two-step verification" text="A code from your authenticator app protects your sign-in.">
        <PlannedCard icon="shield" title="Authenticator app" text="Managing it here comes later." action="Manage" feature="Managing two-step verification here" />
      </Section>

      <Section id="tools-title" title="Connected AI tools" text="Every tool here can create and upload your apps until you remove it.">
        <ConnectedAgents />
      </Section>

      <Section id="plans-title" title="Plans" text="What we are planning for Free, Pro and Enterprise.">
        <div><Link className="eli-btn eli-btn-secondary" to="/billing">See plans</Link></div>
      </Section>

      <Section id="session-title" title="Session" text="Signed in on this browser.">
        <div>
          <button type="button" className="eli-btn eli-btn-secondary" disabled={busy} onClick={() => void endSession()}>
            <Icon name="logout" />Sign out
          </button>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </Section>
    </div>
  )
}
