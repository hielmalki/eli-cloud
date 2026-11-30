import { createHash, randomUUID } from 'node:crypto'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { unzipSync } from 'fflate'
import {
  allowedDependencyPath,
  allowedSourcePath,
  maxArchiveBytes,
  maxFiles,
  maxNodeArchiveBytes,
  maxNodeFiles,
  maxNodeSourceBytes,
  maxSourceBytes,
} from '../mcp/releaseArchive.mjs'
import { chooseBuildPath, isDependencyPath } from './buildPath.mjs'
import { transaction } from './database.mjs'
import { fail } from './errors.mjs'
import { enqueueReleaseJob } from './releaseJobs.mjs'
import { logger, traceStep } from './logger.mjs'

const log = logger.child('ReleaseReviews')

const maxPackageJsonBytes = 256 * 1024
export const archiveSizeMessage = 'A source ZIP of at most 5 MiB (20 MiB with node_modules) is required.'

// Only metadata is returned to the browser. The archive and S3 coordinates stay server-side.
const reviewFields = `id, status, runtime, client_name AS "clientName", source_bytes AS "sourceBytes",
  source_sha256 AS "sourceSha256", file_count AS "fileCount", created_at AS "createdAt",
  decided_at AS "decidedAt"`

// Prüft die Pfade und Grenzen und entscheidet, ob die App ohne Docker-Build laufen kann. Ausgepackt
// wird nur package.json. Der übrige Inhalt der App ist nicht Sache der Plattform.
export function inspectArchive(archive) {
  let sourceBytes = 0
  const paths = new Set()
  let unpacked
  try {
    unpacked = unzipSync(archive, {
      filter(file) {
        const allowed = isDependencyPath(file.name) ? allowedDependencyPath : allowedSourcePath
        if (!allowed(file.name) || paths.has(file.name) || ![0, 8].includes(file.compression)) {
          throw new Error('Invalid archive path')
        }
        paths.add(file.name)
        sourceBytes += file.originalSize
        if (paths.size > maxNodeFiles || sourceBytes > maxNodeSourceBytes) {
          throw new Error('Source limit exceeded')
        }
        return file.name === 'package.json' && file.originalSize <= maxPackageJsonBytes
      },
    })
  } catch (error) {
    if (error.status) throw error
    throw rejected(archive, error.message)
  }

  const packageJson = unpacked['package.json'] ? Buffer.from(unpacked['package.json']).toString() : null
  const path = chooseBuildPath([...paths], packageJson)
  if (path.runtime !== 'zip') {
    // Ohne den schnellen Weg gelten die engeren Grenzen, und der Build installiert die Pakete selbst.
    if ([...paths].some(isDependencyPath)) {
      throw rejected(archive, `node_modules in an upload that needs a build: ${path.reason}`)
    }
    if (paths.size > maxFiles || sourceBytes > maxSourceBytes || archive.length > maxArchiveBytes) {
      throw rejected(archive, 'Source limit exceeded')
    }
  }
  return { fileCount: paths.size, runtime: path.runtime, reason: path.reason ?? null }
}

// Der Grund (Pfad nicht erlaubt, Grenze überschritten, kein gültiges ZIP) bleibt im Log. Der Agent
// bekommt nur die allgemeine Meldung.
function rejected(archive, reason) {
  log.warn('source archive rejected', { reason, bytes: archive.length })
  return fail(422, 'Upload a valid source ZIP with allowed files.')
}

export class ReleaseReviews {
  constructor(platform, deployTokens, config) {
    this.platform = platform
    this.deployTokens = deployTokens
    this.bucket = config.releaseSourceBucket
    this.s3 = this.bucket ? new S3Client({ region: config.region }) : null
  }

  async latest(db, projectId) {
    const { rows } = await db.query(
      `SELECT ${reviewFields} FROM public.release_reviews
       WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [projectId],
    )
    return rows[0] || null
  }

  async verifiedProject(db, credential) {
    return this.deployTokens.authenticate(db, credential)
  }

  // Ein erneuter Upload derselben Quellen ist nur dann ein Duplikat, wenn der letzte Auftrag
  // nicht gescheitert ist. Sonst bliebe ein Fehlschlag durch ein vorübergehendes Problem
  // ohne Weg zurück, weil derselbe Quelltext nie erneut gebaut würde.
  async isDuplicate(latest, checksum) {
    if (latest?.sourceSha256 !== checksum) {
      return false
    }

    const job = await this.platform.releaseJobs?.forRelease(latest.id)
    return !['failed', 'dead'].includes(job?.status)
  }

  // Das Einreichen ist zugleich die Freigabe: Wer mit dem Konto des Owners angemeldet ist,
  // handelt in dessen Auftrag. Eine zweite Bestätigung im Browser gibt es nicht mehr.
  async submit(credential, archive) {
    if (!Buffer.isBuffer(archive) || !archive.length || archive.length > maxNodeArchiveBytes) {
      throw fail(400, archiveSizeMessage)
    }
    const digest = createHash('sha256').update(archive).digest()
    const checksum = digest.toString('hex')
    // Berechtigung und letzter Release in einer Transaktion. Erst danach folgt die teure Prüfung des Archivs,
    // damit ein Unberechtigter nie bis dorthin kommt.
    const { projectId, latestRelease } = await transaction(this.platform.pool, async db => {
      const { project } = await this.verifiedProject(db, credential)
      return { projectId: project.id, latestRelease: await this.latest(db, project.id) }
    })
    const { fileCount, runtime, reason } = inspectArchive(archive)

    const id = randomUUID()
    log.info('source archive checked', {
      projectId, releaseId: id, bytes: archive.length, files: fileCount, runtime, reason,
    })
    let objectKey = null
    let objectVersion = null
    if (this.s3) {
      if (await this.isDuplicate(latestRelease, checksum)) {
        log.info('identical source already released, nothing queued', { projectId, releaseId: latestRelease.id })
        return latestRelease
      }

      objectKey = `projects/${projectId}/releases/${id}.zip`
      const stored = await traceStep(log, 's3.PutObject', { projectId, releaseId: id, bytes: archive.length }, () => {
        return this.s3.send(new PutObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Body: archive,
          ContentType: 'application/zip',
          ChecksumSHA256: digest.toString('base64'),
        }), { abortSignal: AbortSignal.timeout(20_000) })
      })
      objectVersion = stored.VersionId
      if (!objectVersion || objectVersion === 'null') {
        log.error('release source bucket has no versioning', { projectId, releaseId: id })
        throw fail(503, 'The release source bucket must have versioning enabled.')
      }
    }

    const submitted = await traceStep(log, 'db.insertRelease', { projectId, releaseId: id }, () => transaction(this.platform.pool, async db => {
      const { actor, project, clientName } = await this.verifiedProject(db, credential)

      // Zwei gleichzeitige Uploads desselben Projekts laufen nacheinander. Sonst sähen beide
      // "noch kein Release" und legten dieselben Quellen doppelt an.
      await db.query("SELECT pg_advisory_xact_lock(hashtext('release:' || $1))", [project.id])
      const latest = await this.latest(db, project.id)
      if (await this.isDuplicate(latest, checksum)) return { review: latest, queued: false }

      const { rows } = await db.query(
        `INSERT INTO public.release_reviews
           (id, project_id, requested_by_user_id, client_name, status, decided_at, manifest, source_sha256,
            source_bytes, file_count, local_archive, source_object_key, source_object_version, runtime)
         VALUES ($1, $2, $3, $4, 'approved', now(), NULL, $5, $6, $7, $8, $9, $10, $11)
         RETURNING ${reviewFields}`,
        [
          id, project.id, actor.id, clientName, checksum,
          archive.length, fileCount, this.s3 ? null : archive, objectKey, objectVersion, runtime,
        ],
      )
      await this.platform.audit(
        db, actor, 'release.requested', { projectId }, { releaseId: id, approval: 'automatic' }, id,
      )

      // Release und Auftrag entstehen in derselben Transaktion: Entweder gibt es beides oder nichts.
      // Das ist das Outbox-Muster. Der Versand an die Queue folgt erst nach dem Commit.
      // enqueueReleaseJob löst einen noch offenen älteren Auftrag desselben Projekts ab.
      const queued = Boolean(this.platform.releaseBuilds?.canBuild(project.id))
      if (queued) {
        await enqueueReleaseJob(db, project.id, id)
      }
      return { review: rows[0], queued }
    }))

    // Geht der Versand schief, bleibt der Auftrag in der Tabelle und der Abgleich sendet ihn nach.
    if (submitted.queued) {
      await this.platform.releaseJobs?.publish().catch(error => {
        log.warn('release job message not sent, the reconcile run will retry', { projectId, releaseId: id, error })
      })
    }
    log.info('release submitted', { projectId, releaseId: submitted.review.id, queued: submitted.queued })
    return submitted.review
  }
}
