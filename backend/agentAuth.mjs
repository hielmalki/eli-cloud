// Anmeldung von Agents mit dem Konto des Nutzers. Es gibt zwei Wege zum selben Zugang:
//   OAuth 2.1   MCP-Clients (Claude Code, Codex, ...) registrieren sich selbst und nutzen PKCE.
//   Ticket      Das Publish-Skript zeigt einen Link und fragt ab, bis der Nutzer zugestimmt hat.
// Beide enden in einer Zeile in agent_tokens, die der Nutzer jederzeit widerrufen kann.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { transaction } from './database.mjs'
import { fail } from './errors.mjs'
import { requestContext } from './logger.mjs'
import { uuid } from './platform.mjs'

export const supportedScopes = ['offline_access', 'projects', 'deploy']
export const accessTokenSeconds = 60 * 60
const refreshTokenDays = 90
const codeSeconds = 60
const loginRequestSeconds = 10 * 60
// Zwei gleichzeitige Aufrufe desselben Agents dürfen nicht den ganzen Zugang kosten.
const rotationGraceSeconds = 30

const accessPattern = /^at_[a-f0-9]{64}$/
const refreshPattern = /^rt_[a-f0-9]{64}$/
const secretPattern = /^[a-f0-9]{64}$/
const challengePattern = /^[A-Za-z0-9_-]{43}$/
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])

export const hash = value => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('hex')
const auditRequestId = () => requestContext.getStore()?.requestId ?? randomUUID()

// Ein Fehler im Format von OAuth. Der Token-Endpunkt gibt code und Meldung unverändert weiter.
export const oauthError = (code, message, status = 400) => Object.assign(fail(status, message), { oauth: code })

// Die Zeichen sind eindeutig lesbar: ohne 0/O und 1/I.
const userCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function userCode() {
  const part = () => Array.from({ length: 4 }, () => userCodeAlphabet[randomInt(userCodeAlphabet.length)]).join('')
  return `${part()}-${part()}`
}

// Steuerzeichen entfernt, damit ein Anzeigename weder Logs noch die Zustimmungsseite verfälscht.
export function displayName(value) {
  const text = typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) // eslint-disable-line no-control-regex
    : ''
  return text || 'AI agent'
}

function parseUrl(value) {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

// Erlaubt sind HTTPS und die lokale Schleife (RFC 8252). Alles andere könnte den Code abfangen.
export function allowedRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 500) {
    return false
  }

  const url = parseUrl(value)
  if (!url || url.hash || url.username || url.password) {
    return false
  }

  return url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.has(url.hostname))
}

// Native Clients wählen bei jedem Login einen freien Port. Auf der Schleife darf er abweichen.
export function matchesRedirectUri(registered, requested) {
  if (registered.includes(requested)) {
    return true
  }
  if (!allowedRedirectUri(requested)) {
    return false
  }

  const wanted = new URL(requested)
  if (wanted.protocol !== 'http:') {
    return false
  }

  return registered.some(value => {
    const known = new URL(value)
    return known.protocol === 'http:'
      && known.hostname === wanted.hostname
      && known.pathname === wanted.pathname
      && known.search === wanted.search
  })
}

export function codeChallengeFor(verifier) {
  return createHash('sha256').update(verifier).digest('base64url')
}

function grantedScope(requested) {
  const wanted = typeof requested === 'string' ? requested.split(/\s+/).filter(Boolean) : []
  const granted = supportedScopes.filter(scope => wanted.includes(scope))
  return (granted.length ? granted : supportedScopes).join(' ')
}

export class AgentAuth {
  constructor(platform) {
    this.platform = platform
    this.pool = platform.pool
  }

  async registerClient(input) {
    const redirectUris = input?.redirect_uris
    if (!Array.isArray(redirectUris) || !redirectUris.length || redirectUris.length > 10
        || !redirectUris.every(allowedRedirectUri)) {
      throw oauthError('invalid_redirect_uri', 'Send 1 to 10 redirect_uris using https or a loopback address.')
    }

    const clientId = randomUUID()
    const clientName = displayName(input.client_name)
    await this.pool.query(
      'INSERT INTO public.oauth_clients(client_id, client_name, redirect_uris) VALUES ($1, $2, $3)',
      [clientId, clientName, JSON.stringify(redirectUris)],
    )

    return {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }
  }

  // Prüft eine Anmeldeanfrage. Solange Client oder Rückadresse nicht stimmen, wird nirgendwohin
  // weitergeleitet, sonst wäre der Endpunkt eine offene Weiterleitung.
  async checkAuthorization(db, params) {
    const clientId = params?.client_id
    const known = typeof clientId === 'string' && /^[0-9a-f-]{36}$/i.test(clientId)
    const { rows } = known
      ? await db.query('SELECT * FROM public.oauth_clients WHERE client_id = $1', [clientId])
      : { rows: [] }
    const client = rows[0]
    if (!client) {
      throw oauthError('invalid_client', 'Unknown client. Add the eli Cloud MCP server to your tool again.')
    }
    if (!matchesRedirectUri(client.redirect_uris, params.redirect_uri)) {
      throw oauthError('invalid_request', 'The redirect address does not belong to this client.')
    }
    if (params.response_type !== 'code') {
      throw oauthError('unsupported_response_type', 'Only the authorization code flow is supported.')
    }
    if (params.code_challenge_method !== 'S256' || !challengePattern.test(params.code_challenge ?? '')) {
      throw oauthError('invalid_request', 'PKCE with S256 is required.')
    }

    return client
  }

  async describeAuthorization(params) {
    const client = await this.checkAuthorization(this.pool, params)
    return { clientName: client.client_name, redirectHost: new URL(params.redirect_uri).host }
  }

  // Die Entscheidung des angemeldeten Nutzers. Zurück kommt die Adresse, zu der der Browser geht.
  async decideAuthorization(identity, params, approve) {
    return transaction(this.pool, async db => {
      const actor = await this.platform.actor(db, identity)
      const client = await this.checkAuthorization(db, params)
      const target = new URL(params.redirect_uri)
      if (typeof params.state === 'string') {
        target.searchParams.set('state', params.state)
      }
      if (approve !== true) {
        target.searchParams.set('error', 'access_denied')
        return { redirectTo: target.href }
      }

      const code = secret()
      await db.query('DELETE FROM public.oauth_authorization_codes WHERE expires_at <= now()')
      await db.query(
        `INSERT INTO public.oauth_authorization_codes
           (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
        [
          hash(code), client.client_id, actor.id, params.redirect_uri, params.code_challenge,
          grantedScope(params.scope), codeSeconds,
        ],
      )
      target.searchParams.set('code', code)
      return { redirectTo: target.href }
    })
  }

  async exchangeCode({ code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier }) {
    const invalid = () => oauthError('invalid_grant', 'The authorization code is invalid or expired.')
    if (!secretPattern.test(code ?? '') || !verifierPattern.test(verifier ?? '')) {
      throw invalid()
    }

    return transaction(this.pool, async db => {
      // FOR UPDATE: Von zwei gleichzeitigen Einlösungen gewinnt nur eine.
      const { rows } = await db.query(
        `SELECT c.*, o.client_name FROM public.oauth_authorization_codes c
         JOIN public.oauth_clients o ON o.client_id = c.client_id
         WHERE c.code_hash = $1 AND c.consumed_at IS NULL AND c.expires_at > now()
         FOR UPDATE OF c`,
        [hash(code)],
      )
      const stored = rows[0]
      if (!stored
          || stored.client_id !== clientId
          || stored.redirect_uri !== redirectUri
          || stored.code_challenge !== codeChallengeFor(verifier)) {
        throw invalid()
      }

      const actor = await this.activeUser(db, stored.user_id)
      await db.query(
        'UPDATE public.oauth_authorization_codes SET consumed_at = now() WHERE code_hash = $1',
        [stored.code_hash],
      )
      return this.createGrant(db, actor, {
        clientId,
        clientName: stored.client_name,
        scope: stored.scope,
        method: 'oauth',
      })
    })
  }

  async refresh({ refresh_token: value, client_id: clientId }) {
    const invalid = () => oauthError('invalid_grant', 'The sign-in has expired or was revoked. Sign in again.')
    if (!refreshPattern.test(value ?? '')) {
      throw invalid()
    }
    const presented = hash(value)

    const result = await transaction(this.pool, async db => {
      const { rows } = await db.query(
        `SELECT *, rotated_at > now() - make_interval(secs => $2) AS just_rotated
         FROM public.agent_tokens
         WHERE (refresh_hash = $1 OR previous_refresh_hash = $1)
           AND revoked_at IS NULL AND refresh_expires_at > now()
         FOR UPDATE`,
        [presented, rotationGraceSeconds],
      )
      const grant = rows[0]
      // Ein Zugang aus dem OAuth-Weg gehört zu seinem Client. Das Skript hat keine Client-ID.
      if (!grant || (grant.client_id && grant.client_id !== clientId)) {
        return null
      }

      if (grant.refresh_hash !== presented) {
        // Ein schon ersetztes Refresh-Token: Außerhalb der kurzen Toleranz gilt es als gestohlen.
        // Der Widerruf muss gespeichert werden, deshalb endet die Transaktion ohne Fehler.
        if (!grant.just_rotated) {
          await db.query('UPDATE public.agent_tokens SET revoked_at = now() WHERE id = $1', [grant.id])
        }
        return null
      }

      await this.activeUser(db, grant.user_id)
      const tokens = this.newTokens()
      await db.query(
        `UPDATE public.agent_tokens
         SET access_hash = $2, access_expires_at = now() + make_interval(secs => $3),
             refresh_hash = $4, refresh_expires_at = now() + make_interval(days => $5),
             previous_refresh_hash = $6, rotated_at = now(), last_used_at = now()
         WHERE id = $1`,
        [
          grant.id, hash(tokens.access_token), accessTokenSeconds,
          hash(tokens.refresh_token), refreshTokenDays, presented,
        ],
      )
      return { ...tokens, scope: grant.scope }
    })

    if (!result) {
      throw invalid()
    }
    return result
  }

  newTokens() {
    return {
      access_token: `at_${secret()}`,
      token_type: 'Bearer',
      expires_in: accessTokenSeconds,
      refresh_token: `rt_${secret()}`,
    }
  }

  async activeUser(db, userId) {
    const { rows } = await db.query('SELECT * FROM public.users WHERE id = $1 FOR SHARE', [userId])
    if (rows[0]?.status !== 'active') {
      throw oauthError('invalid_grant', 'This account cannot sign in.')
    }
    return rows[0]
  }

  async createGrant(db, actor, { clientId, clientName, scope, method }) {
    const id = randomUUID()
    const tokens = this.newTokens()
    await db.query('DELETE FROM public.agent_tokens WHERE refresh_expires_at <= now()')
    await db.query(
      `INSERT INTO public.agent_tokens
         (id, user_id, client_id, client_name, scope, access_hash, access_expires_at,
          refresh_hash, refresh_expires_at, last_used_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7),
               $8, now() + make_interval(days => $9), now())`,
      [
        id, actor.id, clientId, clientName, scope, hash(tokens.access_token), accessTokenSeconds,
        hash(tokens.refresh_token), refreshTokenDays,
      ],
    )
    await this.platform.audit(db, actor, 'agent.signed_in', {}, { grantId: id, method, clientName }, auditRequestId())
    return { ...tokens, scope }
  }

  // Wer hinter einem Zugriffs-Token steht. Läuft bei jeder MCP-Anfrage, damit Widerruf und
  // Sperre eines Kontos sofort wirken.
  async authenticate(accessToken) {
    const expired = () => fail(401, 'Sign in to eli Cloud again.')
    if (!accessPattern.test(accessToken ?? '')) {
      throw expired()
    }

    const { rows } = await this.pool.query(
      `UPDATE public.agent_tokens t SET last_used_at = now()
       FROM public.users u
       WHERE u.id = t.user_id AND u.status = 'active' AND t.access_hash = $1
         AND t.access_expires_at > now() AND t.revoked_at IS NULL
       RETURNING t.id, t.client_name, u.cognito_subject, u.cognito_issuer, u.email, u.display_name`,
      [hash(accessToken)],
    )
    const row = rows[0]
    if (!row) {
      throw expired()
    }

    return {
      grantId: row.id,
      clientName: row.client_name,
      email: row.email,
      displayName: row.display_name,
      identity: { id: row.cognito_subject, issuer: row.cognito_issuer },
    }
  }

  async startLogin(input) {
    const ticket = secret()
    const approval = secret()
    const code = userCode()
    const clientName = displayName(input?.client_name)
    await this.pool.query('DELETE FROM public.agent_login_requests WHERE expires_at <= now()')
    await this.pool.query(
      `INSERT INTO public.agent_login_requests(ticket_hash, approval_hash, user_code, client_name, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
      [hash(ticket), hash(approval), code, clientName, loginRequestSeconds],
    )
    return { ticket, approval, userCode: code, expiresIn: loginRequestSeconds }
  }

  async pendingLogin(db, approval) {
    const { rows } = secretPattern.test(approval ?? '')
      ? await db.query(
        `SELECT * FROM public.agent_login_requests
         WHERE approval_hash = $1 AND status = 'pending' AND expires_at > now()
         FOR UPDATE`,
        [hash(approval)],
      )
      : { rows: [] }
    if (!rows[0]) {
      throw fail(404, 'This sign-in link has expired or was already used. Ask your AI tool for a new one.')
    }
    return rows[0]
  }

  async describeLogin(approval) {
    return transaction(this.pool, async db => {
      const request = await this.pendingLogin(db, approval)
      return { clientName: request.client_name, userCode: request.user_code }
    })
  }

  async decideLogin(identity, approval, approve) {
    return transaction(this.pool, async db => {
      const actor = await this.platform.actor(db, identity)
      const request = await this.pendingLogin(db, approval)
      const status = approve === true ? 'authorized' : 'denied'
      await db.query(
        'UPDATE public.agent_login_requests SET status = $2, user_id = $3 WHERE ticket_hash = $1',
        [request.ticket_hash, status, actor.id],
      )
      return { status }
    })
  }

  // Das Skript fragt mit seinem Ticket nach. Nach der Zustimmung gibt es die Tokens genau einmal.
  async checkLogin(ticket) {
    if (!secretPattern.test(ticket ?? '')) {
      return { status: 'expired' }
    }

    return transaction(this.pool, async db => {
      const { rows } = await db.query(
        `SELECT * FROM public.agent_login_requests
         WHERE ticket_hash = $1 AND expires_at > now() AND redeemed_at IS NULL
         FOR UPDATE`,
        [hash(ticket)],
      )
      const request = rows[0]
      if (!request) {
        return { status: 'expired' }
      }
      if (request.status !== 'authorized') {
        return { status: request.status }
      }

      const actor = await this.activeUser(db, request.user_id)
      const tokens = await this.createGrant(db, actor, {
        clientId: null,
        clientName: request.client_name,
        scope: supportedScopes.join(' '),
        method: 'ticket',
      })
      await db.query(
        'UPDATE public.agent_login_requests SET redeemed_at = now() WHERE ticket_hash = $1',
        [request.ticket_hash],
      )
      return { status: 'authorized', email: actor.email, ...tokens }
    })
  }

  async listGrants(identity) {
    return transaction(this.pool, async db => {
      const actor = await this.platform.actor(db, identity)
      const { rows } = await db.query(
        `SELECT id, client_name AS "clientName", created_at AS "createdAt", last_used_at AS "lastUsedAt"
         FROM public.agent_tokens
         WHERE user_id = $1 AND revoked_at IS NULL AND refresh_expires_at > now()
         ORDER BY created_at DESC, id`,
        [actor.id],
      )
      return { agents: rows }
    })
  }

  // Nur der eigene Zugang. Ein Abmelden des Skripts nutzt revokeToken.
  async revokeGrant(identity, grantId) {
    uuid(grantId)
    return transaction(this.pool, async db => {
      const actor = await this.platform.actor(db, identity)
      const { rows } = await db.query(
        `UPDATE public.agent_tokens SET revoked_at = now()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
         RETURNING id`,
        [grantId, actor.id],
      )
      if (rows.length) {
        await this.platform.audit(db, actor, 'agent.revoked', {}, { grantId }, auditRequestId())
      }
      return { revoked: true }
    })
  }

  async revokeToken(value) {
    if (!refreshPattern.test(value ?? '') && !accessPattern.test(value ?? '')) {
      return
    }
    await this.pool.query(
      `UPDATE public.agent_tokens SET revoked_at = now()
       WHERE (refresh_hash = $1 OR access_hash = $1) AND revoked_at IS NULL`,
      [hash(value)],
    )
  }
}
