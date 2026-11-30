import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { ToastProvider } from '../../components/Toast'
import type { RouteHandle } from '../../layout/Root'
import '../landing/landing-tokens.css'
import './auth.css'

export function AuthLayout({ children }: { children?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const matches = useMatches()
  const title = [...matches].reverse()
    .map(match => (match.handle as RouteHandle | undefined)?.title)
    .find(Boolean) ?? 'Sign in'

  useEffect(() => {
    document.title = `${title} – eli Cloud`
  }, [title])

  useEffect(() => {
    const element = dialog.current!
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()

    return () => {
      element.close()
      document.body.style.overflow = previousOverflow
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('.site-header .header-login')?.focus({ preventScroll: true })
      })
    }
  }, [])

  useEffect(() => {
    if (pathname !== '/sign-in') {
      dialog.current?.querySelector<HTMLInputElement>('input:not([type="hidden"])')?.focus()
    }
  }, [pathname])

  function close() {
    navigate('/', { replace: true })
  }

  function keepFocusInside(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return
    const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], summary',
    ) ?? []).filter(element => element.getClientRects().length > 0)
    const first = elements[0]
    const last = elements[elements.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  return (
    <dialog
      ref={dialog}
      className="ssc eli-landing eli-auth-dialog"
      data-theme="light"
      aria-labelledby="auth-title"
      onKeyDown={keepFocusInside}
      onCancel={event => {
        event.preventDefault()
        close()
      }}
    >
      <button className="auth-close" type="button" onClick={close} aria-label="Close sign in">
        <Icon name="close" />
      </button>
      <div className="auth-brand" aria-label="eli Cloud">
        <span className="brand-mark" aria-hidden="true" />
        <span>eli Cloud</span>
      </div>
      <ToastProvider>{children ?? <Outlet />}</ToastProvider>
    </dialog>
  )
}

export function AuthPending({ error, retry }: { error: string; retry: () => void }) {
  return (
    <AuthLayout>
      <h1 className="auth-title" id="auth-title">Connecting to eli Cloud</h1>
      {error ? (
        <>
          <p className="error-text" role="alert">{error}</p>
          <button className="btn btn-primary" onClick={retry}>Try again</button>
        </>
      ) : <p className="help" role="status">Loading your session…</p>}
    </AuthLayout>
  )
}
