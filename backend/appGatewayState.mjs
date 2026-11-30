import { createHash, randomBytes } from 'node:crypto'

const newToken = () => randomBytes(32).toString('base64url')
const hashToken = (token) => createHash('sha256').update(token).digest('hex')

const maxEntries = 1000

// Zustand des App-Gateways im Speicher. Für die lokale Entwicklung: Dort läuft genau ein Prozess.
export function createMemoryGatewayState() {
  const tickets = new Map()
  const sessions = new Map()

  function add(entries, value, ttlMs) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= Date.now()) {
        entries.delete(key)
      }
    }

    if (entries.size >= maxEntries) {
      throw Object.assign(new Error('Too many app sessions.'), { status: 429 })
    }

    const token = newToken()
    entries.set(token, { ...value, expiresAt: Date.now() + ttlMs })
    return token
  }

  function read(entries, token) {
    const entry = entries.get(token)

    if (!entry || entry.expiresAt <= Date.now()) {
      entries.delete(token)
      return null
    }

    return entry
  }

  return {
    async addTicket(value, ttlMs) {
      return add(tickets, value, ttlMs)
    },

    // Ein Ticket gilt genau einmal: Es wird beim Einlösen entfernt.
    async takeTicket(token) {
      const ticket = read(tickets, token)
      tickets.delete(token)
      return ticket
    },

    async addSession(value, ttlMs) {
      return add(sessions, value, ttlMs)
    },

    async getSession(token) {
      return read(sessions, token)
    },
  }
}

// Zustand des App-Gateways in PostgreSQL (Tabelle app_gateway_tokens). Für Lambda.
export function createPostgresGatewayState(pool) {
  async function add(kind, value, ttlMs) {
    const token = newToken()

    // Abgelaufene Zeilen werden in kleinen Paketen mit dem Schreiben entfernt, wie in postgresSessionStore.
    await pool.query(
      `WITH expired AS (
         SELECT token_hash FROM public.app_gateway_tokens
         WHERE expires_at <= now()
         ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
       ), cleanup AS (
         DELETE FROM public.app_gateway_tokens WHERE token_hash IN (SELECT token_hash FROM expired)
       )
       INSERT INTO public.app_gateway_tokens (token_hash, kind, project_id, session_ref, expires_at, deployment_id)
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5), $6)`,
      [hashToken(token), kind, value.projectId, value.sessionRef, ttlMs / 1000, value.deploymentId ?? null],
    )

    return token
  }

  const toEntry = (row) => row && {
    projectId: row.projectId,
    sessionRef: row.sessionRef,
    deploymentId: row.deploymentId ?? undefined,
  }

  return {
    async addTicket(value, ttlMs) {
      return add('ticket', value, ttlMs)
    },

    async takeTicket(token) {
      const { rows: [row] } = await pool.query(
        `DELETE FROM public.app_gateway_tokens
         WHERE token_hash = $1 AND kind = 'ticket'
         RETURNING project_id AS "projectId", session_ref AS "sessionRef", deployment_id AS "deploymentId",
           expires_at > now() AS valid`,
        [hashToken(token)],
      )
      return row?.valid ? toEntry(row) : null
    },

    async addSession(value, ttlMs) {
      return add('session', value, ttlMs)
    },

    async getSession(token) {
      const { rows: [row] } = await pool.query(
        `SELECT project_id AS "projectId", session_ref AS "sessionRef", deployment_id AS "deploymentId"
         FROM public.app_gateway_tokens
         WHERE token_hash = $1 AND kind = 'session' AND expires_at > now()`,
        [hashToken(token)],
      )
      return toEntry(row)
    },
  }
}
