import { LEVEL_NAMES } from './logger.mjs'

// Der Release-Worker braucht Anmeldung und Sitzungen nicht. Mit { auth: false } entfallen die
// Cognito- und Sitzungsvariablen sowie die Prüfung von APP_ORIGIN, damit er nicht mit Werten
// ausgestattet werden muss, die er nie benutzt.
export function loadConfig(env = process.env, { auth = true } = {}) {
  const production = env.NODE_ENV === 'production'
  const region = env.SSC_AWS_REGION || env.AWS_REGION || 'eu-central-1'
  const poolId = env.COGNITO_USER_POOL_ID || ''
  const clientId = env.COGNITO_APP_CLIENT_ID || ''
  const clientSecret = env.COGNITO_CLIENT_SECRET || ''
  const sessionSecret = env.SESSION_SECRET || ''
  const appOrigin = new URL(env.APP_ORIGIN || 'http://127.0.0.1:5173').origin
  // Eigene Adresse des MCP-Servers, in Produktion https://mcp.eli-cloud.com/mcp. Ohne Angabe
  // gilt /api/mcp auf der Plattform.
  const mcpUrl = env.SSC_MCP_URL ? new URL(env.SSC_MCP_URL).href : undefined
  if (production && mcpUrl && !mcpUrl.startsWith('https://')) {
    throw new Error('SSC_MCP_URL must use HTTPS in production.')
  }
  const releaseImageRepository = env.SSC_RELEASE_IMAGE_REPOSITORY || null
  const releaseLambdaArn = env.SSC_RELEASE_LAMBDA_ARN || null
  if (releaseImageRepository) {
    const [registry, ...path] = releaseImageRepository.split('/')
    if (!/^\d{12}$/.test(registry.split('.')[0])
        || registry !== `${registry.split('.')[0]}.dkr.ecr.${region}.amazonaws.com`
        || !/^[a-z0-9]+(?:[._/-][a-z0-9]+)*$/.test(path.join('/'))) {
      throw new Error('SSC_RELEASE_IMAGE_REPOSITORY must be a private ECR repository URI in the configured AWS region.')
    }
  }
  if (releaseLambdaArn) {
    const account = releaseImageRepository?.split('.')[0]
    const arnPrefix = `arn:aws:lambda:${region}:${account}:function:`
    if (!account || !releaseLambdaArn.startsWith(arnPrefix)
        || !/^[a-zA-Z0-9_-]{1,64}$/.test(releaseLambdaArn.slice(arnPrefix.length))) {
      throw new Error('SSC_RELEASE_LAMBDA_ARN must identify an unqualified function in the ECR account and region.')
    }
  }
  const releaseQueueUrl = env.SSC_RELEASE_QUEUE_URL || null
  const appBoundaryArn = env.SSC_APP_BOUNDARY_ARN || null
  const buildBoundaryArn = env.SSC_BUILD_BOUNDARY_ARN || null
  const boundaryPattern = /^arn:aws:iam::(\d{12}):policy\/[\w+=,.@/-]+$/
  const appBoundaryAccount = appBoundaryArn?.match(boundaryPattern)?.[1]
  const buildBoundaryAccount = buildBoundaryArn?.match(boundaryPattern)?.[1]
  if (Boolean(appBoundaryArn) !== Boolean(buildBoundaryArn)) {
    throw new Error('Set both SSC_APP_BOUNDARY_ARN and SSC_BUILD_BOUNDARY_ARN, or neither.')
  }
  if (appBoundaryArn && (!appBoundaryAccount || appBoundaryAccount !== buildBoundaryAccount)) {
    throw new Error('SSC_APP_BOUNDARY_ARN and SSC_BUILD_BOUNDARY_ARN must be IAM policy ARNs in the same account.')
  }
  if (releaseQueueUrl && !/^https:\/\/sqs\.[a-z0-9-]+\.(amazonaws\.com|api\.aws)\/\d{12}\/[\w-]+\.fifo$/.test(releaseQueueUrl)) {
    throw new Error('SSC_RELEASE_QUEUE_URL must be the URL of an SQS FIFO queue.')
  }
  const appReservedConcurrency = env.SSC_APP_RESERVED_CONCURRENCY ? Number(env.SSC_APP_RESERVED_CONCURRENCY) : null
  if (appReservedConcurrency !== null && (!Number.isInteger(appReservedConcurrency) || appReservedConcurrency < 1)) {
    throw new Error('SSC_APP_RESERVED_CONCURRENCY must be a positive whole number.')
  }
  const appLogRetentionDays = Number(env.SSC_APP_LOG_RETENTION_DAYS || 30)
  if (!Number.isInteger(appLogRetentionDays) || appLogRetentionDays < 1) {
    throw new Error('SSC_APP_LOG_RETENTION_DAYS must be a positive whole number of days.')
  }
  const workerLeaseSeconds = Number(env.SSC_WORKER_LEASE_SECONDS || 240)
  if (!Number.isInteger(workerLeaseSeconds) || workerLeaseSeconds < 30 || workerLeaseSeconds > 900) {
    throw new Error('SSC_WORKER_LEASE_SECONDS must be between 30 and 900.')
  }
  if (auth && (!poolId.startsWith(`${region}_`) || !clientId || !clientSecret || sessionSecret.length < 32)) {
    throw new Error('Set COGNITO_USER_POOL_ID, COGNITO_APP_CLIENT_ID, COGNITO_CLIENT_SECRET and SESSION_SECRET (at least 32 characters) in .env.local.')
  }
  // Die Herkunft gehört zur Browser-Seite (CSRF-Prüfung, Sitzungen, Skript-Adresse). Der Release-Worker
  // läuft mit { auth: false } und bedient keinen Browser; für ihn gibt es nichts zu prüfen, und
  // terraform/worker.tf.json setzt die Variable deshalb bewusst nicht.
  if (auth && production && !appOrigin.startsWith('https://')) throw new Error('Production requires an HTTPS APP_ORIGIN.')
  // Unter dieser Domain läuft jede veröffentlichte App als <projekt-id>.<domain>. Sie muss eine andere
  // Website sein als die Plattform, sonst könnte App-Code Cookies der Plattform setzen oder deren
  // Anmeldung stören. Darum darf sie weder gleich noch Ober- oder Unterdomain von APP_ORIGIN sein.
  const appDomain = env.SSC_APP_DOMAIN ? env.SSC_APP_DOMAIN.toLowerCase() : null
  if (appDomain) {
    const platformHost = new URL(appOrigin).hostname
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(appDomain)) {
      throw new Error('SSC_APP_DOMAIN must be a plain domain name such as eli-cloud.app.')
    }
    if (appDomain === platformHost || appDomain.endsWith(`.${platformHost}`) || platformHost.endsWith(`.${appDomain}`)) {
      throw new Error('SSC_APP_DOMAIN must be a different website than APP_ORIGIN, not the same domain or a subdomain of it.')
    }
    if (!appBoundaryAccount) {
      throw new Error('SSC_APP_DOMAIN needs SSC_APP_BOUNDARY_ARN, which names the account of the app functions.')
    }
  }
  const logLevel = env.LOG_LEVEL || (production ? 'info' : 'debug')
  if (!LEVEL_NAMES.includes(logLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${LEVEL_NAMES.join(', ')}.`)
  }
  const waitlistRecipient = env.SSC_WAITLIST_RECIPIENT || null
  const waitlistSender = env.SSC_WAITLIST_SENDER || null
  const contactSender = env.SSC_CONTACT_SENDER || waitlistSender
  const contactRecipient = env.SSC_CONTACT_RECIPIENT || waitlistRecipient
  if (contactSender && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactSender)) {
    throw new Error('SSC_CONTACT_SENDER must be an email address.')
  }
  if (Boolean(waitlistRecipient) !== Boolean(waitlistSender)) {
    throw new Error('Set both SSC_WAITLIST_RECIPIENT and SSC_WAITLIST_SENDER, or neither.')
  }
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  for (const address of [waitlistRecipient, waitlistSender, contactRecipient]) {
    if (address && !emailPattern.test(address)) {
      throw new Error('SSC_WAITLIST_RECIPIENT and SSC_WAITLIST_SENDER must be email addresses.')
    }
  }
  // Secret Key des Cloudflare-Turnstile-Widgets für Kontakt- und Wartelistenformular.
  // Ohne ihn gibt es keine Prüfung (lokale Entwicklung).
  const turnstileSecret = env.TURNSTILE_SECRET_KEY || null
  const logRetentionDays = Number(env.SSC_LOG_RETENTION_DAYS || 14)
  if (!Number.isInteger(logRetentionDays) || logRetentionDays < 1) {
    throw new Error('SSC_LOG_RETENTION_DAYS must be a positive whole number of days.')
  }
  return {
    production, region, poolId, clientId, clientSecret, sessionSecret, appOrigin, mcpUrl,
    port: Number(env.AUTH_PORT || 3001),
    databasePath: env.SESSION_DATABASE_PATH || './.data/sessions.sqlite',
    trustProxy: env.TRUST_PROXY === '1',
    logLevel,
    logDirectory: env.SSC_LOG_DIR || './.data/logs',
    logRetentionDays,
    codeBuildProjectId: env.SSC_CODEBUILD_PROJECT_ID || null,
    codeBuildProject: env.SSC_CODEBUILD_PROJECT || null,
    releaseSourceBucket: env.SSC_RELEASE_SOURCE_BUCKET || null,
    releaseQueueUrl,
    // Lambda Web Adapter für ZIP-Apps. Version laut README des Projekts aws/aws-lambda-web-adapter.
    lambdaAdapterLayerArn: env.SSC_LAMBDA_ADAPTER_LAYER_ARN
      || `arn:aws:lambda:${env.SSC_AWS_REGION || env.AWS_REGION || 'eu-central-1'}:753240598075:layer:LambdaAdapterLayerArm64:30`,
    appBoundaryArn,
    buildBoundaryArn,
    awsAccountId: appBoundaryAccount || null,
    appDomain,
    appReservedConcurrency,
    appLogRetentionDays,
    workerLeaseSeconds,
    releaseImageRepository,
    releaseLambdaArn,
    waitlistRecipient,
    waitlistSender,
    contactSender,
    contactRecipient,
    turnstileSecret,
    // Die Pipeline ist nur an, wenn alles vorhanden ist, was ein Release von der Freigabe bis zur
    // laufenden App braucht. Die Queue fehlt lokal absichtlich: Dort fragt der Prozess die Tabelle ab.
    releasePipeline: Boolean(env.SSC_RELEASE_SOURCE_BUCKET && env.SSC_CODEBUILD_PROJECT && appBoundaryArn),
    issuer: `https://cognito-idp.${region}.amazonaws.com/${poolId}`,
  }
}
