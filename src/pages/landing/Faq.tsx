import { faqEntries } from './landingContent'

export function Faq() {
  return (
    <section className="eli-section eli-rule" id="faq" aria-labelledby="faq-h">
      <div className="eli-wrap">
        <p className="eli-eyebrow">Questions</p>
        <h2 className="eli-h2" id="faq-h">Things people ask before trying it.</h2>
        <div className="eli-faq">
          {faqEntries.map(entry => (
            <details key={entry.question}>
              <summary>
                {entry.question}
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </summary>
              <p>{entry.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
