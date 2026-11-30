import { useState } from 'react'
import { useInDevelopment } from '../../../components/useInDevelopment'
import { OpenApp } from '../../platform/OpenApp'
import { AppPreview } from '../AppPreview'
import { agentName, type Publication } from '../publication'
import type { SetupProject } from '../setupModel'
import { WorkIcon } from './WorkIcon'
import { accessModeNames, hostOf, isLive, shownVersion, type AccessMode } from './workspaceModel'

type Props = {
  project: SetupProject
  publication: Publication
  mode: AccessMode
}

/** Der Vorschau-Rahmen: immer da, und er bekommt den Platz. */
export function PreviewPane({ project, publication, mode }: Props) {
  const notify = useInDevelopment()
  const [reloads, setReloads] = useState(0)

  const live = isLive(project)
  const { running, version } = publication
  const shown = project.can_preview ? shownVersion(project) : null
  const host = hostOf(project.app_url ?? project.preview_url)

  // Vor dem Veröffentlichen sieht nur der Owner die Vorschau.
  let address = host ?? 'No app address yet'
  if (project.preview && host) {
    address = `preview · ${host}`
  }
  const tag = project.preview || !live ? 'Preview, only you' : accessModeNames[mode]

  return (
    <div className="eli-pane eli-pane-preview">
      <div className="eli-pane-bar">
        {/* Die App läuft auf ihrer eigenen Domain, ihr Verlauf ist von hier aus nicht erreichbar. */}
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-icon" aria-label="Back" onClick={() => notify('Going back in the preview')}>
          <WorkIcon name="back" />
        </button>
        <button type="button" className="eli-btn eli-btn-ghost eli-btn-icon" aria-label="Forward" onClick={() => notify('Going forward in the preview')}>
          <WorkIcon name="forward" />
        </button>
        <button
          type="button"
          className="eli-btn eli-btn-ghost eli-btn-icon"
          aria-label="Reload preview"
          disabled={!shown}
          onClick={() => setReloads(count => count + 1)}
        >
          <WorkIcon name="reload" />
        </button>
        <span className="eli-pane-url">
          <WorkIcon name="lock" />
          <span>{address}</span>
        </span>
        <span className="eli-badge eli-badge-neutral eli-badge-plain">{tag}</span>
        {/* Im neuen Tab öffnet sich immer die veröffentlichte Version. */}
        {project.can_launch && !project.preview && <OpenApp projectId={project.id} iconOnly />}
      </div>

      <div className="eli-pane-stage">
        {shown ? (
          <AppPreview
            key={`${shown.id}-${reloads}`}
            projectId={project.id}
            deploymentId={shown.id}
            version={shown.version}
          />
        ) : (
          <div className="eli-preview-empty">
            {live || project.preview ? (
              <>
                <b>No preview here.</b>
                <span className="preview-note">Browser access is not configured for this app.</span>
              </>
            ) : (
              <>
                <span className={running ? 'eli-spin' : 'eli-pulse'} aria-hidden="true" />
                <b>{running ? `Building version ${version}` : 'Waiting for Claude Code or Codex…'}</b>
                <span className="preview-note">
                  {running
                    ? 'The preview appears here when the build is ready. You can leave this page.'
                    : `Your app appears here as soon as ${agentName(project)} has uploaded it.`}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
