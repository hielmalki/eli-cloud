import { LambdaClient } from '@aws-sdk/client-lambda'
import { createAppGateway } from './appGateway.mjs'
import { createMemoryGatewayState } from './appGatewayState.mjs'
import { appNames, functionFor } from './appNames.mjs'
import { StaticBlobs } from './staticContent.mjs'

// Lokale Entwicklung: Ein Projekt, eine feste Adresse, Zustand im Speicher des Prozesses.
export function createLocalAppGateway(platform, store, config, lambda = new LambdaClient({ region: config.region })) {
  const origin = new URL('http://ssc-app.localhost:5180')
  const projectId = config.codeBuildProjectId
  // Mit der Pipeline hat das Projekt seine eigene Funktion. Ohne sie gilt die eine feste aus der Konfiguration.
  const functionArnFor = (requestedProject, runtime) => config.releasePipeline
    ? functionFor(appNames(projectId, config), runtime).arn
    : config.releaseLambdaArn

  const gateway = createAppGateway({
    platform,
    config,
    lambda,
    state: createMemoryGatewayState(),
    platformSessions: {
      reference: (sessionId) => sessionId,
      read: (sessionId) => new Promise((resolve, reject) => {
        store.get(sessionId, (error, session) => error ? reject(error) : resolve(session))
      }),
    },
    originFor: (requestedProject) => requestedProject === projectId ? origin.origin : null,
    projectForRequest: (req) => req.get('Host') === origin.host ? projectId : null,
    functionArnFor,
    staticFiles: new StaticBlobs(config),
    cookieName: 'ssc_app',
    secureCookie: false,
    appTimeoutMs: 15_000,
  })

  return { ...gateway, port: Number(origin.port), projectId }
}
