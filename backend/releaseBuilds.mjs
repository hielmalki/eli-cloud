import { createHash } from 'node:crypto'
import { BatchGetBuildsCommand, CodeBuildClient, StartBuildCommand } from '@aws-sdk/client-codebuild'
import { CloudWatchLogsClient, GetLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { requireProjectSetup } from './authorization.mjs'
import { transaction } from './database.mjs'
import { awsClientOptions } from './awsClient.mjs'
import { imageBuildspec, imageDigestVariable } from './releaseImage.mjs'
import { enqueueReleaseJob } from './releaseJobs.mjs'
import { fail } from './errors.mjs'
import { logger, traceStep } from './logger.mjs'

const log = logger.child('ReleaseBuilds')

const buildFields = `release_id AS "releaseId", provider_id AS "providerId", status,
  started_at AS "startedAt", image_uri AS "imageUri", image_digest AS "imageDigest"`

const digestPattern = /^sha256:[a-f0-9]{64}$/

// Eine frisch angelegte Rolle ist für CodeBuild oft erst nach einigen Sekunden verwendbar.
// Das ist kein endgültiger Fehler, der Schritt wird später wiederholt.
function isRolePropagation(error) {
  return error.name === 'InvalidInputException' && /assume|service role|not authorized/i.test(error.message ?? '')
}

// Zeilen, die im Log eines Builds den Grund nennen (npm, Docker/BuildKit, Railpack, Shell).
const errorLinePattern = /\b(error|ERR!|failed|fatal|not found|denied|cannot|unable)/i
// Farbcodes der Terminalausgabe (npm, BuildKit). Das Zeichen Escape wird zusammengesetzt, damit kein Steuerzeichen im Muster steht.
const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const logPrefixPattern = /^\[Container\] \d{4}\/\d{2}\/\d{2} [\d:.]+ ?/
const detailLimit = 500

// Wählt aus den letzten Zeilen eines Build-Logs die Fehlerzeilen für Seite und Agent. Die Zeilen
// der CodeBuild-Agenten ("[Container] … Command did not exit successfully") sagen nichts über die
// App und fallen weg. Der Text stammt aus der Ausgabe der App-Builds: kurz halten, nie mehr als Text.
export function buildErrorDetail(messages) {
  const lines = messages
    .flatMap(message => message.split('\n'))
    .map(line => line.replace(ansiPattern, '').trim())
    .filter(line => line && !logPrefixPattern.test(line) && errorLinePattern.test(line))
    // Doppelte Zeilen (npm schreibt Fehler oft mehrfach) nur einmal.
    .filter((line, index, all) => all.indexOf(line) === index)

  const detail = lines.slice(-5).join(' | ')
  return detail ? detail.slice(0, detailLimit) : null
}

// Nennt die Phase und die Meldung, an der ein CodeBuild-Lauf gescheitert ist. Ohne diese Angabe
// bliebe nur "Der Build ist fehlgeschlagen". Die Meldungen der Phasen enthalten keine Build-Ausgabe.
export function describeBuildFailure(remote, digestValid) {
  const failedPhase = remote.phases?.find(phase => phase.phaseStatus && phase.phaseStatus !== 'SUCCEEDED')
  if (failedPhase) {
    const message = failedPhase.contexts?.map(context => context.message).find(Boolean) ?? null
    return {
      phase: failedPhase.phaseType,
      message: message ? message.slice(0, 300) : failedPhase.phaseStatus,
    }
  }

  if (remote.buildStatus === 'SUCCEEDED' && !digestValid) {
    return { phase: 'BUILD', message: 'The build succeeded, but it reported no valid image digest.' }
  }
  return { phase: remote.currentPhase ?? null, message: `CodeBuild status ${remote.buildStatus}.` }
}

export class ReleaseBuilds {
  constructor(platform, config, resources, clients = {}) {
    this.platform = platform
    this.bucket = config.releaseSourceBucket
    this.projectName = config.codeBuildProject
    // Optionaler Schalter für die stufenweise Einführung: Ist eine Projekt-ID gesetzt, baut nur
    // dieses Projekt. Ohne Wert dürfen alle Projekte bauen.
    this.onlyProjectId = config.codeBuildProjectId
    this.resources = resources
    this.codebuild = clients.codebuild ?? new CodeBuildClient(awsClientOptions(config))
    this.logs = clients.logs ?? new CloudWatchLogsClient(awsClientOptions(config))
    // S3 bleibt bewusst beim Standard-Endpunkt: Der Gateway-Endpunkt der VPC greift nur dort.
    this.s3 = clients.s3 ?? new S3Client({ region: config.region })
  }

  canBuild(projectId) {
    return !this.onlyProjectId || this.onlyProjectId === projectId
  }

  // Der Knopf "Start build" im Browser. Gebaut wird nicht hier, sondern vom Worker. Der Knopf
  // reiht einen freigegebenen Release ein, der noch keinen Auftrag hat (zum Beispiel aus der Zeit vor
  // der Pipeline), oder weckt einen wartenden Auftrag sofort auf.
  async start(identity, projectId, releaseId) {
    if (!this.canBuild(projectId)) {
      throw fail(403, 'This project has no build configuration.')
    }

    await transaction(this.platform.pool, async db => {
      const actor = await this.platform.actor(db, identity)
      requireProjectSetup(actor, await this.platform.context(db, projectId, actor.id))

      const { rows: [approved] } = await db.query(
        "SELECT 1 FROM public.release_reviews WHERE id = $1 AND project_id = $2 AND status = 'approved'",
        [releaseId, projectId],
      )
      if (!approved) {
        throw fail(409, 'This release is not available for a build.')
      }

      const { rows: [job] } = await db.query(
        'SELECT id FROM public.release_jobs WHERE release_id = $1',
        [releaseId],
      )
      if (!job) {
        await enqueueReleaseJob(db, projectId, releaseId)
      } else {
        await db.query(
          `UPDATE public.release_jobs SET next_attempt_at = now(), enqueued_at = NULL, updated_at = now()
           WHERE release_id = $1 AND status = 'queued'`,
          [releaseId],
        )
      }
      await this.platform.audit(db, actor, 'release.build_requested', { projectId }, { releaseId }, releaseId)
    })

    await this.platform.releaseJobs?.publish()
    return this.read(releaseId)
  }

  // Startet den Build für genau einen freigegebenen Release. Wiederholbar: Der Anspruch auf den
  // Build ist die Zeile in release_builds, ein zweiter Aufruf findet sie vor und startet nichts.
  async startApproved(projectId, releaseId) {
    const resources = await this.resources.read(projectId)
    if (!resources) {
      throw new Error('The resources of this app have not been created yet.')
    }
    const imageUri = `${resources.repositoryUri}:${releaseId}`
    const pool = this.platform.pool

    const release = await transaction(pool, async db => {
      const { rows: [approved] } = await db.query(
        `SELECT source_sha256, local_archive, source_object_key, source_object_version
         FROM public.release_reviews
         WHERE id = $1 AND project_id = $2 AND status = 'approved'`,
        [releaseId, projectId],
      )
      if (!approved) {
        throw fail(409, 'This release is not available for a build.')
      }

      // Zuerst beanspruchen, dann AWS rufen. Gleichzeitige Aufrufe starten höchstens einen Build.
      const claim = await db.query(
        `INSERT INTO public.release_builds(release_id, status, image_uri) VALUES ($1, 'starting', $2)
         ON CONFLICT (release_id) DO NOTHING
         RETURNING release_id`,
        [releaseId, imageUri],
      )
      return claim.rowCount ? approved : null
    })

    if (!release) {
      return this.read(releaseId)
    }

    let startingCodeBuild = false
    try {
      const source = await traceStep(log, 'release.prepareSource', { projectId, releaseId }, () => this.source(projectId, releaseId, release))
      await pool.query(
        `UPDATE public.release_builds SET source_bucket = $2, source_key = $3, source_version = $4
         WHERE release_id = $1`,
        [releaseId, this.bucket, source.key, source.version],
      )

      startingCodeBuild = true
      const result = await traceStep(log, 'codebuild.StartBuild', { projectId, releaseId }, () => this.codebuild.send(new StartBuildCommand({
        projectName: this.projectName,
        sourceTypeOverride: 'S3',
        sourceLocationOverride: `${this.bucket}/${source.key}`,
        sourceVersion: source.version,
        idempotencyToken: `image-${releaseId}`,
        buildspecOverride: imageBuildspec(imageUri),
        // Die Rolle dieses Projekts: nur der eigene Quellpfad und das eigene Repository.
        serviceRoleOverride: resources.buildRoleArn,
        environmentVariablesOverride: [
          { name: 'SSC_PROJECT_ID', value: projectId, type: 'PLAINTEXT' },
          { name: 'SSC_RELEASE_ID', value: releaseId, type: 'PLAINTEXT' },
        ],
        artifactsOverride: { type: 'NO_ARTIFACTS' },
        cacheOverride: { type: 'NO_CACHE' },
        privilegedModeOverride: true,
        debugSessionEnabled: false,
        timeoutInMinutesOverride: 10,
        queuedTimeoutInMinutesOverride: 10,
        autoRetryLimitOverride: 0,
      }), { abortSignal: AbortSignal.timeout(15_000) }))

      if (!result.build?.id) {
        throw new Error('CodeBuild did not return a build ID.')
      }
      const { rows: [build] } = await pool.query(
        `UPDATE public.release_builds SET provider_id = $2, status = 'building'
         WHERE release_id = $1 RETURNING ${buildFields}`,
        [releaseId, result.build.id],
      )
      return build
    } catch (error) {
      if (isRolePropagation(error)) {
        log.info('build role is not usable yet, the step will be retried', { projectId, releaseId, message: error.message })
        // Der Anspruch wird zurückgegeben, damit der nächste Versuch neu beginnt.
        await pool.query("DELETE FROM public.release_builds WHERE release_id = $1 AND status = 'starting'", [releaseId])
        throw Object.assign(new Error('The build role is not usable yet.'), { transient: true, rolePropagation: true, cause: error })
      }

      // Eine unklare AWS-Antwort kann trotzdem einen Build gestartet haben. Dann bleibt der Anspruch.
      const status = error.$metadata?.httpStatusCode
      const definitive = !startingCodeBuild || (status >= 400 && status < 500 && ![408, 429].includes(status))
      const nextStatus = definitive ? 'failed' : 'unknown'
      // Die Einzelzeile der Schritte (s3, codebuild) nennt den Aufruf. Diese hier nennt die Folge für den Release.
      log.error('image build could not be started', {
        projectId,
        releaseId,
        awsStatus: status,
        buildStatus: nextStatus,
        failedAt: startingCodeBuild ? 'codebuild.StartBuild' : 'source',
        error,
      })
      await pool.query(
        'UPDATE public.release_builds SET status = $2 WHERE release_id = $1 AND status = $3',
        [releaseId, nextStatus, 'starting'],
      )
      return this.read(releaseId)
    }
  }

  async source(projectId, releaseId, release) {
    if (!release.local_archive) {
      return { key: release.source_object_key, version: release.source_object_version }
    }

    const checksum = createHash('sha256').update(release.local_archive).digest('hex')
    if (checksum !== release.source_sha256) {
      throw new Error('Approved archive checksum does not match.')
    }
    const key = `projects/${projectId}/releases/${releaseId}.zip`
    const uploaded = await this.s3.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: release.local_archive,
      ContentType: 'application/zip',
      ChecksumSHA256: Buffer.from(checksum, 'hex').toString('base64'),
    }), { abortSignal: AbortSignal.timeout(15_000) })
    if (!uploaded.VersionId || uploaded.VersionId === 'null') {
      throw new Error('The release bucket must have versioning enabled.')
    }
    return { key, version: uploaded.VersionId }
  }

  // Die Meldung der Phase nennt nur den Befehl ("Error while executing command: docker buildx ..."). Den
  // Grund, zum Beispiel die Zeile von npm oder BuildKit, liefert erst das Log am Ende des Builds. Ist
  // es nicht lesbar, bleibt es bei der Meldung der Phase: Das Lesen darf den Release nicht aufhalten.
  async readBuildErrors(remote, releaseId) {
    const { groupName, streamName } = remote.logs ?? {}
    if (!groupName || !streamName) {
      return null
    }

    try {
      const result = await this.logs.send(
        new GetLogEventsCommand({ logGroupName: groupName, logStreamName: streamName, startFromHead: false, limit: 100 }),
        { abortSignal: AbortSignal.timeout(4_000) },
      )
      return buildErrorDetail((result.events ?? []).map(event => event.message ?? ''))
    } catch (error) {
      log.warn('could not read the build log', { releaseId, buildId: remote.id, error })
      return null
    }
  }

  async read(releaseId) {
    const { rows: [build] } = await this.platform.pool.query(
      `SELECT ${buildFields} FROM public.release_builds WHERE release_id = $1`,
      [releaseId],
    )
    if (!build) {
      return null
    }
    if (build.status === 'starting' && Date.now() - new Date(build.startedAt).getTime() > 60_000) {
      return { ...build, status: 'unknown' }
    }
    if (build.status !== 'building') {
      return build
    }

    let remote
    try {
      const result = await this.codebuild.send(new BatchGetBuildsCommand({ ids: [build.providerId] }), {
        abortSignal: AbortSignal.timeout(4_000),
      })
      remote = result.builds?.[0]
    } catch (error) {
      // Der Status bleibt "building". Der nächste Lauf des Workers fragt erneut.
      log.warn('could not read the build status', { releaseId, buildId: build.providerId, error })
      return build
    }
    if (!remote?.buildComplete) {
      return build
    }

    // Ein erfolgreicher Build ohne gültigen Digest ist unbrauchbar: Ohne Digest gäbe es nur den Tag,
    // und der lässt sich umhängen.
    const digest = remote.exportedEnvironmentVariables?.find(item => item.name === imageDigestVariable)?.value
    const succeeded = remote.buildStatus === 'SUCCEEDED' && digestPattern.test(digest ?? '')
    const status = succeeded ? 'succeeded' : 'failed'
    const failure = succeeded ? null : describeBuildFailure(remote, digestPattern.test(digest ?? ''))
    if (failure?.phase === 'BUILD') {
      failure.detail = await this.readBuildErrors(remote, releaseId)
    }
    if (failure) {
      log.warn('image build failed', { releaseId, buildId: build.providerId, ...failure })
    } else {
      log.info('image build succeeded', { releaseId, buildId: build.providerId, digest })
    }
    await this.platform.pool.query(
      `UPDATE public.release_builds SET status = $2, image_digest = $3
       WHERE release_id = $1 AND status = 'building'`,
      [releaseId, status, succeeded ? digest : null],
    )
    return { ...build, status, imageDigest: succeeded ? digest : null, failure }
  }
}
