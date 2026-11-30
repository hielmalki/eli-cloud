// Die HTTP-Seite der Agent-Anmeldung (Logik in agentAuth.mjs).
//   installAgentRoutes    für Agents: ohne Cookie und CSRF, deshalb vor der Sitzung eingehängt.
//   installConnectRoutes  für den Browser: Zustimmung und Widerruf durch den angemeldeten Nutzer.
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { agentGuide } from './agentGuide.mjs'
import { AgentAuth, oauthError, supportedScopes } from './agentAuth.mjs'
import { fail, isExpectedError, resolveErrorResponse } from './errors.mjs'
import { logger } from './logger.mjs'
import { publicUrls } from './publicUrls.mjs'

const log = logger.child('oauthRoutes')

const perMinute = limit => rateLimit({
  windowMs: 60_000,
  limit,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'slow_down', error_description: 'Too many requests. Please wait a minute.' },
})

// Fehler im Format von OAuth. Unbekannte Fehler bleiben allgemein, die Ursache steht im Log.
function oauthErrorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error)
  }

  const [status, message] = error.type === 'entity.parse.failed'
    ? [400, 'The request body could not be read.']
    : resolveErrorResponse(error)
  const path = req.originalUrl.split('?')[0]
  if (status >= 500 && !isExpectedError(error)) {
    log.error('unexpected agent sign-in failure', { path, error })
  } else {
    log.warn('agent sign-in request rejected', { path, status, message })
  }

  const code = error.oauth ?? (status >= 500 ? 'server_error' : 'invalid_request')
  res.status(status).json({ error: code, error_description: message })
}

export function installAgentRoutes(app, platform, config) {
  const auth = new AgentAuth(platform)
  const urls = publicUrls(config)

  const guide = express.Router()
  guide.get('/', (req, res) => {
    res.type('text/markdown; charset=utf-8').send(agentGuide(urls))
  })
  app.use('/api/agent', guide)

  const oauth = express.Router()
  // Wie beim MCP-Router stehen die Parser vor der Ratenbegrenzung (siehe mcpServer.mjs).
  oauth.use(express.json({ limit: '16kb' }))
  oauth.use(express.urlencoded({ extended: false, limit: '16kb' }))

  // Der Teil hinter dem Namen benennt laut RFC den Pfad der Ressource. Es gibt nur eine.
  oauth.get('/.well-known/oauth-protected-resource{/*path}', (req, res) => {
    res.json({
      resource: urls.mcpUrl,
      authorization_servers: [urls.issuer],
      scopes_supported: supportedScopes,
      bearer_methods_supported: ['header'],
    })
  })
  oauth.get('/.well-known/oauth-authorization-server{/*path}', (req, res) => {
    res.json({
      issuer: urls.issuer,
      authorization_endpoint: `${urls.issuer}/api/oauth/authorize`,
      token_endpoint: `${urls.issuer}/api/oauth/token`,
      registration_endpoint: `${urls.issuer}/api/oauth/register`,
      revocation_endpoint: `${urls.issuer}/api/oauth/revoke`,
      scopes_supported: supportedScopes,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
    })
  })

  oauth.post('/register', perMinute(20), async (req, res) => {
    res.status(201).json(await auth.registerClient(req.body))
  })

  // Hier kommt der Browser an. Nach der Prüfung zeigt die Plattform die Zustimmungsseite.
  oauth.get('/authorize', perMinute(60), async (req, res) => {
    await auth.describeAuthorization(req.query)
    const query = new URL(req.originalUrl, urls.issuer).search
    res.redirect(302, `${urls.appOrigin}/connect/authorize${query}`)
  })

  oauth.post('/token', perMinute(60), async (req, res) => {
    const grants = {
      authorization_code: body => auth.exchangeCode(body),
      refresh_token: body => auth.refresh(body),
    }
    const type = req.body?.grant_type
    if (!Object.hasOwn(grants, type)) {
      throw oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
    }
    res.json(await grants[type](req.body))
  })

  // RFC 7009: Die Antwort ist immer 200, auch für ein unbekanntes Token.
  oauth.post('/revoke', perMinute(60), async (req, res) => {
    await auth.revokeToken(req.body?.token)
    res.status(200).end()
  })

  oauth.use((req, res) => res.status(404).json({ error: 'invalid_request', error_description: 'Not found.' }))
  oauth.use(oauthErrorHandler)
  app.use('/api/oauth', oauth)

  const login = express.Router()
  login.use(express.json({ limit: '8kb' }))

  login.post('/', perMinute(20), async (req, res) => {
    const request = await auth.startLogin(req.body)
    res.status(201).json({
      ticket: request.ticket,
      url: `${urls.appOrigin}/connect/approve?request=${request.approval}`,
      userCode: request.userCode,
      expiresIn: request.expiresIn,
    })
  })
  // POST mit Ticket im Körper: Adressen landen in Zugriffsprotokollen, Körper nicht.
  login.post('/check', perMinute(120), async (req, res) => {
    res.json(await auth.checkLogin(req.body?.ticket))
  })

  login.use((req, res) => res.status(404).json({ error: 'invalid_request', error_description: 'Not found.' }))
  login.use(oauthErrorHandler)
  app.use('/api/agent-login', login)
}

export function installConnectRoutes(app, platform) {
  const auth = new AgentAuth(platform)
  const handle = action => async (req, res) => {
    if (!req.session.user) {
      throw fail(401, 'Sign in to continue.')
    }
    res.json(await action(req, req.session.user))
  }

  app.get('/api/connect/authorization', handle(req => auth.describeAuthorization(req.query)))
  app.post('/api/connect/authorization', handle((req, user) => {
    return auth.decideAuthorization(user, req.body?.params, req.body?.approve)
  }))
  app.get('/api/connect/login-request', handle(req => auth.describeLogin(req.query.request)))
  app.post('/api/connect/login-request', handle((req, user) => {
    return auth.decideLogin(user, req.body?.request, req.body?.approve)
  }))
  app.get('/api/connect/agents', handle((req, user) => auth.listGrants(user)))
  app.post('/api/connect/agents/:id/revoke', handle((req, user) => auth.revokeGrant(user, req.params.id)))
}
