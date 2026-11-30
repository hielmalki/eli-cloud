import { fail } from './errors.mjs'
import { logger } from './logger.mjs'

const log = logger.child('turnstile')
const verifyUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const maxTokenLength = 2048

// Prüft das Token, das das Turnstile-Widget im Browser erzeugt hat, bei Cloudflare.
// Ohne Secret Key (lokale Entwicklung, Tests) gibt es keine Prüfung. Dann liefert die
// Funktion null, und die Formulare verhalten sich wie vorher.
// `fetchImpl` lässt sich in Tests ersetzen.
export function createTurnstileVerifier(config, fetchImpl = fetch) {
  if (!config.turnstileSecret) {
    return null
  }

  return async function verifyTurnstile(token, remoteIp) {
    if (typeof token !== 'string' || !token || token.length > maxTokenLength) {
      throw fail(400, 'Please complete the security check.')
    }

    const form = new URLSearchParams({ secret: config.turnstileSecret, response: token })
    if (remoteIp) {
      form.set('remoteip', remoteIp)
    }

    let result
    try {
      const response = await fetchImpl(verifyUrl, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(5_000),
      })
      result = await response.json()
    } catch (error) {
      // Cloudflare nicht erreichbar: Anfrage ablehnen, aber nicht als Fehler des Besuchers melden.
      log.error('turnstile verification unavailable', { reason: error.name })
      throw fail(503, 'The security check is unavailable. Please try again.')
    }

    if (result?.success !== true) {
      // Nur die Fehlercodes loggen (zum Beispiel timeout-or-duplicate), nie das Token.
      log.warn('turnstile verification rejected', { codes: result?.['error-codes'] })
      throw fail(400, 'The security check failed. Please try again.')
    }
  }
}
