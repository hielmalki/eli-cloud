import { useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { TurnstileWidget, type TurnstileHandle } from '../../components/TurnstileWidget'
import { turnstileSiteKey } from '../../components/turnstile'
import { PublicHeader, PublicFooter, usePublicPage } from './PublicChrome'
import { ContactSubmissionError, contactTopics, sendContactInquiry, type ContactSource, type ContactTopic } from './contactApi'
import './landing-tokens.css'
import './landing.css'
import './contact.css'

export function Contact() {
  usePublicPage('Contact us · eli Cloud')
  const [params] = useSearchParams()
  const initialTopic = params.get('topic')
  const sourceParam = params.get('source')
  const source: ContactSource = sourceParam === 'footer' || sourceParam === 'pricing' || sourceParam === 'enterprise'
    ? sourceParam : 'direct'
  const [topic, setTopic] = useState<ContactTopic>(
    contactTopics.find(item => item.value === initialTopic)?.value ?? 'general',
  )
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const turnstile = useRef<TurnstileHandle>(null)
  const successHeading = useRef<HTMLHeadingElement>(null)
  const errorMessage = useRef<HTMLParagraphElement>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    const form = event.currentTarget
    if (!form.reportValidity()) return
    const fields = new FormData(form)
    const field = (name: string) => String(fields.get(name) ?? '').trim()
    if (turnstileSiteKey && !turnstileToken) {
      setError('We’re still checking your browser. Please try again in a moment.')
      setStatus('failed')
      requestAnimationFrame(() => errorMessage.current?.focus())
      return
    }
    submitting.current = true
    setStatus('sending')
    setError('')

    try {
      await sendContactInquiry({
        firstName: field('firstName'),
        lastName: field('lastName'),
        email: field('email'),
        company: field('company'),
        topic,
        message: field('message'),
        source,
        website: field('website'),
        turnstileToken: turnstileToken || undefined,
      })
      setStatus('sent')
      requestAnimationFrame(() => successHeading.current?.focus())
    } catch (failure) {
      setError(failure instanceof ContactSubmissionError
        ? failure.message
        : 'Your message couldn’t be sent. Please try again in a moment.')
      setStatus('failed')
      // Ein Token gilt nur einmal, auch nach einem Fehler braucht der nächste Versuch ein neues.
      turnstile.current?.reset()
      requestAnimationFrame(() => errorMessage.current?.focus())
    } finally {
      submitting.current = false
    }
  }

  return (
    <div className="eli-landing contact-page" id="top" data-theme="light">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <PublicHeader />
      <main id="main-content" className="contact-main shell">
        <div className="contact-intro">
          <p className="eyebrow"><span className="tiny-mark" aria-hidden="true" />Let’s talk</p>
          <h1>Small tools.<br /><span>Big conversations.</span></h1>
          <p className="contact-lead">A question, a team use case, or a little idea you’d like to share. We’d love to hear it.</p>
          <div className="contact-note">
            <span className="brand-mark" aria-hidden="true" />
            <p>Tell us what you’re working on.<br /><span>We’ll take it from there.</span></p>
          </div>
          <Link className="contact-demo-link" to="/#product">Want a first look? Try the interactive demo.</Link>
        </div>
        <section className="contact-card" aria-labelledby="contact-form-title">
          {status === 'sent' ? (
            <div className="contact-success">
              <span className="contact-success-mark"><Icon name="check" /></span>
              <p className="eyebrow">Message sent</p>
              <h2 id="contact-form-title" tabIndex={-1} ref={successHeading}>Thanks for reaching out.</h2>
              <p>Your message is on its way to us. We’ll reply to the email address you provided.</p>
              <Link className="button primary" to="/">Back to eli Cloud</Link>
            </div>
          ) : (
            <>
              <div className="contact-form-heading">
                <p className="eyebrow">Contact eli Cloud</p>
                <h2 id="contact-form-title">What’s on your mind?</h2>
                <p>Tell us a little about yourself and how we can help.</p>
              </div>
              <form onSubmit={submit} aria-busy={status === 'sending'}>
                <fieldset disabled={status === 'sending'}>
                  <legend className="eli-visually-hidden">Your contact details and message</legend>
                  <div className="contact-name-row">
                    <div className="contact-field">
                      <label htmlFor="contact-first-name">First name <span aria-hidden="true">*</span></label>
                      <input id="contact-first-name" name="firstName" autoComplete="given-name" required maxLength={80} pattern=".*\S.*" />
                    </div>
                    <div className="contact-field">
                      <label htmlFor="contact-last-name">Last name <span aria-hidden="true">*</span></label>
                      <input id="contact-last-name" name="lastName" autoComplete="family-name" required maxLength={80} pattern=".*\S.*" />
                    </div>
                  </div>
                  <div className="contact-field">
                    <label htmlFor="contact-email">Email <span aria-hidden="true">*</span></label>
                    <input id="contact-email" name="email" type="email" autoComplete="email" required maxLength={256} />
                  </div>
                  <div className="contact-field">
                    <label htmlFor="contact-company">Company or team <span className="optional">(optional)</span></label>
                    <input id="contact-company" name="company" autoComplete="organization" maxLength={120} />
                  </div>
                  <div className="contact-field">
                    <label htmlFor="contact-topic">I’d like to talk about <span aria-hidden="true">*</span></label>
                    <div className="contact-select">
                      <select id="contact-topic" name="topic" value={topic} onChange={event => setTopic(event.target.value as ContactTopic)}>
                        {contactTopics.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                      <Icon name="chevron-down" />
                    </div>
                  </div>
                  <div className="contact-field">
                    <label htmlFor="contact-message">Your message <span aria-hidden="true">*</span></label>
                    <textarea id="contact-message" name="message" rows={4} required maxLength={2000} aria-describedby="contact-message-help" />
                    <p id="contact-message-help" className="contact-field-note">Up to 2,000 characters. Please leave out passwords and other secrets.</p>
                  </div>
                  <div className="contact-honeypot" aria-hidden="true">
                    <label htmlFor="contact-website">Leave this field empty</label>
                    <input id="contact-website" name="website" tabIndex={-1} autoComplete="off" />
                  </div>
                  <TurnstileWidget ref={turnstile} onToken={setTurnstileToken} />
                  <p className="contact-required-note">Fields marked * are required.</p>
                  <button className="button primary contact-submit" type="submit">
                    {status === 'sending' ? 'Sending your message…' : 'Send message'}
                  </button>
                </fieldset>
                {error && <p className="contact-error" role="alert" ref={errorMessage} tabIndex={-1}>{error}</p>}
                <p className="contact-privacy">We’ll use these details to reply to your enquiry. Sending a message does not subscribe you to the early-access list.</p>
              </form>
            </>
          )}
        </section>
      </main>
      <PublicFooter />
    </div>
  )
}
