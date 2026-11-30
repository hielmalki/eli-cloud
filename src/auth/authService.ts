import { logger } from '../logger'

const log = logger.child('authService')

export type User = { id: string; issuer: string; name: string; email: string; initials: string; avatar: 1 | 2 | 3 | 4 | 5 }
export type Challenge = { kind: 'NEW_PASSWORD_REQUIRED' | 'MFA_SETUP' | 'SOFTWARE_TOKEN_MFA'; setupKey?: string; setupUri?: string }
export type AuthState = { user: User | null; challenge: Challenge | null; expiresAt: number | null }
type ResponseState = AuthState & { csrfToken?: string; error?: string }

export interface AuthService {
  restore(): Promise<AuthState>
  signIn(email: string, password: string): Promise<AuthState>
  requestReset(email: string): Promise<void>
  confirmCode(code: string, newPassword?: string): Promise<AuthState>
  confirmReset(code: string, password: string): Promise<AuthState>
  resendCode(): Promise<void>
  signOut(): Promise<void>
}

/** The browser receives display data and CSRF tokens; authentication lives in an HttpOnly cookie. */
export class HttpAuthService implements AuthService {
  private csrfToken = ''
  private resetEmail = ''
  private restoring: Promise<AuthState> | null = null

  private async request(path: string, body?: Record<string, string>): Promise<ResponseState> {
    if (body && !this.csrfToken) await this.restore()
    const startedAt = performance.now()
    let response: Response
    try {
      response = await fetch(`/api/auth/${path}`, {
        method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrfToken } : {},
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      log.error('network request failed', { path, error })
      throw new Error('Unable to connect. Please try again.', { cause: error })
    }
    const requestId = response.headers.get('X-Request-Id') ?? undefined
    const ms = Math.round((performance.now() - startedAt) * 10) / 10
    let data: ResponseState
    try {
      data = await response.json()
    } catch (error) {
      log.error('response body was not JSON', { path, status: response.status, requestId, ms, error })
      throw Object.assign(new Error('Sign-in is temporarily unavailable. Please try again.', { cause: error }), { status: response.status, requestId })
    }
    if (data.csrfToken) this.csrfToken = data.csrfToken
    if (!response.ok) {
      log.warn('request failed', { path, status: response.status, requestId, ms })
      // error.message stays exactly the backend's text, with nothing appended.
      throw Object.assign(new Error(data.error || 'Unable to complete this request. Please try again.'), { status: response.status, requestId })
    }
    log.debug('request succeeded', { path, status: response.status, requestId, ms })
    return data
  }

  restore() {
    this.restoring ??= this.request('session').finally(() => { this.restoring = null })
    return this.restoring
  }
  signIn(email: string, password: string) { return this.request('sign-in', { email, password }) }
  async requestReset(email: string) {
    await this.request('forgot-password', { email })
    this.resetEmail = email
  }
  confirmCode(code: string, newPassword = '') { return this.request('challenge', { code, password: newPassword }) }
  confirmReset(code: string, password: string) { return this.request('reset-password', { code, password }) }
  async resendCode() {
    if (!this.resetEmail) throw new Error('Return to the password reset page to request a new code.')
    await this.requestReset(this.resetEmail)
  }
  async signOut() {
    await this.request('sign-out', {})
    this.csrfToken = ''
    this.resetEmail = ''
  }
}
