export const contactTopics = [
  { value: 'general', label: 'General question' },
  { value: 'enterprise', label: 'Team and enterprise' },
  { value: 'demo', label: 'Product walkthrough' },
  { value: 'support', label: 'Help with my project' },
] as const

export type ContactTopic = typeof contactTopics[number]['value']
export type ContactSource = 'direct' | 'footer' | 'pricing' | 'enterprise'

export type ContactInquiry = {
  firstName: string
  lastName: string
  email: string
  company: string
  topic: ContactTopic
  message: string
  source: ContactSource
  website: string
  turnstileToken?: string
}

export class ContactSubmissionError extends Error {}

export async function sendContactInquiry(inquiry: ContactInquiry): Promise<void> {
  const session = await fetch('/api/auth/session', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const state = await session.json()
  if (!session.ok || typeof state.csrfToken !== 'string') {
    throw new ContactSubmissionError('We couldn’t start your request. Please try again.')
  }

  const response = await fetch('/api/contact', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrfToken },
    body: JSON.stringify(inquiry),
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status === 429) {
    throw new ContactSubmissionError('You’ve sent several messages. Please try again later.')
  }
  if (!response.ok) {
    throw new ContactSubmissionError('Your message couldn’t be sent. Your details are still here. Please try again in a moment.')
  }
}
