import { Link } from 'react-router-dom'
import { FeatureGallery } from './FeatureGallery'
import { ProductDemo } from './ProductDemo'
import { PublicHeader, PublicFooter, usePublicPage } from './PublicChrome'
import { WaitlistForm } from './WaitlistForm'
import './landing-tokens.css'
import './landing.css'

const questions = [
  {
    question: 'Do I build my app here?',
    answer: 'Build with your AI coding tool, then bring your project to eli Cloud to publish and share it.',
  },
  {
    question: 'Can I explore without an account?',
    answer: 'Yes. Click through the product preview above. To bring your own project, you’ll need an account. Access is currently by invitation.',
  },
  {
    question: 'What does the demo do?',
    answer: 'It shows the three steps of bringing an app with sample data: connect, publish, share. It doesn’t publish an app, send emails or save your changes.',
  },
  {
    question: 'Where can I find pricing?',
    answer: 'We’re still defining our plans. Join the early-access list to hear when you can bring your first project.',
  },
]

export function Landing({ active = true }: { active?: boolean }) {
  usePublicPage('eli Cloud · Small apps, shared.', active)

  return (
    <div className="eli-landing" id="top" data-theme="light">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <PublicHeader />
      <main id="main-content">
        <section className="hero shell" aria-labelledby="hero-heading">
          <p className="eyebrow">
            <span className="tiny-mark" aria-hidden="true" />
            A home for the apps you build with AI
          </p>
          <h1 id="hero-heading">Your app.<br /><span>Your whole team.</span></h1>
          <div className="hero-bottom">
            <p>You made something useful.<br />Bring it online. Let the right people in.</p>
            <div className="hero-actions">
              <div className="button-pair">
                <a className="button primary" href="#join">Bring your app</a>
                <a className="button secondary" href="#product">Try the demo</a>
              </div>
              <p className="action-note">Invitation-only for now. The demo is open to everyone.</p>
            </div>
          </div>
        </section>
        <ProductDemo />
        <FeatureGallery />
        <section className="questions shell" id="questions" aria-labelledby="questions-title">
          <div>
            <p className="eyebrow">A few things worth knowing</p>
            <h2 id="questions-title">Small steps.<br />Clear expectations.</h2>
          </div>
          <div className="question-list">
            {questions.map((item, index) => (
              <details key={item.question} open={index === 0}>
                <summary>{item.question}</summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="closing" id="join" aria-labelledby="join-heading">
          <div className="shell closing-inner">
            <span className="closing-mark" aria-hidden="true"><i /><i /><i /><i /></span>
            <p className="eyebrow">You’ve already made the useful thing.</p>
            <h2 id="join-heading">Give it a life<br />beyond your laptop.</h2>
            <p className="early-access-copy">Join the early-access list. We’ll invite you when your spot is ready.</p>
            <WaitlistForm source="footer" note="One email when you’re in. Nothing else." />
            <p className="closing-note">Already invited? <Link to="/sign-in">Sign in to bring your app.</Link></p>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  )
}
