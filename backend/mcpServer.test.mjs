import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import express from 'express'
import { toolCatalog } from '../mcp/catalog.mjs'
import { AgentAuth } from './agentAuth.mjs'
import { DeployTokens } from './deployTokens.mjs'
import { fail } from './errors.mjs'
import { installRemoteMcp, requestBudgetFor } from './mcpServer.mjs'

const accept = 'application/json, text/event-stream'
const validToken = `at_${'c'.repeat(64)}`
const suspendedToken = `at_${'d'.repeat(64)}`
const ownProject = '11111111-1111-4111-8111-111111111111'
const foreignProject = '22222222-2222-4222-8222-222222222222'

// Der Test ersetzt nur die Datenbankprüfung. Transport, Kopfzeilen und Routing sind echt.
AgentAuth.prototype.authenticate = async function authenticate(token) {
  if (token === suspendedToken) {
    throw fail(403, 'Access denied.')
  }
  if (token !== validToken) {
    throw fail(401, 'Sign in to eli Cloud again.')
  }

  return {
    grantId: 'grant-id',
    clientName: 'Claude Code',
    email: 'owner@example.test',
    displayName: 'Owner',
    identity: { id: 'owner', issuer: 'issuer' },
  }
}
DeployTokens.prototype.issue = async function issue(agent, projectId) {
  if (projectId !== ownProject) {
    throw fail(403, 'Access denied.')
  }
  return `dt_${'a'.repeat(64)}`
}

const projects = [{ id: ownProject, name: 'Test project', setup_state: 'created', can_setup: true }]
const platformStub = () => ({
  overview: async () => ({
    projects: [...projects, { id: foreignProject, name: 'Shared with me', can_setup: false }],
  }),
  createProject: async (identity, input) => {
    const project = { id: '33333333-3333-4333-8333-333333333333', name: input.name, can_setup: true }
    projects.push(project)
    return { id: project.id, name: project.name }
  },
})

async function listen(platform, config) {
  const app = express()
  installRemoteMcp(app, platform, config)
  const listener = await new Promise(resolve => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started))
  })
  test.after(() => listener.close())
  return `http://127.0.0.1:${listener.address().port}`
}

const config = { appOrigin: 'http://127.0.0.1:5173', region: 'eu-central-1' }
const base = await listen(platformStub(), config)
const url = `${base}/api/mcp`

// Eine zweite Installation mit einem Bucket, damit die "uploads"-Werkzeuge erscheinen,
// darunter release_get_status. releaseReviews.latest ist hier gestellt (kein echtes
// PostgreSQL); der volle Durchlauf über echte Daten steht in database/tests/mcp.mjs.
const releasesByProject = new Map()
const uploadsBase = await listen({
  ...platformStub(),
  releaseReviews: { latest: async (_pool, projectId) => releasesByProject.get(projectId) || null },
  pool: { query: async () => ({ rows: [] }) },
}, {
  ...config,
  releaseSourceBucket: 'test-release-bucket',
  mcpUrl: 'https://mcp.example.test/mcp',
})
const uploadsUrl = `${uploadsBase}/api/mcp`

function send(target, body, headers = {}) {
  return fetch(target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  })
}
const bearer = token => ({ Authorization: `Bearer ${token}` })
const post = (body, headers = {}) => send(url, body, { ...bearer(validToken), ...headers })
const postUploads = (body, headers = {}) => send(uploadsUrl, body, { ...bearer(validToken), ...headers })

function rpc(id, method, params) {
  return { jsonrpc: '2.0', id, method, params }
}

async function callTool(id, name, args = {}, request = postUploads) {
  const response = await request(rpc(id, 'tools/call', { name, arguments: args }))
  return (await response.json()).result
}

test('without a token every request gets 401 and names the OAuth metadata', async () => {
  const response = await send(url, rpc(1, 'initialize', {}))
  assert.equal(response.status, 401)
  assert.equal(
    response.headers.get('www-authenticate'),
    'Bearer realm="eli-cloud", resource_metadata="http://127.0.0.1:5173/.well-known/oauth-protected-resource/api/mcp"',
  )

  const own = await send(uploadsUrl, rpc(2, 'tools/list'))
  assert.match(
    own.headers.get('www-authenticate'),
    /resource_metadata="https:\/\/mcp\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/,
  )
})

test('an expired token gets 401 with invalid_token so the client refreshes it', async () => {
  const response = await send(url, rpc(3, 'tools/list'), bearer(`at_${'f'.repeat(64)}`))
  assert.equal(response.status, 401)
  assert.match(response.headers.get('www-authenticate'), /error="invalid_token"/)
})

test('initialize returns one buffered JSON response without a session id', async () => {
  const response = await post(rpc(4, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '0' },
  }))

  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^application\/json/)
  assert.ok(response.headers.get('content-length'))
  assert.equal(response.headers.get('transfer-encoding'), null)
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('mcp-session-id'), null)

  const body = await response.json()
  assert.equal(body.result.serverInfo.name, 'eli-cloud')
  assert.match(body.result.instructions, /signed-in user/)
})

test('every always-available tool in mcp/tools.json has a registered handler', async () => {
  const response = await post(rpc(30, 'tools/list'))
  const names = (await response.json()).result.tools.map(tool => tool.name).sort()
  const expected = toolCatalog.filter(tool => tool.availability === 'always').map(tool => tool.name).sort()
  assert.deepEqual(names, expected)
})

test('every tool in mcp/tools.json, including upload-only ones, has a registered handler once a bucket is configured', async () => {
  const response = await postUploads(rpc(50, 'tools/list'))
  const names = (await response.json()).result.tools.map(tool => tool.name).sort()
  const expected = toolCatalog.map(tool => tool.name).sort()
  assert.deepEqual(names, expected)
})

test('project_list shows only the projects the user owns', async () => {
  const result = await callTool(31, 'project_list')
  assert.deepEqual(result.structuredContent.projects.map(project => project.projectId).includes(foreignProject), false)
  assert.equal(result.structuredContent.projects[0].pageUrl, `http://127.0.0.1:5173/projects/${ownProject}`)
})

test('project_create makes a project and deploy returns the publish command for it', async () => {
  const created = await callTool(32, 'project_create', { name: '  New tool ' })
  assert.equal(created.structuredContent.name, 'New tool')

  const deploy = await callTool(33, 'deploy', { projectId: ownProject })
  assert.match(deploy.structuredContent.command, /api\/releases\/eli\.mjs.* deploy "<app folder>" --token dt_a{64}$/)
})

test('another user\'s project is refused by deploy and the read tools', async () => {
  for (const name of ['deploy', 'project_get_status', 'release_get_status']) {
    const result = await callTool(34, name, { projectId: foreignProject })
    assert.equal(result.isError, true, name)
    assert.match(result.content[0].text, /Access denied/, name)
  }
})

test('release_get_status reports the next step in plain text', async () => {
  const none = await callTool(53, 'release_get_status', { projectId: ownProject })
  assert.equal(none.structuredContent.release, null)
  assert.equal(none.structuredContent.nextStep, 'Submit a release for review.')

  releasesByProject.set(ownProject, { id: 'release-one', status: 'approved', createdAt: null, decidedAt: null })
  const uploaded = await callTool(54, 'release_get_status', { projectId: ownProject })
  assert.equal(uploaded.structuredContent.release.status, 'approved')
  assert.match(uploaded.structuredContent.nextStep, /does not build or publish apps yet/)
})

test('prompts/list offers the upload prompt only with a bucket', async () => {
  const names = async request => {
    const response = await request(rpc(55, 'prompts/list'))
    return (await response.json()).result.prompts.map(prompt => prompt.name).sort()
  }
  assert.deepEqual(await names(post), ['prepare_app'])
  assert.deepEqual(await names(postUploads), ['prepare_app', 'submit_release'])
})

test('resources include the OpenAPI spec and the setup guide with this environment\'s addresses', async () => {
  const spec = await postUploads(rpc(23, 'resources/read', { uri: 'ssc://schemas/openapi/v1' }))
  const [content] = (await spec.json()).result.contents
  assert.ok(JSON.parse(content.text).paths['/mcp'])

  const guide = await postUploads(rpc(24, 'resources/read', { uri: 'ssc://guides/agent' }))
  const text = (await guide.json()).result.contents[0].text
  assert.match(text, /claude mcp add --transport http --scope user eli-cloud https:\/\/mcp\.example\.test\/mcp/)
  assert.doesNotMatch(text, /\{\{/)
})

test('an account problem surfaces as a real HTTP error, echoing the request id', async () => {
  const response = await send(url, rpc(13, 'tools/list'), bearer(suspendedToken))
  assert.equal(response.status, 403)
  const body = await response.json()
  assert.equal(body.error.message, 'Access denied.')
  assert.equal(body.id, 13)
})

test('GET and DELETE answer 405 before reaching the transport, so nothing can hang', async () => {
  for (const method of ['GET', 'DELETE']) {
    const response = await fetch(url, { method, headers: { Accept: 'text/event-stream' }, signal: AbortSignal.timeout(2_000) })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  }
})

test('a POST that does not accept event-stream is refused by the transport', async () => {
  const response = await post(rpc(14, 'tools/list'), { Accept: 'application/json' })
  assert.equal(response.status, 406)
})

test('invalid JSON gets a 400 with a JSON-RPC error body and no id field', async () => {
  const response = await post('{bad')
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.error.message, 'The request body is not valid JSON.')
  assert.equal('id' in body, false)
})

test('the publish script is served publicly with the platform address and only when uploads exist', async () => {
  const served = await fetch(`${uploadsBase}/api/releases/eli.mjs`, { signal: AbortSignal.timeout(5_000) })
  const script = await served.text()

  assert.equal(served.status, 200)
  assert.match(served.headers.get('content-type'), /^text\/javascript/)
  assert.ok(script.includes("const DEFAULT_SERVER = 'http://127.0.0.1:5173'"))
  assert.ok(!script.includes("'__SSC_SERVER_ORIGIN__'"))

  // Ohne Bucket gibt es nichts hochzuladen, also auch kein Skript.
  const withoutBucket = await fetch(`${base}/api/releases/publish.mjs`, { signal: AbortSignal.timeout(5_000) })
  assert.equal(withoutBucket.status, 404)
})

test('the same script is offered as the ssc://tools/publish.mjs resource', async () => {
  const listed = await postUploads(rpc(60, 'resources/list'))
  const uris = (await listed.json()).result.resources.map(resource => resource.uri)
  assert.ok(uris.includes('ssc://tools/publish.mjs'))

  const read = await postUploads(rpc(61, 'resources/read', { uri: 'ssc://tools/publish.mjs' }))
  const text = (await read.json()).result.contents[0].text
  assert.ok(text.includes("const DEFAULT_SERVER = 'http://127.0.0.1:5173'"))
})

// Der Puffer richtet sich nach dem Abbruchzeitpunkt, den backend/lambda.mjs aus der Restlaufzeit setzt.
// Ohne ihn griff der feste Wert nie, wenn die Lambda knapper eingestellt war, und der Nutzer bekam die
// Fehlerseite von API Gateway statt der eigenen, lesbaren Antwort.
test('the request budget follows the Lambda deadline, within sane limits', () => {
  const now = 1_000_000
  const request = deadline => ({ get: name => (name === 'x-lambda-deadline' ? deadline : undefined) })

  assert.equal(requestBudgetFor(request(undefined), now), 12_000, 'no header: the fixed local value')
  assert.equal(requestBudgetFor(request('not a number'), now), 12_000)
  assert.equal(requestBudgetFor(request('0'), now), 12_000)
  assert.equal(requestBudgetFor(request(String(now + 15_000)), now), 13_000, 'two seconds before the deadline')
  assert.equal(requestBudgetFor(request(String(now + 29_000)), now), 25_000, 'never beyond 25 seconds')
  assert.equal(requestBudgetFor(request(String(now + 4_000)), now), 3_000, 'at least three seconds')
  assert.equal(requestBudgetFor(request(String(now - 5_000)), now), 3_000, 'a deadline in the past')
})

test('the Lambda entry strips a client-supplied deadline header and sets its own', async () => {
  const source = await readFile(new URL('./lambda.mjs', import.meta.url), 'utf8')

  assert.match(source, /export const lambdaDeadlineHeader = 'x-lambda-deadline'/)
  assert.match(source, /'x-request-id', lambdaDeadlineHeader\]\.includes\(name\.toLowerCase\(\)\)/, 'removed from client headers')
  assert.match(source, /headers\[lambdaDeadlineHeader\] = String\(Date\.now\(\) \+ context\.getRemainingTimeInMillis\(\)\)/)
})
