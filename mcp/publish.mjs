#!/usr/bin/env node
// Das Werkzeug von eli Cloud für Agents: anmelden, Projekt wählen und mit einem Befehl veröffentlichen.
//   node eli.mjs status
//   node eli.mjs login --request "<Name des Agents>"   dann: login --check <Ticket>
//   node eli.mjs logout
//   node eli.mjs projects
//   node eli.mjs create "<Name>" [--folder <App-Ordner>]
//   node eli.mjs link <Projekt-ID> [--folder <App-Ordner>]
//   node eli.mjs deploy [App-Ordner] [--project <ID>]
//   node eli.mjs deploy <App-Ordner> --token <Token aus dem MCP-Werkzeug deploy>
//   --static <Ordner>  nur diesen Ordner als statische App veröffentlichen
//   --url <Adresse>    Server überschreiben (lokale Entwicklung)
// Nur packen, nichts hochladen:  node eli.mjs <App-Ordner> --out <Ziel-ZIP>
//
// Drei Wege, vom schnellsten zum langsamsten:
//   static  Nur Dateien. Hochgeladen wird, was der Plattform noch fehlt.
//   zip     Node-Server ohne Build. Seine Pakete werden hier installiert und mitgeschickt.
//   image   Alles andere. Die Plattform baut ein Container-Image.
//
// Das Skript hat bewusst keine Abhängigkeiten: Der Server liefert es unter
// /api/releases/eli.mjs aus, und der Agent führt es auf dem Rechner des Nutzers aus.
// Die Ausschlussregeln stehen identisch in mcp/releaseArchive.mjs und die Wahl des Weges in
// backend/buildPath.mjs; der Server prüft jeden Upload damit erneut.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { crc32, deflateRawSync } from 'node:zlib'

const exec = promisify(execFile)
const maxArchiveBytes = 5 * 1024 * 1024
const maxSourceBytes = 20 * 1024 * 1024
const maxFiles = 1000
const maxNodeArchiveBytes = 20 * 1024 * 1024
const maxNodeSourceBytes = 60 * 1024 * 1024
const maxNodeFiles = 5000
const maxStaticFileBytes = 4 * 1024 * 1024
const parallelUploads = 12
const zipNodeMajor = 22
// Verknüpft den App-Ordner mit seinem Projekt. Die Datei gehört nicht zur App.
const linkFile = '.eli-cloud.json'

function allowedSourcePath(path) {
  return path.split('/').every(part =>
    part && part !== '.' && part !== '..' &&
    // eslint-disable-next-line no-control-regex
    !/[\\:\x00-\x1f\x7f]/.test(part) &&
    !/^(\.git|\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.aws|\.codex|\.data|node_modules|id_(rsa|dsa|ecdsa|ed25519))$/i.test(part) &&
    !/\.(pem|key|p12|pfx|sqlite3?|db|bak)$/i.test(part),
  )
}

// Ein festes Datum macht das Archiv reproduzierbar: gleicher Inhalt, gleiche Prüfsumme.
const dosTime = 0
const dosDate = ((2000 - 1980) << 9) | (1 << 5) | 1

function zip(files) {
  const parts = []
  const directory = []
  let offset = 0

  for (const [name, contents] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf8')
    const packed = deflateRawSync(contents)
    const checksum = crc32(contents)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(contents.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    parts.push(local, nameBytes, packed)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt16LE(dosTime, 12)
    entry.writeUInt16LE(dosDate, 14)
    entry.writeUInt32LE(checksum, 16)
    entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt32LE(contents.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt32LE(offset, 42)
    directory.push(entry, nameBytes)

    offset += local.length + nameBytes.length + packed.length
  }

  const directoryBytes = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)

  return Buffer.concat([...parts, directoryBytes, end])
}

// Ordner, die nur Gebautes oder Zwischenstände enthalten. Ohne Git gibt es keine .gitignore,
// die sie ausschließt. Geheimnisse und node_modules fängt allowedSourcePath bereits ab.
const generatedFolders = new Set(['dist', 'build', '.next', '.nuxt', '.cache', 'coverage', '.turbo', '.venv', '__pycache__', '.DS_Store'])

// Alle Dateien unterhalb des Ordners, relativ und mit "/" getrennt. Symbolische Links sind
// wie im Git-Weg verboten, damit nichts außerhalb des Ordners ins Archiv gelangt.
async function listFolder(root, folder = '', skipped = generatedFolders) {
  const found = []
  const entries = await readdir(join(root, folder), { withFileTypes: true })
  for (const entry of entries) {
    if (skipped.has(entry.name)) continue

    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (!allowedSourcePath(path)) continue

    if (entry.isDirectory()) {
      found.push(...await listFolder(root, path, skipped))
    } else if (entry.isFile()) {
      found.push(path)
    } else {
      throw new Error(`Release source must contain regular files only: ${path}`)
    }
  }
  return found
}

// Mit Git gibt die Dateiliste .gitignore vor: getrackte und neue, nicht ignorierte Dateien, also
// der aktuelle Arbeitsstand inklusive nicht committeter Änderungen. Ohne Git (eine frisch erzeugte
// App ist oft noch kein Repository) zählt der Ordnerinhalt.
async function listSource(root) {
  let prefix
  try {
    prefix = (await exec('git', ['rev-parse', '--show-prefix'], { cwd: root })).stdout.trim()
  } catch {
    return { paths: await listFolder(root), source: 'folder' }
  }
  if (prefix) {
    throw new Error('Pass the root of the app Git repository.')
  }

  const listing = await exec(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, maxBuffer: 1024 * 1024 },
  )
  return { paths: listing.stdout.split('\0').filter(allowedSourcePath), source: 'git' }
}

// Liest die Dateien ein. Fehlende (im Index, aber gelöscht) fallen weg, symbolische Links sind verboten.
async function readFiles(root, paths, { fileLimit, byteLimit, limitMessage }) {
  const files = {}
  let bytes = 0
  for (const path of paths) {
    const file = join(root, path)
    const info = await lstat(file).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!info) continue
    if (!info.isFile() || await realpath(file) !== file) {
      throw new Error(`Release source must contain regular files only: ${path}`)
    }

    bytes += info.size
    if (Object.keys(files).length >= fileLimit || bytes > byteLimit) {
      throw new Error(limitMessage)
    }
    files[path] = await readFile(file)
  }
  return files
}

const readIfPresent = path => readFile(path, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return null
  throw error
})

async function readManifest(root) {
  const text = await readIfPresent(join(root, 'package.json'))
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

// Läuft die App als Node-Server ohne Build? Dieselben Regeln wie in backend/buildPath.mjs.
function zipCandidate(manifest, paths) {
  const entry = /^node\s+(?:\.\/)?([\w-][\w./-]*\.[cm]?js)$/.exec(manifest?.scripts?.start?.trim() ?? '')?.[1]
  const wantedMajor = /\d+/.exec(manifest?.engines?.node ?? '')?.[0]
  return Boolean(entry)
    && paths.includes(entry)
    && !paths.includes('Dockerfile')
    && !paths.includes('railpack.json')
    && !['preinstall', 'install', 'postinstall', 'prestart', 'build'].some(name => manifest.scripts[name])
    && !manifest.workspaces
    && !(wantedMajor && Number(wantedMajor) > zipNodeMajor)
}

// Pakete, die an Betriebssystem oder Prozessor gebunden sind oder beim Installieren Code ausführen
// wollen, dürfen nicht von diesem Rechner stammen. Sie installiert der Build der Plattform.
function needsPlatformBuild(lock) {
  return Object.entries(lock.packages ?? {}).some(([path, info]) =>
    path && !info.dev && (info.hasInstallScript || info.os || info.cpu || info.link))
}

async function listDependencies(root, folder) {
  const found = []
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    // .bin enthält nur Verknüpfungen für die Kommandozeile, die Lambda nicht braucht.
    if (entry.name === '.bin' || entry.name === '.package-lock.json') continue

    const path = `${folder}/${entry.name}`
    if (!allowedSourcePath(path.replaceAll('node_modules', 'modules'))) continue
    if (entry.isDirectory()) {
      found.push(...await listDependencies(root, path))
    } else if (entry.isFile()) {
      found.push(path)
    } else {
      return null
    }
    if (found.includes(null)) return null
  }
  return found
}

// Installiert die Produktions-Pakete in einen eigenen Ordner, ohne Installations-Skripte. Das
// node_modules der App bleibt unberührt. Null heißt: Diese App braucht den Build der Plattform.
async function installDependencies(root) {
  const lockText = await readIfPresent(join(root, 'package-lock.json'))
  if (lockText === null || needsPlatformBuild(JSON.parse(lockText))) return null

  const folder = await realpath(await mkdtemp(join(tmpdir(), 'ssc-deps-')))
  try {
    await copyFile(join(root, 'package.json'), join(folder, 'package.json'))
    await copyFile(join(root, 'package-lock.json'), join(folder, 'package-lock.json'))
    await exec('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: folder })
    const paths = await listDependencies(folder, 'node_modules')
    if (!paths || paths.some(path => path.endsWith('.node') || path.endsWith('/binding.gyp'))) return null

    return await readFiles(folder, paths.sort(), {
      fileLimit: maxNodeFiles,
      byteLimit: maxNodeSourceBytes,
      limitMessage: 'too large',
    })
  } catch (error) {
    process.stderr.write(`Dependencies could not be bundled (${error.message.split('\n')[0]}). The platform builds the app.\n`)
    return null
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

function archiveOf(files, source, runtime) {
  const archive = zip(files)
  const limit = runtime === 'zip' ? maxNodeArchiveBytes : maxArchiveBytes
  if (archive.length > limit) {
    throw new Error(`The ZIP exceeds the ${limit / 1024 / 1024} MiB release limit.`)
  }
  const sha256 = createHash('sha256').update(archive).digest('hex')
  return { kind: 'archive', runtime, archive, sha256, fileCount: Object.keys(files).length, source }
}

// Ordner, in die gängige Werkzeuge eine fertige statische Seite schreiben.
const outputFolders = ['dist', 'build', 'out']
// Dateien, an denen man eine Server-App in einer anderen Sprache erkennt.
const serverMarkers = ['Dockerfile', 'Gemfile', 'Cargo.toml', 'composer.json', 'go.mod', 'pom.xml', 'pyproject.toml', 'requirements.txt']
const serverSource = /\.(py|rb|php|go|java|rs|cs)$/

// Im Zweifel nicht statisch: Sonst läge der Quellcode eines Servers als Webseite offen.
function looksLikeServer(manifest, paths) {
  return paths.some(path => serverMarkers.includes(path) || serverSource.test(path))
    || Boolean(manifest && (manifest.main || paths.some(path => /^server\.[cm]?[jt]s$/.test(path))))
}

// Versteckte Ordner und Dateien gehören nicht auf eine Webseite.
const publicPath = path => path.split('/').every(part => !part.startsWith('.') || part === '.well-known')

async function staticPlan(root, paths, source) {
  const files = await readFiles(root, paths.filter(publicPath).sort(), {
    fileLimit: maxFiles,
    byteLimit: maxSourceBytes,
    limitMessage: 'A static app is limited to 1000 files and 20 MiB.',
  })
  if (!files['index.html']) {
    throw new Error('A static app needs an index.html in its folder.')
  }
  const large = Object.keys(files).find(path => files[path].length > maxStaticFileBytes)
  if (large) {
    throw new Error(`A static file is limited to 4 MiB: ${large}`)
  }
  return { kind: 'static', files, fileCount: Object.keys(files).length, source }
}

// Der Build der App läuft hier auf dem Rechner des Nutzers. Seine Ausgabe geht an stderr.
async function runBuild(root) {
  process.stderr.write('Running "npm run build" ...\n')
  const { stdout, stderr } = await exec('npm', ['run', 'build'], { cwd: root, maxBuffer: 10 * 1024 * 1024 })
  process.stderr.write(stdout + stderr)
}

async function folderPlan(root, folder) {
  const target = await realpath(join(root, folder))
  if (target !== root && !target.startsWith(`${root}/`)) {
    throw new Error('The static folder must be inside the app folder.')
  }
  return staticPlan(target, await listFolder(target, '', new Set()), 'folder')
}

// Wählt den schnellsten Weg, der für diese App sicher funktioniert.
async function planRelease(repository, staticFolder) {
  const root = await realpath(repository)
  const manifest = await readManifest(root)

  if (staticFolder) {
    if (manifest?.scripts?.build) await runBuild(root)
    return folderPlan(root, staticFolder)
  }

  const listed = await listSource(root)
  const paths = [...new Set(listed.paths)].filter(path => path !== linkFile).sort()
  const dependencies = Object.keys(manifest?.dependencies ?? {})

  if (!manifest?.scripts?.start) {
    if (manifest?.scripts?.build && !paths.some(path => serverMarkers.includes(path))) {
      // Ohne installierte Pakete scheitert der Build hier. Dann baut ihn die Plattform.
      const built = await runBuild(root).then(() => true, error => {
        process.stderr.write(`The local build failed (${error.message.split('\n')[0]}). The platform builds the app.\n`)
        return false
      })
      if (built) {
        for (const folder of outputFolders) {
          if (await stat(join(root, folder, 'index.html')).catch(() => null)) {
            return folderPlan(root, folder)
          }
        }
      }
    } else if (paths.includes('index.html') && dependencies.length === 0 && !looksLikeServer(manifest, paths)) {
      return staticPlan(root, paths, listed.source)
    }
  }

  const sources = await readFiles(root, paths, {
    fileLimit: maxFiles,
    byteLimit: maxSourceBytes,
    limitMessage: 'The repository exceeds the 1000 file / 20 MiB release limit.',
  })
  if (zipCandidate(manifest, paths)) {
    if (dependencies.length === 0) return archiveOf(sources, listed.source, 'zip')

    const modules = await installDependencies(root)
    if (modules) return archiveOf({ ...sources, ...modules }, listed.source, 'zip')
  }
  return archiveOf(sources, listed.source, 'image')
}

// Die Serveradresse setzt der Ausliefer-Endpunkt anstelle des Platzhalters ein. Der Vergleich
// ist zerlegt, damit der Endpunkt ihn nicht mit ersetzt.
const DEFAULT_SERVER = '__SSC_SERVER_ORIGIN__'
const unreplacedServer = '__SSC_SERVER' + '_ORIGIN__'

class ServerError extends Error {}

// Ein kurzer Ausschnitt der Serverantwort für die Fehlermeldung, ohne Zeilenumbrüche.
const excerpt = text => text.replace(/\s+/g, ' ').trim().slice(0, 200) || '(empty)'

// Ein JSON-RPC-Aufruf an den MCP-Server, angemeldet mit dem Zugriffs-Token des Nutzers.
class McpClient {
  constructor(origin, accessToken) {
    this.endpoint = `${origin}/api/mcp`
    this.accessToken = accessToken
    this.protocolVersion = '2025-06-18'
    this.nextId = 1
  }

  async send(method, params, { notification = false } = {}) {
    const body = { jsonrpc: '2.0', method, params }
    if (!notification) {
      body.id = this.nextId
      this.nextId += 1
    }

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': this.protocolVersion,
      Authorization: `Bearer ${this.accessToken}`,
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    if (notification) {
      return null
    }

    const text = await response.text()
    let message
    try {
      message = JSON.parse(text)
    } catch {
      throw new ServerError(`The server answered ${response.status} without a valid reply: ${excerpt(text)}`)
    }
    if (message?.error) {
      throw new ServerError(message.error.message)
    }

    // Gültiges JSON ohne result und ohne error ist keine MCP-Antwort. So sieht zum Beispiel
    // {"message":"Internal Server Error"} von API Gateway aus. Ohne diese Prüfung stürzt der
    // Aufrufer mit einem TypeError ab, statt zu sagen, was der Server geantwortet hat.
    if (message?.result === undefined) {
      throw new ServerError(`The server answered ${response.status} with an unexpected reply: ${excerpt(text)}`)
    }
    return message.result
  }

  async connect() {
    const result = await this.send('initialize', {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { name: 'eli-cli', version: '2.0.0' },
    })
    this.protocolVersion = result.protocolVersion || this.protocolVersion
    await this.send('notifications/initialized', undefined, { notification: true })
  }

  // Werkzeugfehler (isError) kommen als lesbarer Text für den Nutzer zurück.
  async call(name, args = {}) {
    const result = await this.send('tools/call', { name, arguments: args })
    if (result.isError) {
      throw new ServerError(result.content?.[0]?.text || `${name} failed.`)
    }
    return result.structuredContent
  }
}

function parseArguments(argv) {
  const positional = []
  const options = {}
  for (let index = 0; index < argv.length; index += 1) {
    if (['--url', '--out', '--token', '--static', '--request', '--check', '--folder', '--project'].includes(argv[index])) {
      options[argv[index].slice(2)] = argv[index + 1]
      index += 1
    } else {
      positional.push(argv[index])
    }
  }
  return { positional, options }
}

// Nennt den Weg, wenn kein Git-Repository vorlag: Im Fehlerfall ist dann klar, was gepackt wurde.
const folderNote = source => source === 'folder' ? ' (no Git repository: used the folder contents)' : ''

// Die HTTP-Schnittstelle der Plattform für dieses Skript.
function platformApi(origin, token) {
  return async (path, body) => {
    const response = await fetch(`${origin}/api/deploys/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await response.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new ServerError(`The server answered ${response.status} without a valid reply: ${excerpt(text)}`)
    }
    if (!response.ok) {
      throw new ServerError(data?.error || `The server answered ${response.status} with an unexpected reply: ${excerpt(text)}`)
    }
    return data
  }
}

async function put(url, headers, body) {
  const stored = await fetch(url, { method: 'PUT', headers, body, signal: AbortSignal.timeout(120_000) })
  if (!stored.ok) {
    throw new ServerError(`The upload to storage failed with status ${stored.status}.`)
  }
}

function staticOutcome({ status, version, published }) {
  if (status !== 'unchanged') {
    return `Version ${version} is ready to preview. Open the project page and press Publish to put it live.`
  }
  return published
    ? `Nothing changed, version ${version} is already live.`
    : `Nothing changed, version ${version} is waiting to be published on the project page.`
}

async function publishStatic(api, plan) {
  const files = Object.entries(plan.files).map(([path, contents]) => ({
    path,
    sha256: createHash('sha256').update(contents).digest('hex'),
    bytes: contents.length,
  }))
  const contentsOf = new Map(files.map(file => [file.sha256, plan.files[file.path]]))

  const { uploads } = await api('static/prepare', { files })
  const queue = [...uploads]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await put(next.url, next.headers, contentsOf.get(next.sha256))
    }
  }
  await Promise.all(Array.from({ length: parallelUploads }, worker))

  const result = await api('static/finish', { files })
  return [
    `Static app: ${files.length} files, ${uploads.length} uploaded.`,
    staticOutcome(result),
    `Project page: ${result.projectUrl}`,
  ]
}

// Der Stand des Releases, lesend. Ein Fehler beim Lesen ändert nichts am Release.
async function readStatus(api) {
  try {
    return await api('status')
  } catch {
    return null
  }
}

// Ist genau dieses Archiv beim Server angekommen? Die Prüfsumme ist dieselbe, die der Server als
// source_sha256 speichert. Ein gescheiterter Auftrag zählt nicht: Dann hat der Upload nichts in Gang
// gesetzt, und ein erneuter Befehl muss neu veröffentlichen.
function arrived(status, sha256) {
  const failed = ['failed', 'dead'].includes(status?.job?.status)
  return status?.release?.sourceSha256 === sha256 && !failed
}

const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

// Die Vorschau einer ZIP-App steht in Sekunden. Auf sie wartet das Skript, auf einen Image-Build nicht.
async function waitUntilSettled(api, status) {
  const deadline = Date.now() + 90_000
  let current = status
  while (Date.now() < deadline && !current?.appLive && !['done', 'failed', 'dead', 'superseded'].includes(current?.job?.status)) {
    await pause(1000)
    current = await readStatus(api) ?? current
  }
  return current
}

async function publishArchive(api, plan) {
  const target = await api('upload', {})
  await put(target.uploadUrl, { 'Content-Type': target.contentType }, plan.archive)

  // submit löscht die hochgeladene Datei. Ein zweiter Aufruf liefe deshalb in "No upload found"
  // und taugt nicht als Wiederholung. Geht nur die Antwort verloren, hat der Server das Release
  // trotzdem angelegt; das zeigt der Abgleich über die Prüfsumme.
  let lostReply = false
  try {
    await api('submit', { uploadId: target.uploadId })
  } catch (error) {
    if (!arrived(await readStatus(api), plan.sha256)) {
      throw error
    }
    lostReply = true
  }

  let status = await readStatus(api)
  if (plan.runtime === 'zip' && status?.job) {
    status = await waitUntilSettled(api, status)
  }
  if (['failed', 'dead'].includes(status?.job?.status)) {
    throw new ServerError(status.nextStep)
  }

  return [
    `Uploaded ${plan.fileCount} files, ${plan.archive.length} bytes${folderNote(plan.source)}.`,
    ...(lostReply ? ["The server's reply was lost, but the release is there (checked by checksum)."] : []),
    status?.nextStep || 'The publication starts automatically.',
    ...(status?.projectUrl ? [`Project page: ${status.projectUrl}`] : []),
  ]
}

// Die Anmeldung liegt außerhalb jedes Projekts und ist nur für diesen Benutzer lesbar.
const configFolder = () => process.env.ELI_CLOUD_CONFIG_DIR || join(homedir(), '.config', 'eli-cloud')
const credentialsFile = () => join(configFolder(), 'credentials.json')

async function readJson(path) {
  const text = await readIfPresent(path)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`This file is not valid JSON: ${path}`)
  }
}

const readCredentials = async origin => (await readJson(credentialsFile()))?.[origin] ?? null

// Je Server ein Eintrag. Erst vollständig schreiben, dann umbenennen, damit nie eine halbe Datei liegt.
async function writeCredentials(origin, entry) {
  const all = await readJson(credentialsFile()) ?? {}
  if (entry) {
    all[origin] = entry
  } else {
    delete all[origin]
  }
  await mkdir(configFolder(), { recursive: true, mode: 0o700 })
  const staged = `${credentialsFile()}.${process.pid}`
  await writeFile(staged, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 })
  await rename(staged, credentialsFile())
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const text = await response.text()
  try {
    return { ok: response.ok, status: response.status, data: text ? JSON.parse(text) : {} }
  } catch {
    throw new ServerError(`The server answered ${response.status} without a valid reply: ${excerpt(text)}`)
  }
}

const serverMessage = ({ status, data }) =>
  data?.error_description || data?.error || `The server answered ${status} with an unexpected reply.`

const storedLogin = (tokens, email) => ({
  email,
  accessToken: tokens.access_token,
  refreshToken: tokens.refresh_token,
  expiresAt: Date.now() + tokens.expires_in * 1000,
})

const notSignedIn = () => new Error('Not signed in. Run: eli.mjs login --request "<your agent name>"')

// Ein gültiges Zugriffs-Token, bei Bedarf mit dem Refresh-Token erneuert.
async function accessToken(origin) {
  const login = await readCredentials(origin)
  if (!login) throw notSignedIn()
  if (login.expiresAt - 60_000 > Date.now()) return login.accessToken

  const reply = await postJson(`${origin}/api/oauth/token`, {
    grant_type: 'refresh_token',
    refresh_token: login.refreshToken,
  })
  if (reply.ok) {
    await writeCredentials(origin, storedLogin(reply.data, login.email))
    return reply.data.access_token
  }
  if (reply.data?.error !== 'invalid_grant') {
    throw new ServerError(serverMessage(reply))
  }

  // Ein gleichzeitiger Lauf kann das Token gerade erneuert haben.
  const current = await readCredentials(origin)
  if (current && current.refreshToken !== login.refreshToken) return current.accessToken
  await writeCredentials(origin, null)
  throw notSignedIn()
}

async function mcpClient(origin) {
  const client = new McpClient(origin, await accessToken(origin))
  await client.connect()
  return client
}

async function readLink(folder, origin) {
  const link = await readJson(join(folder, linkFile))
  return link?.origin === origin ? link : null
}

async function writeLink(folder, origin, project) {
  const link = { origin, projectId: project.projectId, name: project.name }
  await writeFile(join(folder, linkFile), `${JSON.stringify(link, null, 2)}\n`)
}

async function startLogin(origin, name) {
  const reply = await postJson(`${origin}/api/agent-login`, { client_name: name })
  if (!reply.ok) throw new ServerError(serverMessage(reply))
  const { url, userCode, ticket, expiresIn } = reply.data
  return [
    'Ask the user to open this link and approve it:',
    `  ${url}`,
    `Code (it must match the page): ${userCode}`,
    `The link is valid for ${Math.round(expiresIn / 60)} minutes. Check every 10 seconds:`,
    `  node ${process.argv[1]} login --check ${ticket}`,
  ]
}

async function checkLogin(origin, ticket) {
  const reply = await postJson(`${origin}/api/agent-login/check`, { ticket })
  if (!reply.ok) throw new ServerError(serverMessage(reply))
  const { status, email } = reply.data
  if (status === 'authorized') {
    await writeCredentials(origin, storedLogin(reply.data, email))
    return [`Status: authorized`, `Signed in as ${email}.`]
  }
  return [`Status: ${status}`]
}

async function showStatus(origin, folder) {
  const login = await readCredentials(origin)
  const link = await readLink(folder, origin)
  let account = 'Not signed in. Run: eli.mjs login --request "<your agent name>"'
  if (login) {
    // Prüft beim Server, ob die gespeicherte Anmeldung noch gilt.
    const current = await (await mcpClient(origin)).call('account_get_status')
    account = `Signed in as ${current.email}.`
  }
  return [
    account,
    link ? `This folder is linked to project "${link.name}" (${link.projectId}).` : 'This folder is not linked to a project.',
  ]
}

async function signOut(origin) {
  const login = await readCredentials(origin)
  if (!login) return ['Not signed in.']
  const reply = await postJson(`${origin}/api/oauth/revoke`, { token: login.refreshToken })
  if (!reply.ok) throw new ServerError(serverMessage(reply))
  await writeCredentials(origin, null)
  return ['Signed out.']
}

async function listProjects(origin) {
  const { projects } = await (await mcpClient(origin)).call('project_list')
  if (!projects.length) return ['No projects yet. Create one: eli.mjs create "<name>"']
  return projects.map(project => `${project.projectId}  ${project.name}  (${project.state})`)
}

async function createProject(origin, folder, name) {
  if (!name) throw new Error('Usage: eli.mjs create "<name>" [--folder <app folder>]')
  const existing = await readLink(folder, origin)
  if (existing) {
    throw new Error(`This folder is already linked to project "${existing.name}". Remove ${linkFile} to create another one.`)
  }
  const project = await (await mcpClient(origin)).call('project_create', { name })
  await writeLink(folder, origin, project)
  return [`Created project "${project.name}" and linked this folder.`, `Project page: ${project.pageUrl}`]
}

async function linkProject(origin, folder, projectId) {
  if (!projectId) throw new Error('Usage: eli.mjs link <project id> [--folder <app folder>]')
  const project = await (await mcpClient(origin)).call('project_get_status', { projectId })
  await writeLink(folder, origin, project)
  return [`Linked this folder to project "${project.name}".`, `Project page: ${project.pageUrl}`]
}

// Holt mit der Anmeldung des Nutzers den kurzlebigen Nachweis für genau dieses Projekt.
async function deployToken(origin, projectId) {
  const result = await (await mcpClient(origin)).call('deploy', { projectId })
  const token = /dt_[a-f0-9]{64}/.exec(result?.command ?? '')?.[0]
  if (!token) {
    throw new ServerError('The server did not return a publish token.')
  }
  return token
}

async function deploy(origin, folder, options) {
  const startedAt = Date.now()
  let projectId = options.project
  if (!options.token && !projectId) {
    projectId = (await readLink(folder, origin))?.projectId
    if (!projectId) {
      throw new Error('This folder has no project. Run: eli.mjs create "<name>"  or  eli.mjs link <project id>')
    }
  }

  // Erst packen und prüfen, dann das Token holen, damit seine Frist nicht beim Build abläuft.
  const plan = await planRelease(folder, options.static)
  const api = platformApi(origin, options.token ?? await deployToken(origin, projectId))
  const lines = plan.kind === 'static' ? await publishStatic(api, plan) : await publishArchive(api, plan)
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
  return [...lines, `Finished in ${seconds} s.`]
}

const usage = 'Usage: eli.mjs status | login | logout | projects | create | link | deploy'

async function run(positional, options) {
  const [command, argument] = positional
  const origin = (options.url || DEFAULT_SERVER).replace(/\/$/, '')
  const folder = resolve(options.folder ?? process.cwd())
  const commands = {
    status: () => showStatus(origin, folder),
    login: () => {
      if (options.check) return checkLogin(origin, options.check)
      return startLogin(origin, options.request || 'AI agent')
    },
    logout: () => signOut(origin),
    projects: () => listProjects(origin),
    create: () => createProject(origin, folder, argument),
    link: () => linkProject(origin, folder, argument),
    deploy: () => deploy(origin, resolve(argument ?? process.cwd()), options),
  }

  if (!Object.hasOwn(commands, command)) {
    throw new Error(usage)
  }
  if (origin === unreplacedServer) {
    throw new Error('Download this script from the platform (it carries the server address) or pass --url.')
  }
  return commands[command]()
}

const { positional, options } = parseArguments(process.argv.slice(2))

try {
  if (options.out) {
    const { archive, fileCount, source } = await planRelease(resolve(positional[0] ?? process.cwd()), null)
      .then(async plan => plan.kind === 'archive' ? plan : archiveOf(plan.files, plan.source, 'image'))
    await writeFile(options.out, archive)
    process.stdout.write(`Packed ${fileCount} files, ${archive.length} bytes${folderNote(source)}, to ${options.out}\n`)
  } else {
    const lines = await run(positional, options)
    process.stdout.write(`${lines.join('\n')}\n`)
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
}
