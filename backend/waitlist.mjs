import { randomUUID } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import { fail } from './errors.mjs'
import { logger } from './logger.mjs'
import { createTurnstileVerifier } from './turnstile.mjs'

const log = logger.child('waitlist')

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const maxEmailLength = 256
const allowedSources = ['hero', 'footer']

const confirmationSubject = 'You’re on the Eli Cloud list'
const confirmationText = `Hi,

thanks for your interest in Eli Cloud. You're on the list.

Sign-up isn't open yet. We'll write to you as soon as your spot is ready.
If this wasn't you, you can ignore this email.

Eli Cloud
`

// Zwei Empfänger: der Plattform-Admin bekommt die Anmeldung, die angemeldete Person
// eine Bestätigung. Ohne Absender und Empfänger (lokale Entwicklung) wird nichts verschickt.
function createMailer(config) {
  if (!config.waitlistRecipient || !config.waitlistSender) {
    return null
  }

  // Die Lambda hat ausgehend nur IPv6 (kein NAT Gateway). Der Standard-Endpunkt von SES
  // hat keine IPv6-Adresse, der Dual-Stack-Endpunkt (email.<region>.api.aws) schon.
  // Bewusst pro Client gesetzt und nicht über AWS_USE_DUALSTACK_ENDPOINT: Die globale
  // Variable würde auch S3 vom Gateway-Endpunkt wegleiten.
  const client = new SESv2Client({
    region: config.region,
    useDualstackEndpoint: true,
  })

  function send(toAddress, subject, text) {
    return client.send(new SendEmailCommand({
      FromEmailAddress: config.waitlistSender,
      Destination: { ToAddresses: [toAddress] },
      Content: {
        Simple: {
          Subject: { Data: subject },
          Body: { Text: { Data: text } },
        },
      },
    }))
  }

  return {
    notifyAdmin: (email, source) => send(
      config.waitlistRecipient,
      'Eli Cloud: neue Early-Access-Anmeldung',
      `Neue Anmeldung für den frühen Zugang.\n\nE-Mail: ${email}\nFormular: ${source}\n`,
    ),
    confirmSignup: email => send(email, confirmationSubject, confirmationText),
  }
}

function readSignup(body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!email || email.length > maxEmailLength || !emailPattern.test(email)) {
    throw fail(400, 'Enter a valid email address.')
  }

  if (!allowedSources.includes(body?.source)) {
    throw fail(400, 'Enter a valid source.')
  }

  return { email, source: body.source }
}

// Gibt true zurück, wenn die Adresse neu ist, und false, wenn sie schon auf der Liste steht.
// Ohne Datenbank (Tests ohne Plattform) wird nichts gespeichert.
function createStore(platform) {
  if (!platform) {
    return null
  }

  return async function saveSignup(email, source) {
    const result = await platform.pool.query(
      `INSERT INTO public.waitlist_signups (id, email, source)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING`,
      [randomUUID(), email, source],
    )

    return result.rowCount === 1
  }
}

// Beide Mails sind ein Zusatz, der Eintrag in der Tabelle ist die Anmeldung. Solange SES in
// der Sandbox ist, lehnt es unbekannte Empfänger ab. Es wird nur der Fehlername geloggt,
// die Fehlermeldung von SES enthält die Adresse.
async function sendMails(mailer, email, source) {
  try {
    await mailer.notifyAdmin(email, source)
  } catch (error) {
    log.error('waitlist admin mail failed', { reason: error.name })
  }

  try {
    await mailer.confirmSignup(email)
  } catch (error) {
    log.warn('waitlist confirmation mail failed', { reason: error.name })
  }
}

// Die Anmeldung wird in `waitlist_signups` gespeichert. Der Plattform-Admin bekommt dazu eine
// Mail, die angemeldete Person eine Bestätigung. Wer schon auf der Liste steht, bekommt
// keine zweite Mail. `store` und `mailer` lassen sich in Tests ersetzen.
export function installWaitlist(app, config, {
  platform = null,
  store = createStore(platform),
  mailer = createMailer(config),
  verifyTurnstile = createTurnstileVerifier(config),
} = {}) {
  const limiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait.' },
  })

  app.post('/api/waitlist', limiter, async (req, res) => {
    const { email, source } = readSignup(req.body)
    await verifyTurnstile?.(req.body?.turnstileToken, req.ip)

    const isNew = store ? await store(email, source) : true

    // Die Adresse gehört nicht ins Protokoll, nur die Herkunft des Formulars.
    log.info('waitlist signup', { source, isNew })
    if (isNew && mailer) {
      await sendMails(mailer, email, source)
    }

    res.json({ ok: true })
  })
}
