import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'

export function usePublicPage(title: string, active = true) {
  const { pathname, hash } = useLocation()
  const previousPath = useRef(pathname)

  useEffect(() => {
    const returningFromAuth = ['/sign-in', '/sign-up', '/forgot-password', '/code'].includes(previousPath.current)
    previousPath.current = pathname
    if (!active) return
    document.title = title
    if (returningFromAuth && !hash) return
    const frame = requestAnimationFrame(() => {
      const target = hash ? document.getElementById(hash.slice(1)) : null
      if (target) target.scrollIntoView()
      else window.scrollTo(0, 0)
    })
    return () => cancelAnimationFrame(frame)
  }, [title, pathname, hash, active])
}

export function ContactLink({
  children = 'Contact us',
  source = 'direct',
  topic,
  className,
}: {
  children?: ReactNode
  source?: 'direct' | 'footer' | 'pricing' | 'enterprise'
  topic?: 'general' | 'enterprise' | 'demo' | 'support'
  className?: string
}) {
  const query = new URLSearchParams({ source })
  if (topic) query.set('topic', topic)
  return <Link to={`/contact?${query}`} className={className}>{children}</Link>
}

function Wordmark() {
  return (
    <Link to="/#top" className="wordmark" aria-label="eli Cloud, home">
      <span className="brand-mark" aria-hidden="true" />
      <span>eli Cloud</span>
    </Link>
  )
}

export function PublicHeader() {
  return (
    <header className="site-header shell">
      <Wordmark />
      <nav aria-label="Main">
        <Link to="/#product">The product</Link>
        <Link to="/#possibilities">What’s possible</Link>
        <Link to="/#questions">Good to know</Link>
      </nav>
      <Link className="header-login" to="/sign-in">Sign in</Link>
    </header>
  )
}

export function PublicFooter() {
  return (
    <footer className="shell footer">
      <div>
        <Wordmark />
        <p>Small apps, shared.</p>
      </div>
      <nav className="footer-links" aria-label="Footer">
        <Link to="/#product">Try the demo</Link>
        <ContactLink source="footer" />
        <Link to="/sign-in">Sign in</Link>
        <span>© {new Date().getFullYear()} eli Cloud</span>
      </nav>
    </footer>
  )
}
