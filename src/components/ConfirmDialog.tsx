import { Dialog } from './Dialog'

type Props = {
  title: string
  text: string
  confirmLabel: string
  /** Confirmation button class; defaults to the destructive action style. */
  confirmClass?: string
  onConfirm: () => void
  onClose: () => void
}

export function ConfirmDialog({ title, text, confirmLabel, confirmClass = 'btn-danger', onConfirm, onClose }: Props) {
  return (
    <Dialog role="alertdialog" labelledBy="dlg-title" describedBy="dlg-text" onClose={onClose} initialFocus="[data-cancel]">
      <div className="dialog-head"><h2 className="dialog-title" id="dlg-title">{title}</h2></div>
      <div className="dialog-body"><p id="dlg-text">{text}</p></div>
      <div className="dialog-foot">
        <button type="button" className="btn btn-secondary" data-cancel onClick={onClose}>Cancel</button>
        <button type="button" className={`btn ${confirmClass}`} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </Dialog>
  )
}
