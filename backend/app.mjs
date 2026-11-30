import express from 'express'
import { installOwnerMcp } from './mcpRoutes.mjs'
import { installRemoteMcp } from './mcpServer.mjs'
import { installAgentRoutes, installConnectRoutes } from './oauthRoutes.mjs'
import { installWaitlist } from './waitlist.mjs'
import { installContact } from './contact.mjs'
import { installPlatformRoutes } from './platform.mjs'
import { openapiSpec } from './openapi.mjs'
import session from 'express-session'
import swaggerUi from 'swagger-ui-express'
import { rateLimit } from 'express-rate-limit'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import { fail, isExpectedError, resolveErrorResponse } from './errors.mjs'
import { logger, requestContext } from './logger.mjs'

const log = logger.child('app')

const ANON_TTL = 10 * 60_000
const randomToken = () => randomBytes(32).toString('hex')
const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && /^[a-f0-9]{64}$/.test(a) && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const field = (body, name, max = 256) => {
  const value = body?.[name]
  if (typeof value !== 'string' || !value || value.length > max) throw fail(400, `Enter a valid ${name}.`)
  return value
}
const regenerate = (req) => new Promise((resolve, reject) => req.session.regenerate((e) => e ? reject(e) : resolve()))
const save = (req) => new Promise((resolve, reject) => req.session.save((e) => e ? reject(e) : resolve()))
const destroy = (req) => new Promise((resolve, reject) => req.session.destroy((e) => e ? reject(e) : resolve()))

function publicState(req) {
  const p = req.session.pending
  return {
    user: req.session.user || null,
    expiresAt: req.session.expiresAt || null,
    csrfToken: req.session.csrfToken,
    challenge: p ? { kind: p.kind, setupKey: p.setupKey, setupUri: p.setupUri } : null,
  }
}

export function createApp({ config, auth, store, platform, appGateway, contactMailer }) {
  const app = express()
  const cookieName = config.production ? '__Host-ssc.sid' : 'ssc.sid'
  const cookie = { httpOnly: true, secure: config.production, sameSite: 'lax', path: '/', maxAge: ANON_TTL }
  app.disable('x-powered-by')
  if (config.trustProxy) app.set('trust proxy', 1)
  app.use('/api', (req, res, next) => {
    // Reuses the id Lambda already set from API Gateway (the browser also sees it as
    // apigw-requestid), so one id ties together the response header, every log line
    // for this request and its audit_events row. Only trusted behind the configured
    // reverse proxy; locally there is no such header, so each request gets a fresh id.
    req.requestId = (config.trustProxy && req.get('X-Request-Id')) || randomUUID()
    res.set('X-Request-Id', req.requestId)
    requestContext.run({ requestId: req.requestId }, next)
  })
  app.use('/api', (req, res, next) => {
    // One line per request once it finishes, so a slow or failing endpoint shows up
    // without needing to reproduce it. Never the body, cookies, or other headers.
    // req.originalUrl (not req.path) because every nested app.use('/api', ...) layer
    // below temporarily strips that prefix from req.url for its own handler only.
    const startedAt = process.hrtime.bigint()
    const path = req.originalUrl.split('?')[0]
    res.on('finish', () => {
      const ms = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e5) / 10
      const fields = { method: req.method, path, status: res.statusCode, ms }
      if (res.statusCode >= 500) log.error('request', fields)
      else if (res.statusCode >= 400) log.warn('request', fields)
      else log.info('request', fields)
    })
    next()
  })
  app.use('/api', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    next()
  })
  // Der Remote-MCP-Endpunkt weist sich mit einem Bearer-Token aus und hat weder eine
  // Browser-Sitzung noch einen Origin. Er hängt deshalb vor session(): Sonst legte jede
  // Anfrage eines cookie-losen Clients über req.session.csrfToken eine neue
  // platform_sessions-Zeile an. Der Router bringt eigenen JSON-Parser und eigene
  // Fehlerausgabe mit.
  if (platform) {
    installRemoteMcp(app, platform, config)
    // Anmeldung und Anleitung für Agents, ebenfalls ohne Browser-Sitzung.
    installAgentRoutes(app, platform, config)
  }

  // Die API-Dokumentation ist ein Entwicklungswerkzeug und wird in Produktion nicht
  // ausgeliefert: Die Spezifikation listet auch die /admin-Routen und wäre sonst für jeden
  // ohne Anmeldung lesbar. Agenten lesen dieselbe Spezifikation über die MCP-Resource
  // ssc://schemas/openapi/v1, die nur mit Anmeldung abrufbar ist. Lokal hängt die
  // Dokumentation vor session(), weil die Middleware darunter jeder Anfrage ein CSRF-Token
  // zuweist und damit für jeden Doku-Aufruf eine platform_sessions-Zeile anlegen würde.
  if (!config.production) {
    app.get('/api/openapi.json', (req, res) => res.json(openapiSpec))
    // swagger-ui-express liefert die Seite mit relativen Asset-Pfaden (./swagger-ui.css).
    // Ohne den abschließenden Schrägstrich lösen Browser diese eine Ebene zu hoch auf
    // (/api/swagger-ui.css statt /api/docs/swagger-ui.css) und die Seite bleibt leer. Die
    // Weiterleitung steht deshalb explizit hier, statt sich auf das implizite
    // Verzeichnis-Redirect-Verhalten von express.static zu verlassen. Ohne „strict routing"
    // (Express-Standard) matcht diese Route auch /api/docs/ selbst, daher der Pfadvergleich
    // — sonst leitet sie sich in einer Schleife auf sich selbst weiter.
    app.get('/api/docs', (req, res, next) => (req.path === '/api/docs' ? res.redirect('/api/docs/') : next()))
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec))
  }

  // Das App-Gateway (Produktion) hat eigene Anmeldung über Ticket und Gateway-Cookie und braucht weder die
  // Plattform-Sitzung noch die CSRF-Prüfung darunter. Der Cloudflare-Worker leitet App-Hosts hierher.
  if (appGateway && config.appDomain) app.use('/api/app-gateway', appGateway.app)

  app.use('/api', express.json({ limit: '8kb' }))
  app.use('/api', session({ name: cookieName, secret: config.sessionSecret, resave: false, saveUninitialized: false, store, cookie }))
  app.use('/api', async (req, res, next) => {
    try {
      if (req.session.expiresAt && req.session.expiresAt <= Date.now()) await regenerate(req)
      if (req.session.pending?.expiresAt <= Date.now()) {
        delete req.session.pending
        req.session.cookie.maxAge = ANON_TTL
      }
      if (req.session.reset?.expiresAt <= Date.now()) delete req.session.reset
      if (!req.session.csrfToken) {
        req.session.csrfToken = randomToken()
        req.session.cookie.maxAge = ANON_TTL
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        if (req.get('Origin') !== config.appOrigin || !safeEqual(req.get('X-CSRF-Token'), req.session.csrfToken)) {
          throw fail(403, 'Your session changed. Reload the page and try again.')
        }
        if (!req.is('application/json')) throw fail(415, 'A JSON request is required.')
      }
      next()
    } catch (error) { next(error) }
  })
  const limiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many attempts. Please wait a minute.' } })
  app.use('/api/auth', (req, res, next) => req.method === 'POST' ? limiter(req, res, next) : next())

  async function finish(req, res, result) {
    if (result.user) {
      if (platform) await platform.ensureUser(result.user)
      await regenerate(req)
      req.session.csrfToken = randomToken()
      req.session.user = result.user
      req.session.expiresAt = Math.min(result.expiresAt, Date.now() + 60 * 60_000)
      if (req.session.expiresAt <= Date.now()) throw fail(401, 'Your session has expired. Sign in again.')
      req.session.cookie.maxAge = req.session.expiresAt - Date.now()
      // userId only — never the email or name, which AuthContext logs separately on the client.
      log.debug('session established', { userId: result.user.id, expiresAt: req.session.expiresAt })
    } else {
      if (!result.pending || result.pending.expiresAt <= Date.now()) throw fail(401, 'Your sign-in attempt expired. Sign in again.')
      req.session.pending = result.pending
      req.session.cookie.maxAge = Math.max(1, result.pending.expiresAt - Date.now())
      log.debug('pending challenge stored', { kind: result.pending.kind })
    }
    await save(req)
    res.json(publicState(req))
  }

  app.get('/api/auth/session', async (req, res) => {
    if (platform && req.session.user) await platform.ensureUser(req.session.user)
    await save(req)
    res.json(publicState(req))
  })
  app.get('/api/me', async (req, res) => {
    if (platform && req.session.user) await platform.me(req.session.user)
    if (!req.session.user) return res.status(401).json({ error: 'Sign in to continue.' })
    res.json({ user: req.session.user })
  })
  app.post('/api/auth/sign-in', async (req, res) => {
    const email = field(req.body, 'email').trim()
    const password = field(req.body, 'password')
    await regenerate(req)
    req.session.csrfToken = randomToken()
    req.session.cookie.maxAge = ANON_TTL
    await finish(req, res, await auth.signIn(email, password))
  })
  app.post('/api/auth/challenge', async (req, res) => {
    const pending = req.session.pending
    if (!pending || pending.expiresAt <= Date.now()) throw fail(401, 'Your sign-in attempt expired. Sign in again.')
    const answer = pending.kind === 'NEW_PASSWORD_REQUIRED'
      ? { password: field(req.body, 'password') }
      : { code: field(req.body, 'code', 6) }
    if (answer.code && !/^\d{6}$/.test(answer.code)) throw fail(400, 'Enter the 6-digit code from your authenticator app.')
    await finish(req, res, await auth.challenge(pending, answer))
  })
  app.post('/api/auth/forgot-password', async (req, res) => {
    const email = field(req.body, 'email').trim()
    await auth.requestReset(email)
    req.session.reset = { username: email, expiresAt: Date.now() + ANON_TTL }
    delete req.session.pending
    await save(req)
    res.json({ ...publicState(req), message: 'If the account is eligible, a reset code has been sent.' })
  })
  app.post('/api/auth/reset-password', async (req, res) => {
    const reset = req.session.reset
    if (!reset) throw fail(400, 'Request a new password reset code first.')
    await auth.confirmReset(reset.username, field(req.body, 'code', 12), field(req.body, 'password'))
    await regenerate(req)
    req.session.csrfToken = randomToken()
    req.session.cookie.maxAge = ANON_TTL
    await save(req)
    res.json(publicState(req))
  })
  app.post('/api/auth/sign-up', (req, res) => res.status(403).json({ error: 'Registration is currently closed. Contact your administrator.' }))
  app.post('/api/auth/sign-out', async (req, res) => {
    await destroy(req)
    res.clearCookie(cookieName, { httpOnly: true, secure: config.production, sameSite: 'lax', path: '/' })
    res.json({ user: null, challenge: null })
  })
  if (appGateway) {
    app.post('/api/projects/:id/launch', async (req, res) => {
      res.json(await appGateway.launch(req.sessionID, req.params.id, req.body?.deploymentId))
    })
  }
  installWaitlist(app, config, { platform })
  installContact(app, config, { mailer: contactMailer })
  if (platform) { installOwnerMcp(app, platform, config); installConnectRoutes(app, platform); installPlatformRoutes(app, platform) }
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }))
  app.use('/api', (error, req, res, next) => {
    if (res.headersSent) return next(error)
    // req.originalUrl, not req.path: this layer's own app.use('/api', ...) mounting
    // has already stripped that prefix from req.url, same reasoning as the access log above.
    const path = req.originalUrl.split('?')[0]
    if (isExpectedError(error)) {
      // Abgelaufene Anmeldungen und Cognito-Antworten (falsches Passwort) sind Alltag und bleiben auf debug.
      // Jede andere Ablehnung der Plattform (zum Beispiel beim Veröffentlichen) steht als Warnung im Log,
      // damit man den Grund später findet.
      const level = !error.status || error.status === 401 ? 'debug' : 'warn'
      log[level]('expected request failure', { method: req.method, path, name: error.name, status: error.status, message: error.message })
    } else {
      // The error type, code, message and stack reach the log. Never the request
      // body, session, SQL parameters or error.detail, which can hold user data —
      // e.g. the exact value that violated a unique constraint.
      log.error('unexpected request failure', { method: req.method, path, error })
    }
    const [status, message] = resolveErrorResponse(error)
    // Return fixed messages, never SDK errors, tokens, passwords, or challenge sessions.
    // requestId lets the person reporting an error point at one log line.
    res.status(status).json({ error: message, csrfToken: req.session?.csrfToken, requestId: req.requestId })
  })
  if (config.production) {
    app.use(express.static(resolve('dist'), { index: false }))
    app.get('/{*path}', (req, res) => res.sendFile(resolve('dist/index.html')))
  }
  return app
}
