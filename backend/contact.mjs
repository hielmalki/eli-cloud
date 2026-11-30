import { rateLimit } from 'express-rate-limit'
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import { fail } from './errors.mjs'
import { logger } from './logger.mjs'
import { createTurnstileVerifier } from './turnstile.mjs'

const log = logger.child('contact')
const topics = {
  general: 'General question',
  enterprise: 'Team and enterprise',
  demo: 'Product walkthrough',
  support: 'Help with my project',
}
const sources = new Set(['direct', 'footer', 'pricing', 'enterprise'])
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function readText(body, field, maxLength, required = true) {
  const value = body?.[field]
  if (!required && (value === undefined || value === '')) return ''
  if (typeof value !== 'string' || value.trim().length > maxLength || (required && !value.trim())) {
    throw fail(400, `Enter a valid ${field}.`)
  }
  // Contact details occupy single lines; only the message may contain line breaks.
  if (field !== 'message' && /[\r\n\u0000-\u001f\u007f]/.test(value)) { // eslint-disable-line no-control-regex
    throw fail(400, `Enter a valid ${field}.`)
  }
  return value.trim()
}

function readInquiry(body) {
  const firstName = readText(body, 'firstName', 80)
  const lastName = readText(body, 'lastName', 80)
  const email = readText(body, 'email', 256).toLowerCase()
  const company = readText(body, 'company', 120, false)
  const message = readText(body, 'message', 2000)
  if (!emailPattern.test(email)) throw fail(400, 'Enter a valid email address.')
  if (!Object.hasOwn(topics, body?.topic)) throw fail(400, 'Choose a topic.')
  const source = body?.source ?? 'direct'
  if (!sources.has(source)) throw fail(400, 'Enter a valid source.')
  if (body?.website) throw fail(400, 'Your message could not be sent.')

  return { firstName, lastName, email, company, message, topic: body.topic, source }
}

export function createContactMailer(config, client) {
  const sender = config.contactSender || config.waitlistSender
  if (!sender || !config.contactRecipient) return null

  // Match the existing IPv6-only backend network; don't change S3's endpoint globally.
  const ses = client || new SESv2Client({ region: config.region, useDualstackEndpoint: true })
  return async inquiry => {
    await ses.send(new SendEmailCommand({
      FromEmailAddress: sender,
      Destination: { ToAddresses: [config.contactRecipient] },
      ReplyToAddresses: [inquiry.email],
      Content: {
        Simple: {
          Subject: { Data: `eli Cloud · ${topics[inquiry.topic]}`, Charset: 'UTF-8' },
          Body: {
            Text: {
              Data: [
                'New contact request from eli Cloud',
                '',
                `Name: ${inquiry.firstName} ${inquiry.lastName}`,
                `Email: ${inquiry.email}`,
                `Company: ${inquiry.company || 'Not provided'}`,
                `Topic: ${topics[inquiry.topic]}`,
                `Source: ${inquiry.source}`,
                '',
                inquiry.message,
              ].join('\n'),
              Charset: 'UTF-8',
            },
          },
        },
      },
    }))

    // The inquiry is received once the owner's mail is accepted. A failed acknowledgement
    // must not make the visitor resubmit it and duplicate the owner's notification.
    try {
      await ses.send(new SendEmailCommand({
        FromEmailAddress: `eli Cloud No Reply <${sender}>`,
        Destination: { ToAddresses: [inquiry.email] },
        Content: {
          Simple: {
            Subject: {
              Data: `${topics[inquiry.topic]} | We’ve received your request · eli Cloud`,
              Charset: 'UTF-8',
            },
            Body: {
              Text: {
                Data: [
                  `Dear ${inquiry.lastName},`,
                  '',
                  'Thank you for contacting eli Cloud.',
                  `We’ve received your request about “${topics[inquiry.topic]}”.`,
                  'Our team will review your enquiry and get back to you as soon as possible.',
                  '',
                  'You don’t need to submit your request again.',
                  '',
                  'Kind regards,',
                  'The eli Cloud team',
                  '',
                  'This is an automated confirmation. Please do not reply to this email.',
                ].join('\n'),
                Charset: 'UTF-8',
              },
            },
          },
        },
      }))
    } catch {
      log.warn('contact confirmation delivery failed')
    }
  }
}

export function installContact(app, config, {
  mailer = createContactMailer(config),
  verifyTurnstile = createTurnstileVerifier(config),
} = {}) {
  const limiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many messages. Please try again later.' },
  })

  // Installed after the shared session, Origin and CSRF middleware in app.mjs.
  app.post('/api/contact', limiter, async (req, res) => {
    const inquiry = readInquiry(req.body)
    await verifyTurnstile?.(req.body?.turnstileToken, req.ip)
    if (!mailer) throw fail(503, 'Contact mail is not configured.')

    try {
      await mailer(inquiry)
    } catch {
      // SDK errors may contain contact details. Never pass them into the request logger.
      log.error('contact delivery failed')
      throw fail(503, 'Contact delivery failed.')
    }

    log.info('contact request accepted', { topic: inquiry.topic, source: inquiry.source })
    res.json({ ok: true })
  })
}
