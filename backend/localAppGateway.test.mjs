import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import test from 'node:test'
import { forbidden } from './authorization.mjs'
import { createLocalAppGateway } from './localAppGateway.mjs'

test('local gateway exchanges one ticket and rechecks the grant and session on every request', async t => {
  let allowed = true
  let signedIn = true
  let invoked = 0
  const config = {
    appOrigin: 'http://127.0.0.1:5173',
    codeBuildProjectId: 'test-project',
    releaseLambdaArn: 'test-function',
  }
  const platform = {
    async appVersion(user, id) {
      assert.equal(user.id, 'recipient')
      assert.equal(id, config.codeBuildProjectId)
      if (!allowed) throw forbidden()
      return { runtime: 'image', version: '1' }
    },
  }
  const store = {
    get(id, callback) {
      assert.equal(id, 'platform-session')
      callback(null, signedIn ? { user: { id: 'recipient' }, expiresAt: Date.now() + 60_000 } : null)
    },
  }
  const lambda = {
    async send(command) {
      invoked++
      assert.equal(command.input.Qualifier, '1')
      const event = JSON.parse(command.input.Payload)
      assert.equal(event.rawPath, '/health')
      assert.equal(event.headers.cookie, undefined)
      return { Payload: Buffer.from(JSON.stringify({
        statusCode: 200,
        headers: { 'content-type': 'application/json', 'set-cookie': 'injected=1' },
        body: '{"status":"ok"}',
      })) }
    },
  }
  const gateway = createLocalAppGateway(platform, store, config, lambda)
  const server = gateway.app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')

  const send = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path,
      method,
      headers: { Host: 'ssc-app.localhost:5180', ...headers },
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString(),
      }))
    })
    req.on('error', reject)
    req.end(body)
  })

  const anonymous = await send('/health')
  assert.equal(anonymous.status, 303)
  assert.equal(anonymous.headers.location, config.appOrigin + '/shared/test-project')
  allowed = false
  await assert.rejects(gateway.launch('platform-session', 'test-project'), { status: 403 })
  allowed = true
  const { ticket } = await gateway.launch('platform-session', 'test-project')
  const exchange = {
    method: 'POST',
    headers: { Origin: config.appOrigin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'ticket=' + ticket,
  }
  assert.equal((await send('/_ssc/launch', { ...exchange, headers: { ...exchange.headers, Origin: 'http://untrusted.localhost' } })).status, 403)
  const launch = await send('/_ssc/launch', exchange)
  assert.equal(launch.status, 303)
  const cookie = launch.headers['set-cookie'][0].split(';')[0]
  assert.equal((await send('/_ssc/launch', exchange)).headers['set-cookie'], undefined)
  const app = await send('/health', { headers: { Cookie: cookie } })
  assert.equal(app.status, 200)
  assert.equal(app.body, '{"status":"ok"}')
  assert.equal(app.headers['set-cookie'], undefined)

  allowed = false
  assert.equal((await send('/health', { headers: { Cookie: cookie } })).status, 403)
  allowed = true
  signedIn = false
  assert.equal((await send('/health', { headers: { Cookie: cookie } })).status, 303)
  assert.equal(invoked, 1)
})
