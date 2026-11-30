import { logger } from '../../logger'

const log = logger.child('api')

/** Wird ausgelöst, sobald das Backend 401 meldet: Die Server-Sitzung ist abgelaufen oder weg. */
export const UNAUTHORIZED_EVENT = 'ssc:unauthorized'

function announceUnauthorized(status: number) {
  if (status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
}

export async function api<T>(path: string, method = 'GET', body?: object, extra = {}): Promise<T> {
  let headers: Record<string, string> = {}
  if (method !== 'GET') {
    const session = await fetch('/api/auth/session', { cache: 'no-store' })
    const sessionData = await session.json()
    if (!session.ok) {
      announceUnauthorized(session.status)
      const requestId = session.headers.get('X-Request-Id') ?? undefined
      throw Object.assign(new Error(sessionData.error || 'Session unavailable.'), { status: session.status, requestId })
    }
    headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': sessionData.csrfToken, ...extra }
  }

  const startedAt = performance.now()
  const response = await fetch(path, { method, cache: 'no-store', headers, body: body ? JSON.stringify(body) : undefined })
  const requestId = response.headers.get('X-Request-Id') ?? undefined
  const ms = Math.round((performance.now() - startedAt) * 10) / 10

  // 204 hat keinen Inhalt. Beim Abbau eines Projekts heißt das: Es ist vollständig gelöscht.
  if (response.status === 204) {
    log.debug('request succeeded without content', { method, path, requestId, ms })
    return undefined as T
  }

  let data: { error?: string } & Record<string, unknown>
  try {
    data = await response.json()
  } catch (error) {
    // A non-JSON response (e.g. an HTML error page from a proxy) must not surface
    // as a raw "Unexpected token <" to the person using the app.
    log.error('request body was not JSON', { method, path, status: response.status, requestId, ms, error })
    throw Object.assign(new Error('Unable to complete this request. Please try again.', { cause: error }), { status: response.status, requestId })
  }

  if (!response.ok) {
    announceUnauthorized(response.status)
    log.warn('request failed', { method, path, status: response.status, requestId, ms })
    // error.message stays exactly the backend's text, with nothing appended, so it
    // can still be shown to the person using the app word for word.
    throw Object.assign(new Error(data.error || 'Unable to complete this request.'), { status: response.status, requestId })
  }

  log.debug('request succeeded', { method, path, status: response.status, requestId, ms })
  return data as T
}
