// Der Site Key ist öffentlich und wird beim Build eingesetzt. Fehlt er (lokale Entwicklung,
// Tests), erscheint kein Widget und die Formulare senden kein Token.
export const turnstileSiteKey: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string
  reset: (widgetId: string) => void
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null

// Lädt das Cloudflare-Skript beim ersten Bedarf, höchstens einmal pro Seite.
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) {
    return Promise.resolve(window.turnstile)
  }

  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile)
      } else {
        reject(new Error('Turnstile did not initialise.'))
      }
    }
    script.onerror = () => {
      scriptPromise = null
      reject(new Error('Turnstile could not be loaded.'))
    }
    document.head.append(script)
  })

  return scriptPromise
}
