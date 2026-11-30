import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'

export function Forgot() {
  const navigate = useNavigate()
  const { service } = useAuth()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    setError('')
    setBusy(true)
    try {
      await service.requestReset(String(data.get('email') ?? ''))
      navigate('/code?purpose=reset')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      <div>
        <h1 className="auth-title" id="auth-title">Forgot password</h1>
        <p className="help" style={{ marginTop: 'var(--space-2)' }}>
          Enter your email address. We will send you a code to set a new password.
        </p>
      </div>
      <form className="auth-form" onSubmit={onSubmit} aria-busy={busy}>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="field">
          <label className="label" htmlFor="forgot-mail">Email</label>
          <input className="input input-lg" id="forgot-mail" name="email" type="email" required autoComplete="email" placeholder="name@company.com" />
        </div>
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
      </form>
      <button type="button" className="back-link" style={{ margin: 0 }} onClick={() => navigate('/sign-in')}>
        <Icon name="arrow-left" />
        Back to sign in
      </button>
    </>
  )
}
