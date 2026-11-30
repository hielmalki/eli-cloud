import { createHash, randomUUID } from 'node:crypto'
import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import * as z from 'zod/v4'
import { requirements } from '../mcp/requirements.mjs'
import { maxNodeArchiveBytes } from '../mcp/releaseArchive.mjs'
import { toolCatalog, resourceCatalog, promptConfig } from '../mcp/catalog.mjs'
import { AgentAuth } from './agentAuth.mjs'
import { agentGuide } from './agentGuide.mjs'
import { DeployTokens } from './deployTokens.mjs'
import { publicUrls } from './publicUrls.mjs'
import { publishScript } from './publishScript.mjs'
import { releaseProgress } from './releaseProgress.mjs'
import { archiveSizeMessage } from './releaseReviews.mjs'
import { StaticDeploys } from './staticDeploys.mjs'
import { openapiSpec } from './openapi.mjs'
import { transaction } from './database.mjs'
import { fail, isExpectedError, resolveErrorResponse } from './errors.mjs'
import { logger, requestContext, traceStep } from './logger.mjs'
import { uuid } from './platform.mjs'

const log = logger.child('mcpServer')

// Lambda bricht nach 15 Sekunden ohne Antwort ab. Mit eigener Grenze bekommt der Agent
// stattdessen eine lesbare Fehlermeldung.
const requestBudgetMs = 12_000

// Läuft der Server in Lambda, kennt er den Abbruchzeitpunkt (backend/lambda.mjs setzt die Kopfzeile). Der
// Puffer endet dann zwei Sekunden davor, damit immer die eigene, lesbare Antwort kommt und nie die
// Fehlerseite von API Gateway. Grenzen: API Gateway bricht spätestens nach 30 Sekunden ab, und weniger
// als drei Sekunden lohnen keinen Versuch mehr. Ohne Kopfzeile (lokale Entwicklung) gilt der feste Wert.
const deadlineHeader = 'x-lambda-deadline'
const budgetMarginMs = 2_000
const budgetFloorMs = 3_000
const budgetCeilingMs = 25_000

export function requestBudgetFor(req, now = Date.now()) {
  const deadline = Number(req.get(deadlineHeader))
  if (!Number.isFinite(deadline) || deadline <= 0) {
    return requestBudgetMs
  }

  return Math.min(budgetCeilingMs, Math.max(budgetFloorMs, deadline - now - budgetMarginMs))
}
const uploadLinkSeconds = 600
const deployTokenSeconds = 600

// Das JSON-RPC-Schema des SDK lässt id:null nicht zu (nur eine echte id oder das Feld
// ganz weglassen). Wo keine ursprüngliche Anfrage-ID bekannt ist, bleibt das Feld weg.
function requestIdOf(body) {
  const id = Array.isArray(body) ? undefined : body?.id
  return (typeof id === 'string' || (typeof id === 'number' && Number.isInteger(id))) ? id : undefined
}

function jsonRpcError(code, message, id) {
  const body = { jsonrpc: '2.0', error: { code, message } }
  if (id !== undefined) {
    body.id = id
  }
  return body
}

const bearerOf = req => /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1] ?? null

// Hinter Cloudflare setzt backend/lambda.mjs x-forwarded-for auf die Edge-Adresse, sonst
// würden sich alle Nutzer einen Zähler teilen. Der Hash des Tokens trennt die Zähler je
// Zugang; die Adresse gilt nur, solange kein Token mitkommt.
function rateKey(req) {
  const token = bearerOf(req)
  if (token) {
    return `token:${createHash('sha256').update(token).digest('hex')}`
  }

  return `anonymous:${ipKeyGenerator(req.ip)}`
}

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 240,
  keyGenerator: rateKey,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json(jsonRpcError(-32000, 'Too many requests. Please wait a minute.', requestIdOf(req.body)))
  },
})

// Nur Kopfzeilen, die der Transport tatsächlich liest. Der Server ist zustandslos und vergibt
// keine Sitzungskennung; wer anfragt, ergibt sich allein aus dem Zugriffs-Token.
const transportHeaders = ['accept', 'content-type', 'mcp-protocol-version']
const skippedResponseHeaders = ['content-length', 'transfer-encoding', 'connection']

function toWebRequest(req, origin) {
  const headers = new Headers()
  for (const name of transportHeaders) {
    const value = req.get(name)
    if (value) {
      headers.set(name, value)
    }
  }

  // Der Body geht als parsedBody an den Transport, weil express.json ihn schon gelesen hat.
  return new Request(new URL(req.originalUrl, origin), { method: req.method, headers })
}

// Länge und Übertragungsart bestimmt Express. So entsteht nie eine gestückelte Antwort,
// die API Gateway nicht ausliefern kann.
async function sendWebResponse(res, response) {
  for (const [name, value] of response.headers) {
    if (!skippedResponseHeaders.includes(name.toLowerCase())) {
      res.set(name, value)
    }
  }

  const body = await response.text()
  res.status(response.status)
  if (!body) {
    res.end()
    return
  }

  res.send(body)
}

function timeoutResponse() {
  // Keine Anfrage-ID: Bei einer Stapelanfrage ist nicht bekannt, welche der
  // Nachrichten darin hängen geblieben ist.
  return new Response(JSON.stringify(jsonRpcError(-32001, 'The request took too long.', undefined)), {
    status: 504,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function withinBudget(work, budgetMs) {
  let timer
  const expired = new Promise(resolve => {
    timer = setTimeout(() => resolve(timeoutResponse()), budgetMs)
  })

  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}

// Ein Werkzeugfehler mit Statuscode ist für den Agenten bestimmt. Alles andere wird
// protokolliert und nur als allgemeine Meldung weitergegeben.
function toolFailure(tool, error) {
  if (error.status) {
    // Auch eine Ablehnung für den Agenten gehört ins Log, sonst fehlt im Verlauf des Release der Grund.
    log.warn('mcp tool rejected', { tool, status: error.status, message: error.message })
    return error.message
  }

  log.error('unexpected mcp tool failure', { tool, error })
  return 'Platform unavailable.'
}

function registerTool(server, name, description, run, inputSchema = z.object({}).strict()) {
  server.registerTool(name, { description, inputSchema }, async args => {
    try {
      const data = await run(args)
      return {
        content: [{ type: 'text', text: JSON.stringify(data) }],
        structuredContent: data,
      }
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: toolFailure(name, error) }],
      }
    }
  })
}

// Die Anleitungstexte stehen in mcp/prompts.json, damit System-Prompt, Server-Anweisung
// und MCP-Prompts-Capability aus derselben Quelle kommen. {{platzhalter}} werden beim
// Ausliefern gefüllt.
function render(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key) => key in vars ? vars[key] : match)
}

function promptVars(uploadsAvailable) {
  return { uploadNotice: promptConfig.uploadNotice[uploadsAvailable ? 'available' : 'unavailable'] }
}

// "publishing" ist wahr, sobald die Pipeline läuft: Nach der Freigabe baut und veröffentlicht der
// Worker automatisch. "appHosting" bleibt falsch, bis es ein Zugriffs-Gateway für Browser gibt.
function availability(platform) {
  return {
    ...requirements.availability,
    upload: Boolean(platform.releaseReviews),
    releaseReview: Boolean(platform.releaseReviews),
    publishing: Boolean(platform.releaseBuilds),
  }
}

// Der ganze Weg ist ein Befehl: Das Skript packt und lädt hoch, daraus wird die Vorschau. Der Agent muss
// weder Dateien lesen noch Adressen oder Prüfsummen weiterreichen.
function deployInstructions(appOrigin, token) {
  const script = '"${TMPDIR:-/tmp}/eli.mjs"'
  return {
    command: `curl -fsS "${appOrigin}/api/releases/eli.mjs" -o ${script} && node ${script} deploy "<app folder>" --token ${token}`,
    expiresInSeconds: deployTokenSeconds,
    instructions: 'Replace <app folder> with the absolute path of the app and run the command. '
      + 'If the app only needs the files its build writes to a folder, add --static <folder>. '
      + 'Report the output to the user.',
  }
}

const projectIdSchema = z.object({ projectId: z.string().uuid() }).strict()

// Name und Beschreibung jedes Werkzeugs stehen in mcp/tools.json; das zod-Eingabeschema
// bleibt im Code, weil das SDK dafür zwingend zod verlangt (kein reines JSON-Schema).
// Ein Katalogeintrag ohne passende Funktion hier ist ein Startfehler, keine stille Lücke.
// Jedes Werkzeug mit projectId prüft selbst, dass das Projekt dem angemeldeten Nutzer gehört.
function registerTools(server, agent, deployTokens, platform, uploadsAvailable, appOrigin) {
  const pageUrl = projectId => `${appOrigin}/projects/${projectId}`
  const summary = project => ({
    projectId: project.id,
    name: project.name,
    state: project.setup_state,
    pageUrl: pageUrl(project.id),
  })
  const ownedProjects = async () => {
    const { projects } = await platform.overview(agent.identity)
    return projects.filter(project => project.can_setup)
  }

  const handlers = {
    account_get_status: {
      run: async () => ({
        signedIn: true,
        email: agent.email,
        name: agent.displayName ?? null,
        client: agent.clientName,
      }),
    },
    project_list: {
      run: async () => ({ projects: (await ownedProjects()).map(summary) }),
    },
    project_create: {
      schema: z.object({ name: z.string().trim().min(1).max(100) }).strict(),
      run: async ({ name }) => {
        const requestId = requestContext.getStore()?.requestId ?? randomUUID()
        const project = await platform.createProject(agent.identity, { name }, requestId)
        return { projectId: project.id, name: project.name, pageUrl: pageUrl(project.id) }
      },
    },
    project_get_status: {
      schema: projectIdSchema,
      run: async ({ projectId }) => {
        const project = (await ownedProjects()).find(item => item.id === projectId)
        if (!project) {
          throw fail(403, 'Access denied.')
        }
        return summary(project)
      },
    },
    project_get_requirements: {
      run: async () => ({ ...requirements, availability: availability(platform) }),
    },
    deploy: {
      schema: projectIdSchema,
      run: async ({ projectId }) => {
        const token = await deployTokens.issue(agent, projectId, deployTokenSeconds)
        return deployInstructions(appOrigin, token)
      },
    },
    release_get_status: {
      schema: projectIdSchema,
      run: async ({ projectId }) => {
        if (!(await ownedProjects()).some(item => item.id === projectId)) {
          throw fail(403, 'Access denied.')
        }
        return releaseProgress(platform, projectId)
      },
    },
  }

  for (const tool of toolCatalog) {
    if (tool.availability === 'uploads' && !uploadsAvailable) {
      continue
    }

    const handler = handlers[tool.name]
    if (!handler) {
      throw new Error(`No handler registered for MCP tool "${tool.name}".`)
    }

    registerTool(server, tool.name, tool.description, handler.run, handler.schema)
  }
}

function serialize(mimeType, value) {
  return mimeType === 'application/json' ? JSON.stringify(value) : value
}

// Name, URI und mimeType jeder Ressource stehen in mcp/resources.json; die Leseglogik bleibt
// im Code hinter der provider-Funktion, die der Katalogeintrag benennt.
function registerResources(server, platform, urls) {
  const providers = {
    openapi: () => openapiSpec,
    agentGuide: () => agentGuide(urls),
    appRequirements: () => ({ ...requirements, availability: availability(platform) }),
    publishScript: () => publishScript(urls.appOrigin),
  }

  for (const resource of resourceCatalog) {
    // Das Skript hängt bewusst nur an releaseReviews, nicht am tatsächlichen
    // Upload-Bucket: Der Agent darf es auch lokal ohne Bucket lesen.
    if (resource.availability === 'uploads' && !platform.releaseReviews) {
      continue
    }

    const provider = providers[resource.provider]
    server.registerResource(resource.name, resource.uri, { mimeType: resource.mimeType }, async href => {
      return { contents: [{ uri: href.href, mimeType: resource.mimeType, text: serialize(resource.mimeType, provider()) }] }
    })
  }
}

// Jeder Katalog-Prompt aus mcp/prompts.json wird als MCP-Prompt angeboten. submit_release braucht
// dieselbe Verfügbarkeit wie die Upload-Werkzeuge, da sein Text genau diese Werkzeuge aufruft.
function registerPrompts(server, uploadsAvailable) {
  for (const prompt of promptConfig.prompts) {
    if (prompt.availability === 'uploads' && !uploadsAvailable) {
      continue
    }

    const vars = promptVars(uploadsAvailable)
    server.registerPrompt(prompt.name, {
      title: prompt.title,
      description: render(prompt.description, vars),
    }, () => ({
      messages: prompt.messages.map(message => ({
        role: message.role,
        content: { type: 'text', text: render(message.text, vars) },
      })),
    }))
  }
}

// Der Agent lädt das ZIP direkt zu S3. Dadurch umgeht der Upload die Größengrenzen von
// API Gateway (10 MB) und Lambda (6 MB) und läuft nicht über die Lambda.
export class ReleaseUploads {
  constructor(platform, config) {
    this.platform = platform
    this.bucket = config.releaseSourceBucket
    this.s3 = new S3Client({ region: config.region })
  }

  // Der Schlüssel entsteht aus dem authentifizierten Projekt, nie aus Agentenangaben.
  key(session, uploadId) {
    return `projects/${session.projectId}/uploads/${uploadId}.zip`
  }

  async begin(session) {
    const uploadId = randomUUID()
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: this.key(session, uploadId),
      ContentType: 'application/zip',
    })
    const uploadUrl = await traceStep(
      log,
      's3.presignPut',
      { projectId: session.projectId, uploadId },
      () => getSignedUrl(this.s3, command, { expiresIn: uploadLinkSeconds }),
    )

    return {
      uploadId,
      uploadUrl,
      expiresInSeconds: uploadLinkSeconds,
      maxBytes: maxNodeArchiveBytes,
      method: 'PUT',
      contentType: 'application/zip',
    }
  }

  async submit(session, uploadId) {
    const key = this.key(session, uuid(uploadId))
    const target = { Bucket: this.bucket, Key: key }

    // Ein einziger Aufruf statt Head und Get: Die Größe steht schon in der Antwort und wird geprüft,
    // bevor der Datenstrom gelesen wird. Das spart eine S3-Runde in einem Aufruf mit knapper Zeit.
    const object = await traceStep(log, 's3.GetObject', { projectId: session.projectId, key }, () => {
      return this.s3.send(new GetObjectCommand(target)).catch(error => {
        if (['NoSuchKey', 'NotFound'].includes(error.name)) {
          throw fail(404, 'No upload found. Run the publish command again.')
        }

        throw error
      })
    })
    if (!object.ContentLength || object.ContentLength > maxNodeArchiveBytes) {
      log.warn('uploaded archive has the wrong size', { projectId: session.projectId, bytes: object.ContentLength })
      await this.discard(target)
      throw fail(400, archiveSizeMessage)
    }

    const archive = Buffer.from(await object.Body.transformToByteArray())

    try {
      // Die Prüfung (erlaubte Pfade, Limits) läuft hier serverseitig,
      // unabhängig davon, was das Skript auf dem Rechner des Nutzers getan hat.
      // releaseReviews prüft den Nachweis des Skripts noch einmal selbst.
      return await this.platform.releaseReviews.submit(session.credential, archive)
    } finally {
      await this.discard(target)
    }
  }

  async discard(target) {
    // Kurz befristet: Das Aufräumen darf die Antwort nicht aufhalten. Misslingt es, bleibt nur ein
    // verwaistes Objekt unter uploads/ zurück.
    await this.s3.send(new DeleteObjectCommand(target), { abortSignal: AbortSignal.timeout(3_000) }).catch(error => {
      log.warn('could not delete staged upload', { error })
    })
  }
}

function methodNotAllowed(req, res) {
  res.set('Allow', 'POST')
  res.status(405).json(jsonRpcError(-32000, 'Method not allowed. Send JSON-RPC requests with POST.', requestIdOf(req.body)))
}

// Die Schnittstelle des Publish-Skripts. Jeder Aufruf weist sich mit dem kurzlebigen Token aus
// dem deploy-Werkzeug aus, das Projekt ergibt sich allein daraus.
function deployRouter(platform, deployTokens, uploads, staticDeploys, appOrigin) {
  const router = express.Router()
  const tokenOf = req => /^Bearer (dt_[a-f0-9]{64})$/.exec(req.get('Authorization') ?? '')?.[1] ?? null

  const session = async req => {
    const credential = tokenOf(req)
    const { project } = await transaction(platform.pool, db => deployTokens.authenticate(db, credential))
    return { credential, projectId: project.id }
  }

  const reply = handler => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await handler(req, await session(req)))
  }

  router.use(express.json({ limit: '512kb' }))
  router.use(rateLimit({
    windowMs: 60_000,
    limit: 240,
    keyGenerator: req => tokenOf(req)
      ? `deploy:${createHash('sha256').update(tokenOf(req)).digest('hex')}`
      : `anonymous:${ipKeyGenerator(req.ip)}`,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a minute.' },
  }))

  router.post('/upload', reply((req, current) => uploads.begin(current)))
  router.post('/submit', reply((req, current) => uploads.submit(current, req.body?.uploadId)))
  router.post('/static/prepare', reply((req, current) => staticDeploys.prepare(current.credential, req.body?.files)))
  router.post('/static/finish', reply(async (req, current) => {
    const result = await staticDeploys.finish(current.credential, req.body?.files)
    return { ...result, projectUrl: `${appOrigin}/projects/${result.projectId}` }
  }))
  router.get('/status', reply(async (req, current) => ({
    ...await releaseProgress(platform, current.projectId),
    projectUrl: `${appOrigin}/projects/${current.projectId}`,
  })))

  router.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error)
    }
    const [status, message] = error.type === 'entity.too.large'
      ? [413, 'The request body is too large.']
      : resolveErrorResponse(error)
    if (status >= 500 && !isExpectedError(error)) {
      log.error('unexpected deploy request failure', { path: req.path, error })
    } else {
      log.warn('deploy request rejected', { path: req.path, status, message })
    }
    res.status(status).json({ error: message })
  })

  return router
}

export function installRemoteMcp(app, platform, config) {
  const agents = new AgentAuth(platform)
  const deployTokens = new DeployTokens(platform)
  const uploads = config.releaseSourceBucket ? new ReleaseUploads(platform, config) : null
  const urls = publicUrls(config)
  const router = express.Router()

  async function handlePost(req, res) {
    // Ohne gültiges Token antwortet der Server mit 401. Daran erkennt der Client, dass er
    // die Anmeldung im Browser starten muss.
    const agent = await agents.authenticate(bearerOf(req))
    const uploadsAvailable = Boolean(platform.releaseReviews && uploads)
    const server = new McpServer(
      { name: 'eli-cloud', version: '0.3.0' },
      { instructions: render(promptConfig.serverInstructions, promptVars(uploadsAvailable)) },
    )

    registerTools(server, agent, deployTokens, platform, uploadsAvailable, config.appOrigin)
    registerResources(server, platform, urls)
    registerPrompts(server, uploadsAvailable)

    // Lambda teilt keinen Speicher zwischen Aufrufen, deshalb gibt es keine Sitzung im
    // Sinn des Transports. API Gateway puffert die Antwort vollständig und kann keinen
    // Stream ausliefern.
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })

    try {
      await server.connect(transport)
      const response = await withinBudget(
        transport.handleRequest(toWebRequest(req, config.appOrigin), { parsedBody: req.body }),
        requestBudgetFor(req),
      )
      await sendWebResponse(res, response)
    } finally {
      // Schließt Server und Transport, damit nichts in den nächsten warmen Aufruf überlebt.
      await server.close().catch(() => {})
    }
  }

  // Das Publish-Skript ist öffentlich lesbar: Es enthält nur Code und die Adresse der
  // Plattform, keinen Schlüssel. Ohne Upload-Bucket gibt es nichts, was es hochladen könnte.
  // platform.releaseReviews entsteht erst nach diesem Aufruf (mcpRoutes.mjs) und wird deshalb
  // erst bei der Anfrage gelesen.
  if (uploads) {
    const staticDeploys = new StaticDeploys(platform, config)
    app.use('/api/deploys', deployRouter(platform, deployTokens, uploads, staticDeploys, config.appOrigin))
  }

  if (uploads) {
    // eli.mjs ist der Name in der Anleitung, publish.mjs bleibt für ältere Befehle erreichbar.
    app.get(['/api/releases/eli.mjs', '/api/releases/publish.mjs'], (req, res) => {
      res.type('text/javascript').send(publishScript(config.appOrigin))
    })
  }

  // express.json() muss vor der Ratenbegrenzung stehen, nicht danach: In Lambda legt
  // serverless-express den Rohkörper synchron als Buffer auf req.body und markiert die
  // Anfrage sofort nach app.handle() als abgeschlossen (request.readable = false). Die
  // Ratenbegrenzung ist async (mehrere await) und lässt app.handle() schon zurückkehren,
  // während sie noch läuft; kommt express.json() erst danach, sieht body-parser die
  // Anfrage bereits als "fertig" an und liest den Körper nie – übrig bleibt der rohe
  // Buffer statt eines geparsten Objekts. Lokal (Node ohne serverless-express) fällt das
  // nie auf, weil dort nichts die Anfrage vorzeitig als abgeschlossen markiert.
  // 256 kB statt der 8 kB der Browser-Formulare: Werkzeug-Argumente bleiben damit klein.
  router.use(express.json({ limit: '256kb' }))
  router.use(limiter)
  router.post('/', handlePost)

  // GET würde im Transport einen Ereignis-Strom ohne Ende öffnen, auch ohne Sitzungen.
  // API Gateway kann keine Streams ausliefern, die Anfrage hinge bis zum Lambda-Timeout.
  // Deshalb erreicht nur POST den Transport. Eine Sitzung zum Beenden (DELETE) gibt es nicht.
  router.use((req, res) => methodNotAllowed(req, res))

  router.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error)
    }

    const path = req.originalUrl.split('?')[0]
    let status
    let message
    if (error.type === 'entity.parse.failed') {
      status = 400
      message = 'The request body is not valid JSON.'
    } else if (error.type === 'entity.too.large') {
      status = 413
      message = 'The request body is too large.'
    } else {
      ;[status, message] = resolveErrorResponse(error)
    }

    if (status === 401) {
      log.debug('mcp request not authenticated', { method: req.method, path })
    } else if (status < 500 || isExpectedError(error)) {
      log.warn('mcp request rejected', { method: req.method, path, status, message })
    } else {
      log.error('unexpected mcp request failure', { method: req.method, path, error })
    }

    if (status === 401) {
      const invalid = bearerOf(req) ? ', error="invalid_token"' : ''
      res.set('WWW-Authenticate', `Bearer realm="eli-cloud", resource_metadata="${urls.resourceMetadataUrl}"${invalid}`)
    }

    res.status(status).json(jsonRpcError(-32000, message, requestIdOf(req.body)))
  })

  app.use('/api/mcp', router)
}
