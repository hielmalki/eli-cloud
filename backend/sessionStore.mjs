import session from 'express-session'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'

const hash = (sid) => createHash('sha256').update(sid).digest('hex')

/** A single-instance persistent store. TTL is enforced when reading, not just during cleanup. */
export class SqliteSessionStore extends session.Store {
  constructor(path, now = Date.now) {
    super()
    this.now = now
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)')
  }

  get(sid, callback) {
    try {
      const row = this.db.prepare('SELECT data, expires FROM sessions WHERE id = ?').get(hash(sid))
      if (!row || row.expires <= this.now()) {
        this.db.prepare('DELETE FROM sessions WHERE id = ?').run(hash(sid))
        return callback(null, null)
      }
      callback(null, JSON.parse(row.data))
    } catch (error) { callback(error) }
  }

  set(sid, value, callback = () => {}) {
    try {
      const expires = new Date(value.cookie.expires).getTime()
      if (!Number.isFinite(expires)) throw new Error('Session expiry is required.')
      this.db.prepare('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)').run(hash(sid), JSON.stringify(value), expires)
      this.db.prepare('DELETE FROM sessions WHERE expires <= ?').run(this.now())
      callback(null)
    } catch (error) { callback(error) }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(hash(sid))
      callback(null)
    } catch (error) { callback(error) }
  }

  close() { this.db.close() }
}
