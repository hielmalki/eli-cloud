export type SetupState = 'created' | 'disconnected' | 'connected' | 'building' | 'ready' | 'failed'
export type ReleaseJobStep = 'ensure_resources' | 'start_build' | 'await_build' | 'publish_version' | 'activate_alias'
export type Deployment = {
  id: string
  status: string
  version: number
  startedAt: string
  finishedAt: string | null
  imageDigest?: string | null
  releaseId?: string | null
}
export type Setup = {
  state: SetupState
  connectedAt: string | null
  activeDeploymentId: string | null
  updateFailed: boolean
  deployment: Deployment | null
}
export type ReleaseReview = {
  id: string
  status: 'approved'
  clientName: string
  fileCount: number
  sourceBytes: number
  sourceSha256: string
  createdAt: string
  decidedAt: string | null
}
export type ProjectDeletion = {
  status: 'queued' | 'running' | 'done' | 'failed'
  attemptCount: number
  lastError: string | null
  nextAttemptAt: string | null
}
export type SetupProject = {
  id: string
  name: string
  can_setup: boolean
  can_open: boolean
  can_launch?: boolean
  app_url?: string | null
  /** Der Owner darf eine fertige Version in der Vorschau öffnen, auch vor dem Veröffentlichen. */
  can_preview?: boolean
  preview_url?: string | null
  /** Die neueste fertige Version, die noch nicht veröffentlicht ist. */
  preview?: { id: string; version: number } | null
  is_ready: boolean
  access_status?: string
  can_delete?: boolean
  is_admin_view?: boolean
  deletion?: ProjectDeletion | null
  setup?: Setup
  releaseReview?: ReleaseReview | null
  releaseBuild?: { status: 'starting' | 'building' | 'succeeded' | 'failed' | 'unknown'; imageUri?: string | null } | null
  releaseJob?: { step: ReleaseJobStep; status: 'queued' | 'running' | 'done' | 'failed' | 'dead' | 'superseded'; lastError: string | null } | null
  capabilities?: {
    mcp: boolean
    releaseReview?: boolean
    releaseBuild?: boolean
    automaticReleaseImage?: boolean
    publishing: boolean
    appHosting: boolean
  }
  details?: {
    description: string | null
    createdAt: string
    runtime: string
    deployments: Deployment[]
    people: { id: string; name: string | null; email: string; status: string }[]
    activity: { id: string; action: string; createdAt: string }[]
  }
}
export const stateLabels: Record<SetupState, string> = { created: 'Created', disconnected: 'Disconnected', connected: 'Connected', building: 'Building', ready: 'Ready', failed: 'Failed' }
