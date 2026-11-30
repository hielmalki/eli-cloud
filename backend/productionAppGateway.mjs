import { LambdaClient } from '@aws-sdk/client-lambda'
import { createAppGateway } from './appGateway.mjs'
import { createPostgresGatewayState } from './appGatewayState.mjs'
import { appNames, functionFor } from './appNames.mjs'
import { StaticBlobs } from './staticContent.mjs'
import { awsClientOptions } from './awsClient.mjs'
import { hashSessionId } from './postgresSessionStore.mjs'

// Kopfzeile, mit der der Cloudflare-Worker den Host der App meldet (workers/entry.js). Der Worker
// entfernt jede vom Client mitgeschickte Kopfzeile dieses Namens und setzt sie nur für App-Hosts.
export const appHostHeader = 'x-ssc-app-host'

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

// Produktion: Jede App hat die Adresse https://<projekt-id>.<appDomain>. Tickets und Sitzungen liegen in
// PostgreSQL, weil mehrere Lambda-Instanzen parallel laufen.
export function createProductionAppGateway(platform, pool, config, lambda, staticFiles) {
  const appDomain = config.appDomain
  const hostPattern = new RegExp(`^(${uuidPattern})\\.${appDomain.replaceAll('.', '\\.')}$`)

  return createAppGateway({
    platform,
    config,
    // Die Plattform-Lambda läuft in der VPC nur mit IPv6, deshalb der Dual-Stack-Endpunkt.
    lambda: lambda ?? new LambdaClient(awsClientOptions(config)),
    state: createPostgresGatewayState(pool),
    platformSessions: {
      reference: hashSessionId,
      async read(reference) {
        const { rows: [row] } = await pool.query(
          'SELECT data FROM public.platform_sessions WHERE id = $1 AND expires_at > now()',
          [reference],
        )
        return row?.data ?? null
      },
    },
    originFor: (projectId) => new RegExp(`^${uuidPattern}$`).test(projectId) ? `https://${projectId}.${appDomain}` : null,
    projectForRequest: (req) => hostPattern.exec(req.get(appHostHeader) ?? '')?.[1] ?? null,
    functionArnFor: (projectId, runtime) => functionFor(appNames(projectId, config), runtime).arn,
    staticFiles: staticFiles ?? new StaticBlobs(config),
    cookieName: '__Host-ssc_app',
    secureCookie: true,
    // Kürzer als das Zeitlimit der Plattform-Lambda, damit ein hängender Aufruf als 502 endet.
    appTimeoutMs: 10_000,
  })
}
