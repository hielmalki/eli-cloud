import {
  CreateAliasCommand,
  CreateFunctionCommand,
  GetAliasCommand,
  GetFunctionCommand,
  InvokeCommand,
  LambdaClient,
  ListVersionsByFunctionCommand,
  PublishVersionCommand,
  PutFunctionConcurrencyCommand,
  UpdateAliasCommand,
  UpdateFunctionCodeCommand,
} from '@aws-sdk/client-lambda'
import { appNames, functionFor } from './appNames.mjs'
import { awsClientOptions } from './awsClient.mjs'
import { fail } from './errors.mjs'
import { logger } from './logger.mjs'
import { startFile } from './zipPackage.mjs'

const log = logger.child('LambdaDeployments')

const callTimeoutMs = 25_000
const functionMemoryMb = 512
const functionTimeoutSeconds = 30
const zipRuntime = 'nodejs22.x'

// Der Lambda Web Adapter ruft die Startdatei auf und leitet die Aufrufe an den Port der App.
const zipEnvironment = {
  AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
  AWS_LWA_PORT: '8080',
  AWS_LWA_READINESS_CHECK_PATH: '/',
  PORT: '8080',
}

const base64Digest = digest => Buffer.from(String(digest).replace(/^sha256:/, ''), 'hex').toString('base64')

function healthEvent(path) {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { host: 'localhost' },
    requestContext: {
      domainName: 'localhost',
      http: { method: 'GET', path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1' },
    },
    isBase64Encoded: false,
  }
}

// Meldungen, die nur bedeuten: AWS ist noch nicht so weit. Frisch angelegte Rollen und
// Repository-Richtlinien brauchen einige Sekunden, bis Lambda sie verwenden kann.
function isNotReadyYet(error) {
  return error.name === 'InvalidParameterValueException'
    && /cannot be assumed|permission to access the ECR|not authorized to perform: ecr/i.test(error.message ?? '')
}

export class LambdaDeployments {
  constructor(pool, config, lambda) {
    this.pool = pool
    this.config = config
    this.lambda = lambda ?? new LambdaClient(awsClientOptions(config))
  }

  // Jeder Lambda-Aufruf steht mit Name, Dauer und Ergebnis im Log. "Noch nicht bereit" und "nicht gefunden"
  // sind erwartete Zwischenzustände und deshalb nur eine Warnung auf info-Stufe, kein Fehler.
  async send(Command, input) {
    const api = `lambda.${Command.name.replace(/Command$/, '')}`
    const fields = { api, functionName: input.FunctionName }
    const startedAt = Date.now()
    try {
      const result = await this.lambda.send(new Command(input), { abortSignal: AbortSignal.timeout(callTimeoutMs) })
      log.info(api, { ...fields, outcome: 'ok', ms: Date.now() - startedAt })
      return result
    } catch (error) {
      const expected = isNotReadyYet(error)
        || ['ResourceConflictException', 'ResourceNotFoundException'].includes(error.name)
      log[expected ? 'info' : 'error'](api, {
        ...fields,
        outcome: expected ? 'waiting' : 'failed',
        ms: Date.now() - startedAt,
        error,
      })
      throw error
    }
  }

  async getFunction(functionName, qualifier) {
    try {
      return await this.send(GetFunctionCommand, { FunctionName: functionName, Qualifier: qualifier })
    } catch (error) {
      if (error.name === 'ResourceNotFoundException') {
        return null
      }
      throw error
    }
  }

  // Legt die Zeile in deployments an. Der Release ist eindeutig (UNIQUE release_id), ein zweiter
  // Aufruf findet die vorhandene Zeile.
  async ensureDeployment(release) {
    await this.pool.query(
      `INSERT INTO public.deployments(
         project_id, release_id, version_number, created_by_user_id, status,
         source_object_key, source_object_version, runtime
       )
       SELECT $1, $2, COALESCE(MAX(version_number), 0) + 1, $3, 'deploying', $4, $5, $6
       FROM public.deployments WHERE project_id = $1
       ON CONFLICT (release_id) DO NOTHING`,
      [
        release.projectId,
        release.id,
        release.requestedByUserId,
        release.sourceKey,
        release.sourceVersion,
        release.runtime ?? 'image',
      ],
    )
    const { rows: [deployment] } = await this.pool.query(
      `SELECT id, status, lambda_version AS "lambdaVersion", image_digest AS "imageDigest",
              created_at AS "createdAt"
       FROM public.deployments WHERE release_id = $1`,
      [release.id],
    )
    return deployment
  }

  async markFailed(deploymentId) {
    await this.pool.query(
      "UPDATE public.deployments SET status = 'failed', finished_at = now() WHERE id = $1 AND status = 'deploying'",
      [deploymentId],
    )
  }

  // Die beiden Pakettypen unterscheiden sich nur darin, wie die Funktion angelegt, geändert und
  // mit dem gewünschten Stand verglichen wird.
  imageTarget(names, resources, digest) {
    const imageUri = `${resources.repositoryUri}@${digest}`
    return {
      functionName: names.functionName,
      packageType: 'Image',
      architecture: 'x86_64',
      isCurrent: current => current.Code?.ResolvedImageUri === imageUri,
      create: {
        PackageType: 'Image',
        Code: { ImageUri: imageUri },
        Architectures: ['x86_64'],
      },
      update: { ImageUri: imageUri },
    }
  }

  zipTarget(names, resources, pack) {
    return {
      functionName: names.zipFunctionName,
      packageType: 'Zip',
      architecture: 'arm64',
      isCurrent: current => current.Configuration?.CodeSha256 === pack.codeSha256,
      create: {
        PackageType: 'Zip',
        Code: { ZipFile: pack.zip },
        Architectures: ['arm64'],
        Runtime: zipRuntime,
        Handler: startFile,
        Layers: [this.config.lambdaAdapterLayerArn],
        Environment: { Variables: zipEnvironment },
        LoggingConfig: { LogFormat: 'Text', LogGroup: resources.logGroupName },
      },
      update: { ZipFile: pack.zip },
    }
  }

  // Bringt das Image oder das ZIP-Paket auf die Funktion und veröffentlicht daraus eine
  // unveränderliche Version. Liefert 'waiting', solange AWS noch arbeitet, und 'published',
  // sobald die Version feststeht.
  async publish({ release, resources, digest, pack }) {
    const names = appNames(release.projectId, this.config)
    const target = pack
      ? this.zipTarget(names, resources, pack)
      : this.imageTarget(names, resources, digest)
    const deployment = await this.ensureDeployment(release)
    if (deployment.lambdaVersion) {
      return { state: 'published', deployment }
    }

    const current = await this.getFunction(target.functionName)
    if (!current) {
      return this.createFunction(target, resources, release.projectId)
    }

    const config = current.Configuration
    if (config?.PackageType !== target.packageType || config.Architectures?.[0] !== target.architecture) {
      throw new Error(`Expected an ${target.architecture} ${target.packageType} function.`)
    }
    if (config.State === 'Pending' || config.LastUpdateStatus === 'InProgress') {
      return { state: 'waiting', reason: 'The function is still updating.' }
    }
    if (config.State === 'Failed') {
      throw new Error('Lambda function is in a failed state.')
    }
    if (config.LastUpdateStatus === 'Failed') {
      throw new Error('Lambda rejected the code update.')
    }
    if (!target.isCurrent(current)) {
      await this.updateCode(target, config.RevisionId)
      return { state: 'waiting', reason: 'The function code was updated.' }
    }

    if (this.config.appReservedConcurrency) {
      await this.send(PutFunctionConcurrencyCommand, {
        FunctionName: target.functionName,
        ReservedConcurrentExecutions: this.config.appReservedConcurrency,
      })
    }

    // Hat ein früherer Lauf die Version schon veröffentlicht, aber nicht mehr notiert, wird sie
    // über die Beschreibung wiedergefunden, statt eine zweite zu veröffentlichen.
    let version = await this.findVersion(target.functionName, release.id, config.CodeSha256)
    if (!version) {
      const published = await this.send(PublishVersionCommand, {
        FunctionName: target.functionName,
        Description: `ssc release ${release.id}`,
        RevisionId: config.RevisionId,
        CodeSha256: config.CodeSha256,
      })
      version = published.Version
    }
    if (!/^\d+$/.test(version)) {
      throw new Error('Lambda did not return a published version.')
    }

    // Bei ZIP wird der Digest schon hier festgehalten: Die Aktivierung vergleicht die Version damit.
    await this.pool.query(
      `UPDATE public.deployments SET lambda_version = $2, image_digest = $3
       WHERE id = $1 AND lambda_version IS NULL`,
      [deployment.id, version, pack?.digest ?? digest],
    )
    return { state: 'published', deployment: { ...deployment, lambdaVersion: version } }
  }

  async createFunction(target, resources, projectId) {
    try {
      await this.send(CreateFunctionCommand, {
        FunctionName: target.functionName,
        ...target.create,
        Role: resources.executionRoleArn,
        MemorySize: functionMemoryMb,
        Timeout: functionTimeoutSeconds,
        Description: `Managed by small-software-cloud for project ${projectId}`,
        Tags: { 'ssc:project': projectId },
      })
    } catch (error) {
      if (isNotReadyYet(error) || error.name === 'ResourceConflictException') {
        return { state: 'waiting', reason: 'AWS is not ready to create the function yet.' }
      }
      throw error
    }
    return { state: 'waiting', reason: 'The function was created.' }
  }

  async updateCode(target, revisionId) {
    try {
      await this.send(UpdateFunctionCodeCommand, {
        FunctionName: target.functionName,
        ...target.update,
        RevisionId: revisionId,
      })
    } catch (error) {
      if (!isNotReadyYet(error)) {
        throw error
      }
    }
  }

  async findVersion(functionName, releaseId, codeSha256) {
    let marker
    do {
      const page = await this.send(ListVersionsByFunctionCommand, {
        FunctionName: functionName,
        Marker: marker,
      })
      const found = page.Versions?.find(item => item.Version !== '$LATEST'
        && item.Description === `ssc release ${releaseId}`
        && item.CodeSha256 === codeSha256)
      if (found) {
        return found.Version
      }
      marker = page.NextMarker
    } while (marker)
    return null
  }

  // Prüft die veröffentlichte Lambda-Version und gibt sie als Vorschau frei, wenn der Aufruf von "/"
  // mit einem Status unter 500 antwortet. Live geht sie erst, wenn der Owner sie veröffentlicht.
  async prepare({ release, resources, deployment, digest }) {
    const names = appNames(release.projectId, this.config)
    const isZip = release.runtime === 'zip'
    const { name: functionName } = functionFor(names, release.runtime)
    const version = deployment.lambdaVersion
    const expectedDigest = isZip ? deployment.imageDigest : digest

    const deployed = await this.getFunction(functionName, version)
    if (deployed?.Configuration?.State === 'Pending') {
      return { state: 'waiting' }
    }
    const matches = isZip
      ? deployed?.Configuration?.CodeSha256 === base64Digest(expectedDigest)
      : deployed?.Code?.ResolvedImageUri === `${resources.repositoryUri}@${expectedDigest}`
    if (deployed?.Configuration?.State !== 'Active' || !matches) {
      throw new Error('The published Lambda version does not match the release.')
    }

    const result = await this.send(InvokeCommand, {
      FunctionName: functionName,
      Qualifier: version,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(JSON.stringify(healthEvent('/'))),
    })
    const payload = Buffer.from(result.Payload ?? []).toString()
    if (result.FunctionError || !(JSON.parse(payload).statusCode < 500)) {
      // Die Antwort der App selbst erklärt, warum sie nicht startet. Gekürzt, damit die Zeile lesbar bleibt.
      log.error('lambda health check failed', {
        projectId: release.projectId,
        releaseId: release.id,
        functionError: result.FunctionError,
        response: payload.slice(0, 300),
      })
      throw new Error('Lambda health check failed.')
    }

    await this.pool.query(
      `UPDATE public.deployments SET status = 'ready', image_digest = $2, finished_at = now()
       WHERE id = $1 AND status = 'deploying'`,
      [deployment.id, expectedDigest],
    )
    return { state: 'ready' }
  }

  // Beim Veröffentlichen: Der Alias der App geht auf die Version der Vorschau.
  async publishAlias(projectId, deployment) {
    const names = appNames(projectId, this.config)
    const { name: functionName } = functionFor(names, deployment.runtime)
    await this.pointAlias(functionName, names.aliasName, deployment.lambdaVersion)
  }

  // Der Alias zeigt auf genau eine Version. GetAlias liefert die RevisionId, UpdateAlias gilt nur,
  // wenn sich der Alias seitdem nicht geändert hat.
  async pointAlias(functionName, aliasName, version) {
    let alias = null
    try {
      alias = await this.send(GetAliasCommand, { FunctionName: functionName, Name: aliasName })
    } catch (error) {
      if (error.name !== 'ResourceNotFoundException') {
        throw error
      }
    }

    if (!alias) {
      await this.send(CreateAliasCommand, {
        FunctionName: functionName,
        Name: aliasName,
        FunctionVersion: version,
        Description: 'The version that is live',
      })
      return
    }
    if (alias.FunctionVersion === version) {
      return
    }
    await this.send(UpdateAliasCommand, {
      FunctionName: functionName,
      Name: aliasName,
      FunctionVersion: version,
      RevisionId: alias.RevisionId,
    })
  }

  // Rücknahme: Der Alias und die aktive Version des Projekts gehen zur vorherigen erfolgreichen
  // Version zurück. Es wird nichts neu gebaut und nichts gelöscht.
  async rollback(projectId) {
    const names = appNames(projectId, this.config)

    const { rows: [open] } = await this.pool.query(
      "SELECT 1 FROM public.release_jobs WHERE project_id = $1 AND status IN ('queued', 'running')",
      [projectId],
    )
    if (open) {
      throw fail(409, 'A release is still being published. Try again when it has finished.')
    }

    const { rows: [active] } = await this.pool.query(
      `SELECT deployment.id, deployment.version_number AS "versionNumber"
       FROM public.projects project
       JOIN public.deployments deployment ON deployment.id = project.active_deployment_id
       WHERE project.id = $1`,
      [projectId],
    )
    if (!active) {
      throw fail(409, 'This project has no live version.')
    }

    const { rows: [previous] } = await this.pool.query(
      `SELECT id, version_number AS "versionNumber", lambda_version AS "lambdaVersion", runtime
       FROM public.deployments
       WHERE project_id = $1 AND status = 'succeeded'
         AND (lambda_version IS NOT NULL OR runtime = 'static')
         AND version_number < $2
       ORDER BY version_number DESC LIMIT 1`,
      [projectId, active.versionNumber],
    )
    if (!previous) {
      throw fail(409, 'There is no earlier version to return to.')
    }

    // Eine statische Version hat keine Funktion. Für sie genügt der Wechsel in der Datenbank.
    if (previous.lambdaVersion) {
      await this.pointAlias(functionFor(names, previous.runtime).name, names.aliasName, previous.lambdaVersion)
    }

    // Bedingt auf die bisher aktive Version: Hat jemand inzwischen etwas anderes aktiviert, passiert nichts.
    const { rowCount } = await this.pool.query(
      `WITH switched AS (
         UPDATE public.projects SET active_deployment_id = $3
         WHERE id = $1 AND active_deployment_id = $2
         RETURNING id
       )
       UPDATE public.deployments SET status = 'rolled_back', rolled_back_at = now()
       WHERE id = $2 AND EXISTS (SELECT 1 FROM switched)`,
      [projectId, active.id, previous.id],
    )
    if (rowCount !== 1) {
      throw fail(409, 'The live version changed. Refresh the project and try again.')
    }
    log.info('rolled back', { projectId, toVersion: previous.versionNumber })
    return { version: previous.versionNumber }
  }
}
