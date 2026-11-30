import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

type Props = {
  role?: 'dialog' | 'alertdialog'
  labelledBy: string
  describedBy?: string
  onClose: () => void
  /** Initial focus selector; defaults to the first interactive element. */
  initialFocus?: string
  /** Class of the dialog panel. */
  className?: string
  children: ReactNode
}

/**
 * Renders into `document.body`.
 * Escape closes, Tab stays inside, and focus returns to the trigger on close.
 */
export function Dialog({ role = 'dialog', labelledBy, describedBy, onClose, initialFocus, className = 'dialog', children }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const target = (initialFocus && ref.current?.querySelector<HTMLElement>(initialFocus)) || ref.current?.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()
    return () => {
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [initialFocus])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  // Die Hülle trägt die Farben der App. So sieht der Dialog auch beim ersten Rendern richtig aus,
  // und `.app` (Layout-Containment) begrenzt die feste Positionierung nicht.
  return createPortal(
    <div className="eli eli-app eli-dialog-host" data-theme="light">
      <div className="scrim" role="presentation" onKeyDown={onKeyDown}>
        <div className={className} role={role} aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy} ref={ref}>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}
