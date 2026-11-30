import serverlessExpress from '@codegenie/serverless-express'
import { createApp } from './app.mjs'
import { CognitoAuth } from './cognito.mjs'
import { loadConfig } from './config.mjs'
import { createDatabase } from './database.mjs'
import { Platform } from './platform.mjs'
import { PostgresSessionStore } from './postgresSessionStore.mjs'
import { createProductionAppGateway } from './productionAppGateway.mjs'
import { configureLogger, logger } from './logger.mjs'

const log = logger.child('lambda')

// Der Zeitpunkt, an dem Lambda diesen Aufruf abbricht. Der MCP-Server richtet seinen eigenen Zeitpuffer
// danach aus (backend/mcpServer.mjs). Wie x-request-id kommt der Wert nie vom Client: Eine mitgeschickte
// Kopfzeile dieses Namens wird unten entfernt.
export const lambdaDeadlineHeader = 'x-lambda-deadline'

let initialization

async function initialize() {
  const config = loadConfig({ ...process.env, NODE_ENV: 'production', TRUST_PROXY: '1' })
  configureLogger({ level: config.logLevel, directory: config.logDirectory, retentionDays: config.logRetentionDays })
  const database = createDatabase(process.env.DATABASE_URL, { ...config, maxConnections: 2 })
  database.on('error', (error) => log.error('idle database connection failed', { error }))

  try {
    const platform = new Platform(database, config.issuer)
    const store = new PostgresSessionStore(database)
    await platform.check()
    await store.check()
    // Mit SSC_APP_DOMAIN bekommt jede veröffentlichte App eine Adresse. Ohne bleibt der Browserzugang aus.
    const appGateway = config.appDomain ? createProductionAppGateway(platform, database, config) : undefined
    platform.appGatewayDomain = config.appDomain
    const app = createApp({ config, auth: new CognitoAuth(config), store, platform, appGateway })
    return serverlessExpress({ app })
  } catch (error) {
    await database.end()
    throw error
  }
}

export async function handler(event, context) {
  const sourceIp = event?.requestContext?.http?.sourceIp
  if (event?.version !== '2.0' || !sourceIp) {
    return { statusCode: 400, body: 'Expected an API Gateway HTTP API request.' }
  }

  // Express needs the verified proxy metadata for secure cookies and rate limiting.
  // x-request-id is set from API Gateway's own request id, never from the client,
  // so a response header and a log line always name a real, specific request.
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).filter(
    ([name]) => !['x-forwarded-proto', 'x-forwarded-for', 'x-request-id', lambdaDeadlineHeader].includes(name.toLowerCase()),
  ))
  headers['x-forwarded-proto'] = 'https'
  headers['x-forwarded-for'] = sourceIp
  headers['x-request-id'] = event.requestContext.requestId
  if (typeof context?.getRemainingTimeInMillis === 'function') {
    headers[lambdaDeadlineHeader] = String(Date.now() + context.getRemainingTimeInMillis())
  }

  // Joins this invocation's CloudWatch REPORT line (keyed by context.awsRequestId)
  // to the request id used throughout the application logs and audit_events.
  log.debug('invocation', { requestId: event.requestContext.requestId, lambdaRequestId: context.awsRequestId })

  let handleRequest
  try {
    initialization ??= initialize()
    handleRequest = await initialization
  } catch (error) {
    // Only a startup failure (bad config, unreachable database, missing migrations)
    // resets the cache, so the next invocation retries instead of reusing a bad start.
    initialization = undefined
    log.fatal('backend initialization failed', { requestId: event.requestContext.requestId, error })
    return { statusCode: 503, body: 'Backend temporarily unavailable.' }
  }

  try {
    return await handleRequest({ ...event, headers }, context)
  } catch (error) {
    // A failure while handling one request does not invalidate the (working) cached
    // initialization above, so it does not reset it.
    log.error('request handling failed', { requestId: event.requestContext.requestId, error })
    return { statusCode: 503, body: 'Backend temporarily unavailable.' }
  }
}
