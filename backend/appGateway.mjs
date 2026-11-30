import express from 'express'
import { InvokeCommand } from '@aws-sdk/client-lambda'
import { logger } from './logger.mjs'
import { contentTypeFor, findStaticFile } from './staticContent.mjs'

const log = logger.child('appGateway')

const ticketLifetimeMs = 30_000
const sessionLifetimeMs = 60 * 60_000

// Der Eingang zu veröffentlichten Apps. Er prüft bei jeder Anfrage die Plattform-Sitzung und die
// Freigabe und ruft erst dann die private App-Funktion auf. Lokal und in Produktion läuft derselbe
// Code. Die Unterschiede (Adresse, Speicher für Tickets, Sitzungen) liefert der jeweilige Adapter:
//   - originFor(projectId):    Adresse der App, zum Beispiel https://<id>.eli-cloud.app
//   - projectForRequest(req):  Projekt, für das die Anfrage bestimmt ist, oder null
//   - functionArnFor(id, art): private Funktion der App
//   - staticFiles:             read(id, sha256) für Apps ohne Funktion
//   - state:                   Tickets und Browser-Sitzungen (appGatewayState.mjs)
//   - platformSessions:        reference(id) und read(reference) für die Plattform-Sitzung
export function createAppGateway({
  platform,
  config,
  lambda,
  state,
  platformSessions,
  originFor,
  projectForRequest,
  functionArnFor,
  staticFiles,
  cookieName,
  secureCookie,
  appTimeoutMs,
}) {
  const app = express()
  app.disable('x-powered-by')

  const shareUrlFor = (projectId) => new URL(`/shared/${projectId}`, config.appOrigin).href
  const cookiePattern = new RegExp(`(?:^|;\\s*)${cookieName}=([A-Za-z0-9_-]{43})(?:;|$)`)

  async function checkAccess(sessionRef, projectId, deploymentId) {
    const session = await platformSessions.read(sessionRef)

    if (!session?.user || !(session.expiresAt > Date.now())) {
      throw Object.assign(new Error('Sign in to open this app.'), { status: 401 })
    }

    return platform.appVersion(session.user, projectId, deploymentId)
  }

  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      // Nur die Plattform darf eine App in einen Rahmen setzen, für die Vorschau.
      'Content-Security-Policy': `frame-ancestors ${config.appOrigin}; worker-src 'none'; base-uri 'self'`,
    })

    const projectId = projectForRequest(req)
    if (!projectId) {
      return res.sendStatus(421)
    }

    if (req.get('Sec-Fetch-Dest') === 'serviceworker' || req.get('Service-Worker') === 'script') {
      return res.sendStatus(403)
    }

    req.projectId = projectId
    next()
  })

  // Ohne gültige Sitzung geht es zur Plattform. In der Vorschau steckt die App in einem Rahmen auf der
  // Plattform selbst, dort steht stattdessen ein kurzer Hinweis.
  function requireNewLaunch(req, res) {
    if (req.get('Sec-Fetch-Dest') === 'iframe') {
      return res.status(401).type('text').send('This preview has expired. Reload it in eli Cloud.')
    }
    return res.redirect(303, shareUrlFor(req.projectId))
  }

  app.post('/_ssc/launch', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (req.get('Origin') !== config.appOrigin) {
      return res.sendStatus(403)
    }

    const ticket = await state.takeTicket(String(req.body?.ticket ?? ''))
    if (!ticket || ticket.projectId !== req.projectId) {
      return res.redirect(303, shareUrlFor(req.projectId))
    }

    const { sessionRef, deploymentId } = ticket
    await checkAccess(sessionRef, req.projectId, deploymentId)
    const token = await state.addSession(
      { sessionRef, projectId: req.projectId, deploymentId },
      sessionLifetimeMs,
    )

    // Die Vorschau läuft im Rahmen auf der Plattform, also als fremde Website. Dorthin schickt der
    // Browser nur ein Cookie mit SameSite=None und Secure. "Partitioned" bindet es an diese Einbettung.
    // Secure erlauben Browser auch lokal, weil *.localhost als sicherer Kontext gilt.
    const cookieScope = deploymentId
      ? { secure: true, sameSite: 'none', partitioned: true }
      : { secure: secureCookie, sameSite: 'lax' }

    res.cookie(cookieName, token, {
      httpOnly: true,
      maxAge: sessionLifetimeMs,
      path: '/',
      ...cookieScope,
    })
    res.redirect(303, '/')
  })

  app.use(async (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      return res.set('Allow', 'GET, HEAD').sendStatus(405)
    }

    const token = cookiePattern.exec(req.get('Cookie') ?? '')?.[1]
    const session = token && await state.getSession(token)

    // Eine Sitzung gilt nur für das Projekt, für das sie ausgestellt wurde.
    if (!session || session.projectId !== req.projectId) {
      return requireNewLaunch(req, res)
    }

    const version = await checkAccess(session.sessionRef, req.projectId, session.deploymentId)
    const [path, ...query] = req.url.split('?')
    if (!path.startsWith('/') || path.startsWith('//')) {
      return res.sendStatus(400)
    }

    // Statische Apps haben keine Funktion. Die Datei kommt direkt aus dem Speicher.
    if (version.runtime === 'static') {
      const file = findStaticFile(version.files, path)
      if (!file) {
        return res.status(404).type('text').send('Not found')
      }
      res.set('Content-Type', contentTypeFor(file.path))
      return res.status(200).send(await staticFiles.read(req.projectId, file.sha256))
    }

    const host = new URL(originFor(req.projectId)).host

    // Weitergegeben werden nur App-Daten. Plattform-Sitzung und Gateway-Cookie bleiben hier.
    const result = await lambda.send(new InvokeCommand({
      FunctionName: functionArnFor(req.projectId, version.runtime),
      Qualifier: version.version,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(JSON.stringify({
        version: '2.0',
        routeKey: '$default',
        rawPath: path,
        rawQueryString: query.join('?'),
        headers: { host, accept: req.get('Accept') ?? '*/*' },
        requestContext: {
          domainName: host,
          http: {
            method: req.method,
            path,
            protocol: 'HTTP/1.1',
            sourceIp: req.ip || '127.0.0.1',
          },
        },
        isBase64Encoded: false,
      })),
    }), { abortSignal: AbortSignal.timeout(appTimeoutMs) })

    if (result.FunctionError) {
      return res.sendStatus(502)
    }

    const response = JSON.parse(Buffer.from(result.Payload ?? []).toString())
    const status = response.statusCode
    if (!Number.isInteger(status) || status < 200 || status > 599) {
      return res.sendStatus(502)
    }

    // Aus der Antwort der App wird nur der Inhaltstyp übernommen, kein set-cookie und kein Redirect.
    const contentType = Object.entries(response.headers ?? {})
      .find(([name]) => name.toLowerCase() === 'content-type')?.[1]
    if (typeof contentType === 'string') {
      res.set('Content-Type', contentType)
    }

    res.status(status).send(Buffer.from(response.body ?? '', response.isBase64Encoded ? 'base64' : 'utf8'))
  })

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error)
    }

    if (error.status === 401) {
      return requireNewLaunch(req, res)
    }

    if (error.status === 403) {
      return res.status(403).type('text').send('You no longer have access to this app.')
    }

    if (error.status === 429) {
      log.debug('expected app gateway request failure', { method: req.method, path: req.path, status: 429 })
    } else {
      log.error('unexpected app gateway request failure', { method: req.method, path: req.path, error })
    }

    res.sendStatus(error.status === 429 ? 429 : 502)
  })

  return {
    app,

    // Gibt ein Einmal-Ticket und die Adresse zurück, an die der Browser es per POST schickt.
    // Mit deploymentId öffnet das Ticket die Vorschau genau dieser Version.
    async launch(sessionId, projectId, deploymentId) {
      const origin = originFor(projectId)
      if (!origin) {
        throw Object.assign(new Error('App gateway unavailable.'), { status: 404 })
      }

      const sessionRef = platformSessions.reference(sessionId)
      await checkAccess(sessionRef, projectId, deploymentId)
      const ticket = await state.addTicket({ sessionRef, projectId, deploymentId }, ticketLifetimeMs)

      return { ticket, url: new URL('/_ssc/launch', origin).href }
    },

    originFor,
  }
}
