import { Icon } from '../../components/Icon'

export function FeatureGallery() {
  return (
    <section className="features shell" id="possibilities" aria-labelledby="features-title">
      <div className="section-intro">
        <p className="eyebrow">
          From your editor to everyone else
        </p>
        <h2 id="features-title">
          Keep the idea small.
          <br />
          Let it go further.
        </h2>
        <p>
          A home for your team’s little problem-solvers.
          <br />
          From the first connection to the shared link.
        </p>
      </div>
      <div className="feature-grid">
        <article className="feature connect-tile">
          <div className="tile-copy">
            <span className="eyebrow">
              Connect
            </span>
            <h3>
              Keep your favourite
              <br />
              coding companion.
            </h3>
            <p>
              Bring the tools you build with Claude Code or Codex.
            </p>
          </div>
          <div className="connection-art" aria-label="Illustration of connecting an AI coding tool">
            <div className="editor-bar">
              <span className="terminal-symbol">
                {'>_'}
              </span>
              Your coding tool
              <span className="editor-light">
              </span>
            </div>
            <div className="terminal-content">
              <p className="terminal-comment">
                A good place to pick up where you left off.
              </p>
              <p>
                <span className="terminal-prompt">
                  ›
                </span>
                Share this project with my team.
              </p>
              <div className="terminal-response">
                <span className="brand-mark small">
                </span>
                <div>
                  eli Cloud
                  <small>
                    Your project has a place to go.
                  </small>
                </div>
              </div>
              <span className="terminal-cursor" aria-hidden="true">
              </span>
            </div>
          </div>
          <p className="art-caption">
            Illustrative connection flow
          </p>
        </article>
        <article className="feature publish-tile">
          <div className="tile-copy">
            <span className="eyebrow">
              Publish
            </span>
            <h3>
              A little app.
              <br />
              Its own front door.
            </h3>
            <p>
              Give your project a place your team can open.
            </p>
          </div>
          <div className="publish-art">
            <div className="app-stamp">
              <span aria-hidden="true">
                ▦
              </span>
              <strong>
                Launch room
              </strong>
              <small>
                Your team’s launch, together.
              </small>
            </div>
            <div className="link-slip">
              <Icon name="external" />
              <span>
                launch-room.example
              </span>
              <span className="live-label">
                Live
              </span>
            </div>
            <div className="publish-footnote">
              <span>
                Built with your AI tool
              </span>
              <span>
                Shared with your people
              </span>
            </div>
          </div>
        </article>
        <article className="feature access-tile">
          <div className="tile-copy">
            <span className="eyebrow">
              Share
            </span>
            <h3>
              Your app.
              <br />
              Your guest list.
            </h3>
            <p>
              Choose the people who can open your project.
            </p>
          </div>
          <div className="access-art">
            <div className="access-orbit">
              <span className="orbit-person orbit-one">
                JD
              </span>
              <span className="orbit-person orbit-two">
                AL
              </span>
              <span className="orbit-person orbit-three">
                MK
              </span>
              <div className="access-center">
                <Icon name="lock" />
                <strong>
                  Launch room
                </strong>
                <small>
                  Only the people you choose
                </small>
              </div>
            </div>
          </div>
        </article>
        <article className="feature workspace-tile">
          <div className="tile-copy">
            <span className="eyebrow">
              Together
            </span>
            <h3>
              Less “where’s that link?”
              <br />
              More getting on with it.
            </h3>
            <p>
              A shared home for the small tools your team uses.
            </p>
          </div>
          <div className="mini-apps">
            <div className="mini-app mini-expenses">
              <span className="mini-app-label">
                Expense tracker
              </span>
              <div className="expense-amount">
                $248
                <span>
                  .00
                </span>
              </div>
              <small>
                Team expenses this month
              </small>
              <div className="mini-bars" aria-hidden="true">
                <i>
                </i>
                <i>
                </i>
                <i>
                </i>
                <i>
                </i>
                <i>
                </i>
                <i>
                </i>
                <i>
                </i>
              </div>
            </div>
            <div className="mini-app mini-time">
              <span className="mini-app-label">
                Time off
              </span>
              <strong>
                A little
                <br />
                breathing room.
              </strong>
              <div className="mini-calendar" aria-hidden="true">
                <span>
                  M
                </span>
                <span>
                  T
                </span>
                <span>
                  W
                </span>
                <span>
                  T
                </span>
                <span>
                  F
                </span>
                <b>
                  24
                </b>
                <b>
                  25
                </b>
                <b>
                  26
                </b>
                <b>
                  27
                </b>
                <b>
                  28
                </b>
              </div>
            </div>
          </div>
          <p className="art-caption">
            Example team tools
          </p>
        </article>
      </div>
    </section>
  )
}
