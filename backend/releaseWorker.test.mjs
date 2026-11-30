import assert from 'node:assert/strict'
import test from 'node:test'
import { ReleaseWorker } from './releaseWorker.mjs'
import { imageBuildspec } from './releaseImage.mjs'
import { loadConfig } from './config.mjs'

const job = {
  id: 'job-1',
  projectId: 'project-1',
  releaseId: 'release-1',
  step: 'start_build',
  generation: 1,
  createdAt: new Date(),
}

// Zeichnet auf, was der Worker mit dem Auftrag macht, ohne Datenbank und ohne AWS.
function setup({ step = 'start_build', createdAt = new Date(), stepError, approved = true, projectStatus = 'enabled' } = {}) {
  const calls = []
  const jobs = {
    claim: async () => ({ ...job, step, createdAt }),
    advance: async (_job, next) => { calls.push(['advance', next]); return true },
    retryLater: async (_job, seconds, error) => { calls.push(['retryLater', seconds, error ?? null]); return 'queued' },
    finish: async () => { calls.push(['finish']); return true },
    fail: async (_job, reason) => { calls.push(['fail', reason]); return true },
    publish: async () => { calls.push(['publish']) },
  }
  const pool = {
    query: async (sql) => {
      if (/FROM public\.projects/.test(sql)) {
        return { rows: [{ access_status: projectStatus }] }
      }
      if (/release_reviews/.test(sql)) {
        return { rows: [{ id: 'release-1', projectId: 'project-1', status: approved ? 'approved' : 'declined', manifest: {} }] }
      }
      calls.push(['markDeploymentFailed'])
      return { rows: [] }
    },
  }
  const resources = { ensure: async () => { if (stepError) throw stepError } }
  const builds = { canBuild: () => true }
  const pauses = []
  const sleep = async milliseconds => { pauses.push(milliseconds) }
  const worker = new ReleaseWorker({ pool, jobs, resources, builds, deployments: {}, sleep })
  return { worker, calls, pauses }
}

const message = { jobId: 'job-1', step: 'ensure_resources' }

test('a successful step advances the job and sends the next message', async () => {
  const { worker, calls } = setup({ step: 'ensure_resources' })

  assert.equal(await worker.handle(message), 'advanced')
  assert.deepEqual(calls, [['advance', 'start_build'], ['publish']])
})

test('a throttled AWS call is retried and counts as an attempt', async () => {
  const error = Object.assign(new Error('slow down'), { name: 'ThrottlingException' })
  const { worker, calls } = setup({ step: 'ensure_resources', stepError: error })

  assert.equal(await worker.handle(message), 'retry')
  assert.deepEqual(calls, [['retryLater', 30, 'ThrottlingException: slow down']])
})

test('an AWS server error is retried, a client error is final', async () => {
  const serverError = Object.assign(new Error('boom'), { name: 'ServiceFailure', $metadata: { httpStatusCode: 503 } })
  const retried = setup({ step: 'ensure_resources', stepError: serverError })
  assert.equal(await retried.worker.handle(message), 'retry')

  const denied = Object.assign(new Error('no access'), { name: 'AccessDeniedException', $metadata: { httpStatusCode: 403 } })
  const final = setup({ step: 'ensure_resources', stepError: denied })
  assert.equal(await final.worker.handle(message), 'failed')
  assert.deepEqual(final.calls, [['fail', 'AccessDeniedException: no access'], ['markDeploymentFailed']])
})

test('a database error is not blamed on the release: the message goes back to the queue', async () => {
  const error = Object.assign(new Error('connection lost'), { code: '08006' })
  const { worker, calls } = setup({ step: 'ensure_resources', stepError: error })

  await assert.rejects(() => worker.handle(message), /connection lost/)
  assert.deepEqual(calls, [], 'nothing is written, the lease simply expires and the reconciliation retries')
})

test('a step that only waits for AWS is repeated in the same call', async () => {
  const { worker, calls, pauses } = setup()
  let attempts = 0
  worker.builds = {
    canBuild: () => true,
    startApproved: async () => {
      attempts += 1
      if (attempts < 3) {
        throw Object.assign(new Error('role not usable'), { transient: true, rolePropagation: true })
      }
      return { status: 'building' }
    },
  }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'start_build' }), 'advanced')
  assert.deepEqual(pauses, [1000, 2000])
  assert.deepEqual(calls, [['advance', 'await_build'], ['publish']])
})

test('when waiting takes too long the job goes back to the queue without losing an attempt', async () => {
  const { worker, calls, pauses } = setup()
  worker.builds = { canBuild: () => true, startApproved: async () => ({ status: 'starting' }) }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'start_build' }), 'waiting')
  assert.ok(pauses.reduce((sum, value) => sum + value, 0) <= 45_000)
  assert.deepEqual(calls, [['retryLater', 10, null]])
})

test('a running build is not polled inside the call, CodeBuild reports its end', async () => {
  const { worker, calls, pauses } = setup({ step: 'await_build' })
  worker.builds = { canBuild: () => true, read: async () => ({ status: 'building' }) }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'await_build' }), 'waiting')
  assert.deepEqual(pauses, [])
  assert.deepEqual(calls, [['retryLater', 20, null]])
})

test('a release that is no longer approved is not built', async () => {
  const { worker, calls } = setup({ step: 'ensure_resources', approved: false })

  assert.equal(await worker.handle(message), 'failed')
  assert.deepEqual(calls[0], ['fail', 'This release is no longer approved.'])
})

test('a release that takes too long fails instead of staying in progress forever', async () => {
  const { worker, calls } = setup({ step: 'ensure_resources', createdAt: new Date(Date.now() - 31 * 60 * 1000) })

  assert.equal(await worker.handle(message), 'failed')
  assert.match(calls[0][1], /took too long/)
})

test('a stale message does nothing', async () => {
  const calls = []
  const jobs = { claim: async () => null }
  const worker = new ReleaseWorker({ pool: { query: async () => { calls.push('query') } }, jobs, resources: {}, builds: {}, deployments: {} })

  assert.equal(await worker.handle(message), 'stale')
  assert.deepEqual(calls, [])
})

test('the image build reports its digest so the worker needs no ECR call', () => {
  const spec = JSON.parse(imageBuildspec('123456789012.dkr.ecr.eu-central-1.amazonaws.com/ssc/app/p:r'))

  assert.deepEqual(spec.env['exported-variables'], ['SSC_IMAGE_DIGEST'])
  assert.match(spec.phases.build.commands.at(-1), /^export SSC_IMAGE_DIGEST=.*RepoDigests/)
})

test('the image build lets Railpack detect the app, with no manifest', () => {
  const spec = JSON.parse(imageBuildspec('123456789012.dkr.ecr.eu-central-1.amazonaws.com/ssc/app/p:r'))
  const commands = [...spec.phases.install.commands, ...spec.phases.build.commands].join('\n')

  assert.match(commands, /railpack prepare/)
  assert.match(commands, /railpack-frontend/)
  // Das Dockerfile mit dem Lambda-Adapter steht base64-kodiert im Befehl.
  const encoded = commands.match(/printf '%s' '([^']+)'/)[1]
  assert.match(Buffer.from(encoded, 'base64').toString(), /aws-lambda-adapter/)
  assert.doesNotMatch(commands, /manifest/)
})

test('the image build runs Railpack on its own BuildKit, because the Docker default has no MergeOp', () => {
  const spec = JSON.parse(imageBuildspec('123456789012.dkr.ecr.eu-central-1.amazonaws.com/ssc/app/p:r'))
  const install = spec.phases.install.commands.join('\n')
  const build = spec.phases.build.commands

  assert.match(install, /docker buildx create --name railpack --driver docker-container .*moby\/buildkit:v\d+\.\d+\.\d+/)
  // Mehrere Versuche, damit ein kurzer Ausfall der Registry nicht den Release kostet.
  assert.match(install, /for attempt in 1 2 3/)
  assert.match(build.find(command => /railpack-plan\.json --platform/.test(command)), /--builder railpack /)
  // Die Adapter-Schicht liest das lokale Image ssc-base und braucht deshalb den Standard-Builder.
  assert.match(build.find(command => /--file - \./.test(command)), /--builder default /)
})

test('the pipeline needs the bucket, the build project and both permission boundaries', () => {
  const base = {
    COGNITO_USER_POOL_ID: 'eu-central-1_x',
    COGNITO_APP_CLIENT_ID: 'client',
    COGNITO_CLIENT_SECRET: 'secret',
    SESSION_SECRET: 'x'.repeat(32),
  }
  const pipeline = {
    SSC_RELEASE_SOURCE_BUCKET: 'bucket',
    SSC_CODEBUILD_PROJECT: 'project',
    SSC_APP_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/app',
    SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/build',
  }

  assert.equal(loadConfig(base).releasePipeline, false)
  assert.equal(loadConfig({ ...base, ...pipeline }).releasePipeline, true)
  assert.equal(loadConfig({ ...base, ...pipeline }).awsAccountId, '123456789012')
  assert.throws(() => loadConfig({ ...base, SSC_APP_BOUNDARY_ARN: pipeline.SSC_APP_BOUNDARY_ARN }), /both/)
  assert.throws(
    () => loadConfig({ ...base, ...pipeline, SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::999999999999:policy/build' }),
    /same account/,
  )
  assert.throws(() => loadConfig({ ...base, SSC_RELEASE_QUEUE_URL: 'https://example.com/queue' }), /FIFO/)
  assert.doesNotThrow(() => loadConfig({}, { auth: false }), 'the worker needs no login configuration')
})

// Regression: Der Worker startete in Produktion nicht, weil loadConfig auch ohne Anmeldung einen
// HTTPS-APP_ORIGIN verlangte, den Terraform für ihn nie setzt. Jeder Aufruf, auch der Reconcile-Zeitplan
// jede Minute, endete mit "worker startup failed".
test('the worker starts in production without APP_ORIGIN, the backend still requires an HTTPS one', () => {
  const production = { NODE_ENV: 'production' }
  const login = {
    COGNITO_USER_POOL_ID: 'eu-central-1_x',
    COGNITO_APP_CLIENT_ID: 'client',
    COGNITO_CLIENT_SECRET: 'secret',
    SESSION_SECRET: 'x'.repeat(32),
  }

  assert.doesNotThrow(() => loadConfig(production, { auth: false }))
  assert.throws(() => loadConfig({ ...production, ...login }), /HTTPS APP_ORIGIN/)
  assert.throws(() => loadConfig({ ...production, ...login, APP_ORIGIN: 'http://example.com' }), /HTTPS APP_ORIGIN/)
  assert.doesNotThrow(() => loadConfig({ ...production, ...login, APP_ORIGIN: 'https://eli-cloud.app' }))
})

test('a project that is being deleted gets no new resources', async () => {
  const { worker, calls } = setup({ step: 'ensure_resources', projectStatus: 'deleting' })

  assert.equal(await worker.handle(message), 'failed')
  assert.deepEqual(calls[0], ['fail', 'The project is being deleted.'])
  assert.equal(calls.some(call => call[0] === 'advance'), false)
})

test('a failed image build reports the phase and the message of CodeBuild', async () => {
  const { worker, calls } = setup({ step: 'await_build' })
  worker.builds = {
    canBuild: () => true,
    read: async () => ({
      status: 'failed',
      failure: { phase: 'DOWNLOAD_SOURCE', message: 'AccessDenied: not allowed' },
    }),
  }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'await_build' }), 'failed')
  assert.deepEqual(calls[0], ['fail', 'The image build failed in DOWNLOAD_SOURCE: AccessDenied: not allowed'])
})

test('a failed image build without details keeps the generic reason', async () => {
  const { worker, calls } = setup({ step: 'await_build' })
  worker.builds = { canBuild: () => true, read: async () => ({ status: 'failed' }) }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'await_build' }), 'failed')
  assert.deepEqual(calls[0], ['fail', 'The image build failed.'])
})

test('a failed image build shows the lines from the build log when there are any', async () => {
  const { worker, calls } = setup({ step: 'await_build' })
  worker.builds = {
    canBuild: () => true,
    read: async () => ({
      status: 'failed',
      failure: { phase: 'BUILD', message: 'Error while executing command', detail: 'npm ERR! missing script: build' },
    }),
  }

  assert.equal(await worker.handle({ jobId: 'job-1', step: 'await_build' }), 'failed')
  assert.deepEqual(calls[0], ['fail', 'The image build failed in BUILD: npm ERR! missing script: build'])
})
