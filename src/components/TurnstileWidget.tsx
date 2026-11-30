import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { loadTurnstile, turnstileSiteKey } from './turnstile'
import { logger } from '../logger'

const log = logger.child('turnstile')

export type TurnstileHandle = {
  // Ein Token gilt nur für eine Anfrage. Nach jedem Absenden muss ein neues geholt werden.
  reset: () => void
}

type TurnstileWidgetProps = {
  onToken: (token: string) => void
}

// Zeigt das Widget nur, wenn Cloudflare eine Interaktion verlangt ("interaction-only").
// In den meisten Fällen prüft es unsichtbar und liefert das Token von selbst.
export const TurnstileWidget = forwardRef<TurnstileHandle, TurnstileWidgetProps>(
  function TurnstileWidget({ onToken }, ref) {
    const container = useRef<HTMLDivElement>(null)
    const widgetId = useRef<string | null>(null)
    const onTokenRef = useRef(onToken)
    onTokenRef.current = onToken

    useImperativeHandle(ref, () => ({
      reset() {
        onTokenRef.current('')
        if (widgetId.current) {
          window.turnstile?.reset(widgetId.current)
        }
      },
    }))

    useEffect(() => {
      if (!turnstileSiteKey || !container.current) {
        return
      }

      let cancelled = false
      loadTurnstile()
        .then(api => {
          if (cancelled || !container.current) {
            return
          }

          widgetId.current = api.render(container.current, {
            sitekey: turnstileSiteKey,
            appearance: 'interaction-only',
            callback: (token: string) => onTokenRef.current(token),
            'expired-callback': () => onTokenRef.current(''),
            'error-callback': () => onTokenRef.current(''),
          })
        })
        .catch(error => log.warn('turnstile unavailable', { error }))

      return () => {
        cancelled = true
        if (widgetId.current) {
          window.turnstile?.remove(widgetId.current)
          widgetId.current = null
        }
      }
    }, [])

    if (!turnstileSiteKey) {
      return null
    }

    return <div ref={container} className="turnstile-widget" />
  },
)
