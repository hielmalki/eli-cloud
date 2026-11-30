import { logger } from '../../logger'

const log = logger.child('waitlist')

export type WaitlistSource = 'hero' | 'footer'

export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Der Server verlangt auch hier das CSRF-Token der Sitzung. Es wird erst beim Absenden
// geholt, damit ein bloßer Seitenaufruf keine Sitzung anlegt.
async function fetchCsrfToken(): Promise<string> {
  const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
  const state = await response.json()
  if (!response.ok || typeof state.csrfToken !== 'string') {
    throw new Error('Could not start a session.')
  }

  return state.csrfToken
}

export async function submitEmail(
  email: string,
  source: WaitlistSource,
  turnstileToken?: string,
): Promise<void> {
  try {
    const csrfToken = await fetchCsrfToken()
    const response = await fetch('/api/waitlist', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ email, source, turnstileToken }),
    })
    if (!response.ok) {
      log.warn('signup rejected', { status: response.status })
      throw new Error('The signup was rejected.')
    }
  } catch (error) {
    log.error('signup failed', { error })
    throw error
  }
}
