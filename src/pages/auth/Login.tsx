import { authDestination } from '../../auth/returnTo'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'

export function Login() {
  const navigate = useNavigate()
  const { signIn } = useAuth()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    setError('')
    setBusy(true)
    try {
      const next = await signIn(String(data.get('email') ?? ''), String(data.get('password') ?? ''))
      navigate(next.user ? authDestination() : '/code')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      <div>
        <h1 className="auth-title" id="auth-title">Sign in</h1>
        <p className="help" style={{ marginTop: 'var(--space-2)' }}>
          Sign in with your email address.
        </p>
      </div>
      <form className="auth-form" onSubmit={onSubmit} aria-busy={busy}>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="field">
          <label className="label" htmlFor="login-mail">Email</label>
          <input className="input input-lg" id="login-mail" name="email" type="email" required autoComplete="email" placeholder="name@company.com" />
        </div>
        <div className="field">
          <div className="label-row">
            <label className="label" htmlFor="login-pw">Password</label>
            <button type="button" className="link-btn" onClick={() => navigate('/forgot-password')}>
              Forgot password?
            </button>
          </div>
          <input className="input input-lg" id="login-pw" name="password" type="password" required autoComplete="current-password" />
        </div>
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="divider" />
      <p className="help">Access is by invitation only. Contact your administrator for an account.</p>
    </>
  )
}
