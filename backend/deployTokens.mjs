// Der kurzlebige Nachweis, mit dem das Publish-Skript genau ein Projekt hochladen darf. Er entsteht
// aus dem Zugang eines Agents (agentAuth.mjs) und erlischt, wenn dieser widerrufen wird.
import { randomBytes } from 'node:crypto'
import { hash } from './agentAuth.mjs'
import { requireProjectSetup } from './authorization.mjs'
import { transaction } from './database.mjs'
import { fail } from './errors.mjs'
import { requestContext } from './logger.mjs'
import { uuid } from './platform.mjs'

const deployTokenPattern = /^dt_[a-f0-9]{64}$/
const expired = () => fail(401, 'The publish command has expired. Call the deploy tool again.')

export class DeployTokens {
  constructor(platform) {
    this.platform = platform
    this.pool = platform.pool
  }

  async issue(agent, projectId, lifetimeSeconds) {
    uuid(projectId)

    return transaction(this.pool, async db => {
      const actor = await this.platform.actor(db, agent.identity)
      const project = await this.platform.context(db, projectId, actor.id)
      requireProjectSetup(actor, project)

      const value = `dt_${randomBytes(32).toString('hex')}`
      await db.query('DELETE FROM public.mcp_deploy_tokens WHERE expires_at <= now()')
      await db.query(
        `INSERT INTO public.mcp_deploy_tokens(token_hash, agent_token_id, project_id, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
        [hash(value), agent.grantId, projectId, lifetimeSeconds],
      )

      // Der erste Auftrag eines Agents für das Projekt zählt als hergestellte Verbindung.
      if (!project.mcp_connected_at) {
        await db.query(
          'UPDATE public.projects SET mcp_connected_at = COALESCE(mcp_connected_at, now()) WHERE id = $1',
          [projectId],
        )
        await this.platform.audit(
          db,
          actor,
          'mcp.handshake',
          { projectId },
          { grantId: agent.grantId },
          requestContext.getStore()?.requestId ?? agent.grantId,
        )
      }
      return value
    })
  }

  // Prüft den Nachweis und liefert, wer handelt, an welchem Projekt und mit welchem Werkzeug.
  async authenticate(db, deployToken) {
    if (!deployTokenPattern.test(deployToken ?? '')) {
      throw expired()
    }

    const { rows } = await db.query(
      `SELECT d.project_id, a.client_name, u.cognito_subject, u.cognito_issuer
       FROM public.mcp_deploy_tokens d
       JOIN public.agent_tokens a ON a.id = d.agent_token_id
       JOIN public.users u ON u.id = a.user_id
       WHERE d.token_hash = $1 AND d.expires_at > now()
         AND a.revoked_at IS NULL AND a.refresh_expires_at > now()
       FOR UPDATE OF d`,
      [hash(deployToken)],
    )
    const row = rows[0]
    if (!row) {
      throw expired()
    }

    const actor = await this.platform.actor(db, { id: row.cognito_subject, issuer: row.cognito_issuer })
    const project = await this.platform.context(db, row.project_id, actor.id)
    requireProjectSetup(actor, project)
    return { actor, project, clientName: row.client_name }
  }
}
