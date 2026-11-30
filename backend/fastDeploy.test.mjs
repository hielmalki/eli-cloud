import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { unzipSync, zipSync } from 'fflate'
import { S3Client } from '@aws-sdk/client-s3'
import { chooseBuildPath } from './buildPath.mjs'
import { LambdaDeployments } from './lambdaDeployments.mjs'
import { inspectArchive } from './releaseReviews.mjs'
import { checkFiles, StaticDeploys } from './staticDeploys.mjs'
import { buildZipPackage } from './zipPackage.mjs'

const server = JSON.stringify({ scripts: { start: 'node server.mjs' } })
const withDependency = JSON.stringify({ scripts: { start: 'node server.mjs' }, dependencies: { express: '^5' } })
const archive = files => Buffer.from(zipSync(Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path, Buffer.from(text)]),
)))

test('a Node server without a build takes the fast path', () => {
  assert.deepEqual(chooseBuildPath(['package.json', 'server.mjs'], server), { runtime: 'zip', entry: 'server.mjs' })
  const bundled = ['package.json', 'server.mjs', 'node_modules/express/index.js']
  assert.equal(chooseBuildPath(bundled, withDependency).runtime, 'zip')
})

test('anything that needs a build goes to the image build', () => {
  const paths = ['package.json', 'server.mjs']
  const manifest = extra => JSON.stringify({ scripts: { start: 'node server.mjs' }, ...extra })
  const cases = [
    [paths, null],
    [paths, withDependency],
    [[...paths, 'Dockerfile'], server],
    [paths, manifest({ scripts: { start: 'node server.mjs', build: 'tsc' } })],
    [paths, manifest({ scripts: { start: 'next start' } })],
    [paths, manifest({ scripts: { start: 'node server.mjs; rm -rf /' } })],
    [paths, manifest({ scripts: { start: 'node ../server.mjs' } })],
    [paths, manifest({ engines: { node: '>=24' } })],
    [[...paths, 'node_modules/sharp/build/sharp.node'], withDependency],
  ]
  for (const [list, packageJson] of cases) {
    assert.equal(chooseBuildPath(list, packageJson).runtime, 'image', `${list} ${packageJson}`)
  }
})

test('the server accepts node_modules only for the fast path', () => {
  const files = { 'package.json': withDependency, 'server.mjs': 'x', 'node_modules/express/index.js': 'x' }
  assert.equal(inspectArchive(archive(files)).runtime, 'zip')
  assert.equal(inspectArchive(archive({ 'server.mjs': 'x' })).runtime, 'image')
  assert.throws(() => inspectArchive(archive({ 'server.mjs': 'x', 'node_modules/a/i.js': 'x' })), { status: 422 })
  assert.throws(() => inspectArchive(archive({ ...files, 'node_modules/a/.env': 'x' })), { status: 422 })
})

test('the Lambda package is reproducible and has an executable start file', () => {
  const source = archive({ 'package.json': server, 'server.mjs': 'x', 'run.sh': 'evil' })
  const pack = buildZipPackage(source)

  assert.equal(pack.digest, buildZipPackage(source).digest)
  assert.equal(Buffer.from(unzipSync(pack.zip)['run.sh']).toString(), '#!/bin/sh\nexec node server.mjs\n')
  // Das zentrale Verzeichnis nennt Unix-Rechte: 0755 für die Startdatei.
  const name = pack.zip.lastIndexOf('run.sh')
  assert.equal(pack.zip.readUInt32LE(name - 46 + 38) >>> 16, 0o100755)
})

test('a ZIP app gets its own arm64 function with the web adapter', async () => {
  const sent = []
  const lambda = {
    send: async command => {
      sent.push(command)
      if (command.constructor.name === 'GetFunctionCommand') {
        throw Object.assign(new Error('missing'), { name: 'ResourceNotFoundException' })
      }
      return {}
    },
  }
  const pool = { query: async () => ({ rows: [{ id: 'd1', lambdaVersion: null }] }) }
  const config = { region: 'eu-central-1', awsAccountId: '123456789012', lambdaAdapterLayerArn: 'layer-arn' }
  const deployments = new LambdaDeployments(pool, config, lambda)

  const result = await deployments.publish({
    release: { id: 'r1', projectId: 'p1', runtime: 'zip' },
    resources: { executionRoleArn: 'role', logGroupName: '/aws/lambda/ssc-app-p1' },
    pack: { zip: Buffer.from('zip'), codeSha256: 'hash', digest: 'sha256:00' },
  })

  assert.equal(result.state, 'waiting')
  const created = sent.at(-1).input
  assert.equal(created.FunctionName, 'ssc-app-p1-zip')
  assert.equal(created.PackageType, 'Zip')
  assert.equal(created.Handler, 'run.sh')
  assert.deepEqual(created.Architectures, ['arm64'])
  assert.deepEqual(created.Layers, ['layer-arn'])
  assert.equal(created.Environment.Variables.AWS_LAMBDA_EXEC_WRAPPER, '/opt/bootstrap')
  assert.equal(created.LoggingConfig.LogGroup, '/aws/lambda/ssc-app-p1')
})

const file = (path, text) => ({
  path,
  sha256: createHash('sha256').update(text).digest('hex'),
  bytes: Buffer.byteLength(text),
})

test('the static file list is checked and gets a stable checksum', () => {
  const files = [file('b.css', 'b'), file('index.html', 'a')]

  assert.equal(checkFiles(files).sha256, checkFiles(files.toReversed()).sha256)
  for (const bad of [[], [file('../x', 'a')], [file('.env', 'a')], [file('a', 'a'), file('a', 'b')]]) {
    assert.throws(() => checkFiles(bad), { status: 422 })
  }
  assert.throws(() => checkFiles([{ ...file('a', 'a'), bytes: 5 * 1024 * 1024 }]), { status: 422 })
})

test('only missing contents get an upload address, and its signature pins the checksum', async () => {
  const stored = file('old.css', 'old')
  const fresh = file('index.html', 'new')
  const s3 = new S3Client({
    region: 'eu-central-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
  const platform = {
    pool: { connect: async () => ({ query: async () => ({ rows: [] }), release() {} }) },
    releaseReviews: { verifiedProject: async () => ({ project: { id: 'p1' } }) },
  }
  const deploys = new StaticDeploys(platform, { releaseSourceBucket: 'bucket' }, s3)
  deploys.stored = async () => new Set([stored.sha256])

  const { uploads } = await deploys.prepare('token', [stored, fresh, { ...fresh, path: 'copy.html' }])

  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].sha256, fresh.sha256)
  const url = new URL(uploads[0].url)
  assert.match(url.pathname, new RegExp(`projects/p1/blobs/${fresh.sha256}$`))
  assert.match(url.searchParams.get('X-Amz-SignedHeaders'), /x-amz-checksum-sha256/)
  assert.doesNotMatch(url.search, /x-amz-checksum-crc32/i)
})
