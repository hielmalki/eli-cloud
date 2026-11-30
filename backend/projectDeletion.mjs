import { randomUUID } from 'node:crypto'
import {
  DeleteFunctionCommand,
  GetFunctionCommand,
  LambdaClient,
} from '@aws-sdk/client-lambda'
import {
  DeleteRepositoryCommand,
  DescribeRepositoriesCommand,
  ECRClient,
} from '@aws-sdk/client-ecr'
import {
  CloudWatchLogsClient,
  DeleteLogGroupCommand,
  DescribeLogGroupsCommand,
} from '@aws-sdk/client-cloudwatch-logs'
import {
  DeleteRoleCommand,
  DeleteRolePolicyCommand,
  DetachRolePolicyCommand,
  GetRoleCommand,
  IAMClient,
  ListAttachedRolePoliciesCommand,
  ListRolePoliciesCommand,
} from '@aws-sdk/client-iam'
import {
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { appNames } from './appNames.mjs'
import { awsClientOptions } from './awsClient.mjs'
import { transaction } from './database.mjs'
import { logger } from './logger.mjs'

const log = logger.child('ProjectDeletion')

const requestTimeoutMs = 15_000

// Nach so vielen Fehlversuchen gilt das Löschen als gescheitert. Es bleibt dann sichtbar und lässt
// sich von einem Platform-Admin erneut anstoßen. Aufgegeben wird nie still.
export const maxDeletionAttempts = 10

// Wartezeit nach dem n-ten Fehlversuch. Danach bleibt es bei der längsten Wartezeit. Sie ist kurz
// gehalten, damit ein behobener Fehler (zum Beispiel ein fehlendes Recht) bald wirkt.
const backoffSeconds = [60, 300, 900]

// Ein Schritt räumt höchstens so viele S3-Seiten ab. Bleibt etwas übrig, läuft der nächste Versuch weiter.
const maxS3Batches = 30

// So lange wartet das Löschen, wenn noch ein Release-Schritt des Projekts läuft.
const waitForReleaseSeconds = 30

// Namen, die "es gibt es nicht (mehr)" bedeuten. Für das Löschen ist das der gewünschte Zustand.
const missingNames = new Set([
  'ResourceNotFoundException',
  'RepositoryNotFoundException',
  'NoSuchEntityException',
  'NoSuchEntity',
])

async function allowMissing(call) {
  try {
    return await call()
  } catch (error) {
    if (missingNames.has(error.name)) {
      return null
    }
    throw error
  }
}

function isDatabaseError(error) {
  return /^[0-9A-Z]{5}$/.test(error.code ?? '')
}

function describe(error) {
  return `${error.name}: ${error.message}`.slice(0, 500)
}

const deletionFields = `id, project_id AS "projectId", project_name AS "projectName",
  requested_by_user_id AS "requestedByUserId", status, generation,
  attempt_count AS "attemptCount", last_error AS "lastError"`

// Baut alles ab, was zu einem Projekt gehört: erst die AWS-Ressourcen, dann die Datenbankzeilen.
// Die Reihenfolge ist Absicht. Die Zeilen sind der einzige Beleg dafür, dass es Ressourcen gibt.
// Würden sie zuerst verschwinden und AWS scheitern, bliebe etwas zurück, das niemand mehr findet
// und das weiter Geld kostet.
//
// Jeder Schritt ist wiederholbar. "Gibt es nicht" zählt als Erfolg, ein Abbruch mitten drin richtet
// beim nächsten Versuch nichts an. Alle Namen entstehen aus der Projekt-ID (appNames), nie aus
// gespeicherten Werten oder Eingaben. Darum gilt das Löschen auch für Projekte, die vor dieser
// Funktion angelegt wurden.
export class ProjectDeletions {
  constructor(pool, config, clients = {}) {
    this.pool = pool
    this.config = config
    // Ohne Pipeline-Konfiguration gibt es lokal keine AWS-Ressourcen, die abzubauen wären.
    this.awsEnabled = Boolean(config.releasePipeline && config.awsAccountId)

    if (this.awsEnabled) {
      const options = awsClientOptions(config)
      this.lambda = clients.lambda ?? new LambdaClient(options)
      this.ecr = clients.ecr ?? new ECRClient(options)
      this.logs = clients.logs ?? new CloudWatchLogsClient(options)
      this.iam = clients.iam ?? new IAMClient(options)
      // S3 bleibt beim Standard-Endpunkt: Der Gateway-Endpunkt der VPC greift nur dort.
      this.s3 = clients.s3 ?? new S3Client({ region: config.region })
    }
  }

  send(client, command) {
    return client.send(command, { abortSignal: AbortSignal.timeout(requestTimeoutMs) })
  }

  async due(limit = 5) {
    const { rows } = await this.pool.query(
      `SELECT id FROM public.project_deletions
       WHERE status IN ('queued', 'running')
         AND next_attempt_at <= now()
         AND (lease_until IS NULL OR lease_until < now())
       ORDER BY created_at
       LIMIT $1`,
      [limit],
    )
    return rows
  }

  // Für die lokale Schleife und den Abgleich der Worker-Lambda.
  async runDue() {
    const outcomes = []
    for (const { id } of await this.due()) {
      outcomes.push(await this.handle(id))
    }
    return outcomes
  }

  async claim(deletionId, owner) {
    const { rows: [deletion] } = await this.pool.query(
      `UPDATE public.project_deletions
       SET status = 'running', generation = generation + 1,
           lease_owner = $2, lease_until = now() + make_interval(secs => $3),
           updated_at = now()
       WHERE id = $1 AND status IN ('queued', 'running')
         AND next_attempt_at <= now()
         AND (lease_until IS NULL OR lease_until < now())
       RETURNING ${deletionFields}`,
      [deletionId, owner, this.config.workerLeaseSeconds],
    )
    return deletion ?? null
  }

  async handle(deletionId, owner = randomUUID()) {
    const deletion = await this.claim(deletionId, owner)
    if (!deletion) {
      return 'stale'
    }

    try {
      const outcome = await this.run(deletion)
      if (outcome === 'waiting') {
        await this.retryLater(deletion, waitForReleaseSeconds)
        return 'waiting'
      }
      if (outcome === 'more') {
        await this.retryLater(deletion, 1)
        return 'more'
      }
      log.info('project deleted', { projectId: deletion.projectId })
      return 'done'
    } catch (error) {
      if (isDatabaseError(error)) {
        // Die Datenbank selbst ist gestört. Der Lease läuft ab, danach ist der Auftrag wieder fällig.
        log.error('project deletion hit a database error', { projectId: deletion.projectId, error })
        return 'database-error'
      }
      return this.recover(deletion, error)
    }
  }

  // Ein Fehlschlag wird gezählt und später wiederholt. Nach maxDeletionAttempts bleibt der Auftrag
  // als 'failed' stehen, das Projekt weiterhin gesperrt, bis ein Admin es erneut anstößt.
  async recover(deletion, error) {
    const attempt = deletion.attemptCount + 1
    const delay = backoffSeconds[Math.min(attempt - 1, backoffSeconds.length - 1)]
    const status = await this.retryLater(deletion, delay, describe(error))

    if (status === 'failed') {
      log.error('project deletion failed for good, AWS resources may still exist', {
        projectId: deletion.projectId,
        attempts: attempt,
        error,
      })
    } else {
      log.warn('project deletion will be retried', { projectId: deletion.projectId, attempt, error })
    }
    return status === 'failed' ? 'failed' : 'retry'
  }

  async retryLater(deletion, delaySeconds, error = null) {
    const failed = error !== null
    const { rows: [updated] } = await this.pool.query(
      `UPDATE public.project_deletions
       SET attempt_count = attempt_count + $4,
           status = CASE WHEN attempt_count + $4 >= $6 THEN 'failed' ELSE 'queued' END,
           last_error = COALESCE($5, last_error),
           lease_owner = NULL, lease_until = NULL,
           next_attempt_at = now() + make_interval(secs => $3),
           updated_at = now()
       WHERE id = $1 AND generation = $2 AND status = 'running'
       RETURNING status`,
      [
        deletion.id,
        deletion.generation,
        delaySeconds,
        failed ? 1 : 0,
        failed ? error : null,
        maxDeletionAttempts,
      ],
    )
    return updated?.status ?? null
  }

  async run(deletion) {
    const { projectId } = deletion

    // Ein Release-Schritt, der gerade läuft, könnte Ressourcen anlegen, während wir sie löschen.
    // Beim Löschauftrag wurde sein Auftrag abgelöst, der Lease läuft aber noch bis zum Ende.
    if (await this.releaseStepRunning(projectId)) {
      return 'waiting'
    }

    if (this.awsEnabled) {
      const finished = await this.deleteAwsResources(projectId)
      if (!finished) {
        return 'more'
      }
      await this.verifyAwsResourcesGone(projectId)
    } else if (await this.hasRecordedResources(projectId)) {
      // Das Projekt hat AWS-Ressourcen, aber dieser Prozess darf sie nicht anfassen. Löschen wir die
      // Zeilen trotzdem, blieben sie ohne Besitzer zurück. Lieber scheitern und es sichtbar machen.
      throw new Error('This project has AWS resources, but AWS cleanup is not configured for this process.')
    }

    await this.deleteDatabaseRows(deletion)
    return 'done'
  }

  async releaseStepRunning(projectId) {
    const { rowCount } = await this.pool.query(
      'SELECT 1 FROM public.release_jobs WHERE project_id = $1 AND lease_until > now()',
      [projectId],
    )
    return rowCount > 0
  }

  async hasRecordedResources(projectId) {
    const { rowCount } = await this.pool.query(
      'SELECT 1 FROM public.app_resources WHERE project_id = $1',
      [projectId],
    )
    return rowCount > 0
  }

  // Gibt false zurück, wenn in S3 noch Objekte übrig sind und der nächste Versuch weitermacht.
  async deleteAwsResources(projectId) {
    const names = appNames(projectId, this.config)

    // Lambda zuerst: Danach kann niemand mehr das Image oder die Rolle benutzen.
    // Ohne Qualifier löscht der Aufruf die Funktion mit allen Versionen, Aliasen und der Concurrency.
    for (const functionName of [names.functionName, names.zipFunctionName]) {
      await allowMissing(() => this.send(this.lambda, new DeleteFunctionCommand({
        FunctionName: functionName,
      })))
    }

    // force löscht auch die Images im Repository.
    await allowMissing(() => this.send(this.ecr, new DeleteRepositoryCommand({
      repositoryName: names.repositoryName,
      force: true,
    })))

    await allowMissing(() => this.send(this.logs, new DeleteLogGroupCommand({
      logGroupName: names.logGroupName,
    })))

    await this.deleteRole(names.executionRoleName)
    await this.deleteRole(names.buildRoleName)

    return this.deleteReleaseObjects(projectId)
  }

  // Eine Rolle lässt sich erst löschen, wenn keine Richtlinie mehr an ihr hängt.
  async deleteRole(roleName) {
    const inline = await allowMissing(() => this.send(this.iam, new ListRolePoliciesCommand({
      RoleName: roleName,
    })))
    if (!inline) {
      return
    }

    for (const policyName of inline.PolicyNames ?? []) {
      await allowMissing(() => this.send(this.iam, new DeleteRolePolicyCommand({
        RoleName: roleName,
        PolicyName: policyName,
      })))
    }

    const attached = await allowMissing(() => this.send(this.iam, new ListAttachedRolePoliciesCommand({
      RoleName: roleName,
    })))
    for (const policy of attached?.AttachedPolicies ?? []) {
      await allowMissing(() => this.send(this.iam, new DetachRolePolicyCommand({
        RoleName: roleName,
        PolicyArn: policy.PolicyArn,
      })))
    }

    await allowMissing(() => this.send(this.iam, new DeleteRoleCommand({ RoleName: roleName })))
  }

  // Der Bucket ist versioniert. Ein einfaches Löschen legte nur einen Marker an, die Daten blieben
  // und kosteten weiter. Darum werden alle Versionen und alle Löschmarker einzeln entfernt.
  async deleteReleaseObjects(projectId) {
    const prefix = `projects/${projectId}/`

    for (let batch = 0; batch < maxS3Batches; batch++) {
      const page = await this.send(this.s3, new ListObjectVersionsCommand({
        Bucket: this.config.releaseSourceBucket,
        Prefix: prefix,
      }))
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]
        .map(entry => ({ Key: entry.Key, VersionId: entry.VersionId }))

      if (objects.length === 0) {
        return true
      }

      const result = await this.send(this.s3, new DeleteObjectsCommand({
        Bucket: this.config.releaseSourceBucket,
        Delete: { Objects: objects, Quiet: true },
      }))
      if (result.Errors?.length) {
        throw new Error(`S3 could not delete ${result.Errors.length} objects: ${result.Errors[0].Code}`)
      }
    }

    return false
  }

  // Erst wenn AWS selbst bestätigt, dass nichts mehr da ist, dürfen die Zeilen verschwinden.
  async verifyAwsResourcesGone(projectId) {
    const names = appNames(projectId, this.config)
    const remaining = []

    for (const functionName of [names.functionName, names.zipFunctionName]) {
      if (await allowMissing(() => this.send(this.lambda, new GetFunctionCommand({
        FunctionName: functionName,
      })))) {
        remaining.push('Lambda function')
      }
    }

    if (await allowMissing(() => this.send(this.ecr, new DescribeRepositoriesCommand({
      repositoryNames: [names.repositoryName],
    })))) {
      remaining.push('ECR repository')
    }

    const groups = await this.send(this.logs, new DescribeLogGroupsCommand({
      logGroupNamePrefix: names.logGroupName,
    }))
    if ((groups.logGroups ?? []).some(group => group.logGroupName === names.logGroupName)) {
      remaining.push('log group')
    }

    for (const roleName of [names.executionRoleName, names.buildRoleName]) {
      if (await allowMissing(() => this.send(this.iam, new GetRoleCommand({ RoleName: roleName })))) {
        remaining.push(`IAM role ${roleName}`)
      }
    }

    const objects = await this.send(this.s3, new ListObjectVersionsCommand({
      Bucket: this.config.releaseSourceBucket,
      Prefix: `projects/${projectId}/`,
      MaxKeys: 1,
    }))
    if ((objects.Versions?.length ?? 0) + (objects.DeleteMarkers?.length ?? 0) > 0) {
      remaining.push('S3 objects')
    }

    if (remaining.length > 0) {
      throw new Error(`Still present after deletion: ${remaining.join(', ')}.`)
    }
  }

  // Alles in einer Transaktion. Die Reihenfolge folgt den Fremdschlüsseln: Was auf das Projekt
  // zeigt und nicht von selbst mitgelöscht wird, geht zuerst. Das Audit-Protokoll bleibt bestehen.
  async deleteDatabaseRows(deletion) {
    const { projectId } = deletion

    await transaction(this.pool, async db => {
      // Nur der Besitzer des aktuellen Leases darf abschließen.
      const { rowCount } = await db.query(
        `UPDATE public.project_deletions
         SET status = 'done', finished_at = now(), last_error = NULL,
             lease_owner = NULL, lease_until = NULL, updated_at = now()
         WHERE id = $1 AND generation = $2 AND status = 'running'`,
        [deletion.id, deletion.generation],
      )
      if (rowCount !== 1) {
        throw Object.assign(new Error('The deletion lease was lost.'), { code: 'LEASE' })
      }

      await db.query('UPDATE public.projects SET active_deployment_id = NULL WHERE id = $1', [projectId])
      await db.query('DELETE FROM public.app_resources WHERE project_id = $1', [projectId])
      await db.query('DELETE FROM public.project_operations WHERE project_id = $1', [projectId])
      await db.query('DELETE FROM public.deployments WHERE project_id = $1', [projectId])
      await db.query('DELETE FROM public.project_grants WHERE project_id = $1', [projectId])
      // Release-Aufträge, Freigaben, Builds, MCP-Zugänge und Gateway-Tokens fallen per CASCADE mit weg.
      await db.query('DELETE FROM public.projects WHERE id = $1', [projectId])

      await db.query(
        `INSERT INTO public.audit_events(actor_type, actor_user_id, action, project_id, request_id, changes)
         VALUES ('user', $1, 'project.deleted', $2, $3, $4)`,
        [
          deletion.requestedByUserId,
          projectId,
          `deletion-${deletion.id}`,
          JSON.stringify({ name: deletion.projectName }),
        ],
      )
    })
  }
}
