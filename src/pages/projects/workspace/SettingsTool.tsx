import { useState } from 'react'
import { useInDevelopment } from '../../../components/useInDevelopment'
import { useToast } from '../../../components/Toast'
import { DeleteProject } from '../../platform/DeleteProject'
import type { SetupProject } from '../setupModel'

type Props = {
  project: SetupProject
  onDeleted: () => void
}

/** Werkzeug "Settings": Name, Umgebungsvariablen und das Löschen der App. */
export function SettingsTool({ project, onDeleted }: Props) {
  const notify = useInDevelopment()
  const showToast = useToast()
  const [name, setName] = useState(project.name)
  const [deleting, setDeleting] = useState(false)


  return (
    <section className="eli-tool-body" aria-labelledby="aw-tool-title">
      <header className="eli-tool-intro">
        <h2 id="aw-tool-title">Settings</h2>
        <p>Name, runtime keys, and the way out.</p>
      </header>

      <div className="eli-tcard">
        <label className="eli-tcard-title" htmlFor="aw-name">Name</label>
        <input className="eli-select" id="aw-name" value={name} onChange={event => setName(event.target.value)} />
        <div className="aw-end">
          {/* Umbenennen kennt das Backend noch nicht. */}
          <button type="button" className="eli-btn eli-btn-quiet eli-btn-sm" onClick={() => notify('Renaming an app')}>Save</button>
        </div>
      </div>

      <div className="eli-tcard">
        <span className="eli-tcard-title">Environment variables</span>
        <span className="eli-tcard-text">Keys your app needs at runtime, kept out of the code.</span>
        <div className="eli-tnote">Coming soon.</div>
      </div>

      {project.can_delete && (
        <div className="eli-tcard">
          <span className="eli-tcard-title">Delete this app</span>
          <span className="eli-tcard-text">It goes offline for everyone, and its link stops working.</span>
          <button type="button" className="eli-btn eli-btn-danger eli-btn-sm aw-start" onClick={() => setDeleting(true)}>Delete app</button>
        </div>
      )}

      {deleting && (
        <DeleteProject
          project={project}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false)
            showToast('Deletion started. The app disappears once all cloud resources are removed.')
            onDeleted()
          }}
        />
      )}
    </section>
  )
}
