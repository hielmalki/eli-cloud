/** Derived from persisted deployment evidence, never browser progress or runtime state. */
export function projectLifecycle(project, latest = null) {
  const publishing = latest && ['queued', 'building', 'deploying'].includes(latest.status)
  const state = publishing ? 'building' : project.is_ready ? 'ready'
    : latest?.status === 'failed' ? 'failed' : project.has_active_mcp_connection ? 'connected'
    : project.mcp_connected_at ? 'disconnected' : 'created'
  return {
    state, connectedAt: project.mcp_connected_at || null,
    activeDeploymentId: project.is_ready ? project.active_deployment_id : null,
    deployment: latest ? { id: latest.id, status: latest.status, version: latest.version_number, startedAt: latest.created_at, finishedAt: latest.finished_at } : null,
    updateFailed: !!project.is_ready && latest?.status === 'failed',
  }
}
