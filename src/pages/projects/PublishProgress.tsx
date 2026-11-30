import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { agentName, done, stepRows, steps, type Publication, type StepRow } from './publication'
import type { SetupProject } from './setupModel'

const segmentLabels = ['Connect', 'Upload', 'Building', 'Preparing']

function headline(project: SetupProject, publication: Publication) {
  const { step, failed, version, waitingForBuild } = publication
  const agent = agentName(project)

  if (failed) {
    return {
      title: step === 2 ? `Version ${version} didn’t build` : `Version ${version} didn’t start`,
      text: project.setup?.activeDeploymentId ? 'The earlier version stays live.' : 'Nothing went online.',
    }
  }
  if (step === done && publication.previewReady) {
    return {
      title: `Version ${version} is ready to preview`,
      text: 'Click through it, then publish it. Nobody else sees it before that.',
    }
  }
  if (step === done) return { title: `Version ${version} is live`, text: 'Now add the people it’s for.' }
  if (waitingForBuild) {
    return {
      title: 'Release uploaded',
      text: project.capabilities?.releaseBuild ? 'Release uploaded and ready to build.' : 'Release uploaded. Build is not available yet.',
    }
  }
  if (step === 3) return { title: `Preparing version ${version}`, text: 'The new version is checked before you see the preview.' }
  if (step === 2) return { title: `Building version ${version}`, text: `Your app is uploaded. eli Cloud is building it now.` }
  if (step === 1) return { title: 'Waiting for the upload', text: `${agent === 'your AI tool' ? 'Your AI tool' : agent} is connected. Your app arrives in a moment.` }
  return { title: 'Waiting for your AI tool', text: 'Paste the message into Claude Code or Codex.' }
}

function StepIcon({ state }: { state: StepRow['state'] }) {
  if (state === 'is-now') return <span className="eli-spin" aria-hidden="true" />
  if (state === 'is-done') return <Icon name="check" />
  if (state === 'is-failed') return <Icon name="alert" />
  return <Icon name="clock" />
}

type Props = {
  project: SetupProject
  publication: Publication
  startedAt: number | null
  now: number
  onSeeApp: () => void
}

/** Kopf, Spur und Schrittliste: das zweite Bild desselben Fensters. */
export function PublishProgress({ project, publication, startedAt, now, onSeeApp }: Props) {
  const { step, failed } = publication
  const ready = step === done && !failed
  const { title, text } = headline(project, publication)
  const rows = stepRows(project, publication, startedAt, now)

  return (
    <>
      {ready && <span className="cm-mark is-ready" aria-hidden="true"><Icon name="check" large /></span>}
      {failed && <span className="cm-mark is-failed" aria-hidden="true"><Icon name="alert" large /></span>}
      {!ready && !failed && <span className="eli-spin cm-spin" aria-hidden="true" />}
      <div className="cm-headline" role="status">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      <div className="cm-track">
        <div className="eli-progress" role="img" aria-label={rows.map(row => row.label).join(', ')}>
          {steps.map((name, index) => {
            const state = rows[index].state
            // Nur der laufende Schritt ist breit und beschriftet, wie im Entwurf.
            let label = ''
            if (state === 'is-now') label = segmentLabels[index]
            if (state === 'is-failed') label = `${name} failed`

            return (
              <span className={`eli-seg ${state}`} key={name} data-step={name}>
                <StepIcon state={state} />
                {label}
              </span>
            )
          })}
          {ready && (
            <Link className="eli-seg is-go" to={`/projects/${project.id}`} onClick={onSeeApp}>
              {publication.previewReady ? 'See preview' : 'See your app'}<Icon name="arrow-right" />
            </Link>
          )}
        </div>
        <ul className="eli-steplist" aria-label="Publishing steps">
          {rows.map((row, index) => (
            <li className={row.state} key={steps[index]} aria-current={row.state === 'is-now' ? 'step' : undefined}>
              <StepIcon state={row.state} />
              {row.label}
              <time>{row.time}</time>
            </li>
          ))}
        </ul>
      </div>
      {failed && (
        <div className="cm-error" role="alert">
          <b>{step === 2 ? 'The build did not finish.' : 'The preview could not be prepared.'}</b>
          <span>{publication.error ?? 'Ask your AI tool to publish a corrected version.'}</span>
        </div>
      )}
    </>
  )
}
