import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { authDestination, rememberProject } from './returnTo'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { HttpAuthService, type AuthService, type AuthState } from './authService'
import { logger } from '../logger'
import { UNAUTHORIZED_EVENT } from '../pages/platform/api'

const log = logger.child('AuthContext')

type AuthValue = AuthState & {
  service: AuthService
  signIn: AuthService['signIn']
  confirmCode: AuthService['confirmCode']
  signOut: () => Promise<void>
}
const EMPTY: AuthState = { user: null, challenge: null, expiresAt: null }
const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children, service, pendingView }: {
  children: ReactNode
  service?: AuthService
  pendingView?: (error: string, retry: () => void) => ReactNode
}) {
  const [svc] = useState<AuthService>(() => service ?? new HttpAuthService())
  const [state, setState] = useState<AuthState>(EMPTY)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    svc.restore().then((next) => {
      if (current) { setState(next); setReady(true); setError('') }
    }).catch((e: Error) => { if (current) setError(e.message) })
    return () => { current = false }
  }, [svc, attempt])

  useEffect(() => {
    // The server session is gone (expired or restarted): drop the local user so
    // RequireAuth sends the person back to the sign-in page.
    const handleUnauthorized = () => setState(EMPTY)
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
  }, [])

  useEffect(() => {
    // The user's id only — never the email or name, which Cognito returns in the
    // same object and which must not end up in the browser console.
    if (state.user) log.debug('session restored', { userId: state.user.id })
  }, [state.user])

  useEffect(() => {
    if (!state.expiresAt) return
    const timer = setTimeout(() => setState(EMPTY), Math.max(0, state.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [state.expiresAt])

  const signIn = useCallback<AuthService['signIn']>(async (email, password) => {
    const next = await svc.signIn(email, password)
    setState(next)
    return next
  }, [svc])
  const confirmCode = useCallback<AuthService['confirmCode']>(async (code, password) => {
    const next = await svc.confirmCode(code, password)
    setState(next)
    return next
  }, [svc])
  const signOut = useCallback(async () => {
    await svc.signOut()
    setState(EMPTY)
  }, [svc])
  const value = useMemo(() => ({ ...state, service: svc, signIn, confirmCode, signOut }), [state, svc, signIn, confirmCode, signOut])

  if (!ready && pendingView) return pendingView(error, () => {
    setError('')
    setAttempt(current => current + 1)
  })
  if (!ready) return (
    <div className="ssc" data-theme="light">
      <main className="auth"><div className="auth-card">
        {error ? <><p role="alert">{error}</p><button className="btn btn-primary" onClick={() => { setError(''); setAttempt((n) => n + 1) }}>Try again</button></> : <p role="status">Loading your session…</p>}
      </div></main>
    </div>
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth requires an AuthProvider')
  return ctx
}
export function RequireAuth() {
  const { user } = useAuth()
  const location=useLocation()
  useEffect(()=>{if(!user)rememberProject(location.pathname+location.search)},[user,location.pathname,location.search])
  return user ? <Outlet /> : <Navigate to="/sign-in" replace />
}
export function RedirectIfAuthed() {
  const { user } = useAuth()
  return user ? <Navigate to={authDestination()} replace /> : <Outlet />
}
