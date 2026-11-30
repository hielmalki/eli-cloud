import type { SetupProject } from '../setupModel'
import { WorkIcon } from './WorkIcon'

type Props = {
  project: SetupProject
  onHide: () => void
}

/**
 * Die Dateien des letzten Uploads, ohne Rahmen neben der Vorschau. Das Backend liefert bisher
 * nur ihre Anzahl, nicht die Liste. Bis dahin steht an ihrer Stelle ein Hinweis.
 */
export function FilesPanel({ project, onHide }: Props) {
  const fileCount = project.releaseReview?.fileCount
  const note = fileCount
    ? `${fileCount} files from your last upload. Read only: your AI tool is where you change them.`
    : 'Files appear here after the first upload. Read only: your AI tool is where you change them.'

  return (
    <div className="eli-files" aria-label="Files">
      <div className="eli-files-head">
        Files
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-icon" aria-label="Hide files" onClick={onHide}>
          <WorkIcon name="files" />
        </button>
      </div>
      <input className="eli-files-search" type="search" placeholder="Search files" aria-label="Search files" disabled />
      <div className="eli-file-list">
        <div className="eli-tnote">Coming soon.</div>
      </div>
      <p className="eli-tcard-text aw-files-note">{note}</p>
    </div>
  )
}
