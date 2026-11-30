import session from 'express-session'
import { createHash } from 'node:crypto'

export const hashSessionId = (id) => createHash('sha256').update(id).digest('hex')
const hash = hashSessionId

export class PostgresSessionStore extends session.Store {
  constructor(pool) {
    super()
    this.pool = pool
  }

  async check() {
    await this.pool.query('SELECT id FROM public.platform_sessions LIMIT 0')
  }

  get(id, callback) {
    this.pool.query(
      'SELECT data FROM public.platform_sessions WHERE id = $1 AND expires_at > now()',
      [hash(id)],
    ).then(({ rows }) => callback(null, rows[0]?.data ?? null), callback)
  }

  set(id, value, callback = () => {}) {
    const expires = new Date(value.cookie.expires)
    if (!Number.isFinite(expires.getTime())) {
      return callback(new Error('Session expiry is required.'))
    }

    // The index on expires_at lets this statement remove a small batch at a time.
    this.pool.query(
      `WITH expired AS (
         SELECT id FROM public.platform_sessions
         WHERE expires_at <= now() AND id <> $1
         ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
       ), cleanup AS (
         DELETE FROM public.platform_sessions WHERE id IN (SELECT id FROM expired)
       )
       INSERT INTO public.platform_sessions (id, data, expires_at) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
      [hash(id), JSON.stringify(value), expires],
    ).then(() => callback(null), callback)
  }

  destroy(id, callback = () => {}) {
    this.pool.query('DELETE FROM public.platform_sessions WHERE id = $1', [hash(id)])
      .then(() => callback(null), callback)
  }
}
