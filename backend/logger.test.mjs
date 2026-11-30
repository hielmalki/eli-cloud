import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  cleanupOldLogs, createLogger, formatJson, formatReadable, redact, requestContext, serializeError, traceStep,
} from './logger.mjs'

function capture() {
  const records = []
  return { records, write: (record) => records.push(record) }
}

test('a logger below the configured level writes nothing', () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  // The default threshold outside production is debug, so trace is filtered out.
  log.trace('ignored')
  log.debug('kept')
  assert.equal(records.length, 1)
  assert.equal(records[0].msg, 'kept')
})

test('every level at or above the default threshold reaches the sink', () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  // The default threshold outside production is debug, so trace is excluded here too.
  for (const level of ['debug', 'info', 'warn', 'error', 'fatal']) log[level](level)
  assert.deepEqual(records.map((r) => r.level), ['debug', 'info', 'warn', 'error', 'fatal'])
})

test('child binds a name and with binds extra fields', () => {
  const { records, write } = capture()
  const log = createLogger('app', {}, write).child('Platform').with({ userId: 'u1' })
  log.info('overview loaded', { projects: 3 })
  assert.equal(records[0].name, 'Platform')
  assert.equal(records[0].userId, 'u1')
  assert.equal(records[0].projects, 3)
})

test('an Error field is serialised with name, message, code and stack', () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  const error = Object.assign(new Error('permission denied for table projects'), { code: '42501' })
  log.error('overview failed', { error })
  assert.equal(records[0].err.name, 'Error')
  assert.equal(records[0].err.message, 'permission denied for table projects')
  assert.equal(records[0].err.code, '42501')
  assert.match(records[0].err.stack, /^Error: permission denied for table projects/)
})

test('the request id from AsyncLocalStorage is attached automatically', () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  requestContext.run({ requestId: 'a3fd5b9b' }, () => log.info('inside a request'))
  log.info('outside a request')
  assert.equal(records[0].requestId, 'a3fd5b9b')
  assert.equal(records[1].requestId, undefined)
})

test('a field named like one of the logger\'s own, e.g. name, never shadows it', () => {
  const { records, write } = capture()
  const log = createLogger('Platform', {}, write)
  // app.mjs's error middleware logs error.name as a field; it must not overwrite the module name.
  log.debug('expected request failure', { name: 'NotAuthorizedException', status: 401 })
  assert.equal(records[0].name, 'Platform')
  assert.equal(records[0].status, 401)
})

test('an explicit requestId field wins over the ambient one', () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  requestContext.run({ requestId: 'ambient' }, () => log.info('explicit wins', { requestId: 'explicit' }))
  assert.equal(records[0].requestId, 'explicit')
})

test('redact masks secret-looking keys and email addresses, and limits depth', () => {
  const result = redact({
    password: 'hunter2',
    sessionCookie: 'abc',
    email: 'owner@example.test',
    nested: { token: 'xyz', ok: 'fine' },
    deep: { a: { b: { c: { d: { e: 'too deep' } } } } },
  })
  assert.equal(result.password, '[redacted]')
  assert.equal(result.sessionCookie, '[redacted]')
  assert.equal(result.email, 'o***@example.test')
  assert.equal(result.nested.token, '[redacted]')
  assert.equal(result.nested.ok, 'fine')
  assert.equal(result.deep.a.b.c.d, '[truncated]')
})

test('serializeError redacts a non-Error value instead of throwing', () => {
  assert.deepEqual(serializeError({ password: 'x' }), { password: '[redacted]' })
})

test('formatJson produces one flat, parseable object with an ISO timestamp', () => {
  const text = formatJson({ time: new Date('2026-11-08T20:15:03.412Z'), level: 'error', name: 'Platform', msg: 'failed', requestId: 'r1' })
  const parsed = JSON.parse(text)
  assert.equal(parsed.time, '2026-11-08T20:15:03.412Z')
  assert.equal(parsed.level, 'error')
  assert.equal(parsed.name, 'Platform')
  assert.equal(parsed.requestId, 'r1')
})

test('formatReadable without color stays plain text', () => {
  const text = formatReadable({ time: new Date('2026-11-08T20:15:03.412Z'), level: 'info', name: 'Platform', msg: 'overview loaded', requestId: 'r1', projects: 3 })
  assert.equal(text, '[2026-11-08 20:15:03.412] INFO  Platform: overview loaded\n  requestId=r1 projects=3')
})

test('cleanupOldLogs removes only files past the retention window', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ssc-logs-'))
  const now = new Date('2026-11-08T00:00:00.000Z')
  const oldFile = join(directory, 'ssc-2026-10-01.log')
  const recentFile = join(directory, 'ssc-2026-11-07.log')
  const unrelatedFile = join(directory, 'notes.txt')
  await Promise.all([oldFile, recentFile, unrelatedFile].map((path) => writeFile(path, 'x')))
  const old = new Date('2026-10-01T00:00:00.000Z')
  const recent = new Date('2026-11-07T00:00:00.000Z')
  await utimes(oldFile, old, old)
  await utimes(recentFile, recent, recent)

  await cleanupOldLogs(directory, 14, now)

  await assert.rejects(readFile(oldFile))
  await assert.doesNotReject(readFile(recentFile))
  await assert.doesNotReject(readFile(unrelatedFile))
})

test('cleanupOldLogs does nothing when the directory does not exist yet', async () => {
  await assert.doesNotReject(cleanupOldLogs('/does/not/exist', 14))
})

test('traceStep logs one ok line with the duration and returns the result', async () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)

  const result = await traceStep(log, 's3.GetObject', { releaseId: 'r1' }, async () => 42)

  assert.equal(result, 42)
  assert.equal(records.length, 1)
  assert.equal(records[0].level, 'info')
  assert.equal(records[0].api, 's3.GetObject')
  assert.equal(records[0].outcome, 'ok')
  assert.equal(records[0].releaseId, 'r1')
  assert.equal(typeof records[0].ms, 'number')
})

test('traceStep logs a failure with the error and rethrows it', async () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  const boom = new Error('boom')

  await assert.rejects(traceStep(log, 'codebuild.StartBuild', { releaseId: 'r1' }, async () => { throw boom }), boom)

  assert.equal(records[0].level, 'error')
  assert.equal(records[0].outcome, 'failed')
  assert.equal(records[0].err.message, 'boom')
})

test('traceStep logs an error with a 4xx status as a warning', async () => {
  const { records, write } = capture()
  const log = createLogger('Test', {}, write)
  const rejected = Object.assign(new Error('no'), { status: 404 })

  await assert.rejects(traceStep(log, 'x', {}, async () => { throw rejected }))

  assert.equal(records[0].level, 'warn')
})
