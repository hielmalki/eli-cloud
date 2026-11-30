import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from './app.mjs'
import { createContactMailer } from './contact.mjs'
import { loadConfig } from './config.mjs'
import { SqliteSessionStore } from './sessionStore.mjs'

const inquiry = {
  firstName: ' Jamie ',
  lastName: 'Davis',
  email: ' JAMIE@TEAM.EXAMPLE ',
  company: 'Example team',
  topic: 'enterprise',
  message: 'We would like to share tools with our team.\nCan we talk?',
  source: 'footer',
  website: '',
}
const config = {
  production: false,
  region: 'eu-central-1',
  sessionSecret: 'contact-test-session-secret-at-least-32-characters',
  appOrigin: 'http://127.0.0.1:5173',
}

async function withApp(t, mailer) {
  const store = new SqliteSessionStore(':memory:')
  const server = createApp({ config, auth: {}, store, contactMailer: mailer }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.on('listening', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    store.close()
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const session = await fetch(`${base}/api/auth/session`)
  const cookie = session.headers.get('set-cookie').split(';')[0]
  const { csrfToken } = await session.json()

  return (body = inquiry, headers = {}) => fetch(`${base}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: config.appOrigin,
      Cookie: cookie,
      'X-CSRF-Token': csrfToken,
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

test('contact notifies the owner and confirms the topic personally to the visitor', async t => {
  const commands = []
  const mailer = createContactMailer({ ...config, contactSender: 'hello@verified.example', contactRecipient: 'owner@example.test' }, {
    send: async command => commands.push(command.input),
  })
  const post = await withApp(t, mailer)
  const response = await post({ ...inquiry, recipient: 'attacker@example.com' })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.equal(commands.length, 2)
  assert.equal(commands[0].FromEmailAddress, 'hello@verified.example')
  assert.deepEqual(commands[0].Destination.ToAddresses, ['owner@example.test'])
  assert.deepEqual(commands[0].ReplyToAddresses, ['jamie@team.example'])
  assert.equal(commands[0].Content.Simple.Subject.Data, 'eli Cloud · Team and enterprise')
  assert.match(commands[0].Content.Simple.Body.Text.Data, /Name: Jamie Davis/)
  assert.match(commands[0].Content.Simple.Body.Text.Data, /Can we talk\?/)
  assert.equal(commands[1].FromEmailAddress, 'eli Cloud No Reply <hello@verified.example>')
  assert.deepEqual(commands[1].Destination.ToAddresses, ['jamie@team.example'])
  assert.equal(commands[1].Content.Simple.Subject.Data, 'Team and enterprise | We’ve received your request · eli Cloud')
  assert.match(commands[1].Content.Simple.Body.Text.Data, /^Dear Davis,/)
  assert.match(commands[1].Content.Simple.Body.Text.Data, /get back to you as soon as possible/)
  assert.doesNotMatch(commands[1].Content.Simple.Body.Text.Data, /Can we talk\?/)
})

test('owner delivery failure sends no confirmation, while confirmation failure preserves acceptance', async t => {
  for (const failedSend of [1, 2]) {
    await t.test(`failure on email ${failedSend}`, async t => {
      let sends = 0
      const mailer = createContactMailer({ ...config, contactSender: 'hello@verified.example', contactRecipient: 'owner@example.test' }, {
        send: async () => {
          sends += 1
          if (sends === failedSend) throw new Error('Private provider details')
        },
      })
      const post = await withApp(t, mailer)
      assert.equal((await post()).status, failedSend === 1 ? 503 : 200)
      assert.equal(sends, failedSend)
    })
  }
})

test('confirmation subjects match every selectable topic', async () => {
  for (const [topic, label] of Object.entries({
    general: 'General question', enterprise: 'Team and enterprise',
    demo: 'Product walkthrough', support: 'Help with my project',
  })) {
    const sent = []
    const mailer = createContactMailer({ ...config, waitlistSender: 'noreply@verified.example', contactRecipient: 'owner@example.test' }, {
      send: async command => sent.push(command.input),
    })
    await mailer({ ...inquiry, email: 'jamie@team.example', lastName: 'van Davis', topic })
    assert.ok(sent[1].Content.Simple.Subject.Data.startsWith(`${label} |`))
    assert.match(sent[1].Content.Simple.Body.Text.Data, /^Dear van Davis,/)
  }
})

test('contact requires the existing browser Origin and CSRF protections', async t => {
  let sends = 0
  const post = await withApp(t, async () => { sends += 1 })
  assert.equal((await post(inquiry, { Origin: 'https://untrusted.example' })).status, 403)
  assert.equal((await post(inquiry, { 'X-CSRF-Token': 'wrong' })).status, 403)
  assert.equal((await post(inquiry, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal(sends, 0)
})

test('invalid details, header injection, long messages and the honeypot cannot send mail', async t => {
  for (const invalid of [
    { ...inquiry, firstName: '' },
    { ...inquiry, email: 'bad-address' },
    { ...inquiry, email: 'ok@example.com\r\nBcc: other@example.com' },
    { ...inquiry, firstName: 'Jamie\nInjected header' },
    { ...inquiry, company: { invalid: true } },
    { ...inquiry, message: 'x'.repeat(2001) },
    { ...inquiry, topic: 'constructor' },
    { ...inquiry, source: 'unknown' },
    { ...inquiry, website: 'https://spam.example' },
  ]) {
    const subtest = async t => {
      let sends = 0
      const post = await withApp(t, async () => { sends += 1 })
      assert.equal((await post(invalid)).status, 400)
      assert.equal(sends, 0)
    }
    await t.test(`rejects ${Object.keys(invalid).find(key => invalid[key] !== inquiry[key])}`, subtest)
  }
})

test('missing configuration and SES failure never report success or leak provider errors', async t => {
  const unconfigured = await withApp(t, null)
  assert.equal((await unconfigured()).status, 503)
  const post = await withApp(t, async () => {
    throw new Error('SES rejected private-address@example.com with private details')
  })
  const response = await post()
  assert.equal(response.status, 503)
  const failure = await response.json()
  assert.deepEqual(Object.keys(failure).sort(), ['csrfToken', 'error', 'requestId'])
  assert.doesNotMatch(JSON.stringify(failure), /private-address|SES|private details/)
})

test('contact stops the sixth request per hour before sending another email', async t => {
  let sends = 0
  const post = await withApp(t, async () => { sends += 1 })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await post()).status, 200)
  }
  assert.equal((await post()).status, 429)
  assert.equal(sends, 5)
})

test('contact can reuse the waitlist sender but does not silently enable email locally', () => {
  assert.equal(createContactMailer(config), null)
  assert.ok(createContactMailer({ ...config, waitlistSender: 'hello@verified.example', contactRecipient: 'owner@example.test' }))
  assert.throws(() => loadConfig({ SSC_CONTACT_SENDER: 'not-an-email' }, { auth: false }), /SSC_CONTACT_SENDER/)
  assert.throws(() => loadConfig({ SSC_CONTACT_RECIPIENT: 'not-an-email' }, { auth: false }), /email addresses/)
})
