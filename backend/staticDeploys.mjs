// Veröffentlichen statischer Apps nach dem Prinzip inhaltsadressierter Dateien: Der Client nennt
// je Pfad die SHA-256-Prüfsumme, die Plattform antwortet mit den Inhalten, die ihr noch fehlen.
// Danach legt eine Transaktion die neue Version als Vorschau an. Es gibt keinen Build und keine Queue.
import { createHash, randomUUID } from 'node:crypto'
import { ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import * as z from 'zod/v4'
import { allowedSourcePath, maxStaticBytes, maxStaticFileBytes, maxStaticFiles } from '../mcp/releaseArchive.mjs'
import { transaction } from './database.mjs'
import { fail } from './errors.mjs'
import { logger, traceStep } from './logger.mjs'
import { blobKey } from './staticContent.mjs'

const log = logger.child('StaticDeploys')

const uploadLinkSeconds = 600

const fileList = z.array(z.object({
  path: z.string().min(1).max(512),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(0).max(maxStaticFileBytes),
}).strict()).min(1).max(maxStaticFiles)

// Prüft die Liste und bringt sie in eine feste Reihenfolge, damit gleiche Inhalte dieselbe
// Prüfsumme ergeben.
export function checkFiles(input) {
  const parsed = fileList.safeParse(input)
  if (!parsed.success) {
    throw fail(422, 'Send 1 to 1000 files with path, sha256 and bytes, at most 4 MiB per file.')
  }

  const files = parsed.data.toSorted((a, b) => a.path < b.path ? -1 : 1)
  const paths = new Set(files.map(file => file.path))
  if (paths.size !== files.length || !files.every(file => allowedSourcePath(file.path))) {
    throw fail(422, 'The file list contains a path that is not allowed.')
  }
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0)
  if (bytes === 0 || bytes > maxStaticBytes) {
    throw fail(422, 'A static app must have between 1 byte and 20 MiB.')
  }

  const manifest = Object.fromEntries(files.map(file => [file.path, { sha256: file.sha256, bytes: file.bytes }]))
  const text = JSON.stringify(manifest)
  const sha256 = createHash('sha256').update(text).digest('hex')
  return { files, manifest, text, sha256, bytes }
}

export class StaticDeploys {
  constructor(platform, config, s3) {
    this.platform = platform
    this.bucket = config.releaseSourceBucket
    // WHEN_REQUIRED: Das SDK soll keiner signierten Adresse eine eigene Prüfsumme beilegen. Die
    // verlangte Prüfsumme ist allein die der Datei.
    this.s3 = s3 ?? new S3Client({ region: config.region, requestChecksumCalculation: 'WHEN_REQUIRED' })
  }

  async project(credential) {
    return transaction(this.platform.pool, async db => {
      const { project } = await this.platform.releaseReviews.verifiedProject(db, credential)
      return project
    })
  }

  // Prüfsummen, deren Inhalt für dieses Projekt schon gespeichert ist.
  async stored(projectId) {
    const prefix = blobKey(projectId, '')
    const found = new Set()
    let token
    do {
      const page = await this.s3.send(new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ContinuationToken: token,
      }), { abortSignal: AbortSignal.timeout(8_000) })
      for (const object of page.Contents ?? []) {
        found.add(object.Key.slice(prefix.length))
      }
      token = page.NextContinuationToken
    } while (token)
    return found
  }

  async prepare(credential, input) {
    const { id: projectId } = await this.project(credential)
    const { files } = checkFiles(input)
    const stored = await this.stored(projectId)

    // Gleiche Inhalte unter mehreren Pfaden werden einmal hochgeladen.
    const missing = new Map(files.filter(file => !stored.has(file.sha256)).map(file => [file.sha256, file]))
    const uploads = await Promise.all([...missing.values()].map(async file => {
      const checksum = Buffer.from(file.sha256, 'hex').toString('base64')
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: blobKey(projectId, file.sha256),
        ContentLength: file.bytes,
        ChecksumSHA256: checksum,
      })
      // Die Prüfsumme ist Teil der Signatur: S3 nimmt nur genau diesen Inhalt unter diesem Namen an.
      const url = await getSignedUrl(this.s3, command, {
        expiresIn: uploadLinkSeconds,
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      })
      return { sha256: file.sha256, url, headers: { 'x-amz-checksum-sha256': checksum } }
    }))

    log.info('static deploy prepared', { projectId, files: files.length, missing: uploads.length })
    return { uploads }
  }

  async finish(credential, input) {
    const project = await this.project(credential)
    const projectId = project.id
    const checked = checkFiles(input)
    const stored = await this.stored(projectId)
    if (!checked.files.every(file => stored.has(file.sha256))) {
      throw fail(409, 'Not every file has been uploaded. Run the publish command again.')
    }

    // Das Verzeichnis der Version liegt versioniert neben den Dateien, wie das ZIP eines Releases.
    const id = randomUUID()
    const key = `projects/${projectId}/static/${id}.json`
    const object = await traceStep(log, 's3.PutManifest', { projectId, releaseId: id }, () => {
      return this.s3.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: checked.text,
        ContentType: 'application/json',
      }), { abortSignal: AbortSignal.timeout(8_000) })
    })
    if (!object.VersionId || object.VersionId === 'null') {
      throw fail(503, 'The release source bucket must have versioning enabled.')
    }

    const result = await traceStep(log, 'db.addStaticPreview', { projectId, releaseId: id }, () => {
      return this.addPreview(credential, { id, key, version: object.VersionId, checked })
    })
    log.info('static release stored', { projectId, releaseId: result.releaseId, status: result.status })
    return result
  }

  async addPreview(credential, { id, key, version, checked }) {
    return transaction(this.platform.pool, async db => {
      const { actor, project, clientName } = await this.platform.releaseReviews.verifiedProject(db, credential)
      // Dieselbe Sperre wie beim Einreichen: Releases eines Projekts laufen nacheinander.
      await db.query("SELECT pg_advisory_xact_lock(hashtext('release:' || $1))", [project.id])

      // Verglichen wird mit dem Stand, den der Owner zuletzt sieht: der offenen Vorschau, sonst
      // der veröffentlichten Version.
      const { rows: [current] } = await db.query(
        `WITH newest AS (
           SELECT id, status FROM public.deployments
           WHERE project_id = $1 AND status IN ('ready', 'succeeded', 'rolled_back')
           ORDER BY version_number DESC LIMIT 1
         )
         SELECT deployment.version_number AS version, deployment.release_id AS "releaseId",
                deployment.image_digest AS digest, deployment.status
         FROM public.projects project
         JOIN public.deployments deployment ON deployment.id = COALESCE(
           (SELECT id FROM newest WHERE status = 'ready'), project.active_deployment_id
         )
         WHERE project.id = $1`,
        [project.id],
      )
      // Ein noch offener Build-Auftrag ist älter als dieser Stand und darf ihn nicht mehr ablösen.
      await db.query(
        `UPDATE public.release_jobs
         SET status = 'superseded', lease_owner = NULL, lease_until = NULL, updated_at = now()
         WHERE project_id = $1 AND status IN ('queued', 'running')`,
        [project.id],
      )
      if (current?.digest === `sha256:${checked.sha256}`) {
        return {
          status: 'unchanged',
          published: current.status !== 'ready',
          projectId: project.id,
          releaseId: current.releaseId,
          version: current.version,
        }
      }

      await db.query(
        `INSERT INTO public.release_reviews
           (id, project_id, requested_by_user_id, client_name, status, decided_at, source_sha256,
            source_bytes, file_count, source_object_key, source_object_version, runtime)
         VALUES ($1, $2, $3, $4, 'approved', now(), $5, $6, $7, $8, $9, 'static')`,
        [
          id, project.id, actor.id, clientName, checked.sha256,
          checked.bytes, checked.files.length, key, version,
        ],
      )
      const { rows: [deployment] } = await db.query(
        `INSERT INTO public.deployments(
           project_id, release_id, version_number, created_by_user_id, status, image_digest,
           source_object_key, source_object_version, runtime, static_files, finished_at
         )
         SELECT $1, $2, COALESCE(MAX(version_number), 0) + 1, $3, 'ready', $4, $5, $6,
                'static', $7, now()
         FROM public.deployments WHERE project_id = $1
         RETURNING id, version_number AS version`,
        [project.id, id, actor.id, `sha256:${checked.sha256}`, key, version, JSON.stringify(checked.manifest)],
      )
      await this.platform.audit(
        db, actor, 'release.requested', { projectId: project.id }, { releaseId: id, approval: 'automatic' }, id,
      )
      return { status: 'preview', projectId: project.id, releaseId: id, version: deployment.version }
    })
  }
}
