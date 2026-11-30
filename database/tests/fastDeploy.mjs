// Prüft den schnellen Weg von Anfang bis Ende gegen echtes PostgreSQL: Das echte Publish-Skript
// spricht mit der echten HTTP-Schnittstelle. Nur AWS ist ersetzt, S3 durch einen kleinen
// HTTP-Server und Lambda durch ein Objekt im Arbeitsspeicher.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import express from 'express'
import { createDatabase } from '../../backend/database.mjs'
import { Platform } from '../../backend/platform.mjs'
import { loadConfig } from '../../backend/config.mjs'
import { AgentAuth } from '../../backend/agentAuth.mjs'
import { DeployTokens } from '../../backend/deployTokens.mjs'
import { installRemoteMcp } from '../../backend/mcpServer.mjs'
import { installAgentRoutes } from '../../backend/oauthRoutes.mjs'
import { LambdaDeployments } from '../../backend/lambdaDeployments.mjs'
import { ReleaseBuilds } from '../../backend/releaseBuilds.mjs'
import { ReleaseJobs } from '../../backend/releaseJobs.mjs'
import { ReleaseReviews } from '../../backend/releaseReviews.mjs'
import { ReleaseWorker } from '../../backend/releaseWorker.mjs'
import { StaticBlobs } from '../../backend/staticContent.mjs'
import { ZipPackages } from '../../backend/zipPackage.mjs'

// Ein S3 mit genau den Aufrufen, die der schnelle Weg braucht. PUT prüft die Prüfsumme wie S3.
const objects = new Map()
const s3Server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'))
  const chunks = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', () => {
    if (request.method === 'PUT') {
      const body = Buffer.concat(chunks)
      const wanted = request.headers['x-amz-checksum-sha256']
      if (wanted && wanted !== createHash('sha256').update(body).digest('base64')) {
        response.writeHead(400).end()
        return
      }
      objects.set(key, body)
      response.writeHead(200, { 'x-amz-version-id': randomUUID() }).end()
      return
    }
    if (url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix')
      const found = [...objects.keys()].filter(name => name.startsWith(prefix))
      response.writeHead(200, { 'Content-Type': 'application/xml' }).end(
        `<ListBucketResult>${found.map(name => `<Contents><Key>${name}</Key></Contents>`).join('')}</ListBucketResult>`,
      )
      return
    }
    if (request.method === 'DELETE') {
      objects.delete(key)
      response.writeHead(204).end()
      return
    }
    const body = objects.get(key)
    if (!body) {
      response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>')
      return
    }
    response.writeHead(200, { 'Content-Length': body.length }).end(body)
  })
})
await new Promise(resolve => s3Server.listen(0, '127.0.0.1', resolve))
Object.assign(process.env, {
  AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${s3Server.address().port}`,
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
})

// Lambda legt die Funktion an und ist beim ersten Nachfragen noch "Pending".
function fakeLambda() {
  const calls = []
  let fn = null
  return {
    calls,
    async send(command) {
      const name = command.constructor.name
      const input = command.input
      calls.push(name)
      if (name === 'GetFunctionCommand') {
        if (!fn) throw Object.assign(new Error(name), { name: 'ResourceNotFoundException' })
        const pending = fn.pendingReads > 0
        if (pending) fn.pendingReads -= 1
        return {
          Configuration: {
            PackageType: 'Zip',
            Architectures: ['arm64'],
            State: pending ? 'Pending' : 'Active',
            RevisionId: 'r',
            CodeSha256: fn.sha,
          },
        }
      }
      if (name === 'CreateFunctionCommand') {
        fn = { sha: createHash('sha256').update(input.Code.ZipFile).digest('base64'), pendingReads: 1 }
        return {}
      }
      if (name === 'ListVersionsByFunctionCommand') return { Versions: [] }
      if (name === 'PublishVersionCommand') return { Version: '1' }
      if (name === 'InvokeCommand') return { Payload: Buffer.from('{"statusCode":200}') }
      if (name === 'GetAliasCommand') throw Object.assign(new Error(name), { name: 'ResourceNotFoundException' })
      if (name === 'CreateAliasCommand') return {}
      throw new Error('unexpected Lambda command ' + name)
    },
  }
}

const pool = createDatabase(process.env.DATABASE_URL)
const schema = 'fast_deploy_test_' + randomUUID().replaceAll('-', '')
const replace = sql => sql.replaceAll('public.', schema + '.').replaceAll("'public'", `'${schema}'`)
const scoped = {
  query: (sql, values) => pool.query(replace(sql), values),
  connect: async () => {
    const client = await pool.connect()
    return { query: (sql, values) => client.query(replace(sql), values), release: () => client.release() }
  },
}
const work = await mkdtemp(join(tmpdir(), 'ssc-fast-'))
let server
let workerLoop

try {
  await pool.query(`CREATE SCHEMA ${schema}`)
  const migrations = await readdir(new URL('../migrations/', import.meta.url))
  for (const name of migrations.filter(file => file.endsWith('.sql')).sort()) {
    await scoped.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'))
  }

  const platform = new Platform(scoped, 'issuer')
  const owner = { issuer: 'issuer', id: 'owner', email: 'owner@example.test' }
  await platform.ensureUser(owner)
  const project = await platform.createProject(owner, { name: 'Fast deploy' }, randomUUID())

  const app = express()
  server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening))
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  const config = {
    ...loadConfig({
      APP_ORIGIN: origin,
      SSC_RELEASE_SOURCE_BUCKET: 'bucket',
      SSC_CODEBUILD_PROJECT: 'build',
      SSC_APP_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/app',
      SSC_BUILD_BOUNDARY_ARN: 'arn:aws:iam::123456789012:policy/build',
    }, { auth: false }),
    appOrigin: origin,
  }
  // Dieselbe Reihenfolge wie in backend/app.mjs: erst die Routen, danach die Dienste.
  installRemoteMcp(app, platform, config)
  installAgentRoutes(app, platform, config)
  const lambda = fakeLambda()
  const deployments = new LambdaDeployments(scoped, config, lambda)
  platform.releaseReviews = new ReleaseReviews(platform, new DeployTokens(platform), config)
  platform.releaseBuilds = new ReleaseBuilds(platform, config, {})
  platform.releaseJobs = new ReleaseJobs(scoped, config)
  platform.deployments = deployments
  const resources = {
    ensure: async () => {},
    read: async () => ({ executionRoleArn: 'role', logGroupName: '/aws/lambda/test' }),
  }
  const worker = new ReleaseWorker({
    pool: scoped,
    jobs: platform.releaseJobs,
    resources,
    builds: platform.releaseBuilds,
    deployments,
    packages: new ZipPackages(config),
  })
  let running = false
  workerLoop = setInterval(async () => {
    if (running) return
    running = true
    try {
      await worker.runDue()
    } finally {
      running = false
    }
  }, 100)

  // Der ganze Weg eines Agents: Anmeldung per Ticket, Zustimmung des Owners, dann deploy.
  const script = join(work, 'eli.mjs')
  await writeFile(script, await (await fetch(`${origin}/api/releases/eli.mjs`)).text())
  const eli = async (...args) => {
    const { stdout } = await promisify(execFile)(process.execPath, [script, ...args], {
      env: { ...process.env, ELI_CLOUD_CONFIG_DIR: join(work, 'config') },
    })
    return stdout
  }
  const requested = await eli('login', '--request', 'Fast deploy test')
  const approval = /request=([a-f0-9]{64})/.exec(requested)[1]
  const ticket = /--check ([a-f0-9]{64})/.exec(requested)[1]
  assert.match(await eli('login', '--check', ticket), /Status: pending/)
  await new AgentAuth(platform).decideLogin(owner, approval, true)
  assert.match(await eli('login', '--check', ticket), /Signed in as owner@example\.test/)
  assert.match(await eli('login', '--check', ticket), /Status: expired/, 'tokens are handed out once')

  const publish = (folder, ...extra) => eli('deploy', folder, '--project', project.id, ...extra)
  const active = async () => (await scoped.query(
    `SELECT d.runtime, d.status, d.version_number AS version, d.lambda_version, d.static_files
     FROM public.projects p JOIN public.deployments d ON d.id = p.active_deployment_id WHERE p.id = $1`,
    [project.id],
  )).rows[0]

  // 1 · Statisch: alles neu, dann unverändert, dann nur die geänderte Datei.
  const site = join(work, 'site')
  await cp(new URL('../../examples/task-list/index.html', import.meta.url), join(site, 'index.html'))
  await writeFile(join(site, 'styles.css'), 'body { color: teal }')

  const first = await publish(site)
  assert.match(first, /2 files, 2 uploaded/)
  assert.match(first, /Version 1 is ready to preview/)
  assert.equal(await active(), undefined, 'an upload is not published by itself')
  const preview = async () => (await platform.project(owner, project.id)).preview
  const firstPreview = await preview()
  await assert.rejects(platform.appVersion(owner, project.id), { status: 403 })
  assert.equal((await platform.appVersion(owner, project.id, firstPreview.id)).runtime, 'static')
  assert.match(await publish(site), /2 files, 0 uploaded[\s\S]*waiting to be published/)
  const publishPreview = async () => platform.publish(owner, project.id, (await preview()).id, randomUUID())
  assert.equal((await publishPreview()).version, 1)
  assert.equal(await preview(), null)
  assert.equal((await platform.publish(owner, project.id, firstPreview.id, randomUUID())).version, 1, 'a second click is harmless')
  assert.match(await publish(site), /Nothing changed, version 1 is already live/)
  await writeFile(join(site, 'styles.css'), 'body { color: navy }')
  const third = await publish(site)
  assert.match(third, /1 uploaded[\s\S]*Version 2 is ready to preview/)
  assert.equal((await active()).version, 1, 'the earlier version stays live')

  // Nur der Owner sieht die Vorschau, auch mit einer Freigabe für die App nicht.
  const guest = { issuer: 'issuer', id: 'guest', email: 'guest@example.test' }
  await platform.ensureUser(guest)
  await platform.grant(owner, project.id, guest.email, randomUUID())
  const secondPreview = await preview()
  assert.equal((await platform.appVersion(guest, project.id)).runtime, 'static')
  await assert.rejects(platform.appVersion(guest, project.id, secondPreview.id), { status: 403 })
  await assert.rejects(platform.publish(guest, project.id, secondPreview.id, randomUUID()), { status: 403 })
  await assert.rejects(platform.publish(owner, project.id, firstPreview.id.replace(/./, '0'), randomUUID()), { status: 409 })
  await publishPreview()

  const version = await platform.appVersion(owner, project.id)
  assert.equal(version.runtime, 'static')
  const blobs = new StaticBlobs(config)
  assert.equal(String(await blobs.read(project.id, version.files['styles.css'].sha256)), 'body { color: navy }')

  // 2 · Node-Server ohne Build: Worker, ZIP-Funktion, live.
  const nodeApp = join(work, 'task-list')
  await cp(new URL('../../examples/task-list', import.meta.url), nodeApp, { recursive: true })
  const manifest = JSON.parse(await readFile(join(nodeApp, 'package.json'), 'utf8'))
  delete manifest.scripts.build
  await writeFile(join(nodeApp, 'package.json'), JSON.stringify(manifest))

  const fourth = await publish(nodeApp)
  assert.match(fourth, /The preview is ready/)
  assert.equal((await active()).version, 2)
  assert.ok(!lambda.calls.includes('CreateAliasCommand'), 'a preview does not move the alias')
  await publishPreview()
  assert.ok(lambda.calls.includes('CreateAliasCommand'))
  assert.deepEqual(
    (({ runtime, status, version: number, lambda_version: fn }) => ({ runtime, status, number, fn }))(await active()),
    { runtime: 'zip', status: 'succeeded', number: 3, fn: '1' },
  )
  assert.ok(!lambda.calls.includes('UpdateFunctionCodeCommand'))

  // 3 · Rücknahme zur statischen Version, ohne Lambda-Aufruf.
  assert.equal((await deployments.rollback(project.id)).version, 2)
  assert.equal((await active()).runtime, 'static')

  for (const output of [first, third, fourth]) {
    console.log(output.trim().split('\n').at(-1))
  }
  console.log('Static deploy, unchanged and partial uploads, ZIP release through the worker and rollback passed.')
} finally {
  clearInterval(workerLoop)
  server?.close()
  s3Server.close()
  await rm(work, { recursive: true, force: true })
  await pool.query(`DROP SCHEMA ${schema} CASCADE`)
  await pool.end()
}
