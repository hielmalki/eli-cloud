import { LineIcon, PeopleList } from './parts'
import { heroPeople } from './landingContent'
import { WaitlistForm } from './WaitlistForm'

export function Hero() {
  return (
    <div className="eli-hero">
      <div className="eli-wrap">
        <p className="eli-beta"><i></i>Private beta · free while we build it with you</p>
        <h1>Small software, shared like <span>a&nbsp;doc.</span></h1>
        <p className="eli-lead">
          You built a tool with Codex or Claude Code. Eli Cloud turns it into a private link your colleagues can open.
          No AWS console, no Docker, no login code to write.
        </p>

        <WaitlistForm
          source="hero"
          note="Sign-up isn’t open yet. We’ll email you as soon as the platform is ready. No credit card."
        />

        <div className="eli-demo" aria-label="Example: from a message to a shared app">
          <figure className="eli-panel">
            <figcaption className="eli-panel-label">
              <span>Your message to Codex</span>
              <span>1 of 2</span>
            </figcaption>
            <pre className="eli-msg">
              {'Connect this app to my Eli Cloud project\n"Expense tracker" and publish it.\n\nUse the one-time key '}
              <mark>eli_ot_7Kq2…</mark>
              {'\nCheck that it runs first, and tell me\nif anything is missing.'}
            </pre>
          </figure>

          <figure className="eli-panel eli-result">
            <figcaption className="eli-visually-hidden">What you get</figcaption>
            <span className="eli-result-status"><i></i>Live · 2 of 2</span>
            <h3>Expense tracker</h3>
            <a className="eli-result-url" href="#how">expense-tracker.eli.cloud</a>
            <PeopleList people={heroPeople} />
            <p className="eli-private">
              <LineIcon name="lock" size={14} />
              Only these three can open it. The link alone does nothing.
            </p>
          </figure>
        </div>
      </div>
    </div>
  )
}
