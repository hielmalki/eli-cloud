import { authDestination } from '../../auth/returnTo'
import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { useToast } from '../../components/Toast'
import { AuthenticatorSetup } from './AuthenticatorSetup'

export function Verify() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { service, confirmCode, challenge } = useAuth()
  const showToast = useToast()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reset = params.get('purpose') === 'reset'
  const newPassword = challenge?.kind === 'NEW_PASSWORD_REQUIRED'
  const setup = challenge?.kind === 'MFA_SETUP'

  if (!reset && !challenge) return <Navigate to="/sign-in" replace />

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    setError('')
    setBusy(true)
    try {
      const code = String(data.get('code') ?? '')
      const password = String(data.get('password') ?? '')
      if (reset) {
        await service.confirmReset(code, password)
        showToast('Password updated. Sign in with your new password.')
        navigate('/sign-in')
      } else {
        const next = await confirmCode(code, password)
        form.reset()
        if (next.user) navigate(authDestination())
      }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  async function resend() {
    setError('')
    setBusy(true)
    try { await service.resendCode(); showToast('Code sent again') }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      <div>
        <h1 className="auth-title" id="auth-title">{reset ? 'Reset password' : newPassword ? 'Set your password' : setup ? 'Set up your authenticator' : 'Two-step verification'}</h1>
        <p className="help" style={{ marginTop: 'var(--space-2)' }}>
          {reset ? 'Enter the code from your email and choose a new password.' : newPassword ? 'Replace your temporary password with a new password.' : setup ? 'Open your authenticator app and scan this QR code. Then enter the 6-digit code below.' : 'Enter the 6-digit code from your authenticator app.'}
        </p>
      </div>
      <form className="auth-form" onSubmit={onSubmit} aria-busy={busy}>
        {error && <p className="error-text" role="alert">{error}</p>}
        {setup && challenge?.setupKey && (
          <AuthenticatorSetup setupKey={challenge.setupKey} setupUri={challenge.setupUri} />
        )}
        {!newPassword && (
          <div className="field">
            <label className="label" htmlFor="verify-code">{reset ? 'Verification code' : 'Authenticator code'}</label>
            <input className="input input-lg input-code" id="verify-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} placeholder="000000" />
          </div>
        )}
        {(reset || newPassword) && (
          <div className="field">
            <label className="label" htmlFor="verify-pw">New password</label>
            <input className="input input-lg" id="verify-pw" name="password" type="password" autoComplete="new-password" required />
          </div>
        )}
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? 'Please wait…' : reset || newPassword ? 'Save password' : 'Verify'}
        </button>
      </form>
      <div className="row-between">
        <button type="button" className="back-link" style={{ margin: 0 }} onClick={() => navigate('/sign-in')}>
          <Icon name="arrow-left" /> Back to sign in
        </button>
        {reset && <button type="button" className="link-btn" onClick={resend} disabled={busy}>Resend code</button>}
      </div>
    </>
  )
}
