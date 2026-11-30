import { randomUUID } from 'node:crypto'
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs'
import { awsClientOptions } from './awsClient.mjs'
import { logger } from './logger.mjs'

const log = logger.child('ReleaseJobs')

export const steps = ['ensure_resources', 'start_build', 'await_build', 'publish_version', 'activate_alias']

// Nach so vielen echten Fehlversuchen in einem Schritt gilt der Auftrag als tot. Warten auf einen
// laufenden Build ist kein Fehlversuch und zählt deshalb nicht mit.
export const maxFailedAttempts = 5

// Eine Nachricht, die so lange unbestätigt in der Queue liegt, wird als verloren betrachtet
// und neu gesendet. Doppelte Nachrichten sind harmlos, weil claim() sie abweist.
const lostMessageMinutes = 10

// So lange darf das Senden einer Nachricht dauern. Der Worker ruft publish() selbst nach jedem Schritt auf
// und läuft in einer VPC ohne IPv4-Ausgang; die erste Verbindung nach einem kalten Start braucht dort
// Zeit. Läuft die Frist trotzdem ab, ist meist der Endpunkt falsch (siehe sqsClientOptions).
// Scheitert das Senden, holt reconcile() es nach.
const sendTimeoutMs = 10_000

const jobFields = `id, project_id AS "projectId", release_id AS "releaseId", step, status,
  generation, attempt_count AS "attemptCount", created_at AS "createdAt", last_error AS "lastError"`

// Der Auftrag und die Freigabe müssen in derselben Transaktion entstehen. Darum nimmt enqueue
// die offene Transaktion entgegen und schickt selbst nichts an AWS. Das Versenden übernimmt
// publish() danach (Outbox-Muster).
export async function enqueueReleaseJob(db, projectId, releaseId) {
  // Die neueste Freigabe gewinnt. Ein noch offener älterer Auftrag desselben Projekts wird abgelöst,
  // sonst würde der Unique-Index release_jobs_one_open die neue Freigabe blockieren.
  await db.query(
    `UPDATE public.release_jobs
     SET status = 'superseded', lease_owner = NULL, lease_until = NULL, updated_at = now()
     WHERE project_id = $1 AND status IN ('queued', 'running')`,
    [projectId],
  )
  const { rows: [job] } = await db.query(
    `INSERT INTO public.release_jobs(project_id, release_id)
     VALUES ($1, $2)
     ON CONFLICT (release_id) DO NOTHING
     RETURNING id`,
    [projectId, releaseId],
  )
  return job?.id ?? null
}

// Das SDK ersetzt den Endpunkt standardmäßig durch den Host der QueueUrl. Der ist
// sqs.<region>.amazonaws.com und hat kein IPv6. Dann würde useDualstackEndpoint ignoriert, und das
// Senden hängt in der VPC ohne IPv4-Ausgang bis zur Frist. Darum wird der Dual-Stack-Endpunkt erzwungen.
function sqsClientOptions(config) {
  return {
    ...awsClientOptions(config),
    useQueueUrlAsEndpoint: false,
  }
}

export class ReleaseJobs {
  constructor(pool, config, sqs) {
    this.pool = pool
    this.config = config
    this.queueUrl = config.releaseQueueUrl
    this.sqs = sqs ?? (this.queueUrl ? new SQSClient(sqsClientOptions(config)) : null)
  }

  // Sendet Aufträge, die noch keine Nachricht haben und fällig sind. Scheitert der Versand, bleibt
  // die Zeile unverändert liegen und der Abgleich holt ihn nach. Ohne Queue (lokale Entwicklung)
  // tut die Methode nichts: Dort fragt der Prozess die Tabelle direkt ab.
  async publish(limit = 10) {
    if (!this.sqs) {
      return 0
    }

    const { rows: due } = await this.pool.query(
      `SELECT id, project_id AS "projectId", step, generation
       FROM public.release_jobs
       WHERE status = 'queued' AND enqueued_at IS NULL AND next_attempt_at <= now()
       ORDER BY created_at
       LIMIT $1`,
      [limit],
    )

    let sent = 0
    for (const job of due) {
      const startedAt = Date.now()
      try {
        await this.sqs.send(new SendMessageCommand({
          QueueUrl: this.queueUrl,
          MessageBody: JSON.stringify({ jobId: job.id, step: job.step }),
          // Ein Projekt, eine Reihe: FIFO ordnet die Nachrichten eines Projekts.
          MessageGroupId: job.projectId,
          // Derselbe Zustand ergibt dieselbe ID, SQS verwirft ein Duplikat binnen fünf Minuten.
          MessageDeduplicationId: `${job.id}:${job.step}:${job.generation}`,
        }), { abortSignal: AbortSignal.timeout(sendTimeoutMs) })
        await this.pool.query(
          'UPDATE public.release_jobs SET enqueued_at = now() WHERE id = $1 AND enqueued_at IS NULL',
          [job.id],
        )
        sent += 1
      } catch (error) {
        // elapsedMs gegen sendTimeoutMs verrät, ob die Frist ablief (Verbindung hing) oder SQS früher abwies.
        log.error('could not send release job message', {
          jobId: job.id,
          elapsedMs: Date.now() - startedAt,
          timeoutMs: sendTimeoutMs,
          error,
        })
      }
    }
    return sent
  }

  // Lokale Entwicklung: Fällige Aufträge direkt aus der Tabelle lesen, ohne SQS.
  async due(limit = 5) {
    const { rows } = await this.pool.query(
      `SELECT id, step FROM public.release_jobs
       WHERE status = 'queued' AND next_attempt_at <= now()
       ORDER BY created_at
       LIMIT $1`,
      [limit],
    )
    return rows
  }

  // Beansprucht den Auftrag für einen Schritt. Gelingt das nicht, ist die Nachricht veraltet:
  // Der Schritt ist schon weiter, der Auftrag abgelöst oder ein anderer Worker hält den Lease.
  async claim(jobId, step, owner) {
    const { rows: [job] } = await this.pool.query(
      `UPDATE public.release_jobs
       SET status = 'running', generation = generation + 1,
           lease_owner = $3, lease_until = now() + make_interval(secs => $4),
           updated_at = now()
       WHERE id = $1 AND step = $2 AND status IN ('queued', 'running')
         AND (lease_until IS NULL OR lease_until < now())
       RETURNING ${jobFields}`,
      [jobId, step, owner, this.config.workerLeaseSeconds],
    )
    return job ?? null
  }

  // Jede Zustandsänderung gilt nur, wenn der Auftrag noch derselben Generation gehört und läuft.
  // Wer mit einer älteren Zahl schreiben will, hat seinen Lease verloren und hört auf.
  async advance(job, nextStep) {
    const result = await this.pool.query(
      `UPDATE public.release_jobs
       SET step = $3, status = 'queued', attempt_count = 0, last_error = NULL,
           lease_owner = NULL, lease_until = NULL,
           next_attempt_at = now(), enqueued_at = NULL, updated_at = now()
       WHERE id = $1 AND generation = $2 AND status = 'running'`,
      [job.id, job.generation, nextStep],
    )
    return result.rowCount === 1
  }

  async finish(job) {
    return this.settle(job, 'done', null)
  }

  async fail(job, error) {
    return this.settle(job, 'failed', error)
  }

  async settle(job, status, error) {
    const result = await this.pool.query(
      `UPDATE public.release_jobs
       SET status = $3, last_error = $4, lease_owner = NULL, lease_until = NULL, updated_at = now()
       WHERE id = $1 AND generation = $2 AND status = 'running'`,
      [job.id, job.generation, status, error ? String(error).slice(0, 500) : null],
    )
    return result.rowCount === 1
  }

  // Gibt den Lease zurück und plant den nächsten Versuch. Mit Fehler zählt der Versuch mit,
  // nach maxFailedAttempts wird der Auftrag tot. Ohne Fehler wartet der Auftrag nur (zum Beispiel
  // auf einen laufenden Build) und verbraucht keinen Versuch.
  async retryLater(job, delaySeconds, error = null) {
    const failed = error !== null
    const { rows: [updated] } = await this.pool.query(
      `UPDATE public.release_jobs
       SET attempt_count = attempt_count + $4,
           status = CASE WHEN attempt_count + $4 >= $6 THEN 'dead' ELSE 'queued' END,
           last_error = COALESCE($5, last_error),
           lease_owner = NULL, lease_until = NULL,
           next_attempt_at = now() + make_interval(secs => $3), enqueued_at = NULL,
           updated_at = now()
       WHERE id = $1 AND generation = $2 AND status = 'running'
       RETURNING status`,
      [
        job.id,
        job.generation,
        delaySeconds,
        failed ? 1 : 0,
        failed ? String(error).slice(0, 500) : null,
        maxFailedAttempts,
      ],
    )
    return updated?.status ?? null
  }

  // Das Wecksignal von CodeBuild nennt nur die Build-ID. Daraus ergibt sich der Auftrag.
  async forBuild(providerId) {
    const { rows: [job] } = await this.pool.query(
      `SELECT job.id, job.step
       FROM public.release_builds build
       JOIN public.release_jobs job ON job.release_id = build.release_id
       WHERE build.provider_id = $1 AND job.status IN ('queued', 'running')`,
      [providerId],
    )
    return job ?? null
  }

  async forRelease(releaseId) {
    const { rows: [job] } = await this.pool.query(
      `SELECT ${jobFields} FROM public.release_jobs WHERE release_id = $1`,
      [releaseId],
    )
    return job ?? null
  }

  // Repariert, was liegen geblieben ist, und sendet fällige Nachrichten nach.
  async reconcile() {
    // Ein Worker ist mitten im Schritt gestorben. Sein Lease ist abgelaufen, der Auftrag wird
    // wieder fällig. Die Generation sorgt dafür, dass der tote Worker nichts mehr schreiben kann.
    const expired = await this.pool.query(
      `UPDATE public.release_jobs
       SET status = 'queued', lease_owner = NULL, lease_until = NULL,
           next_attempt_at = now(), enqueued_at = NULL, updated_at = now()
       WHERE status = 'running' AND lease_until < now()`,
    )

    // Eine Nachricht, die zu lange unbestätigt blieb, gilt als verloren.
    const lost = await this.pool.query(
      `UPDATE public.release_jobs
       SET enqueued_at = NULL, updated_at = now()
       WHERE status = 'queued' AND next_attempt_at <= now()
         AND enqueued_at < now() - make_interval(mins => $1)`,
      [lostMessageMinutes],
    )

    const sent = await this.publish(25)
    if (expired.rowCount || lost.rowCount || sent) {
      log.info('release jobs reconciled', {
        expiredLeases: expired.rowCount,
        lostMessages: lost.rowCount,
        sent,
      })
    }
    return { expiredLeases: expired.rowCount, lostMessages: lost.rowCount, sent }
  }
}

export function newLeaseOwner() {
  return randomUUID()
}
