import {
  bigCloudAsks,
  eliAsks,
  examples,
  nameMeanings,
  safetyCards,
  sharePeople,
  sharingFacts,
  steps,
} from './landingContent'
import { Avatar, LineIcon, PeopleList } from './parts'

export function ProblemSection() {
  return (
    <section className="eli-section eli-rule" aria-labelledby="problem-h">
      <div className="eli-wrap">
        <p className="eli-eyebrow">The gap</p>
        <h2 className="eli-h2" id="problem-h">Building it took an afternoon. Sharing it shouldn’t take a week.</h2>
        <p className="eli-intro">
          Big clouds were made for software with millions of users. Your sprint board has six. It doesn’t need a load balancer,
          it needs a link and a list of people.
        </p>
        <div className="eli-compare">
          <div className="eli-compare-big">
            <h3>What a big cloud asks of you</h3>
            <ul>
              {bigCloudAsks.map(item => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <div className="eli-compare-small">
            <h3>What Eli Cloud asks of you</h3>
            <ul>
              {eliAsks.map(item => <li key={item}>{item}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}

export function HowSection() {
  return (
    <section className="eli-section eli-rule" id="how" aria-labelledby="how-h">
      <div className="eli-wrap">
        <p className="eli-eyebrow">How it works</p>
        <h2 className="eli-h2" id="how-h">Three steps. The middle one is your agent’s job.</h2>
        <ol className="eli-steps">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="eli-step-number">{index + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
              <span className="eli-step-time">{step.time}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export function SharingSection() {
  return (
    <section className="eli-section eli-rule" id="sharing" aria-labelledby="share-h">
      <div className="eli-wrap eli-split">
        <div>
          <p className="eli-eyebrow">Sharing</p>
          <h2 className="eli-h2" id="share-h">If you can share a doc, you can share an app.</h2>
          <ul className="eli-facts">
            {sharingFacts.map(fact => (
              <li key={fact.title}>
                <LineIcon name={fact.icon} />
                <p><strong>{fact.title}</strong> <span>{fact.text}</span></p>
              </li>
            ))}
          </ul>
        </div>

        <div className="eli-panel eli-share-ui" aria-label="Example of the share screen">
          <h3>Who can open Sprint board</h3>
          <div className="eli-share-row" aria-hidden="true">
            <span className="eli-fake-input">anna.bergmann@acme.com<span className="eli-caret"></span></span>
            <span className="eli-btn eli-btn-primary">Give access</span>
          </div>
          <PeopleList people={sharePeople} />
          <p className="eli-private">No email is sent. It shows up in their project list.</p>
        </div>
      </div>
    </section>
  )
}

export function SafetySection() {
  return (
    <section className="eli-section eli-rule" id="safety" aria-labelledby="safe-h">
      <div className="eli-wrap">
        <p className="eli-eyebrow">Safety</p>
        <h2 className="eli-h2" id="safe-h">Built for code nobody reviewed line by line.</h2>
        <p className="eli-intro">
          Agents write a lot of code quickly, and colleagues who aren’t engineers will share it. So we treat every app as untrusted
          and fence it in, instead of hoping it behaves.
        </p>
        <div className="eli-safe">
          {safetyCards.map(card => (
            <div key={card.title}>
              <h3>{card.title}</h3>
              <p>{card.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

export function ExamplesSection() {
  return (
    <section className="eli-section eli-rule" aria-labelledby="ex-h">
      <div className="eli-wrap">
        <p className="eli-eyebrow">What people put on it</p>
        <h2 className="eli-h2" id="ex-h">Tools that would never get a budget, but save an hour every week.</h2>
        <ul className="eli-examples">
          {examples.map(example => (
            <li key={example.title}>
              <h3>{example.title}</h3>
              <p>{example.text}</p>
              <span className="eli-who">
                <span className="eli-stack">
                  {example.people.map(person => <Avatar key={person.initials} person={person} />)}
                </span>
                {example.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

export function NameSection() {
  return (
    <section className="eli-section eli-rule" aria-labelledby="name-h">
      <div className="eli-wrap eli-name">
        <div>
          <p className="eli-eyebrow">Why “Eli”</p>
          <h2 className="eli-h2" id="name-h">Named after my son, and what this is for.</h2>
        </div>
        <div className="eli-name-story">
          <ul className="eli-acronyms">
            {nameMeanings.map(meaning => (
              <li key={meaning.note}>
                <span>
                  {meaning.letters.map(([capital, rest]) => (
                    <span key={capital}><b>{capital}</b>{rest}</span>
                  ))}
                </span>
                <small>{meaning.note}</small>
              </li>
            ))}
          </ul>
          <p>
            Kids build things for an audience of one or two, and they’re proud of every one of them. Most of the tools agents help
            us build are the same: small, personal, made for a handful of people. They deserve better than living on localhost.
          </p>
        </div>
      </div>
    </section>
  )
}
