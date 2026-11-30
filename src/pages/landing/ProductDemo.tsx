import { useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../../components/Icon'
import './product-demo.css'

type StepId = 'bring' | 'publish' | 'share'

const steps: { id: StepId; label: string }[] = [
  { id: 'bring', label: 'Bring it' },
  { id: 'publish', label: 'Publish' },
  { id: 'share', label: 'Share' },
]

const badges: Record<StepId, { text: string; tone: string }> = {
  bring: { text: 'Waiting', tone: 'neutral' },
  publish: { text: 'Building', tone: 'building' },
  share: { text: 'Live', tone: 'live' },
}

const expenses = [
  { what: 'Train to Hamburg', who: 'Jamie', amount: '€89.00' },
  { what: 'Client lunch', who: 'Alex', amount: '€64.50' },
  { what: 'Printer paper', who: 'Morgan', amount: '€18.90' },
  { what: 'Taxi to the airport', who: 'Jamie', amount: '€75.60' },
]

/** Produktvorschau mit Beispieldaten. Sie ruft nichts auf und speichert nichts. */
export function ProductDemo() {
  const [step, setStep] = useState<StepId>('share')
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!direction) return
    event.preventDefault()
    const current = steps.findIndex(item => item.id === step)
    const next = (current + direction + steps.length) % steps.length
    setStep(steps[next].id)
    tabs.current[next]?.focus()
  }

  return (
    <section className="demo-section shell" id="product" aria-labelledby="demo-heading">
      <div className="demo-intro">
        <h2 id="demo-heading">This is where your app lives.</h2>
        <p>Bring it, publish it, share it. Click through the three steps.</p>
      </div>
      <div className="demo-steps" role="tablist" aria-label="Product preview steps" onKeyDown={onKeyDown}>
        {steps.map((item, index) => (
          <button
            type="button"
            role="tab"
            id={`demo-tab-${item.id}`}
            key={item.id}
            ref={element => { tabs.current[index] = element }}
            aria-selected={step === item.id}
            aria-controls="demo-preview"
            tabIndex={step === item.id ? 0 : -1}
            onClick={() => setStep(item.id)}
          >
            <span aria-hidden="true">{index + 1}</span>
            {item.label}
          </button>
        ))}
      </div>
      <div className="eli-window">
        <div className="eli-window-bar">
          <span className="eli-window-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="eli-window-address"><Icon name="lock" />eli-cloud.com/apps/expense-tracker</span>
          <span className="eli-window-label">Product preview · sample data</span>
        </div>
        <div className="demo-app eli eli-app" id="demo-preview" role="tabpanel" aria-labelledby={`demo-tab-${step}`}>
          <DemoSidebar />
          <div className="eli-main demo-main">
            <div className="eli-topbar">
              <span className="eli-topbar-title">
                <span className="eli-glyph" aria-hidden="true">€</span>
                Expense tracker
                <span className={`eli-badge eli-badge-${badges[step].tone}`}>{badges[step].text}</span>
              </span>
              <span className="eli-topbar-end" aria-hidden="true">
                <span className="eli-btn eli-btn-quiet eli-btn-sm"><Icon name="external" />Open app</span>
                <span className="eli-btn eli-btn-primary eli-btn-sm">Share</span>
              </span>
            </div>
            <div className="eli-workspace">
              <div className="eli-activity"><DemoActivity step={step} /></div>
              <div className="eli-preview">
                <div className="eli-preview-bar">
                  <Icon name="lock" />
                  <span className="eli-preview-url">expense-tracker.eli-cloud.app</span>
                </div>
                <div className="eli-preview-stage"><DemoStage step={step} /></div>
              </div>
            </div>
            {step === 'share' && <DemoShare />}
          </div>
        </div>
      </div>
      <div className="demo-caption">
        <p>The eli Cloud workspace, with sample people and a sample app.</p>
        <p>Nothing here publishes an app, sends an email or saves your clicks.</p>
      </div>
    </section>
  )
}

function DemoSidebar() {
  return (
    <div className="eli-side" aria-hidden="true">
      <div className="eli-side-top">
        <span className="eli-side-space">
          <span className="eli-mark eli-mark-xs" />
          <span><b>Personal</b><small>eli Cloud</small></span>
        </span>
      </div>
      <span className="eli-btn eli-btn-quiet eli-btn-sm eli-side-new"><Icon name="plus" />Bring an app</span>
      <div className="eli-side-nav">
        <span className="eli-side-item"><Icon name="home" />Home</span>
        <span className="eli-side-item is-active"><Icon name="projects" />Apps</span>
        <span className="eli-side-item"><Icon name="team" />People</span>
      </div>
      <span className="eli-side-label">Recent</span>
      <span className="eli-side-app is-active"><span className="eli-glyph">€</span><span>Expense tracker</span></span>
      <span className="eli-side-app"><span className="eli-glyph eli-glyph-sage">◷</span><span>Time off</span></span>
      <div className="eli-side-foot"><span className="eli-avatar eli-avatar-sm">JD</span><span>Jamie Davis</span></div>
    </div>
  )
}

function DemoEvent({ title, time }: { title: string; time: string }) {
  return (
    <div className="eli-event">
      <span className="eli-event-icon"><Icon name="check" /></span>
      <span><b>{title}</b><span className="demo-time">{time}</span></span>
    </div>
  )
}

function DemoActivity({ step }: { step: StepId }) {
  if (step === 'bring') {
    return (
      <>
        <DemoEvent title="Expense tracker created" time="Private, only you" />
        <div className="eli-step-card is-current">
          <div className="eli-step-head"><span className="eli-step-title">Connect your AI coding tool</span></div>
          <p>Paste this message into Claude Code or Codex, in your app’s folder.</p>
          <div className="eli-message">
            Publish this app on my eli Cloud project "Expense tracker". Run exactly this one command from the app folder… <span className="eli-secret">one-time key, created when you copy</span>
          </div>
          <span className="eli-btn eli-btn-primary eli-btn-block" aria-hidden="true"><Icon name="copy" />Copy message</span>
        </div>
      </>
    )
  }

  if (step === 'publish') {
    return (
      <>
        <DemoEvent title="Claude Code connected" time="Just now" />
        <div className="eli-step-card is-current">
          <div className="eli-step-head"><span className="eli-step-title">Publishing version 1</span></div>
          <div className="eli-progress" role="img" aria-label="Upload done, building now, go live waiting">
            <span className="eli-seg is-done"><Icon name="check" /></span>
            <span className="eli-seg is-now">Building</span>
            <span className="eli-seg" />
          </div>
          <ul className="eli-steplist">
            <li className="is-done"><Icon name="check" />Upload received · 46 files</li>
            <li className="is-now">Building</li>
            <li>Go live</li>
          </ul>
        </div>
      </>
    )
  }

  return (
    <>
      <DemoEvent title="Claude Code connected" time="Today, 14:02" />
      <div className="eli-step-card">
        <div className="eli-step-head"><span className="eli-step-title">Version 1 is live</span></div>
        <div className="eli-progress" role="img" aria-label="Version 1 is live">
          <span className="eli-seg is-done"><Icon name="check" /></span>
          <span className="eli-seg is-done"><Icon name="check" /></span>
          <span className="eli-seg is-live">Live</span>
        </div>
      </div>
      <DemoEvent title="Shared with Alex Lee" time="Today, 14:10" />
    </>
  )
}

function DemoStage({ step }: { step: StepId }) {
  if (step !== 'share') {
    return (
      <div className="eli-preview-empty">
        <b>{step === 'bring' ? 'Waiting for Claude Code or Codex…' : 'Building version 1'}</b>
        <span className="demo-note">
          {step === 'bring'
            ? 'Your app appears here as soon as your AI coding tool has uploaded it.'
            : 'It goes live at its own link when the build is ready. You can leave this page.'}
        </span>
      </div>
    )
  }

  return (
    <div className="demo-sample">
      <p className="demo-note">Team expenses · November</p>
      <p className="demo-total">€248<small>.00</small></p>
      {expenses.map(expense => (
        <div className="demo-row" key={expense.what}>
          <span>{expense.what}</span>
          <span className="demo-note">{expense.who}</span>
          <b>{expense.amount}</b>
        </div>
      ))}
    </div>
  )
}

function DemoShare() {
  return (
    <div className="eli-popover demo-share" role="group" aria-label="Share Expense tracker, sample">
      <b>Share Expense tracker</b>
      <div className="eli-access is-selected">
        <Icon name="lock" />
        <span className="eli-access-text"><b>Only people you add</b><span>They sign in with their eli Cloud account.</span></span>
      </div>
      <div className="eli-people">
        <div className="eli-person">
          <span className="eli-avatar eli-avatar-sm" aria-hidden="true">JD</span>
          <span className="eli-person-text"><b>Jamie Davis</b></span>
          <span className="eli-person-role">Owner</span>
        </div>
        <div className="eli-person">
          <span className="eli-avatar eli-avatar-sm eli-avatar-sage" aria-hidden="true">AL</span>
          <span className="eli-person-text"><b>Alex Lee</b></span>
          <span className="eli-person-role">Can open</span>
        </div>
      </div>
    </div>
  )
}
