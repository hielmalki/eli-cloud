// Ausliefern statischer Apps: Welche Datei gehört zu einer Anfrage, und woher kommt ihr Inhalt.
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'

const contentTypes = {
  avif: 'image/avif',
  css: 'text/css; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  gif: 'image/gif',
  html: 'text/html; charset=utf-8',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  otf: 'font/otf',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  txt: 'text/plain; charset=utf-8',
  wasm: 'application/wasm',
  webm: 'video/webm',
  webmanifest: 'application/manifest+json',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  xml: 'application/xml; charset=utf-8',
}

export function contentTypeFor(path) {
  const extension = path.split('.').at(-1).toLowerCase()
  return Object.hasOwn(contentTypes, extension) ? contentTypes[extension] : 'application/octet-stream'
}

// Reihenfolge wie bei üblichen Static-Hostern: genaue Datei, Ordner mit index.html, Pfad plus
// ".html". Ein Pfad ohne Dateiendung fällt auf die Startseite zurück, damit Seiten einer
// Single-Page-App auch beim Neuladen funktionieren.
export function findStaticFile(files, requestPath) {
  let decoded
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }

  const path = decoded.replace(/^\/+/, '')
  const folder = path === '' || path.endsWith('/') ? path : `${path}/`
  const candidates = [path, `${folder}index.html`, `${path}.html`]
  if (!path.split('/').at(-1).includes('.')) {
    candidates.push('index.html')
  }

  // Object.hasOwn: Der Pfad stammt vom Browser und darf keine Eigenschaften wie "constructor" treffen.
  const found = candidates.find(candidate => Object.hasOwn(files, candidate))
  return found === undefined ? null : { path: found, ...files[found] }
}

export const blobKey = (projectId, sha256) => `projects/${projectId}/blobs/${sha256}`

// Liest Dateiinhalte. Ein Blob ändert sich nie, sein Name ist seine Prüfsumme. Kleine Blobs bleiben
// deshalb im Speicher der warmen Instanz.
export class StaticBlobs {
  constructor(config, s3, { cacheBytes = 32 * 1024 * 1024 } = {}) {
    this.bucket = config.releaseSourceBucket
    this.s3 = s3 ?? new S3Client({ region: config.region })
    this.cacheBytes = cacheBytes
    this.cache = new Map()
    this.cached = 0
  }

  async read(projectId, sha256) {
    const key = blobKey(projectId, sha256)
    const hit = this.cache.get(key)
    if (hit) {
      return hit
    }

    const object = await this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(8_000) },
    )
    const body = Buffer.from(await object.Body.transformToByteArray())

    // Der älteste Eintrag geht zuerst.
    while (this.cache.size && this.cached + body.length > this.cacheBytes) {
      const [oldest, value] = this.cache.entries().next().value
      this.cache.delete(oldest)
      this.cached -= value.length
    }
    if (body.length <= this.cacheBytes) {
      this.cache.set(key, body)
      this.cached += body.length
    }
    return body
  }
}
