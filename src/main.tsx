import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { ErrorBoundary } from './ErrorBoundary'
import { logger } from './logger'
import { router } from './router'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/components.css'
import './styles/overrides.css'
import './styles/platform-design.css'
import './styles/base.css'
import './styles/eli/tokens.css'
import './styles/eli/bundle.css'
import './styles/eli/bridge.css'
import './styles/eli/app.css'

const log = logger.child('window')

// Catches what the ErrorBoundary cannot: an error outside React's render (e.g. a
// timer callback) and a rejected promise nobody awaited or caught.
window.addEventListener('error', (event) => {
  log.error('uncaught error', { error: event.error ?? event.message })
})
window.addEventListener('unhandledrejection', (event) => {
  log.error('unhandled promise rejection', { error: event.reason })
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  </StrictMode>,
)
