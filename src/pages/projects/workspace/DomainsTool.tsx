import { useState } from 'react'
import type { SetupProject } from '../setupModel'
import { hostOf, isLive } from './workspaceModel'

/** Werkzeug "Domains": die eli-cloud.app-Adresse. Eigene Domains kommen später. */
export function DomainsTool({ project }: { project: SetupProject }) {
  const [linkCopied, setLinkCopied] = useState(false)
  const appHost = hostOf(project.app_url)
  const live = isLive(project)

  function copyLink() {
    try {
      navigator.clipboard?.writeText(project.app_url!).catch(() => {})
    } catch {
      /* Ohne Zwischenablage bleibt die Adresse zum Abschreiben sichtbar. */
    }
    setLinkCopied(true)
  }

  return (
    <section className="eli-tool-body" aria-labelledby="aw-tool-title">
      <header className="eli-tool-intro">
        <h2 id="aw-tool-title">Domains</h2>
        <p>Where people open your app.</p>
      </header>

      <div className="eli-ttable">
        <div className="eli-ttable-row is-head">
          <span>Domain</span>
          <span>Registered with</span>
          <span />
        </div>
        <div className="eli-ttable-row">
          <span className="aw-ellipsis">{appHost ?? 'Appears once the app is live'}</span>
          <span className="is-quiet">eli Cloud link</span>
          <span className="aw-inline">
            <span className={`aw-dot${live ? ' is-live' : ''}`} aria-hidden="true" />
            {appHost && (
              <button type="button" className="eli-tbtn" onClick={copyLink}>
                {linkCopied ? 'Copied' : 'Copy link'}
              </button>
            )}
          </span>
        </div>
      </div>

      <div className="eli-tcard">
        <span className="eli-tcard-title">Use a domain you already own</span>
        <span className="eli-tcard-text">Attach a domain or subdomain you own, such as expenses.yourcompany.com.</span>
        <div className="eli-tnote">Coming soon. Today every app lives at its eli-cloud.app link.</div>
      </div>
    </section>
  )
}
