import { useCallback } from 'react'
import { useToast } from './Toast'

/** Copy text to the clipboard and show a toast. */
export function useCopy() {
  const showToast = useToast()
  return useCallback(
    (text: string, message: string) => {
      try {
        navigator.clipboard?.writeText(text).catch(() => {})
      } catch {
        /* Clipboard unavailable. */
      }
      showToast(message)
    },
    [showToast],
  )
}
