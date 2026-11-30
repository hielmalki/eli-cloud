// Prüft die Release-Pipeline gegen echtes PostgreSQL. AWS ist durch zustandsbehaftete Fakes ersetzt:
// Der Worker läuft den ganzen Weg von der Freigabe bis zum Alias "live" durch.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createDatabase } from '../../backend/database.mjs'
import { Platform } from '../../backend/platform.mjs'
import { AppResources } from '../../backend/appResources.mjs'
import { LambdaDeployments } from '../../backend/lambdaDeployments.mjs'
import { ReleaseBuilds } from '../../backend/releaseBuilds.mjs'
import { enqueueReleaseJob, ReleaseJobs } from '../../backend/releaseJobs.mjs'
import { ReleaseWorker } from '../../backend/releaseWorker.mjs'

const pool = createDatabase(process.env.DATABASE_URL)
const schema = 'pipeline_test_' + randomUUID().replaceAll('-', '')
const replace = sql => sql.replaceAll('public.', schema + '.').replaceAll("'public'", `'${schema}'`)
const scoped = {
  query: (sql, values) => pool.query(replace(sql), values),
  connect: async () => {
    const client = await pool.connect()
    return { query: (sql, values) => client.query(replace(sql), values), release: () => client.release() }
  },
}

const config = {
  region: 'eu-central-1',
  awsAccountId: '123456789012',
  appBoundaryArn: 'arn:aws:iam::123456789012:policy/ssc-app-boundary',
  buildBoundaryArn: 'arn:aws:iam::123456789012:policy/ssc-build-boundary',
  releaseSourceBucket: 'test-release-bucket',
  codeBuildProject: 'test-build-project',
  codeBuildProjectId: null,
  appLogRetentionDays: 30,
  appReservedConcurrency: null,
  workerLeaseSeconds: 60,
  releaseQueueUrl: null,
}

const digestOf = character => 'sha256:' + character.repeat(64)
const awsError = name => Object.assign(new Error(name), { name })

// Ein Lambda-Dienst im Arbeitsspeicher. Er kennt Funktionen, Versionen und Aliase und lässt
// eine neue Funktion zuerst "Pending" sein, wie das echte Lambda.
function fakeLambda({ health = 200 } = {}) {
  const calls = []
  const state = { functions: new Map(), health }
  return {
    calls,
    state,
    async send(command) {
      const name = command.constructor.name
      const input = command.input
      calls.push({ name, input })
      const fn = state.functions.get(input.FunctionName)

      if (name === 'GetFunctionCommand') {
        if (!fn) throw awsError('ResourceNotFoundException')
        if (input.Qualifier) {
          const version = fn.versions.get(input.Qualifier)
          return { Configuration: { State: 'Active' }, Code: { ResolvedImageUri: version.image } }
        }
        const pending = fn.pendingReads > 0
        if (pending) fn.pendingReads -= 1
        return {
          Configuration: {
            PackageType: 'Image',
            Architectures: ['x86_64'],
            State: pending ? 'Pending' : 'Active',
            LastUpdateStatus: 'Successful',
            RevisionId: 'rev-' + fn.revision,
            CodeSha256: fn.image,
          },
          Code: { ResolvedImageUri: fn.image },
        }
      }
      if (name === 'CreateFunctionCommand') {
        state.functions.set(input.FunctionName, {
          image: input.Code.ImageUri,
          versions: new Map(),
          aliases: new Map(),
          revision: 1,
          pendingReads: 1,
        })
        return {}
      }
      if (name === 'UpdateFunctionCodeCommand') {
        fn.image = input.ImageUri
        fn.revision += 1
        fn.pendingReads = 1
        return {}
      }
      if (name === 'ListVersionsByFunctionCommand') {
        return {
          Versions: [...fn.versions.entries()].map(([Version, value]) => ({
            Version, Description: value.description, CodeSha256: value.image,
          })),
        }
      }
      if (name === 'PublishVersionCommand') {
        const version = String(fn.versions.size + 1)
        fn.versions.set(version, { image: fn.image, description: input.Description })
        return { Version: version }
      }
      if (name === 'InvokeCommand') {
        const payload = JSON.stringify({ statusCode: state.health })
        return { Payload: Buffer.from(payload) }
      }
      if (name === 'GetAliasCommand') {
        const alias = fn.aliases.get(input.Name)
        if (!alias) throw awsError('ResourceNotFoundException')
        return { FunctionVersion: alias.version, RevisionId: 'alias-rev-' + alias.revision }
      }
      if (name === 'CreateAliasCommand') {
        fn.aliases.set(input.Name, { version: input.FunctionVersion, revision: 1 })
        return {}
      }
      if (name === 'UpdateAliasCommand') {
        const alias = fn.aliases.get(input.Name)
        assert.equal(input.RevisionId, 'alias-rev-' + alias.revision, 'the alias changes only from the state that was read')
        alias.version = input.FunctionVersion
        alias.revision += 1
        return {}
      }
      if (name === 'PutFunctionConcurrencyCommand') return {}
      throw new Error('unexpected Lambda command ' + name)
    },
  }
}

// IAM, ECR und Logs antworten auf jedes Kommando mit Erfolg. Was sie bekommen, prüft der Unit-Test.
const acceptingClient = () => ({ send: async () => ({}) })

function fakeCodeBuild() {
  const calls = []
  return {
    calls,
    async send(command) {
      calls.push(command.constructor.name)
      if (command.input.ids) {
        return {
          builds: [{
            buildComplete: true,
            buildStatus: 'SUCCEEDED',
            exportedEnvironmentVariables: [{ name: 'SSC_IMAGE_DIGEST', value: digestOf(currentDigest) }],
          }],
        }
      }
      return { build: { id: `test-build-project:${randomUUID()}` } }
    },
  }
}
let currentDigest = 'a'

try {
  await pool.query(`CREATE SCHEMA ${schema}`)
  for (const name of (await readdir(new URL('../migrations/', import.meta.url))).filter(file => file.endsWith('.sql')).sort()) {
    await scoped.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'))
  }

  const platform = new Platform(scoped, 'issuer')
  const ownerIdentity = { issuer: 'issuer', id: 'owner', email: 'owner@example.test' }
  const owner = await platform.ensureUser(ownerIdentity)
  const project = await platform.createProject(ownerIdentity, { name: 'Pipeline test' }, randomUUID())
  const otherProject = await platform.createProject(ownerIdentity, { name: 'Other app' }, randomUUID())
  await platform.check()

  const manifest = {
    healthCheck: { path: '/health' },
    build: { command: ['npm', 'ci'] },
    start: { command: ['node', 'server.mjs'] },
  }
  let releaseCounter = 0
  async function approvedRelease(projectId) {
    const id = randomUUID()
    releaseCounter += 1
    await scoped.query(
      `INSERT INTO public.release_reviews(
         id, project_id, requested_by_user_id, client_name, status, manifest, source_sha256,
         source_bytes, file_count, source_object_key, source_object_version, decided_at
       ) VALUES ($1, $2, $3, 'test', 'approved', $4, $5, 10, 2, $6, $7, now())`,
      [id, projectId, owner.id, JSON.stringify(manifest), 'f'.repeat(64),
        `projects/${projectId}/releases/${id}.zip`, 'version-' + releaseCounter],
    )
    return id
  }
  const enqueue = async (projectId, releaseId) => {
    const client = await scoped.connect()
    try {
      await client.query('BEGIN')
      const id = await enqueueReleaseJob(client, projectId, releaseId)
      await client.query('COMMIT')
      return id
    } finally {
      client.release()
    }
  }
  const job = async releaseId => (await scoped.query('SELECT * FROM public.release_jobs WHERE release_id = $1', [releaseId])).rows[0]
  const makeDue = () => scoped.query("UPDATE public.release_jobs SET next_attempt_at = now() WHERE status = 'queued'")

  // 1 · Outbox: Wird die Transaktion zurückgerollt, gibt es auch keinen Auftrag.
  const rolledBack = await approvedRelease(project.id)
  const client = await scoped.connect()
  try {
    await client.query('BEGIN')
    await enqueueReleaseJob(client, project.id, rolledBack)
    await client.query('ROLLBACK')
  } finally {
    client.release()
  }
  assert.equal(await job(rolledBack), undefined, 'a rolled back approval leaves no job behind')

  // 2 · Ein offener Auftrag je Projekt. Die neueste Freigabe löst die ältere ab.
  const first = await approvedRelease(project.id)
  const second = await approvedRelease(project.id)
  await enqueue(project.id, first)
  await enqueue(project.id, second)
  assert.equal((await job(first)).status, 'superseded')
  assert.equal((await job(second)).status, 'queued')
  await assert.rejects(
    scoped.query("INSERT INTO public.release_jobs(project_id, release_id, status) VALUES ($1, $2, 'queued')", [project.id, await approvedRelease(project.id)]),
    { code: '23505' },
  )

  // 3 · Beanspruchen: Nur einer gewinnt, veraltete Schritte werden abgewiesen, der Zaun hält.
  const jobs = new ReleaseJobs(scoped, config)
  const secondJob = await job(second)
  const claims = await Promise.all([jobs.claim(secondJob.id, 'ensure_resources', 'a'), jobs.claim(secondJob.id, 'ensure_resources', 'b')])
  assert.equal(claims.filter(Boolean).length, 1, 'exactly one worker gets the lease')
  const holder = claims.find(Boolean)
  assert.equal(await jobs.claim(secondJob.id, 'start_build', 'c'), null, 'a message for another step is stale')

  await scoped.query("UPDATE public.release_jobs SET lease_until = now() - interval '1 second' WHERE id = $1", [secondJob.id])
  const takeover = await jobs.claim(secondJob.id, 'ensure_resources', 'd')
  assert.equal(takeover.generation, holder.generation + 1)
  assert.equal(await jobs.advance(holder, 'start_build'), false, 'a worker that lost its lease can no longer write')
  assert.equal(await jobs.advance(takeover, 'start_build'), true)
  assert.equal((await job(second)).step, 'start_build')

  // 4 · Warten verbraucht keine Versuche, echte Fehler schon. Nach fünf Fehlern ist der Auftrag tot.
  for (let i = 0; i < 8; i += 1) {
    const claimed = await jobs.claim(secondJob.id, 'start_build', 'w')
    assert.equal(await jobs.retryLater(claimed, 0), 'queued')
  }
  assert.equal((await job(second)).attempt_count, 0)
  let status
  for (let i = 0; i < 5; i += 1) {
    const claimed = await jobs.claim(secondJob.id, 'start_build', 'w')
    status = await jobs.retryLater(claimed, 0, new Error('boom'))
  }
  assert.equal(status, 'dead')
  assert.equal((await job(second)).status, 'dead')
  await scoped.query("UPDATE public.release_jobs SET status = 'superseded' WHERE project_id = $1", [project.id])

  // 5 · Outbox-Versand: SQS bekommt Projekt als Gruppe und einen stabilen Duplikat-Schlüssel.
  const sentMessages = []
  let failSending = true
  const sqs = {
    async send(command) {
      if (failSending) throw new Error('SQS is down')
      sentMessages.push(command.input)
      return {}
    },
  }
  const queued = await approvedRelease(project.id)
  await enqueue(project.id, queued)
  const queueConfig = { ...config, releaseQueueUrl: 'https://sqs.eu-central-1.amazonaws.com/123456789012/test.fifo' }
  const outbox = new ReleaseJobs(scoped, queueConfig, sqs)
  assert.equal(await outbox.publish(), 0)
  assert.equal((await job(queued)).enqueued_at, null, 'a failed send leaves the job for the reconciliation')
  failSending = false
  assert.equal((await outbox.reconcile()).sent, 1)
  assert.equal(sentMessages.length, 1)
  assert.equal(sentMessages[0].MessageGroupId, project.id)
  assert.match(sentMessages[0].MessageDeduplicationId, new RegExp(`^${(await job(queued)).id}:ensure_resources:`))
  assert.equal(await outbox.publish(), 0, 'a sent message is not sent again')
  await scoped.query("UPDATE public.release_jobs SET status = 'superseded' WHERE project_id = $1", [project.id])

  // 6 · Der ganze Weg: Freigabe bis Alias "live", gesteuert vom Worker.
  const lambda = fakeLambda()
  const codebuild = fakeCodeBuild()
  const resources = new AppResources(scoped, config, { iam: acceptingClient(), ecr: acceptingClient(), logs: acceptingClient() })
  const builds = new ReleaseBuilds({ pool: scoped }, config, resources, { codebuild, s3: acceptingClient() })
  const deployments = new LambdaDeployments(scoped, config, lambda)
  const localJobs = new ReleaseJobs(scoped, config)
  const worker = new ReleaseWorker({ pool: scoped, jobs: localJobs, resources, builds, deployments })

  async function drive(releaseId) {
    for (let i = 0; i < 40; i += 1) {
      const current = await job(releaseId)
      if (['done', 'failed', 'dead', 'superseded'].includes(current.status)) return current
      await makeDue()
      await worker.runDue()
    }
    throw new Error('the release did not finish')
  }

  platform.deployments = deployments
  // Der Worker endet bei der Vorschau. Live geht eine Version erst durch den Owner.
  async function publishRelease(projectId, releaseId) {
    const { rows: [ready] } = await scoped.query(
      "SELECT id, status FROM public.deployments WHERE release_id = $1", [releaseId],
    )
    assert.equal(ready.status, 'ready')
    await platform.publish(ownerIdentity, projectId, ready.id, randomUUID())
  }

  const releaseOne = await approvedRelease(project.id)
  await enqueue(project.id, releaseOne)
  currentDigest = 'b'
  const finishedOne = await drive(releaseOne)
  assert.equal(finishedOne.status, 'done', finishedOne.last_error)
  assert.ok(!lambda.calls.some(call => call.name === 'CreateAliasCommand'), 'a preview does not move the alias')
  await publishRelease(project.id, releaseOne)

  const names = lambda.calls.map(call => call.name)
  const order = ['CreateFunctionCommand', 'PublishVersionCommand', 'InvokeCommand', 'CreateAliasCommand']
  assert.deepEqual(order.map(name => names.indexOf(name)).sort((a, b) => a - b), order.map(name => names.indexOf(name)),
    'the function is created, then published, then health checked, and switched live only by the owner')
  const functionName = `ssc-app-${project.id}`
  const created = lambda.calls.find(call => call.name === 'CreateFunctionCommand').input
  assert.equal(created.Code.ImageUri, `123456789012.dkr.ecr.eu-central-1.amazonaws.com/ssc/app/${project.id}@${digestOf('b')}`, 'deployed by digest, never by tag')
  assert.equal(lambda.state.functions.get(functionName).aliases.get('live').version, '1')
  assert.equal(lambda.calls.filter(call => call.name === 'CreateFunctionCommand').length, 1)

  const { rows: [afterOne] } = await scoped.query(
    `SELECT p.active_deployment_id, d.status, d.version_number, d.image_digest, d.lambda_version
     FROM public.projects p JOIN public.deployments d ON d.id = p.active_deployment_id WHERE p.id = $1`, [project.id])
  assert.deepEqual(
    { status: afterOne.status, version: afterOne.version_number, digest: afterOne.image_digest, lambda: afterOne.lambda_version },
    { status: 'succeeded', version: 1, digest: digestOf('b'), lambda: '1' },
  )
  const { rows: [resourceRow] } = await scoped.query('SELECT function_arn FROM public.app_resources WHERE project_id = $1', [project.id])
  assert.equal(resourceRow.function_arn, `arn:aws:lambda:eu-central-1:123456789012:function:${functionName}`)

  // 7 · Ein Duplikat der Nachricht richtet keinen Schaden an.
  assert.equal(await worker.handle({ jobId: finishedOne.id, step: 'activate_alias' }), 'stale')
  assert.equal(lambda.calls.filter(call => call.name === 'PublishVersionCommand').length, 1)

  // 8 · Gescheiterter Health-Aufruf: Die bisher aktive Version und der Alias bleiben unberührt.
  lambda.state.health = 500
  const releaseBroken = await approvedRelease(project.id)
  await enqueue(project.id, releaseBroken)
  currentDigest = 'c'
  const finishedBroken = await drive(releaseBroken)
  assert.equal(finishedBroken.status, 'failed')
  assert.match(finishedBroken.last_error, /health check failed/)
  assert.equal(lambda.state.functions.get(functionName).aliases.get('live').version, '1', 'a failed health check never moves the alias')
  const { rows: [afterBroken] } = await scoped.query('SELECT active_deployment_id FROM public.projects WHERE id = $1', [project.id])
  assert.equal(afterBroken.active_deployment_id, afterOne.active_deployment_id)
  assert.equal((await scoped.query("SELECT status FROM public.deployments WHERE release_id = $1", [releaseBroken])).rows[0].status, 'failed')

  // 9 · Zweite Version geht live, danach die Rücknahme.
  lambda.state.health = 200
  const releaseTwo = await approvedRelease(project.id)
  await enqueue(project.id, releaseTwo)
  currentDigest = 'd'
  assert.equal((await drive(releaseTwo)).status, 'done')
  await publishRelease(project.id, releaseTwo)
  const fn = lambda.state.functions.get(functionName)
  assert.equal(fn.aliases.get('live').version, String(fn.versions.size), 'the newest version is live')

  const rolled = await deployments.rollback(project.id)
  assert.equal(rolled.version, 1)
  assert.equal(fn.aliases.get('live').version, '1')
  const { rows: [afterRollback] } = await scoped.query(
    'SELECT p.active_deployment_id, d.version_number FROM public.projects p JOIN public.deployments d ON d.id = p.active_deployment_id WHERE p.id = $1', [project.id])
  assert.equal(afterRollback.version_number, 1)
  assert.equal((await scoped.query("SELECT status FROM public.deployments WHERE release_id = $1", [releaseTwo])).rows[0].status, 'rolled_back')
  await assert.rejects(deployments.rollback(project.id), { status: 409 })

  // 10 · Ein anderes Projekt bleibt unberührt und bekommt seine eigene Funktion.
  const otherRelease = await approvedRelease(otherProject.id)
  await enqueue(otherProject.id, otherRelease)
  currentDigest = 'e'
  assert.equal((await drive(otherRelease)).status, 'done')
  assert.ok(lambda.state.functions.has(`ssc-app-${otherProject.id}`))
  assert.equal(lambda.state.functions.size, 2)

  console.log('Outbox, one open job per project, lease and fencing, failure counting, SQS outbox, full release to live, duplicates, failed health check, rollback and project isolation passed.')
} finally {
  await pool.query(`DROP SCHEMA ${schema} CASCADE`)
  await pool.end()
}
