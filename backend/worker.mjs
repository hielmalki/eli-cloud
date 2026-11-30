import { AppResources } from './appResources.mjs'
import { loadConfig } from './config.mjs'
import { createDatabase } from './database.mjs'
import { LambdaDeployments } from './lambdaDeployments.mjs'
import { configureLogger, logger } from './logger.mjs'
import { Platform } from './platform.mjs'
import { ProjectDeletions } from './projectDeletion.mjs'
import { ReleaseBuilds } from './releaseBuilds.mjs'
import { ReleaseJobs } from './releaseJobs.mjs'
import { ReleaseWorker } from './releaseWorker.mjs'
import { ZipPackages } from './zipPackage.mjs'

const log = logger.child('worker')

let initialization

// Baut den Worker aus den Umgebungsvariablen. Er ist bewusst nicht das öffentliche Backend:
// Nur diese Funktion darf Rollen, Repositories und Funktionen anlegen.
async function initialize() {
  const config = loadConfig({ ...process.env, NODE_ENV: 'production' }, { auth: false })
  if (!config.releasePipeline || !config.releaseQueueUrl) {
    throw new Error('The release worker needs the bucket, the CodeBuild project, both permissions boundaries and the queue URL.')
  }
  configureLogger({ level: config.logLevel, directory: config.logDirectory, retentionDays: config.logRetentionDays })

  const database = createDatabase(process.env.DATABASE_URL, { ...config, maxConnections: 2 })
  database.on('error', (error) => log.error('idle database connection failed', { error }))

  try {
    const platform = new Platform(database, config.issuer)
    await platform.check()

    const jobs = new ReleaseJobs(database, config)
    const resources = new AppResources(database, config)
    const builds = new ReleaseBuilds(platform, config, resources)
    const deployments = new LambdaDeployments(database, config)
    const deletions = new ProjectDeletions(database, config)
    return {
      jobs,
      deletions,
      worker: new ReleaseWorker({
        pool: database,
        jobs,
        resources,
        builds,
        deployments,
        packages: new ZipPackages(config),
      }),
    }
  } catch (error) {
    await database.end()
    throw error
  }
}

// "project:uuid" ist die Build-ID, die in release_builds.provider_id steht. EventBridge nennt
// den ganzen ARN: arn:aws:codebuild:region:account:build/project:uuid.
function buildIdFromEvent(event) {
  const arn = event.detail?.['build-id']
  return typeof arn === 'string' && arn.includes(':build/') ? arn.split(':build/')[1] : null
}

export async function handler(event) {
  let ready
  try {
    initialization ??= initialize()
    ready = await initialization
  } catch (error) {
    // Nur ein Startfehler (falsche Konfiguration, Datenbank nicht erreichbar) setzt den Cache zurück.
    initialization = undefined
    log.fatal('worker startup failed', { error })
    throw error
  }
  const { worker, jobs, deletions } = ready

  // SQS: je Nachricht ein Schritt. Eine Nachricht, die scheitert, geht einzeln zurück in die Queue.
  // Nach fünf Versuchen landet sie in der Dead-Letter-Queue.
  if (Array.isArray(event.Records)) {
    const batchItemFailures = []
    for (const record of event.Records) {
      let messageFields = {}
      try {
        const message = JSON.parse(record.body)
        messageFields = { jobId: message.jobId, step: message.step }
        await worker.handle(messageFields)
      } catch (error) {
        log.error('release message failed', { messageId: record.messageId, ...messageFields, error })
        batchItemFailures.push({ itemIdentifier: record.messageId })
      }
    }
    return { batchItemFailures }
  }

  // EventBridge: Ein Build ist fertig. Der zugehörige Auftrag läuft sofort weiter.
  if (event.source === 'aws.codebuild') {
    const buildId = buildIdFromEvent(event)
    log.info('build finished event received', { buildId, status: event.detail?.['build-status'] })
    return { result: buildId ? await worker.handleBuildEvent(buildId) : 'ignored' }
  }

  // EventBridge Scheduler: einmal je Minute. Repariert abgelaufene Leases, holt Nachrichten nach und
  // arbeitet fällige Löschaufträge ab. Ein Löschauftrag, der scheitert, bleibt in der Tabelle und
  // kommt beim nächsten Lauf wieder dran. Er darf den Abgleich der Releases nicht aufhalten.
  if (event.task === 'reconcile') {
    const reconciled = await jobs.reconcile()
    try {
      return { ...reconciled, deletions: await deletions.runDue() }
    } catch (error) {
      log.error('project deletions could not be processed', { error })
      return { ...reconciled, deletions: 'error' }
    }
  }

  log.warn('unknown event ignored', { keys: Object.keys(event ?? {}) })
  return { result: 'ignored' }
}
