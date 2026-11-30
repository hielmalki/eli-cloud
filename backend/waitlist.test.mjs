import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { resolveErrorResponse } from './errors.mjs'
import { installWaitlist } from './waitlist.mjs'

async function startApp({ store = null, mailer = null } = {}) {
  const app = express()
  app.use(express.json())
  installWaitlist(app, {}, { store, mailer })
  // Express erkennt einen Fehlerbehandler nur an den vier Parametern.
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    const [status, message] = resolveErrorResponse(error)
    res.status(status).json({ error: message })
  })

  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  const url = `http://127.0.0.1:${server.address().port}/api/waitlist`
  const post = body => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  return { server, post }
}

// Speicher und Mailer, die aufzeichnen, was sie bekommen. Der Speicher kennt Adressen wie die
// Datenbank (ON CONFLICT DO NOTHING): Eine bekannte Adresse zählt nicht als neu.
function recorders({ failStore = false, failAdmin = false, failConfirmation = false } = {}) {
  const saved = new Map()
  const sent = { admin: [], confirmation: [] }

  const store = async (email, source) => {
    if (failStore) {
      throw new Error('database unavailable')
    }
    if (saved.has(email)) {
      return false
    }
    saved.set(email, source)
    return true
  }
  const mailer = {
    notifyAdmin: async (email, source) => {
      if (failAdmin) {
        throw Object.assign(new Error('SES rejected the admin mail'), { name: 'MessageRejected' })
      }
      sent.admin.push({ email, source })
    },
    confirmSignup: async email => {
      if (failConfirmation) {
        throw Object.assign(new Error(`Email address is not verified: ${email}`), { name: 'MessageRejected' })
      }
      sent.confirmation.push(email)
    },
  }

  return { saved, sent, store, mailer }
}

test('a new signup is stored in lowercase, the admin is notified and the person gets a confirmation', async () => {
  const { saved, sent, store, mailer } = recorders()
  const { server, post } = await startApp({ store, mailer })

  const response = await post({ email: ' Lena@Acme.com ', source: 'hero' })

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.deepEqual([...saved], [['lena@acme.com', 'hero']])
  assert.deepEqual(sent.admin, [{ email: 'lena@acme.com', source: 'hero' }])
  assert.deepEqual(sent.confirmation, ['lena@acme.com'])
  server.close()
})

test('an address that is already on the list gets no second mail', async () => {
  const { saved, sent, store, mailer } = recorders()
  const { server, post } = await startApp({ store, mailer })

  await post({ email: 'lena@acme.com', source: 'hero' })
  const again = await post({ email: 'LENA@acme.com', source: 'footer' })

  assert.equal(again.status, 200)
  assert.equal(saved.size, 1)
  assert.equal(sent.admin.length, 1)
  assert.equal(sent.confirmation.length, 1)
  server.close()
})

test('an invalid address or unknown source is rejected without storing or sending', async () => {
  const { saved, sent, store, mailer } = recorders()
  const { server, post } = await startApp({ store, mailer })

  const badEmail = await post({ email: 'not-an-address', source: 'hero' })
  const missingEmail = await post({ source: 'hero' })
  const tooLong = await post({ email: `${'a'.repeat(260)}@acme.com`, source: 'hero' })
  const badSource = await post({ email: 'lena@acme.com', source: 'somewhere' })

  assert.equal(badEmail.status, 400)
  assert.equal(missingEmail.status, 400)
  assert.equal(tooLong.status, 400)
  assert.equal(badSource.status, 400)
  assert.equal(saved.size, 0)
  assert.equal(sent.admin.length, 0)
  assert.equal(sent.confirmation.length, 0)
  server.close()
})

test('without database and mail configuration the signup is accepted', async () => {
  const { server, post } = await startApp()

  const response = await post({ email: 'lena@acme.com', source: 'footer' })

  assert.equal(response.status, 200)
  server.close()
})

test('a rejected confirmation mail does not fail the signup', async () => {
  const { saved, sent, store, mailer } = recorders({ failConfirmation: true })
  const { server, post } = await startApp({ store, mailer })

  const response = await post({ email: 'lena@acme.com', source: 'hero' })

  assert.equal(response.status, 200)
  assert.equal(saved.size, 1)
  assert.equal(sent.admin.length, 1)
  server.close()
})

test('a failing admin mail does not fail the signup and the confirmation still goes out', async () => {
  const { saved, sent, store, mailer } = recorders({ failAdmin: true })
  const { server, post } = await startApp({ store, mailer })

  const response = await post({ email: 'lena@acme.com', source: 'hero' })

  assert.equal(response.status, 200)
  assert.equal(saved.size, 1)
  assert.deepEqual(sent.confirmation, ['lena@acme.com'])
  server.close()
})

test('a failing database answers with a generic error and sends no mail', async () => {
  const { sent, store, mailer } = recorders({ failStore: true })
  const { server, post } = await startApp({ store, mailer })

  const response = await post({ email: 'lena@acme.com', source: 'hero' })
  const body = await response.json()

  assert.equal(response.status, 503)
  assert.doesNotMatch(body.error, /database/)
  assert.equal(sent.admin.length, 0)
  assert.equal(sent.confirmation.length, 0)
  server.close()
})

test('the rate limit stops the sixth signup within an hour', async () => {
  const { store, mailer } = recorders()
  const { server, post } = await startApp({ store, mailer })

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await post({ email: 'lena@acme.com', source: 'hero' })).status, 200)
  }
  const sixth = await post({ email: 'lena@acme.com', source: 'hero' })

  assert.equal(sixth.status, 429)
  server.close()
})
