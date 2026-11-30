import { createHash } from 'node:crypto'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { unzipSync, zipSync } from 'fflate'
import { chooseBuildPath } from './buildPath.mjs'

// Lambda startet diese Datei. Der Lambda Web Adapter (Layer) leitet die Aufrufe an den Port der App.
export const startFile = 'run.sh'

// Ein festes Datum macht das Paket reproduzierbar: gleiche Quellen, gleiche Prüfsumme. Daran
// erkennt der Worker, ob die Funktion diesen Stand schon trägt.
const fileTime = new Date(2000, 0, 1)
const unix = 3
const regularFile = 0o100644
const executableFile = 0o100755

const attributes = mode => (mode << 16) >>> 0

export function buildZipPackage(archive) {
  const files = unzipSync(archive)
  const packageJson = files['package.json'] ? Buffer.from(files['package.json']).toString() : null
  const path = chooseBuildPath(Object.keys(files), packageJson)
  if (path.runtime !== 'zip') {
    throw new Error(`The release cannot be published without a build: ${path.reason}`)
  }

  const entries = {}
  for (const name of Object.keys(files).sort()) {
    entries[name] = [files[name], { mtime: fileTime, os: unix, attrs: attributes(regularFile) }]
  }
  // Die Startdatei erzeugt die Plattform. Eine gleichnamige Datei der App wird ersetzt.
  entries[startFile] = [
    Buffer.from(`#!/bin/sh\nexec node ${path.entry}\n`),
    { mtime: fileTime, os: unix, attrs: attributes(executableFile) },
  ]

  const zip = Buffer.from(zipSync(entries, { level: 6 }))
  const hash = createHash('sha256').update(zip).digest()
  return {
    zip,
    digest: `sha256:${hash.toString('hex')}`,
    codeSha256: hash.toString('base64'),
  }
}

// Holt das freigegebene Archiv und macht daraus das Lambda-Paket. Nichts aus der App wird dabei
// ausgeführt: Die Dateien werden nur umgepackt.
export class ZipPackages {
  constructor(config, s3) {
    this.bucket = config.releaseSourceBucket
    // S3 bleibt beim Standard-Endpunkt: Der Gateway-Endpunkt der VPC greift nur dort.
    this.s3 = s3 ?? new S3Client({ region: config.region })
    this.latest = null
  }

  // Der Worker fragt denselben Release während des Wartens mehrmals an. Das letzte Paket bleibt
  // deshalb im Speicher.
  async load(release) {
    if (this.latest?.releaseId === release.id) {
      return this.latest.pack
    }

    const object = await this.s3.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: release.sourceKey,
      VersionId: release.sourceVersion,
    }), { abortSignal: AbortSignal.timeout(20_000) })
    const pack = buildZipPackage(Buffer.from(await object.Body.transformToByteArray()))

    this.latest = { releaseId: release.id, pack }
    return pack
  }
}
