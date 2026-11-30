import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { allowedSourcePath } from './releaseArchive.mjs'

const exec = promisify(execFile)
const script = new URL('./publish.mjs', import.meta.url).pathname
const git = (cwd, ...args) => exec('git', args, { cwd })

async function repository(files) {
  const root = await mkdtemp(join(tmpdir(), 'ssc-pack-'))
  await git(root, 'init', '-q')
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), contents)
  }

  return root
}

const pack = (root, target) => exec(process.execPath, [script, root, '--out', target])

test('the packing script leaves out every file the server would reject', async () => {
  const root = await repository({
    'server.mjs': 'export {}',
    'public/app.css': 'a{}',
    '.env': 'SECRET=1',
    '.env.production': 'SECRET=2',
    'id_rsa': 'key',
    'cert.pem': 'cert',
    'database.sqlite': 'db',
    'backup.bak': 'bak',
    '.ssh/config': 'host',
    'node_modules/pkg/index.js': 'x',
  })
  const target = join(root, '..', `${root.split('/').pop()}.zip`)

  try {
    await pack(root, target)
    const names = Object.keys(unzipSync(await readFile(target))).sort()

    assert.deepEqual(names, ['public/app.css', 'server.mjs'])
    assert.ok(names.every(allowedSourcePath))
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(target, { force: true })
  }
})

test('the archive includes uncommitted changes and is reproducible', async () => {
  const root = await repository({ 'server.mjs': 'export const v = 1' })
  const first = join(root, '..', `${root.split('/').pop()}-1.zip`)
  const second = join(root, '..', `${root.split('/').pop()}-2.zip`)

  try {
    await git(root, 'add', '-A')
    await writeFile(join(root, 'server.mjs'), 'export const v = 2')
    await pack(root, first)
    await pack(root, second)

    const files = unzipSync(await readFile(first))
    assert.equal(Buffer.from(files['server.mjs']).toString(), 'export const v = 2')
    assert.deepEqual(await readFile(first), await readFile(second))
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(first, { force: true })
    await rm(second, { force: true })
  }
})

test('the script refuses a subfolder of the repository', async () => {
  const root = await repository({ 'server.mjs': 'export {}', 'sub/app.mjs': 'export {}' })
  const target = join(root, 'out.zip')

  try {
    await assert.rejects(pack(join(root, 'sub'), target), /root of the app Git repository/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a folder without Git is packed from its contents, without secrets and built folders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ssc-nogit-'))
  const target = join(root, '..', `${root.split('/').pop()}.zip`)
  const files = {
    'server.mjs': 'export {}',
    'public/app.css': 'a{}',
    '.env': 'SECRET=1',
    'dist/bundle.js': 'built',
    'build/out.js': 'built',
    'node_modules/pkg/index.js': 'x',
    '.DS_Store': 'junk',
  }
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), contents)
  }

  try {
    const { stdout } = await pack(root, target)
    const names = Object.keys(unzipSync(await readFile(target))).sort()

    assert.deepEqual(names, ['public/app.css', 'server.mjs'])
    assert.match(stdout, /no Git repository: used the folder contents/)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(target, { force: true })
  }
})

// Ein kleiner Ersatz für Plattform und Speicher. Er spricht dasselbe JSON-RPC wie der echte Server
// (backend/mcpServer.mjs), prüft Reihenfolge und Kopfzeilen und lässt je Werkzeug eine eigene Antwort
// zu. Ein Werkzeug ohne Eintrag antwortet mit einem leeren Ergebnis.
async function fakePlatform(tools) {
  const calls = []
  const state = { uploaded: null, puts: [] }

  const server = createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks)
      if (request.method === 'PUT') {
        state.uploaded = body
        state.puts.push({ path: request.url, headers: request.headers, body })
        response.end()
        return
      }

      // Die HTTP-Schnittstelle des Skripts. Sie nutzt das Token aus dem Werkzeug deploy.
      if (request.url.startsWith('/api/deploys/')) {
        const route = request.url.slice('/api/deploys/'.length)
        calls.push(route)
        assert.equal(request.headers.authorization, `Bearer ${deployToken}`)
        const handler = tools[route] ?? (() => ({ data: {} }))
        const answer = handler({
          body: body.length ? JSON.parse(body.toString()) : null,
          port: server.address().port,
          uploaded: state.uploaded,
        })
        response.statusCode = answer.status ?? 200
        response.end(answer.raw ?? JSON.stringify(answer.data))
        return
      }

      // Anmeldung: Login-Ticket und Token-Endpunkt antworten wie backend/oauthRoutes.mjs.
      if (/^\/api\/(agent-login|oauth)\b/.test(request.url)) {
        const route = request.url.slice('/api/'.length)
        calls.push(route)
        const answer = tools[route]({ body: JSON.parse(body.toString()) })
        response.statusCode = answer.status ?? 200
        response.end(JSON.stringify(answer.data))
        return
      }

      const message = JSON.parse(body.toString())
      const name = message.method === 'tools/call' ? message.params.name : message.method
      calls.push(name)
      response.setHeader('Content-Type', 'application/json')
      if (!message.id) {
        response.statusCode = 202
        response.end()
        return
      }

      const reply = result => response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
      if (message.method === 'initialize') {
        reply({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: {} })
        return
      }

      const port = server.address().port
      const tool = tools[name] ?? (() => ({ structuredContent: {} }))
      const answer = tool({ message, request, port, uploaded: state.uploaded })
      if (answer?.raw !== undefined) {
        response.statusCode = answer.status ?? 200
        response.end(answer.raw)
        return
      }
      reply(answer)
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  return {
    calls,
    state,
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  }
}

const deployToken = `dt_${'d'.repeat(64)}`
const sha256Of = buffer => createHash('sha256').update(buffer).digest('hex')

// Die Antworten, die bei jedem Upload eines Archivs gleich sind.
const archiveUpload = (extra = {}) => ({
  upload: ({ port }) => ({
    data: { uploadId: 'u1', uploadUrl: `http://127.0.0.1:${port}/s3`, contentType: 'application/zip' },
  }),
  ...extra,
})

const tokenRun = (root, origin, ...extra) => {
  return exec(process.execPath, [script, 'deploy', root, '--token', deployToken, '--url', origin, ...extra])
}

// Läuft mit eigenem Ordner für die Anmeldung, damit der Test nie die echte Anmeldung anfasst.
const signedRun = (configFolder, origin, ...args) => {
  return exec(process.execPath, [script, ...args, '--url', origin], {
    env: { ...process.env, ELI_CLOUD_CONFIG_DIR: configFolder },
  })
}

const tokens = (name, expiresIn = 3600) => ({
  access_token: `at_${name}`,
  refresh_token: `rt_${name}`,
  expires_in: expiresIn,
})

const bearerOf = request => request.headers.authorization

const withSignIn = async run => {
  const folder = await mkdtemp(join(tmpdir(), 'eli-config-'))
  try {
    await run(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const storedLogin = async (folder, origin) => {
  const file = join(folder, 'credentials.json')
  return JSON.parse(await readFile(file, 'utf8'))[origin]
}

test('login prints a link and a check command, and stores the tokens only after approval', async () => {
  let checks = 0
  const platform = await fakePlatform({
    'agent-login': ({ body }) => {
      assert.equal(body.client_name, 'Claude Code')
      return { status: 201, data: { ticket: 'ticket-1', url: 'https://x/connect/approve?request=abc', userCode: 'ABCD-2345', expiresIn: 600 } }
    },
    'agent-login/check': ({ body }) => {
      assert.equal(body.ticket, 'ticket-1')
      checks += 1
      return { data: checks === 1 ? { status: 'pending' } : { status: 'authorized', email: 'me@example.test', ...tokens('one') } }
    },
  })

  try {
    await withSignIn(async folder => {
      const requested = await signedRun(folder, platform.origin, 'login', '--request', 'Claude Code')
      assert.match(requested.stdout, /https:\/\/x\/connect\/approve\?request=abc/)
      assert.match(requested.stdout, /ABCD-2345/)
      assert.match(requested.stdout, /login --check ticket-1/)

      const waiting = await signedRun(folder, platform.origin, 'login', '--check', 'ticket-1')
      assert.match(waiting.stdout, /Status: pending/)
      await assert.rejects(storedLogin(folder, platform.origin), { code: 'ENOENT' })

      const approved = await signedRun(folder, platform.origin, 'login', '--check', 'ticket-1')
      assert.match(approved.stdout, /Status: authorized\nSigned in as me@example\.test/)
      assert.doesNotMatch(approved.stdout, /at_one|rt_one/)
      assert.equal((await storedLogin(folder, platform.origin)).refreshToken, 'rt_one')
      assert.equal((await stat(join(folder, 'credentials.json'))).mode & 0o777, 0o600)
    })
  } finally {
    platform.close()
  }
})

test('create links the folder, and deploy renews an expired token and uploads without the link file', async () => {
  const root = await repository({ 'index.html': '<h1>Hi</h1>' })
  const platform = await fakePlatform({
    'agent-login/check': () => ({ data: { status: 'authorized', email: 'me@example.test', ...tokens('old', 0) } }),
    'oauth/token': ({ body }) => {
      assert.deepEqual(body, { grant_type: 'refresh_token', refresh_token: 'rt_old' })
      return { data: tokens('new') }
    },
    project_create: ({ message, request }) => {
      assert.equal(bearerOf(request), 'Bearer at_new')
      assert.equal(message.params.arguments.name, 'Demo')
      return { structuredContent: { projectId: 'p1', name: 'Demo', pageUrl: 'https://x/projects/p1' } }
    },
    deploy: ({ message }) => {
      assert.deepEqual(message.params.arguments, { projectId: 'p1' })
      return { structuredContent: { command: `node eli.mjs deploy . --token ${deployToken}` } }
    },
    'static/prepare': ({ body }) => {
      assert.deepEqual(body.files.map(file => file.path), ['index.html'])
      return { data: { uploads: [] } }
    },
    'static/finish': () => ({ data: { status: 'preview', version: 1, projectUrl: 'https://x/projects/p1' } }),
  })

  try {
    await withSignIn(async folder => {
      await signedRun(folder, platform.origin, 'login', '--check', 'ticket-1')
      const created = await signedRun(folder, platform.origin, 'create', 'Demo', '--folder', root)
      assert.match(created.stdout, /Created project "Demo"/)
      const link = JSON.parse(await readFile(join(root, '.eli-cloud.json'), 'utf8'))
      assert.deepEqual(link, { origin: platform.origin, projectId: 'p1', name: 'Demo' })

      const deployed = await signedRun(folder, platform.origin, 'deploy', root)
      assert.match(deployed.stdout, /Version 1 is ready to preview/)
      assert.equal(platform.calls.filter(call => call === 'oauth/token').length, 1, 'refreshed once')
      assert.equal((await storedLogin(folder, platform.origin)).refreshToken, 'rt_new')

      await assert.rejects(
        signedRun(folder, platform.origin, 'create', 'Again', '--folder', root),
        error => /already linked to project "Demo"/.test(error.stderr),
      )
    })
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a revoked sign-in is removed and the script asks to sign in again', async () => {
  const platform = await fakePlatform({
    'agent-login/check': () => ({ data: { status: 'authorized', email: 'me@example.test', ...tokens('old', 0) } }),
    'oauth/token': () => ({ status: 400, data: { error: 'invalid_grant', error_description: 'Revoked.' } }),
  })

  try {
    await withSignIn(async folder => {
      await signedRun(folder, platform.origin, 'login', '--check', 'ticket-1')
      await assert.rejects(
        signedRun(folder, platform.origin, 'projects'),
        error => /Not signed in/.test(error.stderr),
      )
      assert.equal(await storedLogin(folder, platform.origin), undefined)
    })
  } finally {
    platform.close()
  }
})

test('deploy without a linked project says how to create or link one', async () => {
  const root = await repository({ 'index.html': '<h1>Hi</h1>' })
  try {
    await withSignIn(async folder => {
      await assert.rejects(
        signedRun(folder, 'http://127.0.0.1:9', 'deploy', root),
        error => /has no project/.test(error.stderr),
      )
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('with a token a static folder uploads only the missing files and becomes a preview', async () => {
  const root = await repository({
    'index.html': '<h1>Hi</h1>',
    'styles.css': 'a{}',
    '.env': 'SECRET=1',
    '.github/workflow.yml': 'x',
  })
  const platform = await fakePlatform({
    'static/prepare': ({ body, port }) => {
      assert.deepEqual(body.files.map(file => file.path), ['index.html', 'styles.css'])
      const changed = body.files.find(file => file.path === 'index.html')
      return {
        data: {
          uploads: [{
            sha256: changed.sha256,
            url: `http://127.0.0.1:${port}/blob`,
            headers: { 'x-amz-checksum-sha256': 'abc' },
          }],
        },
      }
    },
    'static/finish': () => ({ data: { status: 'preview', version: 4, projectUrl: 'https://x/projects/p1' } }),
  })

  try {
    const { stdout } = await tokenRun(root, platform.origin)

    assert.deepEqual(platform.calls, ['static/prepare', 'static/finish'])
    assert.equal(platform.state.puts.length, 1)
    assert.equal(platform.state.puts[0].body.toString(), '<h1>Hi</h1>')
    assert.equal(platform.state.puts[0].headers['x-amz-checksum-sha256'], 'abc')
    assert.match(stdout, /2 files, 1 uploaded/)
    assert.match(stdout, /Version 4 is ready to preview/)
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('--static builds the app and publishes only that folder', async () => {
  const root = await repository({
    'package.json': JSON.stringify({
      scripts: {
        start: 'node server.mjs',
        build: `node -e "require('fs').mkdirSync('dist');require('fs').writeFileSync('dist/index.html','built')"`,
      },
    }),
    'server.mjs': 'export {}',
    '.gitignore': 'dist/',
  })
  const platform = await fakePlatform({
    'static/prepare': ({ body }) => {
      assert.deepEqual(body.files.map(file => file.path), ['index.html'])
      return { data: { uploads: [] } }
    },
    'static/finish': () => ({ data: { status: 'unchanged', published: true, version: 2 } }),
  })

  try {
    const { stdout } = await tokenRun(root, platform.origin, '--static', 'dist')

    assert.match(stdout, /Nothing changed, version 2 is already live/)
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a Node server without a build is sent for the fast path and the script waits until it is live', async () => {
  const root = await repository({
    'package.json': JSON.stringify({ scripts: { start: 'node server.mjs' } }),
    'server.mjs': 'export {}',
  })
  let reads = 0
  const platform = await fakePlatform(archiveUpload({
    submit: () => ({ data: { id: 'r1' } }),
    status: () => {
      reads += 1
      return {
        data: reads < 2
          ? { job: { status: 'running' }, nextStep: 'Uploaded. The preview is being prepared.' }
          : { appLive: true, job: { status: 'done' }, nextStep: 'The new version is live.' },
      }
    },
  }))

  try {
    const { stdout } = await tokenRun(root, platform.origin)

    assert.match(stdout, /The new version is live/)
    assert.equal(reads, 2)
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a server error is shown as plain text and exits with 1', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const failing = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      response.writeHead(429, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: 'Too many requests. Please wait a minute.' }))
    })
  })
  await new Promise(resolve => failing.listen(0, '127.0.0.1', resolve))

  try {
    await assert.rejects(
      tokenRun(root, `http://127.0.0.1:${failing.address().port}`),
      error => error.code === 1 && /Too many requests/.test(error.stderr),
    )
  } finally {
    failing.close()
    await rm(root, { recursive: true, force: true })
  }
})

// Regression: Eine Antwort ohne result und ohne error (so sieht {"message":"Internal Server Error"} von
// API Gateway aus) löste "Cannot read properties of undefined (reading 'isError')" aus. Der Nutzer sah
// einen Absturz, obwohl der Server den Upload längst verarbeitet haben konnte.
test('a reply that is neither a result nor an error names the status and content instead of crashing', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const platform = await fakePlatform(archiveUpload({
    upload: () => ({ status: 502, raw: '{"message":"Internal Server Error"}' }),
  }))

  try {
    await assert.rejects(tokenRun(root, platform.origin), error => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /answered 502 with an unexpected reply: \{"message":"Internal Server Error"\}/)
      assert.doesNotMatch(error.stderr, /TypeError|Cannot read properties/)
      return true
    })
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a reply that is not JSON at all is shown with its status and an excerpt', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const platform = await fakePlatform(archiveUpload({
    upload: () => ({ status: 503, raw: '<html>Service   Unavailable</html>' }),
  }))

  try {
    await assert.rejects(tokenRun(root, platform.origin), error => {
      assert.match(error.stderr, /answered 503 without a valid reply: <html>Service Unavailable<\/html>/)
      return true
    })
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

// Das hochgeladene Objekt wird von release_submit gelöscht. Geht nur die Antwort verloren, ist das
// Release trotzdem da; ein zweiter submit liefe in "No upload found". Der Abgleich über die Prüfsumme
// erkennt den Fall und meldet Erfolg.
test('a lost reply to submit counts as success when the release arrived (same checksum)', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const platform = await fakePlatform(archiveUpload({
    submit: () => ({ status: 502, raw: '{"message":"Internal Server Error"}' }),
    status: ({ uploaded }) => ({
      data: {
        release: { sourceSha256: sha256Of(uploaded) },
        job: { step: 'ensure_resources', status: 'queued', lastError: null },
        nextStep: 'Uploaded. Preparing the resources of the app.',
      },
    }),
  }))

  try {
    const { stdout } = await tokenRun(root, platform.origin)

    assert.match(stdout, /reply was lost, but the release is there/)
    assert.match(stdout, /Preparing the resources of the app/)
    assert.equal(platform.calls.filter(call => call === 'submit').length, 1, 'no second submit')
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a failed submit stays an error when the status shows a different checksum', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const platform = await fakePlatform(archiveUpload({
    submit: () => ({ status: 400, data: { error: 'A source ZIP of at most 5 MiB is required.' } }),
    status: () => ({ data: { release: { sourceSha256: 'e'.repeat(64) } } }),
  }))

  try {
    await assert.rejects(tokenRun(root, platform.origin), error => {
      assert.equal(error.code, 1)
      assert.match(error.stderr, /A source ZIP of at most 5 MiB is required/)
      return true
    })
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a release with a failed job does not count as arrived, so a retry builds again', async () => {
  const root = await repository({ 'server.mjs': 'export {}' })
  const platform = await fakePlatform(archiveUpload({
    submit: () => ({ status: 502, raw: '{"message":"Internal Server Error"}' }),
    status: ({ uploaded }) => ({
      data: { release: { sourceSha256: sha256Of(uploaded) }, job: { step: 'ensure_resources', status: 'dead', lastError: 'boom' } },
    }),
  }))

  try {
    await assert.rejects(tokenRun(root, platform.origin), error => /unexpected reply/.test(error.stderr))
  } finally {
    platform.close()
    await rm(root, { recursive: true, force: true })
  }
})
