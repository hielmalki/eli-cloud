import { createHmac } from 'node:crypto'
import {
  CognitoIdentityProviderClient, InitiateAuthCommand, RespondToAuthChallengeCommand,
  AssociateSoftwareTokenCommand, VerifySoftwareTokenCommand,
  ForgotPasswordCommand, ConfirmForgotPasswordCommand,
} from '@aws-sdk/client-cognito-identity-provider'
import { CognitoJwtVerifier } from 'aws-jwt-verify'
import cognitoIdentity from 'amazon-cognito-identity-js'
import bigIntegerModule from 'amazon-cognito-identity-js/lib/BigInteger.js'
import { logger } from './logger.mjs'

const { AuthenticationHelper, DateHelper } = cognitoIdentity
// Pinned package version: the SRP helper requires its matching integer implementation.
const BigInteger = bigIntegerModule.default
const call = (fn) => new Promise((resolve, reject) => fn((error, result) => error ? reject(error) : resolve(result)))
// The username is usually the user's email; the logger masks it automatically.
// The password, SRP key, signature and session tokens are never logged, here or anywhere below.
const log = logger.child('CognitoAuth')

export class CognitoAuth {
  constructor(config, client = new CognitoIdentityProviderClient({ region: config.region })) {
    this.config = config
    this.client = client
    this.accessVerifier = CognitoJwtVerifier.create({ userPoolId: config.poolId, clientId: config.clientId, tokenUse: 'access' })
    this.idVerifier = CognitoJwtVerifier.create({ userPoolId: config.poolId, clientId: config.clientId, tokenUse: 'id' })
  }

  secretHash(username) {
    return createHmac('sha256', this.config.clientSecret).update(username + this.config.clientId).digest('base64')
  }

  async signIn(username, password) {
    // Use the AWS-maintained SRP helper; the private exponent and password stay in this request only.
    log.debug('SRP started', { username })
    const poolName = this.config.poolId.slice(this.config.poolId.indexOf('_') + 1)
    const helper = new AuthenticationHelper(poolName)
    const a = await call((cb) => helper.getLargeAValue(cb))
    const initial = await this.client.send(new InitiateAuthCommand({
      ClientId: this.config.clientId,
      AuthFlow: 'USER_SRP_AUTH',
      AuthParameters: { USERNAME: username, SRP_A: a.toString(16), SECRET_HASH: this.secretHash(username) },
    }))
    if (initial.ChallengeName !== 'PASSWORD_VERIFIER') throw new Error('Unexpected SRP challenge.')
    log.debug('SRP password verifier received')
    const p = initial.ChallengeParameters
    const canonicalUsername = p.USER_ID_FOR_SRP
    if (!canonicalUsername || !p.SRP_B || !p.SALT || !p.SECRET_BLOCK) throw new Error('Incomplete SRP challenge.')
    const key = await call((cb) => helper.getPasswordAuthenticationKey(canonicalUsername, password, new BigInteger(p.SRP_B, 16), new BigInteger(p.SALT, 16), cb))
    const timestamp = new DateHelper().getNowString()
    const signature = createHmac('sha256', Buffer.from(key))
      .update(poolName).update(canonicalUsername).update(Buffer.from(p.SECRET_BLOCK, 'base64')).update(timestamp).digest('base64')
    const result = await this.respond('PASSWORD_VERIFIER', initial.Session, canonicalUsername, {
      PASSWORD_CLAIM_SECRET_BLOCK: p.SECRET_BLOCK, PASSWORD_CLAIM_SIGNATURE: signature, TIMESTAMP: timestamp,
    })
    return this.describe(result, canonicalUsername)
  }

  respond(challenge, session, username, answers) {
    return this.client.send(new RespondToAuthChallengeCommand({
      ClientId: this.config.clientId, ChallengeName: challenge, Session: session,
      ChallengeResponses: { ...answers, USERNAME: username, SECRET_HASH: this.secretHash(username) },
    }))
  }

  async describe(result, username) {
    if (result.AuthenticationResult) {
      const { AccessToken, IdToken } = result.AuthenticationResult
      const [access, id] = await Promise.all([this.accessVerifier.verify(AccessToken), this.idVerifier.verify(IdToken)])
      if (access.sub !== id.sub) throw new Error('Token identity mismatch.')
      log.debug('tokens verified', { subject: id.sub })
      // No roles are inferred from email, profile fields, or browser state.
      const email = typeof id.email === 'string' ? id.email : username
      const name = typeof id.name === 'string' && id.name.trim() ? id.name : email
      const initials = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
      return { user: { id: id.sub, issuer: id.iss, name, email, initials, avatar: 1 }, expiresAt: Math.min(access.exp, id.exp) * 1000 }
    }
    const kind = result.ChallengeName
    if (!['NEW_PASSWORD_REQUIRED', 'MFA_SETUP', 'SOFTWARE_TOKEN_MFA'].includes(kind) || !result.Session) {
      throw Object.assign(new Error('Unsupported challenge.'), { name: 'UnsupportedChallenge' })
    }
    const required = JSON.parse(result.ChallengeParameters?.requiredAttributes || '[]')
    if (kind === 'NEW_PASSWORD_REQUIRED' && required.length) {
      throw Object.assign(new Error('Required profile attributes must be configured by an administrator.'), { name: 'UnsupportedChallenge' })
    }
    const pending = { kind, username, session: result.Session, expiresAt: Date.now() + 3 * 60_000 }
    if (kind === 'MFA_SETUP') {
      const setup = await this.client.send(new AssociateSoftwareTokenCommand({ Session: result.Session }))
      if (!setup.Session || !setup.SecretCode) throw new Error('Incomplete authenticator setup.')
      pending.session = setup.Session
      pending.setupKey = setup.SecretCode
      pending.setupUri = `otpauth://totp/${encodeURIComponent(`Small Software Cloud:${username}`)}?secret=${encodeURIComponent(setup.SecretCode)}&issuer=Small%20Software%20Cloud`
    }
    log.debug('challenge issued', { kind })
    return { pending }
  }

  async challenge(pending, { password, code }) {
    log.debug('challenge received', { kind: pending.kind })
    let result
    if (pending.kind === 'MFA_SETUP') {
      if (!pending.setupVerified) {
        const verified = await this.client.send(new VerifySoftwareTokenCommand({ Session: pending.session, UserCode: code, FriendlyDeviceName: 'Authenticator' }))
        if (verified.Status !== 'SUCCESS' || !verified.Session) throw Object.assign(new Error('Invalid code.'), { name: 'CodeMismatchException' })
        pending.session = verified.Session
        pending.setupVerified = true
      }
      result = await this.respond('MFA_SETUP', pending.session, pending.username, {})
    } else {
      const answers = pending.kind === 'NEW_PASSWORD_REQUIRED' ? { NEW_PASSWORD: password } : { SOFTWARE_TOKEN_MFA_CODE: code }
      result = await this.respond(pending.kind, pending.session, pending.username, answers)
    }
    return this.describe(result, pending.username)
  }

  async requestReset(username) {
    await this.client.send(new ForgotPasswordCommand({ ClientId: this.config.clientId, Username: username, SecretHash: this.secretHash(username) }))
  }

  async confirmReset(username, code, password) {
    await this.client.send(new ConfirmForgotPasswordCommand({ ClientId: this.config.clientId, Username: username, SecretHash: this.secretHash(username), ConfirmationCode: code, Password: password }))
  }
}
