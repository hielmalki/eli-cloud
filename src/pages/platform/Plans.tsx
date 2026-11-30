import { InDevelopment } from '../../components/InDevelopment'
import { useInDevelopment } from '../../components/useInDevelopment'

// Quelle: Architektur-Atlas, Seite 19. `built` steht für ●, alles andere ist geplant (○).
const plans = [
  {
    name: 'Free',
    price: '€0',
    unit: 'one builder, one app',
    features: [
      { text: 'Up to 3 viewers with an eli Cloud account', built: true },
      { text: 'Every app is private', built: true },
      { text: 'Sign-in with a second step', built: true },
      { text: 'Hosted in Frankfurt', built: true },
      { text: 'Monthly usage limits', built: false },
    ],
  },
  {
    name: 'Pro',
    price: '€19',
    unit: 'per builder and month',
    features: [
      { text: 'Unlimited viewers, never charged', built: true },
      { text: 'Owner and member roles', built: true },
      { text: '10 apps per builder', built: false },
      { text: 'App data storage', built: false },
      { text: 'Sharing with an expiry date', built: false },
    ],
  },
  {
    name: 'Enterprise',
    price: 'From €500',
    unit: 'per month, yearly contract',
    features: [
      { text: 'Everything in Pro', built: false },
      { text: 'Single sign-on and SCIM', built: false },
      { text: 'Audit export', built: false },
      { text: 'Region per team', built: false },
      { text: 'Support with response times', built: false },
    ],
  },
]

export function Plans() {
  const notify = useInDevelopment()

  return (
    <div className="eli-page">
      <header className="eli-page-head">
        <div>
          <h1 className="eli-page-title">Plans</h1>
          <p className="eli-muted">Proposal. Prices are net and not final. Nothing is charged today.</p>
        </div>
        <InDevelopment />
      </header>
      <div className="plan-grid">
        {plans.map(plan => (
          <section className="eli-card eli-card-pad plan-card" key={plan.name} aria-label={`${plan.name} plan`}>
            <h2 className="eli-h3">{plan.name}</h2>
            <p><span className="plan-price">{plan.price}</span> <span className="eli-muted">{plan.unit}</span></p>
            <ul>
              {plan.features.map(feature => (
                <li key={feature.text}>
                  <span>{feature.text}</span>
                  <span className="eli-muted">{feature.built ? 'Available' : 'Planned'}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="eli-btn eli-btn-secondary eli-btn-block" onClick={() => notify(`The ${plan.name} plan`)}>
              Choose {plan.name}
            </button>
          </section>
        ))}
      </div>
    </div>
  )
}
