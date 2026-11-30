import { useRef, useState, type FormEvent } from 'react'
import { TurnstileWidget, type TurnstileHandle } from '../../components/TurnstileWidget'
import { turnstileSiteKey } from '../../components/turnstile'
import { emailPattern, submitEmail, type WaitlistSource } from './waitlist'

type Status = 'idle' | 'invalid' | 'checking' | 'sending' | 'done' | 'failed'

type WaitlistFormProps = {
  source: WaitlistSource
  note: string
}

export function WaitlistForm({ source, note }: WaitlistFormProps) {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [turnstileToken, setTurnstileToken] = useState('')
  const turnstile = useRef<TurnstileHandle>(null)
  const inputId = `email-${source}`

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()

    const trimmed = email.trim()
    if (!emailPattern.test(trimmed)) {
      setStatus('invalid')
      document.getElementById(inputId)?.focus()
      return
    }

    if (turnstileSiteKey && !turnstileToken) {
      setStatus('checking')
      return
    }

    setStatus('sending')
    try {
      await submitEmail(trimmed, source, turnstileToken || undefined)
      setStatus('done')
    } catch {
      setStatus('failed')
      // Ein Token gilt nur einmal, der nächste Versuch braucht ein neues.
      turnstile.current?.reset()
    }
  }

  if (status === 'done') {
    return (
      <p className="eli-signup-done" role="status">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 12.5 9.5 18 20 6.5" />
        </svg>
        You’re on the list. We’ll write when your spot is ready.
      </p>
    )
  }

  return (
    <form className="eli-form" onSubmit={handleSubmit} noValidate>
      <div className="eli-signup">
        <label className="eli-visually-hidden" htmlFor={inputId}>Work email</label>
        <input
          id={inputId}
          type="email"
          name="email"
          placeholder="you@company.com"
          autoComplete="email"
          required
          value={email}
          aria-invalid={status === 'invalid'}
          onChange={event => {
            setEmail(event.target.value)
            setStatus('idle')
          }}
        />
        <button className="eli-btn eli-btn-primary" type="submit" disabled={status === 'sending'}>
          Get early access
        </button>
      </div>

      <TurnstileWidget ref={turnstile} onToken={setTurnstileToken} />

      {status === 'checking' && (
        <p className="eli-form-error" role="alert">We’re still checking your browser. Please try again in a moment.</p>
      )}
      {status === 'invalid' && (
        <p className="eli-form-error" role="alert">That doesn’t look like an email address.</p>
      )}
      {status === 'failed' && (
        <p className="eli-form-error" role="alert">Something went wrong. Please try again in a moment.</p>
      )}

      <p className="eli-signup-note">{note}</p>
    </form>
  )
}
