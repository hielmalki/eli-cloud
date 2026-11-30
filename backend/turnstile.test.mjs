import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { installContact } from './contact.mjs'
import { createTurnstileVerifier } from './turnstile.mjs'

const config = { turnstileSecret: 'test-secret' }

function answerWith(body, calls = []) {
  return async (url, init) => {
    calls.push({ url, form: Object.fromEntries(init.body) })
    return { json: async () => body }
  }
}

test('no verifier is created without a secret key', () => {
  assert.equal(createTurnstileVerifier({ turnstileSecret: null }), null)
})

test('a valid token is sent to Cloudflare together with the secret and accepted', async () => {
  const calls = []
  const verify = createTurnstileVerifier(config, answerWith({ success: true }, calls))
  await verify('token-123', '203.0.113.7')
  assert.equal(calls[0].url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
  assert.deepEqual(calls[0].form, { secret: 'test-secret', response: 'token-123', remoteip: '203.0.113.7' })
})

test('a missing or oversized token is rejected without asking Cloudflare', async () => {
  const calls = []
  const verify = createTurnstileVerifier(config, answerWith({ success: true }, calls))
  for (const token of [undefined, '', 42, 'x'.repeat(3000)]) {
    await assert.rejects(verify(token), { status: 400 })
  }
  assert.equal(calls.length, 0)
})

test('a token Cloudflare rejects fails with 400', async () => {
  const verify = createTurnstileVerifier(config, answerWith({ success: false, 'error-codes': ['timeout-or-duplicate'] }))
  await assert.rejects(verify('used-before'), { status: 400 })
})

test('an unreachable Cloudflare fails with 503, not as a visitor error', async () => {
  const verify = createTurnstileVerifier(config, async () => { throw new Error('network down') })
  await assert.rejects(verify('token'), { status: 503 })
})

test('the contact form refuses a request whose check fails and does not send mail', async t => {
  let mails = 0
  const app = express()
  app.use(express.json())
  installContact(app, {}, {
    mailer: async () => { mails += 1 },
    verifyTurnstile: async token => {
      if (token !== 'good') throw Object.assign(new Error('failed'), { status: 400 })
    },
  })
  app.use((error, req, res) => res.status(error.status ?? 500).json({ error: error.message }))
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.on('listening', resolve))
  t.after(() => server.close())

  const inquiry = {
    firstName: 'Jamie', lastName: 'Davis', email: 'jamie@team.example', company: '',
    topic: 'general', message: 'Hello', source: 'direct', website: '',
  }
  const send = turnstileToken => fetch(`http://127.0.0.1:${server.address().port}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...inquiry, turnstileToken }),
  })

  assert.equal((await send('bad')).status, 400)
  assert.equal(mails, 0)
  assert.equal((await send('good')).status, 200)
  assert.equal(mails, 1)
})
