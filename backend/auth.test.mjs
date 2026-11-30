import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from './app.mjs'
import { CognitoAuth } from './cognito.mjs'
import { SqliteSessionStore } from './sessionStore.mjs'
import { loadConfig } from './config.mjs'

const config = {
  production: false, region: 'eu-central-1', poolId: 'eu-central-1_TestPool', clientId: 'test-client',
  clientSecret: 'test-client-secret', sessionSecret: 'test-session-secret-with-at-least-32-characters',
  appOrigin: 'http://127.0.0.1:5173', issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_TestPool',
}
const user = { id: 'real-subject', issuer: config.issuer, name: 'Operator', email: 'operator@example.com', initials: 'OP', avatar: 1 }
const expiresAt = () => Date.now() + 60_000
const pending = (kind) => ({ kind, session: 'private-cognito-session', username: 'operator', expiresAt: expiresAt() })

async function withApp(run, overrides = {}) {
  const store = new SqliteSessionStore(':memory:')
  const auth = {
    signIn: async () => ({ pending: pending('NEW_PASSWORD_REQUIRED') }),
    challenge: async (p) => p.kind === 'NEW_PASSWORD_REQUIRED'
      ? { pending: { ...pending('MFA_SETUP'), setupKey: 'TEST-KEY', setupUri: 'otpauth://test' } }
      : { user, expiresAt: expiresAt() },
    requestReset: async () => {}, confirmReset: async () => {}, ...overrides,
  }
  const server = createApp({ config, auth, store }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.on('listening', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  let cookie = ''
  let csrfToken = ''
  async function request(path, body, headers = {}) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, ...(body ? { Origin: config.appOrigin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    const data = await response.json()
    if (data.csrfToken) csrfToken = data.csrfToken
    return { response, data, cookie }
  }
  try { await run({ request, base, getCookie: () => cookie }) }
  finally { await new Promise((resolve) => server.close(resolve)); store.close() }
}

test('first password and TOTP must complete before /me; rotate cookie and revoke it on logout', async () => {
  await withApp(async ({ request, base }) => {
    const anon = await request('/api/auth/session')
    assert.match(anon.response.headers.get('set-cookie'), /HttpOnly/)
    assert.match(anon.response.headers.get('set-cookie'), /SameSite=Lax/)
    assert.equal(anon.response.headers.get('cache-control'), 'no-store')
    assert.equal((await request('/api/me')).response.status, 401)
    const start = await request('/api/auth/sign-in', { email: 'operator@example.com', password: 'temporary-password' })
    assert.equal(start.data.user, null)
    assert.equal(start.data.challenge.kind, 'NEW_PASSWORD_REQUIRED')
    assert.equal(JSON.stringify(start.data).includes('private-cognito-session'), false)
    assert.equal((await request('/api/me')).response.status, 401)
    const setup = await request('/api/auth/challenge', { password: 'new-password' })
    assert.equal(setup.data.challenge.kind, 'MFA_SETUP')
    assert.equal((await request('/api/me')).response.status, 401)
    const result = await request('/api/auth/challenge', { code: '123456' })
    assert.equal(result.data.user.id, user.id)
    assert.notEqual(result.cookie, start.cookie)
    assert.equal((await request('/api/me')).data.user.id, user.id)
    const authenticatedCookie = result.cookie
    await request('/api/auth/sign-out', {})
    const replay = await fetch(base + '/api/me', { headers: { Cookie: authenticatedCookie } })
    assert.equal(replay.status, 401)
  })
})

test('reject cross-origin requests, missing CSRF and self-registration; ignore browser role fields', async () => {
  await withApp(async ({ request }) => {
    await request('/api/auth/session')
    assert.equal((await request('/api/auth/sign-in', { email: 'a', password: 'b' }, { Origin: 'https://attacker.example' })).response.status, 403)
    assert.equal((await request('/api/auth/sign-in', { email: 'a', password: 'b' }, { 'X-CSRF-Token': '' })).response.status, 403)
    assert.equal((await request('/api/auth/sign-up', { role: 'platform-admin' })).response.status, 403)
    const login = await request('/api/auth/sign-in', { email: 'a', password: 'b', role: 'platform-admin' })
    assert.equal(login.data.user, null)
    assert.equal((await request('/api/admin')).response.status, 404)
  })
})

test('failed sign-in is sanitized and never creates an authenticated session', async () => {
  await withApp(async ({ request }) => {
    await request('/api/auth/session')
    const result = await request('/api/auth/sign-in', { email: 'a', password: 'b' })
    assert.equal(result.response.status, 401)
    assert.equal(JSON.stringify(result.data).includes('sensitive'), false)
    assert.equal((await request('/api/me')).response.status, 401)
  }, { signIn: async () => { throw Object.assign(new Error('sensitive provider details'), { name: 'NotAuthorizedException' }) } })
})

test('password reset does not sign the user in; expired pending challenges are rejected', async () => {
  await withApp(async ({ request }) => {
    await request('/api/auth/session')
    assert.equal((await request('/api/auth/reset-password', { code: '123456', password: 'new' })).response.status, 400)
    await request('/api/auth/forgot-password', { email: 'operator@example.com' })
    await request('/api/auth/reset-password', { code: '123456', password: 'new-password' })
    assert.equal((await request('/api/me')).response.status, 401)
    await request('/api/auth/sign-in', { email: 'a', password: 'b' })
    await request('/api/auth/session')
    assert.equal((await request('/api/auth/challenge', { code: '123456' })).response.status, 401)
  }, { signIn: async () => ({ pending: { ...pending('SOFTWARE_TOKEN_MFA'), expiresAt: Date.now() - 1 } }) })
})

test('SQLite sessions survive restart but expire explicitly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ssc-session-test-'))
  let now = Date.now()
  const path = join(dir, 'sessions.sqlite')
  const value = { cookie: { expires: new Date(now + 1000).toISOString() }, user }
  const invoke = (store, method, ...args) => new Promise((resolve, reject) => store[method](...args, (error, value) => error ? reject(error) : resolve(value)))
  let store = new SqliteSessionStore(path, () => now)
  try {
    await invoke(store, 'set', 'private-session-id', value)
    store.close()
    store = new SqliteSessionStore(path, () => now)
    assert.equal((await invoke(store, 'get', 'private-session-id')).user.id, user.id)
    now += 1001
    assert.equal(await invoke(store, 'get', 'private-session-id'), null)
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('SRP uses canonical username and secret hash, then exposes only an MFA challenge', async () => {
  const calls = []
  const auth = new CognitoAuth(config, { send: async (command) => {
    calls.push(command.input)
    if (calls.length === 1) return { ChallengeName: 'PASSWORD_VERIFIER', Session: 'srp-session', ChallengeParameters: { USER_ID_FOR_SRP: 'canonical-user', SRP_B: '2', SALT: '1', SECRET_BLOCK: Buffer.from('test-block').toString('base64') } }
    return { ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: 'mfa-session' }
  } })
  const result = await auth.signIn('operator@example.com', 'test-password')
  assert.equal(calls[0].AuthFlow, 'USER_SRP_AUTH')
  assert.equal(calls[0].AuthParameters.PASSWORD, undefined)
  assert.ok(calls[0].AuthParameters.SRP_A.length > 100)
  assert.equal(calls[1].ChallengeResponses.USERNAME, 'canonical-user')
  assert.equal(calls[1].ChallengeResponses.SECRET_HASH, createHmac('sha256', config.clientSecret).update('canonical-user' + config.clientId).digest('base64'))
  assert.ok(calls[1].ChallengeResponses.PASSWORD_CLAIM_SIGNATURE)
  assert.equal(result.pending.kind, 'SOFTWARE_TOKEN_MFA')
})

test('MFA setup uses associate, verify and final challenge sessions in order', async () => {
  const commands = []
  const auth = new CognitoAuth(config, { send: async (command) => {
    commands.push(command)
    if (commands.length === 1) return { Session: 'associate-session', SecretCode: 'TEST-ONLY-SECRET' }
    if (commands.length === 2) return { Status: 'SUCCESS', Session: 'verified-session' }
    return { ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: 'next-session' }
  } })
  const first = await auth.describe({ ChallengeName: 'MFA_SETUP', Session: 'initial-session' }, 'operator')
  assert.equal(commands[0].input.Session, 'initial-session')
  await auth.challenge(first.pending, { code: '123456' })
  assert.equal(commands[1].input.Session, 'associate-session')
  assert.equal(commands[2].input.Session, 'verified-session')
  assert.equal(commands[2].input.ChallengeName, 'MFA_SETUP')
})

test('JWT verification rejects wrong client, wrong token type, expired or tampered tokens', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig', alg: 'RS256' }
  const auth = new CognitoAuth(config, {})
  auth.accessVerifier.cacheJwks({ keys: [key] })
  auth.idVerifier.cacheJwks({ keys: [key] })
  const now = Math.floor(Date.now() / 1000)
  const jwt = (claims) => {
    const input = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ iss: config.issuer, sub: user.id, iat: now, exp: now + 60, ...claims })).toString('base64url')
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')
  }
  const access = jwt({ token_use: 'access', client_id: config.clientId })
  const id = jwt({ token_use: 'id', aud: config.clientId, email: user.email })
  const describe = (a, i = id) => auth.describe({ AuthenticationResult: { AccessToken: a, IdToken: i } }, 'operator')
  assert.equal((await describe(access)).user.id, user.id)
  await assert.rejects(describe(jwt({ token_use: 'access', client_id: 'wrong-client' })))
  await assert.rejects(describe(id))
  await assert.rejects(describe(jwt({ token_use: 'access', client_id: config.clientId, exp: now - 100 })))
  await assert.rejects(describe(access.slice(0, -12) + 'AAAAAAAAAAAA'))
  await assert.rejects(describe(access, jwt({ token_use: 'id', aud: config.clientId, sub: 'different-user' })))
})

test('configuration fails closed and requires HTTPS in production', () => {
  assert.throws(() => loadConfig({}), /Set COGNITO/)
  assert.throws(() => loadConfig({ NODE_ENV: 'production', COGNITO_USER_POOL_ID: config.poolId, COGNITO_APP_CLIENT_ID: config.clientId, COGNITO_CLIENT_SECRET: 'secret', SESSION_SECRET: config.sessionSecret }), /HTTPS/)
})

test('an expired authenticated cookie and a forged cookie cannot access /me', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await withApp(async ({ request, base }) => {
    await request('/api/auth/session')
    const login = await request('/api/auth/sign-in', { email: 'a', password: 'b' })
    assert.equal(login.data.user.id, user.id)
    now += 60_001
    assert.equal((await request('/api/me')).response.status, 401)
    assert.equal((await fetch(base + '/api/me', { headers: { Cookie: 'ssc.sid=s%3Aforged-cookie.fake-signature' } })).status, 401)
  }, { signIn: async () => ({ user, expiresAt: expiresAt() }) })
})

test('every response carries an X-Request-Id, and a client-supplied one is ignored without trust proxy', async () => {
  await withApp(async ({ request }) => {
    const first = await request('/api/auth/session')
    const requestId = first.response.headers.get('x-request-id')
    assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)

    const spoofed = await request('/api/auth/session', undefined, { 'X-Request-Id': 'attacker-supplied-id' })
    assert.notEqual(spoofed.response.headers.get('x-request-id'), 'attacker-supplied-id')

    const second = await request('/api/auth/session')
    assert.notEqual(second.response.headers.get('x-request-id'), requestId)
  })
})
