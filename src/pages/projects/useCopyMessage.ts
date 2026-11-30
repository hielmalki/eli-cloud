import { useState } from 'react'
import { useToast } from '../../components/Toast'

/**
 * Kopiert eine Nachricht für das KI-Werkzeug. Ist die Zwischenablage gesperrt, meldet `error`,
 * dass die sichtbare Nachricht von Hand kopiert werden muss.
 */
export function useCopyMessage() {
  const [error, setError] = useState('')
  const showToast = useToast()

  async function copyMessage(message: string) {
    setError('')
    try {
      await navigator.clipboard.writeText(message)
      showToast('Message copied')
      return true
    } catch {
      setError('Clipboard access is unavailable. Select the message and copy it.')
      return false
    }
  }

  return { error, copyMessage }
}
