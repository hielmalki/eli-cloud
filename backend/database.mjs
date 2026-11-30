import pg from 'pg'
import { logger } from './logger.mjs'

const log = logger.child('database')

export function createDatabase(connectionString, { production = false, maxConnections = 5 } = {}) {
  if (!connectionString) throw new Error('DATABASE_URL is required for platform authorization.')
  const url = new URL(connectionString)
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
  if (production && (local || url.searchParams.get('sslmode') !== 'verify-full')) {
    throw new Error('Production DATABASE_URL requires a remote host and sslmode=verify-full.')
  }
  return new pg.Pool({ connectionString, max: maxConnections, connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000, statement_timeout: 10000, application_name: 'ssc-platform' })
}

// A fresh transaction for each action. Retrying is safe: the callbacks below
// perform database operations only, never AWS calls or other external effects.
export async function transaction(pool, callback) {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
      const result = await callback(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      if (!['40001', '40P01'].includes(error.code) || attempt >= 2) throw error
      // 40001 (serialization failure) and 40P01 (deadlock) are expected under
      // concurrent writes to the same project; retrying was previously silent.
      log.debug('transaction retry', { attempt: attempt + 1, code: error.code })
    } finally { client.release() }
  }
}
