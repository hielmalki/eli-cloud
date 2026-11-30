import { AppResources } from './appResources.mjs'
import { requireProjectSetup } from './authorization.mjs'
import { transaction } from './database.mjs'
import { LambdaDeployments } from './lambdaDeployments.mjs'
import { DeployTokens } from './deployTokens.mjs'
import { ReleaseBuilds } from './releaseBuilds.mjs'
import { ReleaseJobs } from './releaseJobs.mjs'
import { ReleaseReviews } from './releaseReviews.mjs'
import { uuid } from './platform.mjs'

// Routen für den Projekt-Owner im Browser. Der MCP-Server für die Agenten selbst
// liegt in mcpServer.mjs und läuft unter /api/mcp.
export function installOwnerMcp(app, platform, config) {
  platform.localMcpEnabled = true

  // Release-Einreichung: Ohne Bucket (lokale Entwicklung) landet das Archiv in der
  // Datenbank, in Produktion braucht der Upload den Bucket und wird sonst nicht angeboten.
  // Das Einreichen gilt als Freigabe, eine Entscheidung im Browser gibt es nicht.
  if (config.releaseSourceBucket || !config.production) {
    const releases = new ReleaseReviews(platform, new DeployTokens(platform), config)
    platform.releaseReviews = releases
  }

  // Die Pipeline von der Freigabe bis zur laufenden App. Sie ist nur an, wenn Bucket, CodeBuild-Projekt
  // und die Obergrenzen für die Rollen je App gesetzt sind. Gebaut und veröffentlicht wird nicht in
  // dieser Funktion, sondern vom Release-Worker (backend/worker.mjs). Hier entstehen nur die Routen
  // für den Owner und die Objekte, die den Stand lesen.
  if (!config.releasePipeline) {
    return
  }

  const resources = new AppResources(platform.pool, config)
  platform.releaseBuilds = new ReleaseBuilds(platform, config, resources)
  platform.releaseJobs = new ReleaseJobs(platform.pool, config)
  platform.deployments = new LambdaDeployments(platform.pool, config)

  // "Start build" stößt den Auftrag nur an. Der Worker arbeitet ihn ab.
  app.post('/api/projects/:id/releases/:releaseId/build', async (req, res) => {
    res.json(await platform.releaseBuilds.start(
      req.session.user,
      uuid(req.params.id),
      uuid(req.params.releaseId),
    ))
  })

  // Rücknahme auf die vorherige Version. Nur der Owner, und nur wenn gerade nichts veröffentlicht wird.
  app.post('/api/projects/:id/rollback', async (req, res) => {
    const projectId = uuid(req.params.id)
    const actor = await transaction(platform.pool, async db => {
      const user = await platform.actor(db, req.session.user)
      requireProjectSetup(user, await platform.context(db, projectId, user.id))
      return user
    })

    const result = await platform.deployments.rollback(projectId)
    await platform.audit(platform.pool, actor, 'release.rolled_back', { projectId }, result, req.requestId)
    res.json(result)
  })
}
