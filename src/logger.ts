// A small logger for the browser console, mirroring backend/logger.mjs: the same
// level names, module-scoped child loggers, and the same redaction rules. It never
// sends anything over the network — logs stay in this browser's console and in the
// in-memory ring buffer exposed as window.sscLogs() for debugging.
type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'

const LEVELS: Record<Level, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 }

// The browser console only has four methods; trace and fatal map onto the nearest one.
const CONSOLE_METHOD: Record<Level, 'debug' | 'info' | 'warn' | 'error'> = {
  trace: 'debug', debug: 'debug', info: 'info', warn: 'warn', error: 'error', fatal: 'error',
}

// Outside development, only warnings and errors reach the console, so a normal
// session stays quiet; window.sscLogs() below still returns everything.
const consoleThreshold = import.meta.env.DEV ? LEVELS.debug : LEVELS.warn

const REDACTED = '[redacted]'
const SENSITIVE_KEY_MARKERS = [
  'password', 'secret', 'token', 'authorization', 'cookie', 'credential', 'srp', 'session',
  'databaseurl', 'connectionstring',
]
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase()
  return SENSITIVE_KEY_MARKERS.some((marker) => lower.includes(marker))
}

function maskEmail(value: string): string {
  const at = value.indexOf('@')
  if (at <= 0) return value
  return `${value[0]}***${value.slice(at)}`
}

// Removes anything that looks like a secret and masks email addresses, the same
// rules as the backend logger, so a field is never readable in one place and
// redacted in the other. Depth and array length are capped for the same reason.
function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]'
  if (typeof value === 'string') return EMAIL_PATTERN.test(value) ? maskEmail(value) : value
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1))
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = isSensitiveKey(key) ? REDACTED : redact(item, depth + 1)
    }
    return result
  }
  return value
}

// Keeps only what is safe and useful to log from an Error: its type, message, stack,
// and — for the errors api.ts and authService.ts throw — the HTTP status and the
// backend's request id, so a browser log line can be matched to a backend one.
function serializeError(error: unknown) {
  if (!(error instanceof Error)) return redact(error)
  const withExtras = error as Error & { status?: number; requestId?: string }
  return { name: error.name, message: error.message, status: withExtras.status, requestId: withExtras.requestId, stack: error.stack }
}

type LogRecord = {
  time: string
  level: Level
  name: string
  msg: string
  err?: ReturnType<typeof serializeError>
  [field: string]: unknown
}

const MAX_ENTRIES = 200
const buffer: LogRecord[] = []

type Fields = Record<string, unknown> & { error?: unknown }

class Logger {
  constructor(private name: string, private fields: Fields = {}) {}

  // A named logger for one module or component, e.g. logger.child('api').
  child(name: string, fields: Fields = {}): Logger {
    return new Logger(name, { ...this.fields, ...fields })
  }

  // The same logger with extra fields bound to every future line, e.g. a request id.
  with(fields: Fields): Logger {
    return new Logger(this.name, { ...this.fields, ...fields })
  }

  trace(msg: string, fields?: Fields) { this.write('trace', msg, fields) }
  debug(msg: string, fields?: Fields) { this.write('debug', msg, fields) }
  info(msg: string, fields?: Fields) { this.write('info', msg, fields) }
  warn(msg: string, fields?: Fields) { this.write('warn', msg, fields) }
  error(msg: string, fields?: Fields) { this.write('error', msg, fields) }
  fatal(msg: string, fields?: Fields) { this.write('fatal', msg, fields) }

  private write(level: Level, msg: string, fields: Fields = {}) {
    const { error, ...rest } = { ...this.fields, ...fields }
    // The logger's own fields are spread last, so a caller-supplied field with the
    // same name (e.g. { name: error.name }) can never shadow the module name.
    const record: LogRecord = {
      ...(redact(rest) as Record<string, unknown>),
      time: new Date().toISOString(),
      level,
      name: this.name,
      msg,
      err: error !== undefined ? serializeError(error) : undefined,
    }

    buffer.push(record)
    if (buffer.length > MAX_ENTRIES) buffer.shift()

    if (LEVELS[level] < consoleThreshold) return
    const { time, name, msg: text } = record
    console[CONSOLE_METHOD[level]](`[${time}] ${level.toUpperCase()} ${name}: ${text}`, record)
  }
}

export const logger = new Logger('app')

function sscLogs(minLevel?: Level): LogRecord[] {
  if (!minLevel) return [...buffer]
  const minRank = LEVELS[minLevel]
  return buffer.filter((record) => LEVELS[record.level] >= minRank)
}
sscLogs.clear = () => { buffer.length = 0 }

declare global {
  interface Window {
    sscLogs: typeof sscLogs
  }
}
window.sscLogs = sscLogs
