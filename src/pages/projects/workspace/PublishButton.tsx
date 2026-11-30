import { WorkIcon } from './WorkIcon'

/** Was der Publish-Knopf gerade anzeigt und tut. Die obere Leiste und das Werkzeug teilen ihn. */
export type PublishAction = {
  label: string
  /** Zeigt den Kreisel statt des Symbols. */
  spinner: boolean
  /** Eine Veröffentlichung läuft gerade, ein zweiter Klick tut nichts. */
  busy: boolean
  disabled: boolean
  run: () => void
}

type Props = {
  action: PublishAction
  /** In der oberen Leiste steht vor dem Text die Weltkugel, im Werkzeug nicht. */
  withIcon?: boolean
}

export function PublishButton({ action, withIcon = false }: Props) {
  return (
    <button
      type="button"
      className="eli-btn eli-btn-primary eli-btn-sm aw-spin-btn"
      aria-disabled={action.busy ? 'true' : 'false'}
      disabled={action.disabled}
      onClick={action.run}
    >
      {action.spinner && <span className="eli-spin" aria-hidden="true" />}
      {!action.spinner && withIcon && <WorkIcon name="globe" />}
      {action.label}
    </button>
  )
}
