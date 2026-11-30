import { Link } from 'react-router-dom'

export function Register() {
  return (
    <>
      <h1 className="auth-title" id="auth-title">Registration is closed</h1>
      <p className="help">Access is by invitation only. Contact your administrator for an account.</p>
      <Link className="btn btn-secondary" to="/sign-in">Back to sign in</Link>
    </>
  )
}
