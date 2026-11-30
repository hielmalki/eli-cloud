import { Component, type ErrorInfo, type ReactNode } from 'react'
import { logger } from './logger'

const log = logger.child('ErrorBoundary')

type Props = { children: ReactNode }
type State = { error: Error | null }

// Catches a render-time error anywhere below it. Without this, React unmounts the
// whole tree and the page goes blank with nothing but a console error.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    log.error('render failed', { error, componentStack: info.componentStack })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="ssc" data-theme="light">
        <main className="auth"><div className="auth-card">
          <p role="alert">Something went wrong. Reloading the page usually fixes this.</p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
        </div></main>
      </div>
    )
  }
}
