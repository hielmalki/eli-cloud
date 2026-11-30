// Liest den gesamten Weg eines Releases zusammen: Freigabe, Build und Deployment.
// Rein lesend, ohne eigene Autorisierung — der Aufrufer (MCP-Werkzeug oder Browser-Route)
// hat die Projekt-ID bereits geprüft bekommen. Jedes einzelne Stück existiert schon
// (ReleaseReviews.latest, ReleaseBuilds.read, die deployments-Tabelle); diese Datei trägt
// sie nur zu einem Satz zusammen, den ein MCP-Agent direkt weitergeben kann.

const deploymentFields = `status, version_number AS version, created_at AS "startedAt", finished_at AS "finishedAt"`

async function latestDeployment(pool, projectId, releaseId) {
  const { rows } = await pool.query(
    `SELECT ${deploymentFields}
     FROM public.deployments
     WHERE project_id = $1 AND release_id = $2`,
    [projectId, releaseId],
  )
  return rows[0] || null
}

async function isActiveDeployment(pool, projectId, releaseId) {
  const { rows } = await pool.query(
    `SELECT 1
     FROM public.projects p
     JOIN public.deployments d ON d.id = p.active_deployment_id
     WHERE p.id = $1 AND d.release_id = $2`,
    [projectId, releaseId],
  )
  return rows.length > 0
}

// Ein Satz im Klartext statt vieler Felder, die der Agent selbst deuten müsste.
function nextStep({ release, canBuild, job, build, deployment, appLive, appHosting }) {
  if (!release) {
    return 'Submit a release for review.'
  }
  // Das Einreichen gilt als Freigabe, der Release ist ab hier immer freigegeben.
  if (!canBuild) {
    return 'Uploaded. This environment does not build or publish apps yet, so the release stops here.'
  }
  if (job?.status === 'dead' || job?.status === 'failed') {
    return `The release could not be published: ${job.lastError ?? 'unknown error'}. Submit a corrected release.`
  }
  if (job?.status === 'superseded') {
    return 'A newer release replaced this one.'
  }
  // ZIP- und statische Versionen haben keinen Build. Für sie zählt nur das Deployment.
  const needsBuild = (release.runtime ?? 'image') === 'image'
  if (!needsBuild && !deployment) {
    return 'Uploaded. The preview is being prepared.'
  }
  if (needsBuild && !build) {
    return job?.step === 'ensure_resources'
      ? 'Uploaded. Preparing the resources of the app.'
      : 'Uploaded. The image build starts automatically.'
  }
  if (needsBuild && (build.status === 'building' || build.status === 'starting')) {
    return 'The image is building.'
  }
  if (needsBuild && (build.status === 'failed' || build.status === 'unknown')) {
    return 'The build did not finish. Submit a corrected release.'
  }
  // build.status === 'succeeded'
  if (!deployment) {
    return 'The image is ready and the preview is prepared next.'
  }
  if (deployment.status === 'deploying' || deployment.status === 'queued') {
    return 'The preview is being prepared.'
  }
  if (deployment.status === 'failed') {
    return 'The deployment failed.'
  }
  if (deployment.status === 'ready') {
    return 'The preview is ready. It is not published yet: open the project page, click through it and press Publish.'
  }
  // deployment.status === 'succeeded'
  if (!appLive) {
    return 'This version was published before, but another version is live now.'
  }
  return appHosting
    ? 'The app is live. Open it from the project page.'
    : 'The new version is live. Opening it in the browser is not available in this environment yet.'
}

export async function releaseProgress(platform, projectId) {
  const release = platform.releaseReviews
    ? await platform.releaseReviews.latest(platform.pool, projectId)
    : null

  const canBuild = Boolean(platform.releaseBuilds?.canBuild(projectId))

  const build = release && canBuild
    ? await platform.releaseBuilds.read(release.id)
    : null

  const job = release && canBuild
    ? await platform.releaseJobs?.forRelease(release.id) ?? null
    : null

  const deployment = release
    ? await latestDeployment(platform.pool, projectId, release.id)
    : null

  const appLive = release && deployment?.status === 'succeeded'
    ? await isActiveDeployment(platform.pool, projectId, release.id)
    : false

  const appHosting = platform.appGatewayProjectId === projectId

  return {
    release: release ? {
      id: release.id,
      status: release.status,
      runtime: release.runtime ?? 'image',
      createdAt: release.createdAt,
      decidedAt: release.decidedAt,
      clientName: release.clientName,
      fileCount: release.fileCount,
      sourceBytes: release.sourceBytes,
      sourceSha256: release.sourceSha256,
    } : null,
    build: build ? { status: build.status, imageUri: build.imageUri } : null,
    deployment: deployment ? { ...deployment } : null,
    job: job ? { step: job.step, status: job.status, lastError: job.lastError } : null,
    appLive,
    previewReady: deployment?.status === 'ready',
    availability: {
      releaseReview: Boolean(platform.releaseReviews),
      releaseBuild: canBuild,
      publishing: canBuild,
      appHosting,
    },
    nextStep: nextStep({ release, canBuild, job, build, deployment, appLive, appHosting }),
  }
}
