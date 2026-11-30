import { Link } from 'react-router-dom'
import { Icon, type IconName } from '../../components/Icon'
import { useInDevelopment } from '../../components/useInDevelopment'

const planned: { title: string; text: string; icon: IconName; dashed?: boolean }[] = [
  { title: 'Drop files to publish', text: 'Drop a folder or a .zip, with no AI tool in between.', icon: 'upload', dashed: true },
  { title: 'Import from Git', text: 'Connect a repository and publish from it.', icon: 'git' },
]

/** Die drei Wege, auf denen eine App zu eli Cloud kommt. Nur der erste ist gebaut. */
export function HomeEntries({ name }: { name: string }) {
  const notify = useInDevelopment()

  return (
    <div className="home-top">
      <div className="eli-greeting">
        <h1>Your apps live here{name && `, ${name}`}.</h1>
        <p>Bring a new one in, or open one that’s already here.</p>
      </div>
      <div className="eli-entries">
        <Link className="eli-entry is-primary" to="/projects/new">
          <span className="eli-entry-head">
            <span className="eli-entry-icon" aria-hidden="true"><Icon name="terminal" large /></span>
            <span className="eli-entry-title">Connect your AI tool</span>
          </span>
          <span className="eli-entry-text">Paste one message into Claude Code or Codex. It uploads your app.</span>
        </Link>
        {planned.map(entry => (
          <button type="button" className={`eli-entry${entry.dashed ? ' is-dashed' : ''}`} key={entry.title} onClick={() => notify(entry.title)}>
            <span className="eli-entry-mark"><span className="eli-badge eli-badge-neutral eli-badge-plain">Coming soon</span></span>
            <span className="eli-entry-head">
              <span className="eli-entry-icon" aria-hidden="true"><Icon name={entry.icon} large /></span>
              <span className="eli-entry-title">{entry.title}</span>
            </span>
            <span className="eli-entry-text">{entry.text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
