import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { AgentAuth, allowedRedirectUri, codeChallengeFor, matchesRedirectUri, oauthError } from './agentAuth.mjs'
import { installAgentRoutes } from './oauthRoutes.mjs'

const appOrigin = 'https://eli.example.test'
const mcpUrl = 'https://mcp.example.test/mcp'

const app = express()
installAgentRoutes(app, { pool: {} }, { appOrigin, mcpUrl })
const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
})
const base = `http://127.0.0.1:${server.address().port}/api`
test.after(() => server.close())

// Die Datenbankregeln prüft database/tests/mcp.mjs gegen echtes PostgreSQL. Hier zählen
// Adressen, Format der Antworten und Weiterleitungen.
AgentAuth.prototype.describeAuthorization = async function describeAuthorization(params) {
  if (params.client_id !== 'known') {
    throw oauthError('invalid_client', 'Unknown client.')
  }
  return { clientName: 'Claude Code', redirectHost: '127.0.0.1:5000' }
}
AgentAuth.prototype.refresh = async function refresh() {
  throw oauthError('invalid_grant', 'Sign in again.')
}
AgentAuth.prototype.exchangeCode = async function exchangeCode(body) {
  return { access_token: `for-${body.code}`, token_type: 'Bearer' }
}
AgentAuth.prototype.startLogin = async function startLogin() {
  return { ticket: 'ticket', approval: 'approval', userCode: 'ABCD-2345', expiresIn: 600 }
}

test('redirect addresses must use https or the loopback interface', () => {
  for (const good of ['https://app.example/callback', 'http://127.0.0.1:5000/cb', 'http://localhost/cb', 'http://[::1]:9/cb']) {
    assert.equal(allowedRedirectUri(good), true, good)
  }
  for (const bad of ['http://example.com/cb', 'ftp://127.0.0.1/cb', 'https://user@host/cb', 'https://host/cb#x', 'nonsense', undefined]) {
    assert.equal(allowedRedirectUri(bad), false, String(bad))
  }
})

test('only the port of a loopback redirect may differ from the registration', () => {
  const registered = ['http://127.0.0.1:5000/callback', 'https://app.example/callback']
  assert.equal(matchesRedirectUri(registered, 'http://127.0.0.1:6000/callback'), true)
  assert.equal(matchesRedirectUri(registered, 'http://127.0.0.1:6000/other'), false)
  assert.equal(matchesRedirectUri(registered, 'http://localhost:5000/callback'), false)
  assert.equal(matchesRedirectUri(registered, 'https://app.example:444/callback'), false)
  assert.equal(matchesRedirectUri(registered, 'https://evil.example/callback'), false)
})

test('the PKCE challenge is the unpadded base64url SHA-256 of the verifier', () => {
  // Vergleichswert unabhängig mit openssl berechnet.
  assert.equal(
    codeChallengeFor('abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'),
    'fR4ifSAEy-7Mu6g7FHZulPKrtjqdAnUCwRFAJt2JFsA',
  )
})

test('both metadata documents point at the configured MCP address', async () => {
  const resource = await (await fetch(`${base}/oauth/.well-known/oauth-protected-resource/mcp`)).json()
  assert.equal(resource.resource, mcpUrl)
  assert.deepEqual(resource.authorization_servers, ['https://mcp.example.test'])

  const response = await fetch(`${base}/oauth/.well-known/oauth-authorization-server`)
  assert.equal(response.headers.get('set-cookie'), null)
  const issuer = await response.json()
  assert.equal(issuer.issuer, 'https://mcp.example.test')
  assert.equal(issuer.token_endpoint, 'https://mcp.example.test/api/oauth/token')
  assert.deepEqual(issuer.code_challenge_methods_supported, ['S256'])
})

test('authorize sends a valid request to the consent page and never redirects an unknown client', async () => {
  const valid = await fetch(`${base}/oauth/authorize?client_id=known&state=a%20b`, { redirect: 'manual' })
  assert.equal(valid.status, 302)
  assert.equal(valid.headers.get('location'), `${appOrigin}/connect/authorize?client_id=known&state=a%20b`)

  const unknown = await fetch(`${base}/oauth/authorize?client_id=other`, { redirect: 'manual' })
  assert.equal(unknown.status, 400)
  assert.equal((await unknown.json()).error, 'invalid_client')
})

test('the token endpoint accepts a form body and answers errors in the OAuth format', async () => {
  const token = body => fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams(body) })

  const exchanged = await token({ grant_type: 'authorization_code', code: 'abc' })
  assert.equal((await exchanged.json()).access_token, 'for-abc')

  const refused = await token({ grant_type: 'refresh_token', refresh_token: 'x' })
  assert.equal(refused.status, 400)
  assert.deepEqual(await refused.json(), { error: 'invalid_grant', error_description: 'Sign in again.' })

  for (const type of ['password', 'toString']) {
    const unsupported = await token({ grant_type: type })
    assert.equal((await unsupported.json()).error, 'unsupported_grant_type')
  }
})

test('a ticket login answers with a link to the approval page', async () => {
  const response = await fetch(`${base}/agent-login`, { method: 'POST' })
  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), {
    ticket: 'ticket',
    url: `${appOrigin}/connect/approve?request=approval`,
    userCode: 'ABCD-2345',
    expiresIn: 600,
  })
})

test('the setup guide is public Markdown with the addresses of this environment', async () => {
  const response = await fetch(`${base}/agent`)
  assert.match(response.headers.get('content-type'), /^text\/markdown/)
  const text = await response.text()
  assert.match(text, /https:\/\/eli\.example\.test\/api\/releases\/eli\.mjs/)
  assert.match(text, /https:\/\/mcp\.example\.test\/mcp/)
  assert.doesNotMatch(text, /\{\{/)
})
