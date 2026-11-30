import assert from 'node:assert/strict'
import test from 'node:test'
import { ProjectDeletions } from './projectDeletion.mjs'

const projectId = '11111111-1111-4111-8111-111111111111'
const config = {
  region: 'eu-central-1',
  awsAccountId: '123456789012',
  releasePipeline: true,
  releaseSourceBucket: 'ssc-s3-test',
  workerLeaseSeconds: 240,
}
const deletion = {
  id: 'job-1',
  projectId,
  projectName: 'Billing',
  requestedByUserId: 'user-1',
  status: 'running',
  generation: 1,
  attemptCount: 0,
}

function awsError(name) {
  return Object.assign(new Error(name), { name })
}

// Ein Client, der Kommandos aufzeichnet. Eine Antwort kann eine Funktion sein, die bei jedem Aufruf
// etwas anderes liefert, oder ein Fehler.
function recorder(answers = {}) {
  const sent = []
  return {
    sent,
    async send(command) {
      const name = command.constructor.name
      sent.push({ name, input: command.input })
      const answer = answers[name]
      if (answer instanceof Error) {
        throw answer
      }
      return typeof answer === 'function' ? answer(command.input) : (answer ?? {})
    },
  }
}

// Eine kleine Datenbank, die Abfragen aufzeichnet. rowsFor liefert Zeilen für eine Abfrage.
function fakePool(rowsFor = () => []) {
  const queries = []
  const run = async (sql, args) => {
    queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), args })
    const rows = rowsFor(sql, args)
    return { rows, rowCount: rows.length || (/^\s*(UPDATE|DELETE|INSERT)/.test(sql) ? 1 : 0) }
  }
  return {
    queries,
    query: run,
    async connect() {
      return { query: run, release() {} }
    },
  }
}

// Alles ist schon weg. So sieht AWS nach einem erfolgreichen Löschen aus.
function emptyAws(overrides = {}) {
  const missing = {
    Lambda: awsError('ResourceNotFoundException'),
    Ecr: awsError('RepositoryNotFoundException'),
    Iam: awsError('NoSuchEntityException'),
  }
  return {
    lambda: recorder({ DeleteFunctionCommand: missing.Lambda, GetFunctionCommand: missing.Lambda }),
    ecr: recorder({ DeleteRepositoryCommand: missing.Ecr, DescribeRepositoriesCommand: missing.Ecr }),
    logs: recorder({ DeleteLogGroupCommand: awsError('ResourceNotFoundException'), DescribeLogGroupsCommand: { logGroups: [] } }),
    iam: recorder({
      ListRolePoliciesCommand: missing.Iam,
      GetRoleCommand: missing.Iam,
    }),
    s3: recorder({ ListObjectVersionsCommand: {} }),
    ...overrides,
  }
}

test('deletes every AWS resource of the project by name, then the database rows', async () => {
  const clients = emptyAws({
    lambda: recorder({ DeleteFunctionCommand: {}, GetFunctionCommand: awsError('ResourceNotFoundException') }),
    ecr: recorder({ DeleteRepositoryCommand: {}, DescribeRepositoriesCommand: awsError('RepositoryNotFoundException') }),
    logs: recorder({ DeleteLogGroupCommand: {}, DescribeLogGroupsCommand: { logGroups: [] } }),
    iam: recorder({
      ListRolePoliciesCommand: { PolicyNames: ['ssc-app'] },
      ListAttachedRolePoliciesCommand: { AttachedPolicies: [{ PolicyArn: 'arn:aws:iam::aws:policy/x' }] },
      DeleteRoleCommand: {},
      GetRoleCommand: awsError('NoSuchEntityException'),
    }),
  })
  const pool = fakePool()
  const deletions = new ProjectDeletions(pool, config, clients)

  assert.equal(await deletions.run(deletion), 'done')

  assert.deepEqual(clients.lambda.sent[0].input, { FunctionName: `ssc-app-${projectId}` })
  assert.deepEqual(clients.ecr.sent[0].input, { repositoryName: `ssc/app/${projectId}`, force: true })
  assert.deepEqual(clients.logs.sent[0].input, { logGroupName: `/aws/lambda/ssc-app-${projectId}` })

  const deletedRoles = clients.iam.sent.filter(call => call.name === 'DeleteRoleCommand').map(call => call.input.RoleName)
  assert.deepEqual(deletedRoles, [`ssc-app-${projectId}`, `ssc-build-${projectId}`])
  assert.equal(clients.iam.sent.filter(call => call.name === 'DeleteRolePolicyCommand').length, 2)
  assert.equal(clients.iam.sent.filter(call => call.name === 'DetachRolePolicyCommand').length, 2)

  const sql = pool.queries.map(query => query.sql)
  const order = ['DELETE FROM public.app_resources', 'DELETE FROM public.deployments', 'DELETE FROM public.projects', "'project.deleted'"]
    .map(fragment => sql.findIndex(text => text.includes(fragment)))
  assert.ok(order.every(index => index >= 0), 'every database step ran')
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'steps run in foreign-key order')
})

test('removes all S3 versions and delete markers, page by page', async () => {
  let listed = 0
  const pages = [
    { Versions: [{ Key: 'projects/a/releases/1.zip', VersionId: 'v1' }, { Key: 'projects/a/releases/1.zip', VersionId: 'v2' }], DeleteMarkers: [{ Key: 'projects/a/uploads/x.zip', VersionId: 'm1' }] },
    { Versions: [{ Key: 'projects/a/releases/2.zip', VersionId: 'v3' }] },
    {},
    {},
  ]
  const clients = emptyAws({
    s3: recorder({ ListObjectVersionsCommand: () => pages[listed++], DeleteObjectsCommand: {} }),
  })
  const deletions = new ProjectDeletions(fakePool(), config, clients)

  assert.equal(await deletions.run(deletion), 'done')

  const deleted = clients.s3.sent.filter(call => call.name === 'DeleteObjectsCommand')
  assert.equal(deleted.length, 2)
  assert.deepEqual(deleted[0].input.Delete.Objects.map(object => object.VersionId), ['v1', 'v2', 'm1'])
  assert.equal(clients.s3.sent[0].input.Prefix, `projects/${projectId}/`)
  assert.equal(clients.s3.sent[0].input.Bucket, 'ssc-s3-test')
})

test('keeps the database rows when AWS still reports a resource', async () => {
  const clients = emptyAws({
    ecr: recorder({ DeleteRepositoryCommand: {}, DescribeRepositoriesCommand: { repositories: [{}] } }),
  })
  const pool = fakePool()
  const deletions = new ProjectDeletions(pool, config, clients)

  await assert.rejects(deletions.run(deletion), /Still present after deletion: ECR repository/)
  assert.equal(pool.queries.some(query => query.sql.includes('DELETE FROM public.projects')), false)
})

test('a failing AWS call is an error, not a success', async () => {
  const clients = emptyAws({
    lambda: recorder({ DeleteFunctionCommand: awsError('AccessDeniedException') }),
  })
  const deletions = new ProjectDeletions(fakePool(), config, clients)

  await assert.rejects(deletions.run(deletion), { name: 'AccessDeniedException' })
})

test('waits while a release step of the project still holds its lease', async () => {
  const clients = emptyAws()
  const pool = fakePool(sql => (sql.includes('FROM public.release_jobs') ? [{ '?column?': 1 }] : []))
  const deletions = new ProjectDeletions(pool, config, clients)

  assert.equal(await deletions.run(deletion), 'waiting')
  assert.equal(clients.lambda.sent.length, 0, 'nothing is deleted while a release step runs')
})

test('reports unfinished S3 cleanup so the next run continues', async () => {
  const endless = { Versions: [{ Key: 'projects/a/releases/1.zip', VersionId: 'v' }] }
  const clients = emptyAws({
    s3: recorder({ ListObjectVersionsCommand: endless, DeleteObjectsCommand: {} }),
  })
  const pool = fakePool()
  const deletions = new ProjectDeletions(pool, config, clients)

  assert.equal(await deletions.run(deletion), 'more')
  assert.equal(pool.queries.some(query => query.sql.includes('DELETE FROM public.projects')), false)
})

test('without AWS access, a project with recorded resources is not deleted', async () => {
  const pool = fakePool(sql => (sql.includes('FROM public.app_resources') ? [{ '?column?': 1 }] : []))
  const deletions = new ProjectDeletions(pool, { ...config, releasePipeline: false })

  await assert.rejects(deletions.run(deletion), /AWS cleanup is not configured/)
  assert.equal(pool.queries.some(query => query.sql.includes('DELETE FROM public.projects')), false)
})

test('without AWS access, a project without resources is deleted from the database', async () => {
  const pool = fakePool()
  const deletions = new ProjectDeletions(pool, { ...config, releasePipeline: false })

  assert.equal(await deletions.run(deletion), 'done')
  assert.equal(pool.queries.some(query => query.sql.includes('DELETE FROM public.projects')), true)
})

test('a failed attempt is counted and the project stays locked', async () => {
  const clients = emptyAws({
    lambda: recorder({ DeleteFunctionCommand: awsError('AccessDeniedException') }),
  })
  const pool = fakePool(sql => {
    if (sql.includes('SET status = \'running\'')) {
      return [{ ...deletion }]
    }
    if (sql.includes('RETURNING status')) {
      return [{ status: 'queued' }]
    }
    return []
  })
  const deletions = new ProjectDeletions(pool, config, clients)

  assert.equal(await deletions.handle('job-1'), 'retry')
  const retry = pool.queries.find(query => query.sql.includes('RETURNING status'))
  assert.match(retry.args[4], /AccessDeniedException/)
  assert.equal(retry.args[3], 1)
})
