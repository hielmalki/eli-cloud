import { newLeaseOwner } from './releaseJobs.mjs'
import { logger } from './logger.mjs'

const log = logger.child('ReleaseWorker')

// Ein Release darf von der Freigabe bis zur laufenden App höchstens so lange brauchen.
// Danach gilt er als gescheitert, damit nichts ewig "in Arbeit" bleibt.
const jobDeadlineMs = 30 * 60 * 1000

// Lambda braucht nach dem Anlegen oder Ändern meist nur wenige Sekunden. Ein neuer Versuch über die
// Queue käme erst mit dem nächsten Abgleich, also bis zu einer Minute später. Darum fragt derselbe
// Aufruf mit wachsendem Abstand erneut. Die Summe bleibt deutlich unter dem Timeout des Workers.
const maxInlineWaitSeconds = 45
const longestInlinePauseSeconds = 8

// Ein laufender Build meldet sein Ende selbst (EventBridge). Auf ihn wartet niemand im Aufruf.
const stepsWokenByEvent = new Set(['await_build'])

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

const transientNames = new Set([
  'TimeoutError',
  'ThrottlingException',
  'TooManyRequestsException',
  'ServiceException',
  'ServiceUnavailableException',
  'ResourceConflictException',
  'RequestLimitExceeded',
])

function isTransient(error) {
  const status = error.$metadata?.httpStatusCode
  return error.transient === true
    || status >= 500
    || [408, 409, 429].includes(status)
    || transientNames.has(error.name)
}

// Fehler der Datenbank selbst werden nicht als Fehler des Releases gewertet. Die Nachricht kehrt
// zurück in die Queue, und der Abgleich holt den Auftrag nach, wenn der Lease abgelaufen ist.
function isDatabaseError(error) {
  return /^[0-9A-Z]{5}$/.test(error.code ?? '')
}

function describe(error) {
  return `${error.name}: ${error.message}`
}

// Arbeitet den Weg eines Releases in kleinen, wiederholbaren Schritten ab. Jede Nachricht erledigt
// genau einen Schritt und endet danach. Der Zustand liegt in der Datenbank, die Nachricht ist nur
// das Wecksignal.
export class ReleaseWorker {
  constructor({ pool, jobs, resources, builds, deployments, packages, sleep = pause }) {
    this.sleep = sleep
    this.packages = packages
    this.pool = pool
    this.jobs = jobs
    this.resources = resources
    this.builds = builds
    this.deployments = deployments
  }

  // Wird von SQS, von EventBridge und von der lokalen Schleife gerufen. Eine veraltete oder
  // doppelte Nachricht findet keinen beanspruchbaren Auftrag und richtet nichts an.
  async handle({ jobId, step }, owner = newLeaseOwner()) {
    const job = await this.jobs.claim(jobId, step, owner)
    if (!job) {
      log.debug('stale message dropped', { jobId, step })
      return 'stale'
    }

    const fields = { releaseId: job.releaseId, projectId: job.projectId, step: job.step }
    log.info('release step started', fields)
    const startedAt = Date.now()

    try {
      const outcome = await this.runUntilReady(job)
      const result = await this.apply(job, outcome)
      log.info('release step finished', { ...fields, result, ms: Date.now() - startedAt })
      return result
    } catch (error) {
      return this.recover(job, error)
    }
  }

  // Wiederholt einen Schritt, der nur auf AWS wartet, im selben Aufruf. Reicht das Budget nicht,
  // übernimmt wie bisher der Abgleich.
  async runUntilReady(job) {
    let outcome = await this.run(job)
    let waitedSeconds = 0
    let pauseSeconds = 1

    while (
      outcome.wait
      && !stepsWokenByEvent.has(job.step)
      && waitedSeconds + pauseSeconds <= maxInlineWaitSeconds
    ) {
      await this.sleep(pauseSeconds * 1000)
      waitedSeconds += pauseSeconds
      pauseSeconds = Math.min(pauseSeconds * 2, longestInlinePauseSeconds)
      outcome = await this.run(job)
    }

    return outcome
  }

  // Lokale Entwicklung ohne SQS: fällige Aufträge direkt aus der Tabelle abarbeiten.
  async runDue() {
    for (const job of await this.jobs.due()) {
      await this.handle({ jobId: job.id, step: job.step })
    }
  }

  // CodeBuild meldet über EventBridge nur die Build-ID. Der Auftrag dazu läuft sofort weiter,
  // ohne auf den nächsten Abgleich zu warten.
  async handleBuildEvent(buildId) {
    const job = await this.jobs.forBuild(buildId)
    if (!job) {
      return 'unknown'
    }
    return this.handle({ jobId: job.id, step: job.step })
  }

  async load(releaseId) {
    const { rows: [release] } = await this.pool.query(
      `SELECT review.id, review.project_id AS "projectId", review.status, review.runtime,
              review.requested_by_user_id AS "requestedByUserId",
              COALESCE(build.source_key, review.source_object_key) AS "sourceKey",
              COALESCE(build.source_version, review.source_object_version) AS "sourceVersion"
       FROM public.release_reviews review
       LEFT JOIN public.release_builds build ON build.release_id = review.id
       WHERE review.id = $1`,
      [releaseId],
    )
    return release ?? null
  }

  // Führt den Schritt des Auftrags aus. Das Ergebnis sagt nur, was als Nächstes geschehen soll.
  // Geschrieben wird erst in apply(), und zwar bedingt auf die Generation des Auftrags.
  async run(job) {
    if (Date.now() - new Date(job.createdAt).getTime() > jobDeadlineMs) {
      return { fail: 'The release took too long to publish.' }
    }

    // Ein Projekt, das gelöscht wird, bekommt keine neuen Ressourcen mehr. Sonst entstünden sie neu,
    // während der Abbau sie gerade entfernt.
    const { rows: [project] } = await this.pool.query(
      'SELECT access_status FROM public.projects WHERE id = $1',
      [job.projectId],
    )
    if (!project || project.access_status === 'deleting') {
      return { fail: 'The project is being deleted.' }
    }

    const release = await this.load(job.releaseId)
    if (!release || release.status !== 'approved') {
      return { fail: 'This release is no longer approved.' }
    }
    if (!this.builds.canBuild(job.projectId)) {
      return { fail: 'This project has no build configuration.' }
    }

    switch (job.step) {
      case 'ensure_resources':
        await this.resources.ensure(job.projectId)
        // Eine ZIP-App braucht keinen Build und geht direkt zur Funktion.
        return { next: release.runtime === 'zip' ? 'publish_version' : 'start_build' }

      case 'start_build':
        return this.startBuild(job)

      case 'await_build':
        return this.awaitBuild(job)

      case 'publish_version':
        return this.publishVersion(job, release)

      case 'activate_alias':
        return this.activateAlias(job, release)

      default:
        return { fail: `Unknown step ${job.step}.` }
    }
  }

  async startBuild(job) {
    let build
    try {
      build = await this.builds.startApproved(job.projectId, job.releaseId)
    } catch (error) {
      // Eine neue Build-Rolle ist nach wenigen Sekunden verwendbar. Das ist Warten, kein Fehlversuch.
      if (error.rolePropagation) {
        return { wait: 5 }
      }
      throw error
    }
    if (build?.status === 'building' || build?.status === 'succeeded') {
      return { next: 'await_build' }
    }
    if (build?.status === 'starting') {
      return { wait: 10 }
    }
    log.error('image build is not running after the start', {
      releaseId: job.releaseId,
      projectId: job.projectId,
      buildStatus: build?.status ?? 'missing',
    })
    return { fail: `The image build could not be started (status ${build?.status ?? 'missing'}). See the worker log for the reason.` }
  }

  async awaitBuild(job) {
    const build = await this.builds.read(job.releaseId)
    if (build?.status === 'succeeded') {
      return { next: 'publish_version' }
    }
    if (build?.status === 'building' || build?.status === 'starting') {
      return { wait: 20 }
    }
    if (build?.failure) {
      const { phase, message, detail } = build.failure
      return { fail: `The image build failed in ${phase ?? 'an unknown phase'}: ${detail ?? message}` }
    }
    return { fail: 'The image build failed.' }
  }

  // Was veröffentlicht wird: bei ZIP-Apps das Paket aus dem Quellarchiv, sonst der Digest des
  // gebauten Images. Null heißt, dass das Image fehlt.
  async artifact(job, release) {
    if (release.runtime === 'zip') {
      return { pack: await this.packages.load(release) }
    }

    const build = await this.builds.read(job.releaseId)
    return build?.status === 'succeeded' && build.imageDigest ? { digest: build.imageDigest } : null
  }

  async publishVersion(job, release) {
    const artifact = await this.artifact(job, release)
    const resources = await this.resources.read(job.projectId)
    if (!artifact || !resources) {
      return { fail: 'The built image or the app resources are missing.' }
    }

    const result = await this.deployments.publish({ release, resources, ...artifact })
    return result.state === 'published' ? { next: 'activate_alias' } : { wait: 10 }
  }

  async activateAlias(job, release) {
    const isZip = release.runtime === 'zip'
    const build = isZip ? null : await this.builds.read(job.releaseId)
    const resources = await this.resources.read(job.projectId)
    const deployment = await this.deployments.ensureDeployment(release)
    if ((!isZip && build?.status !== 'succeeded') || !resources || !deployment?.lambdaVersion) {
      return { fail: 'The published version is missing.' }
    }

    const result = await this.deployments.prepare({
      release,
      resources,
      deployment,
      digest: build?.imageDigest,
    })
    return result.state === 'ready' ? { done: true } : { wait: 5 }
  }

  async apply(job, outcome) {
    if (outcome.next) {
      const advanced = await this.jobs.advance(job, outcome.next)
      if (advanced) {
        // Die Nachricht für den nächsten Schritt geht sofort hinaus. Schlägt das fehl, holt der Abgleich sie nach.
        await this.jobs.publish()
      }
      return advanced ? 'advanced' : 'lost-lease'
    }

    if (outcome.wait) {
      await this.jobs.retryLater(job, outcome.wait)
      return 'waiting'
    }

    if (outcome.done) {
      await this.jobs.finish(job)
      log.info('release preview is ready', { releaseId: job.releaseId, projectId: job.projectId })
      return 'done'
    }

    log.warn('release failed', { releaseId: job.releaseId, projectId: job.projectId, step: job.step, reason: outcome.fail })
    await this.jobs.fail(job, outcome.fail)
    await this.markDeploymentFailed(job.releaseId)
    return 'failed'
  }

  async recover(job, error) {
    if (isDatabaseError(error)) {
      throw error
    }

    if (isTransient(error)) {
      log.warn('release step will be retried', { releaseId: job.releaseId, projectId: job.projectId, step: job.step, error })
      const status = await this.jobs.retryLater(job, 30, describe(error))
      if (status === 'dead') {
        await this.markDeploymentFailed(job.releaseId)
      }
      return status === 'dead' ? 'dead' : 'retry'
    }

    log.error('release step failed', { releaseId: job.releaseId, projectId: job.projectId, step: job.step, error })
    await this.jobs.fail(job, describe(error))
    await this.markDeploymentFailed(job.releaseId)
    return 'failed'
  }

  async markDeploymentFailed(releaseId) {
    await this.pool.query(
      "UPDATE public.deployments SET status = 'failed', finished_at = now() WHERE release_id = $1 AND status = 'deploying'",
      [releaseId],
    )
  }
}
