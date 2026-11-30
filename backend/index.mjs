import { loadConfig } from './config.mjs'
import { CognitoAuth } from './cognito.mjs'
import { SqliteSessionStore } from './sessionStore.mjs'
import { createApp } from './app.mjs'
import { createDatabase } from './database.mjs'
import { Platform } from './platform.mjs'
import { ProjectDeletions } from './projectDeletion.mjs'
import { ReleaseWorker } from './releaseWorker.mjs'
import { ZipPackages } from './zipPackage.mjs'
import { createLocalAppGateway } from './localAppGateway.mjs'
import { configureLogger, logger } from './logger.mjs'

const log = logger.child('index')

let database
try {
  const config = loadConfig()
  configureLogger({ level: config.logLevel, directory: config.logDirectory, retentionDays: config.logRetentionDays })
  database = createDatabase(process.env.DATABASE_URL, config)
  database.on('error', (error) => log.error('idle database connection failed', { error }))
  const platform = new Platform(database, config.issuer)
  await platform.check()
  const store = new SqliteSessionStore(config.databasePath)
  const appGateway = !config.production && (config.releasePipeline || config.releaseLambdaArn) && config.codeBuildProjectId
    && new URL(config.appOrigin).hostname === '127.0.0.1'
    ? createLocalAppGateway(platform, store, config)
    : null
  platform.appGatewayProjectId = appGateway?.projectId
  const app = createApp({ config, auth: new CognitoAuth(config), store, platform, appGateway })
  const gatewayServer = appGateway?.app.listen(appGateway.port, '127.0.0.1', () => {
    log.info('local app gateway ready', { port: appGateway.port })
  })
  const server = app.listen(config.port, '127.0.0.1', () => log.info('authentication endpoint ready', { port: config.port }))

  // Lokal gibt es keine Queue und keine zweite Lambda. Derselbe Worker wie in AWS arbeitet die
  // Aufträge hier direkt aus der Tabelle ab, alle fünf Sekunden. Dadurch läuft lokal und in
  // Produktion derselbe Code.
  const worker = platform.releaseBuilds
    ? new ReleaseWorker({
      pool: database,
      jobs: platform.releaseJobs,
      resources: platform.releaseBuilds.resources,
      builds: platform.releaseBuilds,
      deployments: platform.deployments,
      packages: new ZipPackages(config),
    })
    : null

  // Auch das Löschen von Projekten läuft lokal in dieser Schleife. Ohne AWS-Konfiguration entfällt
  // der AWS-Teil, es bleibt der Datenbankteil.
  const deletions = new ProjectDeletions(database, config)

  let workerTimer
  let stopping = false
  async function processBackgroundWork() {
    try {
      if (worker) {
        await worker.runDue()
        await platform.releaseJobs.reconcile()
      }
      await deletions.runDue()
    } catch (error) {
      log.error('could not process background work', { error })
    } finally {
      if (!stopping) workerTimer = setTimeout(processBackgroundWork, 5_000)
    }
  }
  void processBackgroundWork()

  function stop() {
    stopping = true
    clearTimeout(workerTimer)
    gatewayServer?.close()
    server.close(() => {
      store.close()
      database.end().finally(() => process.exit(0))
    })
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
} catch (error) {
  log.fatal('backend startup failed', { error })
  if (database) await database.end()
  process.exitCode = 1
}
