import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppGlyph } from '../../components/AppGlyph'
import { publicationOf } from './publication'
import { PublishDialog } from './PublishDialog'
import type { SetupProject } from './setupModel'
import { usePublishPreview } from './usePublishPreview'
import { DomainsTool } from './workspace/DomainsTool'
import { FilesPanel } from './workspace/FilesPanel'
import { PeopleTool } from './workspace/PeopleTool'
import { PreviewPane } from './workspace/PreviewPane'
import { PublishButton, type PublishAction } from './workspace/PublishButton'
import { PublishTool } from './workspace/PublishTool'
import { SettingsTool } from './workspace/SettingsTool'
import { VersionsTool } from './workspace/VersionsTool'
import { WorkIcon, type WorkIconName } from './workspace/WorkIcon'
import { isLive, tools, type AccessMode, type Tool } from './workspace/workspaceModel'

const railButtons: { tool: Tool; title: string; icon: WorkIconName }[] = [
  { tool: 'publish', title: 'Publish', icon: 'publish' },
  { tool: 'domains', title: 'Domains', icon: 'globe' },
  { tool: 'versions', title: 'Versions', icon: 'versions' },
  { tool: 'people', title: 'Who can open', icon: 'person-add' },
]

const settingsButton = { tool: 'settings' as Tool, title: 'Settings', icon: 'settings' as WorkIconName }

const toolTitles: Record<Tool, string> = {
  publish: 'Publish',
  domains: 'Domains',
  versions: 'Versions',
  people: 'Who can open this',
  settings: 'Settings',
}

type Props = {
  project: SetupProject & { setup: NonNullable<SetupProject['setup']> }
  onRefresh: () => void
}

/** Ältere Links nutzen noch ?tab=versions oder ?tab=settings. */
function toolFrom(searchParams: URLSearchParams): Tool {
  const requested = searchParams.get('tool') ?? searchParams.get('tab')
  return tools.find(tool => tool === requested) ?? 'publish'
}

/**
 * Die App-Seite als Arbeitsbereich: links die Werkzeuge in einem Rahmen, daneben die Vorschau,
 * rechts ohne Rahmen die Dateien. Entwurf: "See your app, then publish".
 */
export function SetupView({ project, onRefresh }: Props) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [dialog, setDialog] = useState<'message' | 'progress' | null>(null)
  const [filesOpen, setFilesOpen] = useState(true)
  const [mode, setMode] = useState<AccessMode>('private')
  const [justPublished, setJustPublished] = useState<number | null>(null)

  const tool = toolFrom(searchParams)
  const publication = publicationOf(project)
  const publishPreview = usePublishPreview(project, onRefresh)
  const live = isLive(project)
  const canPublish = project.capabilities?.mcp !== false
  const preview = project.preview

  let badge = { text: 'Not published', tone: 'neutral' }
  if (live) badge = { text: 'Live', tone: 'live' }
  if (!live && preview) badge = { text: 'Preview ready', tone: 'neutral' }
  if (publication.running) badge = { text: 'Building', tone: 'building' }
  if (publication.failed) badge = { text: 'Failed', tone: 'failed' }

  function openTool(next: Tool) {
    setSearchParams(previous => {
      const params = new URLSearchParams(previous)
      params.delete('tab')

      if (next === 'publish') {
        params.delete('tool')
      } else {
        params.set('tool', next)
      }

      return params
    })
  }

  async function publishShownPreview() {
    if (!preview) {
      return
    }

    const version = preview.version
    const published = await publishPreview.publish()

    if (published) {
      setJustPublished(version)
      openTool('publish')
    }
  }

  // Ein Knopf, vier Lagen: Build läuft, Vorschau wird veröffentlicht, Vorschau wartet, nichts offen.
  const publishLabel = live ? 'Republish' : 'Publish'
  let publishAction: PublishAction = {
    label: publishLabel,
    spinner: false,
    busy: false,
    disabled: !canPublish,
    run: () => setDialog(publication.failed || publication.waitingForBuild ? 'progress' : 'message'),
  }
  if (preview) {
    publishAction = {
      label: publishPreview.busy ? 'Publishing…' : publishLabel,
      spinner: publishPreview.busy,
      busy: publishPreview.busy,
      disabled: false,
      run: () => void publishShownPreview(),
    }
  }
  if (publication.running) {
    publishAction = {
      label: 'Building…',
      // Der Knopf bleibt klickbar und öffnet den Fortschritt.
      spinner: true,
      busy: false,
      disabled: false,
      run: () => setDialog('progress'),
    }
  }

  function railButton({ tool: target, title, icon }: { tool: Tool; title: string; icon: WorkIconName }) {
    return (
      <button
        type="button"
        key={target}
        className="eli-rail-btn"
        role="tab"
        aria-selected={tool === target ? 'true' : 'false'}
        title={title}
        aria-label={title}
        onClick={() => openTool(target)}
      >
        <WorkIcon name={icon} />
      </button>
    )
  }

  return (
    <div className="app-view">
      <div className="eli-topbar">
        <span className="eli-topbar-title">
          <AppGlyph id={project.id} name={project.name} />
          <h1>{project.name}</h1>
          <span className={`eli-badge eli-badge-${badge.tone}`}>{badge.text}</span>
        </span>
        <span className="eli-topbar-end">
          <button type="button" className="eli-btn eli-btn-quiet eli-btn-sm" onClick={() => openTool('people')}>
            <WorkIcon name="person-add" />Share
          </button>
          <PublishButton action={publishAction} withIcon />
          <button
            type="button"
            className="eli-btn eli-btn-ghost eli-btn-icon"
            aria-label="Files"
            aria-pressed={filesOpen ? 'true' : 'false'}
            onClick={() => setFilesOpen(open => !open)}
          >
            <WorkIcon name="files" />
          </button>
        </span>
      </div>

      <div className="eli-work">
        {/* Werkzeuge: die Leiste und das eine offene Werkzeug, in einem Rahmen. */}
        <div className="eli-pane eli-pane-tools">
          <div className="eli-rail" role="tablist" aria-orientation="vertical" aria-label="Tools">
            {railButtons.map(railButton)}
            <span className="eli-rail-sep" aria-hidden="true" />
            {railButton(settingsButton)}
          </div>

          <div className="eli-tool" role="tabpanel" aria-label={tool === 'publish' ? publishLabel : toolTitles[tool]}>
            {tool === 'publish' && (
              <PublishTool
                project={project}
                publication={publication}
                action={publishAction}
                mode={mode}
                onMode={setMode}
                justPublished={justPublished}
                publishError={publishPreview.error}
                onPeople={() => openTool('people')}
              />
            )}
            {tool === 'domains' && <DomainsTool project={project} />}
            {tool === 'versions' && <VersionsTool project={project} onRefresh={onRefresh} />}
            {tool === 'people' && <PeopleTool project={project} onRefresh={onRefresh} />}
            {tool === 'settings' && (
              <SettingsTool
                project={project}
                onDeleted={() => {
                  // Der Stand des Abbaus steht in der Ansicht, die nach dem Neuladen erscheint.
                  openTool('publish')
                  onRefresh()
                }}
              />
            )}
          </div>
        </div>

        <PreviewPane project={project} publication={publication} mode={mode} />

        {filesOpen && <FilesPanel project={project} onHide={() => setFilesOpen(false)} />}
      </div>

      {dialog && (
        <PublishDialog
          existing={project}
          showProgress={dialog === 'progress'}
          onClose={() => {
            setDialog(null)
            onRefresh()
          }}
        />
      )}
    </div>
  )
}
