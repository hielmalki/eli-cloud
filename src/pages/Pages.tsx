import { InDevelopment } from '../components/InDevelopment'
import { Icon } from '../components/Icon'

export function ComingSoon({ title }: { title: string }) {
  return (
    <div className="eli-page eli-page-narrow">
      <header className="eli-page-head"><h1 className="eli-page-title">{title}</h1></header>
      <section className="eli-card eli-card-pad app-panel" aria-label={title}>
        <Icon name="support" large />
        <InDevelopment />
        <p>This page is not available yet.</p>
      </section>
    </div>
  )
}
