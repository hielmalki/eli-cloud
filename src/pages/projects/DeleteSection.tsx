import { useState } from 'react'
import { useToast } from '../../components/Toast'
import { DeleteProject } from '../platform/DeleteProject'

type Props = {
  project: { id: string; name?: string }
  // Wird aufgerufen, sobald der Abbau angenommen wurde. Die Seite lädt dann den Abbau-Stand.
  onDeleted: () => void
  headingLevel?: 'h2' | 'h3'
}

/**
 * Der einzige Ort in der Oberfläche, an dem ein Projekt gelöscht wird.
 * Er steht im Settings-Tab oder, solange es noch keine Tabs gibt, in der rechten Seitenleiste.
 */
export function DeleteSection({ project, onDeleted, headingLevel = 'h2' }: Props) {
  const [open, setOpen] = useState(false)
  const showToast = useToast()
  const Heading = headingLevel

  return (
    <section aria-labelledby="danger-title">
      <Heading className="aside-title" id="danger-title">Delete app</Heading>
      <p className="aside-text">Deletes the app permanently, together with every cloud resource created for it. This cannot be undone.</p>
      <button className="btn btn-danger btn-sm" onClick={() => setOpen(true)}>Delete app</button>
      {open && (
        <DeleteProject
          project={project}
          onClose={() => setOpen(false)}
          onDeleted={() => {
            setOpen(false)
            showToast('Deletion started. The app disappears once all cloud resources are removed.')
            onDeleted()
          }}
        />
      )}
    </section>
  )
}
