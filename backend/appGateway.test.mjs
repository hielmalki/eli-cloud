import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import test from 'node:test'
import { createMemoryGatewayState } from './appGatewayState.mjs'
import { createAppGateway } from './appGateway.mjs'
import { forbidden } from './authorization.mjs'
import { loadConfig } from './config.mjs'
import { appHostHeader, createProductionAppGateway } from './productionAppGateway.mjs'

const projectA = '11111111-1111-4111-8111-111111111111'
const projectB = '22222222-2222-4222-8222-222222222222'
const appOrigin = 'https://eli-cloud.com'

// Ein Gateway wie in Produktion, aber mit Zustand im Speicher und gefälschten AWS-Aufrufen.
function setup({ allowed = new Set([projectA, projectB]) } = {}) {
  const invoked = []
  const sessions = { 'platform-session': { user: { id: 'recipient' }, expiresAt: Date.now() + 60_000 } }
  const platform = {
    async appVersion(user, projectId) {
      assert.equal(user.id, 'recipient')
      if (!allowed.has(projectId)) throw forbidden()
      return { runtime: 'image', version: '3' }
    },
  }
  const lambda = {
    async send(command) {
      invoked.push(command.input)
      return { Payload: Buffer.from(JSON.stringify({
        statusCode: 200,
        headers: { 'content-type': 'text/plain', 'set-cookie': 'injected=1' },
        body: 'hello',
      })) }
    },
  }
  const gateway = createProductionAppGateway(platform, {}, loadConfig({
    NODE_ENV: 'production',
    APP_ORIGIN: appOrigin,
    SSC_APP_DOMAIN: 'eli-cloud.app',
    SSC_APP_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/ssc-app-boundary',
    SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/ssc-build-boundary',
  }, { auth: false }), lambda)
  return { gateway, invoked, sessions, platform, lambda }
}

// Gleicher Aufbau wie createProductionAppGateway, nur mit Speicher statt PostgreSQL.
function memoryGateway({ platform, lambda, sessions, staticFiles }) {
  const config = { appOrigin, appDomain: 'eli-cloud.app', awsAccountId: '123456789012', region: 'eu-central-1' }
  const pattern = /^([0-9a-f-]{36})\.eli-cloud\.app$/
  return createAppGateway({
    platform,
    config,
    lambda,
    state: createMemoryGatewayState(),
    platformSessions: { reference: id => id, read: async id => sessions[id] ?? null },
    originFor: id => pattern.test(`${id}.eli-cloud.app`) ? `https://${id}.eli-cloud.app` : null,
    projectForRequest: req => pattern.exec(req.get(appHostHeader) ?? '')?.[1] ?? null,
    staticFiles,
    functionArnFor: id => `arn:aws:lambda:eu-central-1:123456789012:function:ssc-app-${id}`,
    cookieName: '__Host-ssc_app',
    secureCookie: true,
    appTimeoutMs: 1000,
  })
}

async function listen(t, gateway) {
  const server = gateway.app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')

  return (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

const host = id => ({ [appHostHeader]: `${id}.eli-cloud.app` })

test("production gateway takes its project from the forwarded host only", () => {
  const { gateway } = setup()
  assert.equal(gateway.originFor(projectA), `https://${projectA}.eli-cloud.app`)
  assert.equal(gateway.originFor('not-a-uuid'), null)
  assert.throws(() => loadConfig({
    NODE_ENV: 'production', APP_ORIGIN: appOrigin, SSC_APP_DOMAIN: 'apps.eli-cloud.com',
    SSC_APP_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/a', SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/b',
  }, { auth: false }), /different website/)

  // Der Stand vor dem Umzug: Plattform und App-Domain auf derselben Domain. Das muss abgelehnt werden.
  assert.throws(() => loadConfig({
    NODE_ENV: 'production', APP_ORIGIN: 'https://eli-cloud.app', SSC_APP_DOMAIN: 'eli-cloud.app',
    SSC_APP_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/a', SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/b',
  }, { auth: false }), /different website/)
})

test('a ticket is valid once, a session only for its own project, access is rechecked on every request', async t => {
  const { platform, lambda, invoked, sessions } = setup()
  const allowed = new Set([projectA, projectB])
  platform.appVersion = async (user, projectId) => {
    if (!allowed.has(projectId)) throw forbidden()
    return { runtime: 'image', version: '3' }
  }
  const gateway = memoryGateway({ platform, lambda, sessions })
  const send = await listen(t, gateway)
  const exchange = (ticket, extra = {}) => ({
    method: 'POST',
    headers: { ...host(projectA), Origin: appOrigin, 'Content-Type': 'application/x-www-form-urlencoded', ...extra },
    body: 'ticket=' + ticket,
  })

  // Unbekannter Host: 421, auch wenn der Client selbst die Kopfzeile eines anderen Hosts schickt.
  assert.equal((await send('/', { headers: { [appHostHeader]: 'evil.example.com' } })).status, 421)
  assert.equal((await send('/')).status, 421)

  const anonymous = await send('/health', { headers: host(projectA) })
  assert.equal(anonymous.status, 303)
  assert.equal(anonymous.headers.location, `${appOrigin}/shared/${projectA}`)

  const { ticket, url } = await gateway.launch('platform-session', projectA)
  assert.equal(url, `https://${projectA}.eli-cloud.app/_ssc/launch`)

  // Ein Ticket von Projekt A lässt sich nicht an Host B einlösen, und es ist danach verbraucht.
  const wrongProject = await send('/_ssc/launch', { ...exchange(ticket), headers: { ...exchange(ticket).headers, ...host(projectB) } })
  assert.equal(wrongProject.headers['set-cookie'], undefined)
  assert.equal((await send('/_ssc/launch', exchange(ticket))).headers['set-cookie'], undefined)

  const second = await gateway.launch('platform-session', projectA)
  assert.equal((await send('/_ssc/launch', exchange(second.ticket, { Origin: 'https://untrusted.example' }))).status, 403)
  const third = await gateway.launch('platform-session', projectA)
  const launch = await send('/_ssc/launch', exchange(third.ticket))
  assert.equal(launch.status, 303)
  const setCookie = launch.headers['set-cookie'][0]
  assert.match(setCookie, /^__Host-ssc_app=/)
  assert.match(setCookie, /Secure/)
  assert.match(setCookie, /HttpOnly/)
  assert.doesNotMatch(setCookie, /Domain=/)
  const cookie = setCookie.split(';')[0]

  const page = await send('/hello?x=1', { headers: { ...host(projectA), Cookie: cookie } })
  assert.equal(page.status, 200)
  assert.equal(page.body, 'hello')
  assert.equal(page.headers['set-cookie'], undefined)
  assert.equal(invoked.length, 1)
  assert.equal(invoked[0].Qualifier, '3')
  assert.match(invoked[0].FunctionName, new RegExp(`ssc-app-${projectA}$`))
  const event = JSON.parse(invoked[0].Payload)
  assert.equal(event.rawPath, '/hello')
  assert.equal(event.rawQueryString, 'x=1')
  assert.equal(event.headers.cookie, undefined)

  // Dieselbe Sitzung gilt nicht für ein anderes Projekt.
  const other = await send('/', { headers: { ...host(projectB), Cookie: cookie } })
  assert.equal(other.status, 303)
  assert.equal(other.headers.location, `${appOrigin}/shared/${projectB}`)
  assert.equal(invoked.length, 1)

  allowed.delete(projectA)
  assert.equal((await send('/', { headers: { ...host(projectA), Cookie: cookie } })).status, 403)
  allowed.add(projectA)
  delete sessions['platform-session']
  assert.equal((await send('/', { headers: { ...host(projectA), Cookie: cookie } })).status, 303)
  assert.equal(invoked.length, 1)
})

test('a static version is served from storage without any function call', async t => {
  const { platform, lambda, invoked, sessions } = setup()
  platform.appVersion = async () => ({
    runtime: 'static',
    version: null,
    files: {
      'index.html': { sha256: 'a', bytes: 4 },
      'docs/index.html': { sha256: 'b', bytes: 4 },
      'styles.css': { sha256: 'c', bytes: 4 },
    },
  })
  const staticFiles = { read: async (projectId, sha256) => Buffer.from(`${projectId === projectA}:${sha256}`) }
  const gateway = memoryGateway({ platform, lambda, sessions, staticFiles })
  const send = await listen(t, gateway)
  const { ticket } = await gateway.launch('platform-session', projectA)
  const launch = await send('/_ssc/launch', {
    method: 'POST',
    headers: { ...host(projectA), Origin: appOrigin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'ticket=' + ticket,
  })
  const headers = { ...host(projectA), Cookie: launch.headers['set-cookie'][0].split(';')[0] }
  const get = path => send(path, { headers })

  assert.equal((await get('/')).body, 'true:a')
  assert.equal((await get('/docs/')).body, 'true:b')
  assert.equal((await get('/some/page')).body, 'true:a', 'single page apps fall back to the start page')
  const styles = await get('/styles.css?v=2')
  assert.equal(styles.body, 'true:c')
  assert.match(styles.headers['content-type'], /text\/css/)
  assert.equal((await get('/missing.png')).status, 404)
  assert.equal((await get('/constructor.x')).status, 404)
  assert.equal(invoked.length, 0)
})

test('launch refuses a project without access', async () => {
  const { platform, lambda, sessions } = setup({ allowed: new Set() })
  const gateway = memoryGateway({ platform, lambda, sessions })
  await assert.rejects(gateway.launch('platform-session', projectA), { status: 403 })
  await assert.rejects(gateway.launch('platform-session', 'not-a-uuid'), { status: 404 })
})

test('a preview session is bound to one version and its cookie works inside a frame', async t => {
  const { platform, lambda, invoked, sessions } = setup()
  const previewId = '33333333-3333-4333-8333-333333333333'
  const requested = []
  platform.appVersion = async (user, projectId, deploymentId) => {
    requested.push(deploymentId)
    return { runtime: 'image', version: deploymentId ? '7' : '3' }
  }
  const gateway = memoryGateway({ platform, lambda, sessions })
  const send = await listen(t, gateway)

  const { ticket } = await gateway.launch('platform-session', projectA, previewId)
  const started = await send('/_ssc/launch', {
    method: 'POST',
    headers: { ...host(projectA), Origin: appOrigin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'ticket=' + ticket,
  })
  const cookie = started.headers['set-cookie'][0]
  assert.equal(started.status, 303)
  assert.match(cookie, /; Secure/)
  assert.match(cookie, /; SameSite=None/)
  assert.match(cookie, /; Partitioned/)
  assert.match(started.headers['content-security-policy'], /frame-ancestors https:\/\/eli-cloud\.com;/)

  await send('/', { headers: { ...host(projectA), Cookie: cookie.split(';')[0] } })
  assert.equal(invoked.at(-1).Qualifier, '7')
  assert.deepEqual(requested, [previewId, previewId, previewId])

  // Im Rahmen gibt es statt der Umleitung auf die Plattform einen Hinweis.
  const expired = await send('/', { headers: { ...host(projectA), 'Sec-Fetch-Dest': 'iframe' } })
  assert.equal(expired.status, 401)
  assert.match(expired.body, /preview has expired/)
})
