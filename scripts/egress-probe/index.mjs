// Wegwerf-Lambda: prüft aus den neuen Dual-Stack-Subnets, ob die Plattform ohne NAT auskommt.
// Sie benötigt keine Pakete. Das AWS SDK v3 ist in der Node.js-Laufzeit von Lambda enthalten.
//
// Ein strukturierter Fehler des Dienstes (zum Beispiel AccessDenied) beweist, dass das Netz
// funktioniert. Nur Zeitüberschreitung und Verbindungsfehler zählen als Ausfall.
import net from 'node:net'
import { CognitoIdentityProviderClient, InitiateAuthCommand } from '@aws-sdk/client-cognito-identity-provider'
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3'
import { SESv2Client, GetAccountCommand } from '@aws-sdk/client-sesv2'
import { CodeBuildClient, BatchGetProjectsCommand } from '@aws-sdk/client-codebuild'
import { ECRClient, DescribeRegistryCommand } from '@aws-sdk/client-ecr'
import { LambdaClient, GetAccountSettingsCommand } from '@aws-sdk/client-lambda'
import { IAMClient, GetAccountSummaryCommand } from '@aws-sdk/client-iam'
import { SQSClient, GetQueueUrlCommand } from '@aws-sdk/client-sqs'
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts'

const region = process.env.AWS_REGION
const timeoutMs = 8_000

const withTimeout = (promise, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}: Zeitüberschreitung`)), timeoutMs)),
])

// Ein Aufruf zählt als erreicht, wenn der Dienst überhaupt geantwortet hat.
async function reachable(label, call) {
  try {
    await withTimeout(call(), label)
    return { ok: true, detail: 'Antwort erhalten' }
  } catch (error) {
    if (error.$metadata?.httpStatusCode) {
      return { ok: true, detail: `${error.name} (HTTP ${error.$metadata.httpStatusCode})` }
    }
    return { ok: false, detail: error.message }
  }
}

function tcp(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: timeoutMs })
    socket.once('connect', () => { socket.destroy(); resolve({ ok: true, detail: 'Verbindung steht' }) })
    socket.once('timeout', () => { socket.destroy(); resolve({ ok: false, detail: 'Zeitüberschreitung' }) })
    socket.once('error', (error) => resolve({ ok: false, detail: error.code ?? error.message }))
  })
}

export async function handler() {
  const poolId = process.env.PROBE_POOL_ID
  const bucket = process.env.PROBE_BUCKET
  const databaseHost = process.env.PROBE_DB_HOST

  const checks = {
    '1 Cognito JWKS (fetch)': () => reachable('jwks', async () => {
      const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/${poolId}/.well-known/jwks.json`, {
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw Object.assign(new Error('JWKS'), { $metadata: { httpStatusCode: response.status } })
    }),
    '2 Cognito SDK (InitiateAuth)': () => reachable('cognito', () => new CognitoIdentityProviderClient({ region }).send(
      new InitiateAuthCommand({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: 'probe-client-does-not-exist',
        AuthParameters: { USERNAME: 'probe', PASSWORD: 'probe' },
      }),
    )),
    '3 SES Dual-Stack (GetAccount)': () => reachable('ses', () => new SESv2Client({ region, useDualstackEndpoint: true })
      .send(new GetAccountCommand({}))),
    '4 S3 Gateway-Endpunkt (HeadBucket)': () => reachable('s3', () => new S3Client({ region })
      .send(new HeadBucketCommand({ Bucket: bucket }))),
    '5 RDS TCP 5432 (Route local)': () => tcp(databaseHost, 5432),

    // Dienste des Release-Workers (Seite 13). Jeder Client nutzt den Dual-Stack-Endpunkt,
    // weil die Standard-Endpunkte kein IPv6 haben.
    '7 CodeBuild Dual-Stack (BatchGetProjects)': () => reachable('codebuild', () => new CodeBuildClient({ region, useDualstackEndpoint: true })
      .send(new BatchGetProjectsCommand({ names: ['ssc-probe-does-not-exist'] }))),
    '8 ECR Dual-Stack (DescribeRegistry)': () => reachable('ecr', () => new ECRClient({ region, useDualstackEndpoint: true })
      .send(new DescribeRegistryCommand({}))),
    '9 Lambda Dual-Stack (GetAccountSettings)': () => reachable('lambda', () => new LambdaClient({ region, useDualstackEndpoint: true })
      .send(new GetAccountSettingsCommand({}))),
    '10 IAM Dual-Stack (GetAccountSummary)': () => reachable('iam', () => new IAMClient({ region, useDualstackEndpoint: true })
      .send(new GetAccountSummaryCommand({}))),
    '11 SQS Dual-Stack (GetQueueUrl)': () => reachable('sqs', () => new SQSClient({ region, useDualstackEndpoint: true })
      .send(new GetQueueUrlCommand({ QueueName: 'ssc-probe-does-not-exist.fifo' }))),
    '12 STS Dual-Stack (GetCallerIdentity)': () => reachable('sts', () => new STSClient({ region, useDualstackEndpoint: true })
      .send(new GetCallerIdentityCommand({}))),
  }

  const results = {}
  await Promise.all(Object.entries(checks).map(async ([name, run]) => { results[name] = await run() }))

  // Gegenprobe: Stripe hat kein IPv6. Gelingt dieser Aufruf, existiert noch ein IPv4-Weg nach draußen.
  const stripe = await reachable('stripe', async () => {
    await fetch('https://api.stripe.com', { signal: AbortSignal.timeout(timeoutMs) })
  })
  results['99 Gegenprobe api.stripe.com (muss scheitern)'] = {
    ok: !stripe.ok,
    detail: stripe.ok ? 'ERREICHBAR: es gibt noch einen IPv4-Weg' : `gescheitert wie erwartet (${stripe.detail})`,
  }

  return { allOk: Object.values(results).every((entry) => entry.ok), results }
}
