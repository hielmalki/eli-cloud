import { useState } from 'react'
import { useCopy } from '../../../components/useCopy'
import { useInDevelopment } from '../../../components/useInDevelopment'
import { projectDate } from '../projectDate'
import type { Publication } from '../publication'
import type { SetupProject } from '../setupModel'
import { deployMessage } from '../agentMessage'
import { useCopyMessage } from '../useCopyMessage'
import { PublishButton, type PublishAction } from './PublishButton'
import { WorkIcon } from './WorkIcon'
import { historyOf, hostOf, isLive, statusText, type AccessMode } from './workspaceModel'

const plannedModes: Partial<Record<AccessMode, string>> = {
  password: 'Password access',
  public: 'Public access',
}

type Props = {
  project: SetupProject
  publication: Publication
  action: PublishAction
  mode: AccessMode
  onMode: (mode: AccessMode) => void
  /** Die Version, die in dieser Sitzung gerade veröffentlicht wurde. */
  justPublished: number | null
  publishError: string
  onPeople: () => void
}

/** Werkzeug "Publish": Stand, wer die App öffnen darf, Link, Verlauf und erneutes Veröffentlichen. */
export function PublishTool({ project, publication, action, mode, onMode, justPublished, publishError, onPeople }: Props) {
  const copy = useCopy()
  const notify = useInDevelopment()
  const message = useCopyMessage()
  const [messageCopied, setMessageCopied] = useState(false)

  const live = isLive(project)
  const { failed, step, version } = publication
  const canPublish = project.capabilities?.mcp !== false
  const events = historyOf(project)
  const appHost = hostOf(project.app_url)

  function chooseMode(next: AccessMode) {
    onMode(next)

    // Passwort und öffentlicher Zugang stehen im Entwurf, das Backend kennt sie noch nicht.
    const planned = plannedModes[next]
    if (planned) {
      notify(planned)
    }
  }

  async function copyPublishMessage() {
    const copied = await message.copyMessage(deployMessage(project))
    setMessageCopied(copied)
  }

  return (
    <section className="eli-tool-body" aria-labelledby="aw-tool-title">
      <header className="eli-tool-intro">
        <h2 id="aw-tool-title">{live ? 'Republish' : 'Publish'}</h2>
        <p>Put the newest version online and choose who can open it.</p>
      </header>

      <div className="eli-tcard">
        <dl className="eli-facts-grid">
          <dt>Status</dt>
          <dd>
            <span className={`aw-dot${live ? ' is-live' : ''}${failed ? ' is-failed' : ''}`} aria-hidden="true" />
            <span role="status">{statusText(project, publication)}</span>
          </dd>

          <dt><label htmlFor="aw-vis">Who</label></dt>
          <dd>
            <select
              id="aw-vis"
              className="eli-select aw-full"
              value={mode}
              onChange={event => chooseMode(event.target.value as AccessMode)}
            >
              <option value="private">Private · people you add</option>
              <option value="password">With a password</option>
              <option value="public">Public · anyone with the link</option>
            </select>
          </dd>

          {mode === 'password' && (
            <>
              <dt><label htmlFor="aw-pw">Password</label></dt>
              <dd>
                <input id="aw-pw" className="eli-select aw-full" type="password" placeholder="Set a password" autoComplete="new-password" />
              </dd>
            </>
          )}

          <dt>Link</dt>
          <dd>
            {appHost ? (
              <>
                <code>{appHost}</code>
                <button
                  type="button"
                  className="eli-btn eli-btn-ghost eli-btn-icon"
                  aria-label="Copy link"
                  onClick={() => copy(project.app_url!, 'Link copied')}
                >
                  <WorkIcon name="copy" />
                </button>
              </>
            ) : (
              <span className="aw-quiet">Appears once the app is live</span>
            )}
          </dd>
        </dl>

        {justPublished !== null && (
          <div className="aw-ok" role="status">
            <span className="aw-ok-line"><WorkIcon name="check" />Version {justPublished} is live.</span>
            <span className="aw-ok-next">Now add the people it’s for.</span>
            <button type="button" className="eli-btn eli-btn-quiet eli-btn-sm aw-ok-btn" onClick={onPeople}>Add people</button>
          </div>
        )}

        {failed && (
          <div className="cm-error" role="alert">
            <b>{step === 2 ? `Version ${version} didn’t build.` : `Version ${version} didn’t go live.`}</b>
            <span>{publication.error ?? 'Ask your AI tool to publish a corrected version.'}</span>
          </div>
        )}

        <div className="aw-end">
          <PublishButton action={action} />
        </div>

        {publishError && <p className="eli-error" role="alert">{publishError}</p>}
        {!canPublish && <span className="eli-tcard-text">AI connections are unavailable in this environment.</span>}
      </div>

      {events.length > 0 && (
        <div className="eli-tcard">
          <span className="eli-tcard-title">History</span>
          <ul className="aw-log" aria-label="History">
            {events.map(event => (
              <li key={event.id}>
                <WorkIcon name="check" />
                <span><b>{event.what}</b><br />{projectDate.format(new Date(event.when))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canPublish && project.releaseReview && (
        <div className="eli-tcard">
          <span className="eli-tcard-title">Changed something?</span>
          <span className="eli-tcard-text">Ask your AI tool to publish again. The live version keeps running until the new one is ready.</span>
          <button
            type="button"
            className="eli-btn eli-btn-quiet eli-btn-sm aw-start"
            onClick={() => void copyPublishMessage()}
          >
            <WorkIcon name="copy" />
            {messageCopied ? 'Copied. Paste it into your tool' : 'Copy publish message'}
          </button>
          {message.error && (
            <>
              <p className="eli-error" role="alert">{message.error}</p>
              <div className="eli-message">{deployMessage(project)}</div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
