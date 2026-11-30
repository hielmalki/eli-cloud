import { appendFile, mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { styleText } from 'node:util'

// Six levels, ordered from least to most severe. A logger only writes a line
// when its level is at or above the configured threshold.
const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 }
export const LEVEL_NAMES = Object.keys(LEVELS)

const LEVEL_LABELS = { trace: 'TRACE', debug: 'DEBUG', info: 'INFO ', warn: 'WARN ', error: 'ERROR', fatal: 'FATAL' }
const LEVEL_COLORS = { trace: 'gray', debug: 'cyan', info: 'green', warn: 'yellow', error: 'red', fatal: 'magenta' }

function requireLevel(name) {
  if (!(name in LEVELS)) throw new Error(`Unknown log level "${name}". Use one of: ${LEVEL_NAMES.join(', ')}.`)
  return LEVELS[name]
}

// Carries the current request's id across async calls, so a deeply nested
// function (e.g. inside CognitoAuth or Platform) can log it without every
// signature in between having to accept and forward it.
export const requestContext = new AsyncLocalStorage()

const REDACTED = '[redacted]'
const SENSITIVE_KEY_MARKERS = [
  'password', 'secret', 'token', 'authorization', 'cookie', 'credential', 'srp', 'session',
  'databaseurl', 'connectionstring',
]
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isSensitiveKey(key) {
  const lower = key.toLowerCase()
  return SENSITIVE_KEY_MARKERS.some((marker) => lower.includes(marker))
}

function maskEmail(value) {
  const at = value.indexOf('@')
  if (at <= 0) return value
  return `${value[0]}***${value.slice(at)}`
}

// Removes anything that looks like a secret before it reaches a log line, and masks
// email addresses. Depth and array length are capped so an accidentally logged
// database row or token list cannot make a single log line unreadable.
export function redact(value, depth = 0) {
  if (depth > 4) return '[truncated]'
  if (typeof value === 'string') return EMAIL_PATTERN.test(value) ? maskEmail(value) : value
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1))
  if (value && typeof value === 'object') {
    const result = {}
    for (const [key, item] of Object.entries(value)) {
      result[key] = isSensitiveKey(key) ? REDACTED : redact(item, depth + 1)
    }
    return result
  }
  return value
}

// Keeps only what is safe and useful to log from an Error: its type, message, an
// optional error code (set by Node, pg and the AWS SDK) and the stack trace.
// The message and stack are not redacted; thrown errors in this codebase already
// carry only fixed, user-facing text or internal SDK/DB detail meant for logs only.
export function serializeError(error) {
  if (!(error instanceof Error)) return redact(error)
  return { name: error.name, message: error.message, code: error.code, stack: error.stack }
}

function formatTimestamp(time) {
  // 2026-11-08 20:15:03.412 — sorts correctly as plain text and matches the timestamp style in CloudWatch.
  const iso = time.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`
}

function formatValue(value) {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value)
}

// One line, readable in a terminal: timestamp, level, module name and message,
// then an indented line with the request id and any extra fields, then the error.
export function formatReadable(record, { color = false } = {}) {
  const { time, level, name, msg, requestId, err, ...fields } = record
  const label = LEVEL_LABELS[level]
  const lines = [`[${formatTimestamp(time)}] ${color ? styleText(LEVEL_COLORS[level], label) : label} ${name}: ${msg}`]

  const extra = { ...(requestId ? { requestId } : {}), ...fields }
  const pairs = Object.entries(extra).map(([key, value]) => `${key}=${formatValue(value)}`)
  if (pairs.length) lines.push(`  ${pairs.join(' ')}`)

  if (err) {
    lines.push(`  ${err.name}: ${err.message}`)
    if (err.stack) lines.push(err.stack.split('\n').slice(1).map((line) => `  ${line}`).join('\n'))
  }
  return lines.join('\n')
}

// One JSON object per line, for CloudWatch. Every field in `record` is included
// at the top level, so a CloudWatch Logs Insights query can filter on any of them.
export function formatJson(record) {
  const { time, ...rest } = record
  return JSON.stringify({ time: time.toISOString(), ...rest })
}

let thresholdRank = LEVELS[process.env.NODE_ENV === 'production' ? 'info' : 'debug']
let fileDirectory = null
let fileRetentionDays = 14
let warnedAboutFileLogging = false

// Deletes daily log files older than the retention window. Exported so tests can
// call it directly with a fixed `now` instead of waiting real days.
export async function cleanupOldLogs(directory, retentionDays, now = new Date()) {
  let entries
  try {
    entries = await readdir(directory)
  } catch {
    return // Nothing to clean up yet; appendToLogFile creates the directory on first write.
  }
  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000
  for (const entry of entries) {
    if (!/^ssc-\d{4}-\d{2}-\d{2}\.log$/.test(entry)) continue
    const path = join(directory, entry)
    const info = await stat(path).catch(() => null)
    if (info && info.mtimeMs < cutoff) await unlink(path).catch(() => {})
  }
}

async function appendToLogFile(text) {
  try {
    await mkdir(fileDirectory, { recursive: true })
    const fileName = `ssc-${new Date().toISOString().slice(0, 10)}.log`
    await appendFile(join(fileDirectory, fileName), `${text}\n`, 'utf8')
  } catch (error) {
    // A logger must never crash the app it is logging for. Warn once and keep
    // logging to the console without the file.
    if (warnedAboutFileLogging) return
    warnedAboutFileLogging = true
    process.stderr.write(`Could not write to ${fileDirectory}: ${error.message}\n`)
  }
}

function emit(record) {
  const inLambda = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
  const text = inLambda ? formatJson(record) : formatReadable(record, { color: process.stdout.isTTY === true })
  const stream = LEVELS[record.level] >= LEVELS.warn ? process.stderr : process.stdout
  stream.write(`${text}\n`)
  if (fileDirectory && !inLambda) void appendToLogFile(text)
}

class Logger {
  constructor(name, fields, write) {
    this.name = name
    this.fields = fields
    this.write = write
  }

  // A named logger for one module or class, e.g. logger.child('Platform').
  // Fields already bound with `with` are kept and can be overridden.
  child(name, fields = {}) {
    return new Logger(name, { ...this.fields, ...fields }, this.write)
  }

  // The same logger with extra fields bound to every future line, e.g. a request id.
  with(fields) {
    return new Logger(this.name, { ...this.fields, ...fields }, this.write)
  }

  trace(msg, fields) { this.#log('trace', msg, fields) }
  debug(msg, fields) { this.#log('debug', msg, fields) }
  info(msg, fields) { this.#log('info', msg, fields) }
  warn(msg, fields) { this.#log('warn', msg, fields) }
  error(msg, fields) { this.#log('error', msg, fields) }
  fatal(msg, fields) { this.#log('fatal', msg, fields) }

  #log(level, msg, fields = {}) {
    if (LEVELS[level] < thresholdRank) return
    const { error, requestId, ...rest } = { ...this.fields, ...fields }
    // The logger's own fields are spread last, so a caller passing e.g. { name: error.name }
    // can never shadow this line's actual timestamp, level, module name or message.
    const record = {
      ...redact(rest),
      time: new Date(),
      level,
      name: this.name,
      msg,
      requestId: requestId ?? requestContext.getStore()?.requestId,
      err: error ? serializeError(error) : undefined,
    }
    this.write(record)
  }
}

// `write` is exposed for tests, which capture structured records instead of
// parsing console or file output. Application code never needs to pass it.
export function createLogger(name, fields = {}, write = emit) {
  return new Logger(name, fields, write)
}

export const logger = createLogger('app')

// Called once at startup (backend/index.mjs, backend/lambda.mjs) after loadConfig().
// File logging is always disabled in Lambda: its filesystem is read-only outside
// /tmp, and CloudWatch already captures stdout/stderr.
export function configureLogger({ level, directory, retentionDays } = {}) {
  if (level) thresholdRank = requireLevel(level)
  if (retentionDays) fileRetentionDays = retentionDays
  const inLambda = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
  fileDirectory = inLambda ? null : (directory ?? fileDirectory)
  if (fileDirectory) void cleanupOldLogs(fileDirectory, fileRetentionDays).catch(() => {})
}

// Führt einen wichtigen Schritt aus (meist ein AWS- oder Datenbankaufruf) und schreibt dazu genau
// eine Zeile: bei Erfolg `info`, bei einem Fehler `warn` (Fehler mit 4xx-Status) oder `error`.
// So lässt sich im Log ablesen, welcher Schritt eines Release wie lange gedauert hat und wo er
// gescheitert ist. Der Fehler wird danach unverändert weitergegeben.
// `level` setzt die Stufe für den Erfolgsfall, zum Beispiel 'debug' für sehr häufige Aufrufe.
export async function traceStep(log, api, fields, work, { level = 'info' } = {}) {
  const startedAt = Date.now()
  try {
    const result = await work()
    log[level](api, { ...fields, api, outcome: 'ok', ms: Date.now() - startedAt })
    return result
  } catch (error) {
    const expected = error?.status >= 400 && error.status < 500
    log[expected ? 'warn' : 'error'](api, { ...fields, api, outcome: 'failed', ms: Date.now() - startedAt, error })
    throw error
  }
}
