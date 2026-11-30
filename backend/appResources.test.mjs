import assert from 'node:assert/strict'
import test from 'node:test'
import { AppResources } from './appResources.mjs'
import { appNames } from './appNames.mjs'

const projectId = '11111111-1111-4111-8111-111111111111'
const otherProjectId = '22222222-2222-4222-8222-222222222222'

const config = {
  region: 'eu-central-1',
  awsAccountId: '123456789012',
  appBoundaryArn: 'arn:aws:iam::123456789012:policy/ssc-app-boundary',
  buildBoundaryArn: 'arn:aws:iam::123456789012:policy/ssc-build-boundary',
  releaseSourceBucket: 'ssc-s3-test',
  codeBuildProject: 'ssc-release-build',
  appLogRetentionDays: 30,
}

// Ein Client, der Kommandos aufzeichnet. Antworten und Fehler lassen sich je Kommando vorgeben.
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

function awsError(name) {
  return Object.assign(new Error(name), { name })
}

function fakePool() {
  const queries = []
  return {
    queries,
    async query(sql, args) {
      queries.push({ sql, args })
      return { rows: [] }
    },
  }
}

function setup(answers = {}) {
  const clients = { iam: recorder(answers.iam), ecr: recorder(answers.ecr), logs: recorder(answers.logs) }
  const pool = fakePool()
  return { clients, pool, resources: new AppResources(pool, config, clients) }
}

test('names are derived from the project id only', () => {
  const names = appNames(projectId, config)

  assert.equal(names.functionName, `ssc-app-${projectId}`)
  assert.equal(names.functionArn, `arn:aws:lambda:eu-central-1:123456789012:function:ssc-app-${projectId}`)
  assert.equal(names.repositoryName, `ssc/app/${projectId}`)
  assert.equal(names.executionRoleArn, `arn:aws:iam::123456789012:role/ssc-app/ssc-app-${projectId}`)
  assert.equal(names.buildRoleArn, `arn:aws:iam::123456789012:role/ssc-build/ssc-build-${projectId}`)
  assert.ok(names.functionName.length <= 64, 'Lambda function names are limited to 64 characters')
})

test('ensure creates roles under a permissions boundary, a locked repository and a log group', async () => {
  const { clients, pool, resources } = setup()

  const result = await resources.ensure(projectId)

  const roles = clients.iam.sent.filter(call => call.name === 'CreateRoleCommand')
  assert.deepEqual(roles.map(call => call.input.RoleName), [`ssc-app-${projectId}`, `ssc-build-${projectId}`])
  assert.equal(roles[0].input.PermissionsBoundary, config.appBoundaryArn)
  assert.equal(roles[1].input.PermissionsBoundary, config.buildBoundaryArn)
  assert.equal(roles[0].input.Path, '/ssc-app/')
  assert.equal(roles[1].input.Path, '/ssc-build/')

  const repository = clients.ecr.sent.find(call => call.name === 'CreateRepositoryCommand')
  assert.equal(repository.input.imageTagMutability, 'IMMUTABLE')

  const policy = JSON.parse(clients.ecr.sent.find(call => call.name === 'SetRepositoryPolicyCommand').input.policyText)
  assert.equal(policy.Statement[0].Principal.Service, 'lambda.amazonaws.com')
  assert.equal(
    policy.Statement[0].Condition.StringEquals['aws:sourceArn'],
    result.functionArn,
    'only this one function may pull the image',
  )

  const retention = clients.logs.sent.find(call => call.name === 'PutRetentionPolicyCommand')
  assert.equal(retention.input.logGroupName, `/aws/lambda/ssc-app-${projectId}`)
  assert.equal(retention.input.retentionInDays, 30)

  assert.equal(pool.queries.length, 1)
  assert.equal(pool.queries[0].args[0], projectId)
})

test('the build role can read only this project and push only to this repository', async () => {
  const { clients, resources } = setup()

  await resources.ensure(projectId)

  const policies = clients.iam.sent.filter(call => call.name === 'PutRolePolicyCommand')
  const build = JSON.parse(policies.find(call => call.input.RoleName === `ssc-build-${projectId}`).input.PolicyDocument)
  const source = build.Statement.find(item => item.Action.includes('s3:GetObject'))
  const push = build.Statement.find(item => item.Action.includes('ecr:PutImage'))

  assert.equal(source.Resource, `arn:aws:s3:::ssc-s3-test/projects/${projectId}/releases/*`)
  assert.ok(!JSON.stringify(build).includes(otherProjectId))
  assert.equal(push.Resource, `arn:aws:ecr:eu-central-1:123456789012:repository/ssc/app/${projectId}`)
  assert.ok(!build.Statement.some(item => item.Resource === '*' && item.Action !== 'ecr:GetAuthorizationToken'))
})

test('ensure can be repeated: existing resources are accepted and checked', async () => {
  const existingRole = path => ({
    Role: { Path: path, PermissionsBoundary: { PermissionsBoundaryArn: path === '/ssc-app/' ? config.appBoundaryArn : config.buildBoundaryArn } },
  })
  let reads = 0
  const { clients, resources } = setup({
    iam: {
      CreateRoleCommand: awsError('EntityAlreadyExistsException'),
      GetRoleCommand: () => existingRole(++reads === 1 ? '/ssc-app/' : '/ssc-build/'),
    },
    ecr: { CreateRepositoryCommand: awsError('RepositoryAlreadyExistsException') },
    logs: { CreateLogGroupCommand: awsError('ResourceAlreadyExistsException') },
  })

  await resources.ensure(projectId)

  assert.equal(clients.iam.sent.filter(call => call.name === 'GetRoleCommand').length, 2)
  assert.equal(clients.iam.sent.filter(call => call.name === 'UpdateAssumeRolePolicyCommand').length, 2)
})

test('an existing role without the permissions boundary stops the release', async () => {
  const { resources, pool } = setup({
    iam: {
      CreateRoleCommand: awsError('EntityAlreadyExistsException'),
      GetRoleCommand: { Role: { Path: '/ssc-app/' } },
    },
  })

  await assert.rejects(() => resources.ensure(projectId), /without the expected path or permissions boundary/)
  assert.equal(pool.queries.length, 0, 'nothing is recorded for a role that failed the check')
})

test('other AWS errors are not swallowed', async () => {
  const { resources } = setup({ ecr: { CreateRepositoryCommand: awsError('AccessDeniedException') } })

  await assert.rejects(() => resources.ensure(projectId), /AccessDeniedException/)
})
