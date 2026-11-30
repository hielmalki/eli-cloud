import { useCallback } from 'react'
import { useToast } from './Toast'

/**
 * Für Funktionen aus dem Design, die das Backend noch nicht hat: Ein Klick zeigt
 * nur einen Hinweis und löst keinen Aufruf aus.
 */
export function useInDevelopment() {
  const showToast = useToast()

  return useCallback(
    (feature: string) => showToast(`${feature} is still in development.`, 'info'),
    [showToast],
  )
}
