import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createDatabase } from '../../backend/database.mjs'
import { Platform } from '../../backend/platform.mjs'
import { AgentAuth, codeChallengeFor } from '../../backend/agentAuth.mjs'
import { DeployTokens } from '../../backend/deployTokens.mjs'
import { ReleaseBuilds } from '../../backend/releaseBuilds.mjs'
import { ReleaseReviews } from '../../backend/releaseReviews.mjs'
import { ReleaseUploads } from '../../backend/mcpServer.mjs'
import { releaseProgress } from '../../backend/releaseProgress.mjs'
import { S3Client } from '@aws-sdk/client-s3'
import { zipSync } from 'fflate'
const pool = createDatabase(process.env.DATABASE_URL)
const schema = 'mcp_test_' + randomUUID().replaceAll('-', '')
const replace = s => s.replaceAll('public.', schema + '.').replaceAll("'public'", `'${schema}'`)
const scoped = { query: (s, v) => pool.query(replace(s), v), connect: async () => { const c = await pool.connect(); return { query: (s, v) => c.query(replace(s), v), release: () => c.release() } } }
try {
  await pool.query(`CREATE SCHEMA ${schema}`)
  for (const f of (await readdir(new URL('../migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) await scoped.query(await readFile(new URL('../migrations/' + f, import.meta.url), 'utf8'))
  const p = new Platform(scoped, 'issuer'), auth = new AgentAuth(p), deployTokens = new DeployTokens(p)
  const identity = n => ({ issuer: 'issuer', id: n, email: n + '@example.test' })
  const owner = identity('owner'), other = identity('other')
  const u = await p.ensureUser(owner); const member = await p.ensureUser(other)
  const project = await p.createProject(owner, { name: 'MCP test' }, randomUUID())
  await scoped.query('INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id) VALUES($1,$2,$3)', [project.id, member.id, u.id])
  const assertState = async state => {
    assert.equal((await p.project(owner, project.id)).setup.state, state)
    assert.equal((await p.overview(owner)).projects.find(row => row.id === project.id).setup_state, state)
  }
  await assertState('created')
  const outsider = identity('outsider'); await p.ensureUser(outsider)
  for (const user of [other, outsider]) {
    await assert.rejects(p.project(user, project.id, true), { status: 403 })
  }

  // 1 · OAuth: Client registrieren, Zustimmung, Code mit PKCE einlösen.
  await assert.rejects(auth.registerClient({ redirect_uris: ['http://evil.example/cb'] }), { oauth: 'invalid_redirect_uri' })
  const client = await auth.registerClient({ client_name: ' Claude\u0000 Code\n', redirect_uris: ['http://127.0.0.1:5000/callback'] })
  assert.equal(client.client_name, 'Claude Code')
  const verifier = randomBytes(32).toString('base64url')
  const params = {
    client_id: client.client_id,
    redirect_uri: 'http://127.0.0.1:6000/callback',
    response_type: 'code',
    code_challenge: codeChallengeFor(verifier),
    code_challenge_method: 'S256',
    state: 'xyz',
  }
  await assert.rejects(auth.describeAuthorization({ ...params, redirect_uri: 'https://evil.example/cb' }), { oauth: 'invalid_request' })
  await assert.rejects(auth.describeAuthorization({ ...params, code_challenge_method: 'plain' }), { oauth: 'invalid_request' })
  await assert.rejects(auth.describeAuthorization({ ...params, client_id: randomUUID() }), { oauth: 'invalid_client' })
  assert.deepEqual(await auth.describeAuthorization(params), { clientName: 'Claude Code', redirectHost: '127.0.0.1:6000' })

  const denied = new URL((await auth.decideAuthorization(owner, params, false)).redirectTo)
  assert.equal(denied.searchParams.get('error'), 'access_denied')
  assert.equal(denied.searchParams.get('state'), 'xyz')
  const approve = async () => new URL((await auth.decideAuthorization(owner, params, true)).redirectTo).searchParams.get('code')
  const exchange = code => auth.exchangeCode({
    code, client_id: client.client_id, redirect_uri: params.redirect_uri, code_verifier: verifier,
  })

  const code = await approve()
  await assert.rejects(auth.exchangeCode({
    code, client_id: client.client_id, redirect_uri: params.redirect_uri, code_verifier: 'w'.repeat(43),
  }), { oauth: 'invalid_grant' })
  await assert.rejects(auth.exchangeCode({
    code, client_id: client.client_id, redirect_uri: 'http://127.0.0.1:7000/callback', code_verifier: verifier,
  }), { oauth: 'invalid_grant' })
  // Von zwei gleichzeitigen Einlösungen desselben Codes gewinnt genau eine.
  const races = await Promise.allSettled([exchange(code), exchange(code)])
  assert.equal(races.filter(r => r.status === 'fulfilled').length, 1)
  const issued = races.find(r => r.status === 'fulfilled').value
  await assert.rejects(exchange(code), { oauth: 'invalid_grant' })
  const expiredCode = await approve()
  await scoped.query("UPDATE public.oauth_authorization_codes SET expires_at=now()-interval '1 second'")
  await assert.rejects(exchange(expiredCode), { oauth: 'invalid_grant' })

  const agent = await auth.authenticate(issued.access_token)
  assert.equal(agent.email, 'owner@example.test')
  assert.equal(agent.clientName, 'Claude Code')
  const { rows: [stored] } = await scoped.query('SELECT access_hash, refresh_hash FROM public.agent_tokens')
  assert.notEqual(stored.access_hash, issued.access_token)
  assert.notEqual(stored.refresh_hash, issued.refresh_token)
  for (const bad of [undefined, '', 'at_', `at_${'0'.repeat(64)}`, issued.refresh_token]) {
    await assert.rejects(auth.authenticate(bad), { status: 401 })
  }

  // 2 · Refresh ersetzt beide Tokens. Eine späte Wiederverwendung beendet den ganzen Zugang.
  const refresh = (token, clientId = client.client_id) => auth.refresh({ refresh_token: token, client_id: clientId })
  await assert.rejects(refresh(issued.refresh_token, randomUUID()), { oauth: 'invalid_grant' })
  const second = await refresh(issued.refresh_token)
  assert.notEqual(second.refresh_token, issued.refresh_token)
  await assert.rejects(auth.authenticate(issued.access_token), { status: 401 })
  // Kurz nach dem Tausch wird die Wiederholung nur abgelehnt.
  await assert.rejects(refresh(issued.refresh_token), { oauth: 'invalid_grant' })
  await auth.authenticate(second.access_token)
  await scoped.query("UPDATE public.agent_tokens SET rotated_at=now()-interval '1 minute'")
  await assert.rejects(refresh(issued.refresh_token), { oauth: 'invalid_grant' })
  await assert.rejects(auth.authenticate(second.access_token), { status: 401 })
  await assert.rejects(refresh(second.refresh_token), { oauth: 'invalid_grant' })

  // 3 · Login-Ticket: erst nach der Zustimmung und genau einmal.
  const login = await auth.startLogin({ client_name: 'Codex' })
  assert.deepEqual(await auth.checkLogin(login.ticket), { status: 'pending' })
  assert.deepEqual(await auth.describeLogin(login.approval), { clientName: 'Codex', userCode: login.userCode })
  // Der Link allein genügt nicht, um Tokens abzuholen.
  assert.deepEqual(await auth.checkLogin(login.approval), { status: 'expired' })
  await assert.rejects(auth.describeLogin(login.ticket), { status: 404 })
  await auth.decideLogin(owner, login.approval, true)
  await assert.rejects(auth.decideLogin(outsider, login.approval, true), { status: 404 })
  const checks = await Promise.all([auth.checkLogin(login.ticket), auth.checkLogin(login.ticket)])
  assert.deepEqual(checks.map(c => c.status).sort(), ['authorized', 'expired'])
  const script = checks.find(c => c.status === 'authorized')
  const refused = await auth.startLogin({ client_name: 'Codex' })
  await auth.decideLogin(owner, refused.approval, false)
  assert.deepEqual(await auth.checkLogin(refused.ticket), { status: 'denied' })
  const late = await auth.startLogin({ client_name: 'Codex' })
  await scoped.query("UPDATE public.agent_login_requests SET expires_at=now()-interval '1 second'")
  assert.deepEqual(await auth.checkLogin(late.ticket), { status: 'expired' })
  await assert.rejects(auth.decideLogin(owner, late.approval, true), { status: 404 })

  // 4 · Liste und Widerruf gehören dem eigenen Konto.
  const scriptAgent = await auth.authenticate(script.access_token)
  assert.equal((await auth.listGrants(owner)).agents.length, 1)
  assert.equal((await auth.listGrants(other)).agents.length, 0)
  await auth.revokeGrant(other, scriptAgent.grantId)
  await auth.authenticate(script.access_token)

  // 5 · Upload-Nachweis: nur für eigene, aktive Projekte.
  await assertState('created')
  for (const user of [other, outsider]) {
    await assert.rejects(deployTokens.issue({ ...scriptAgent, identity: user }, project.id, 600), { status: 403 })
  }
  await assert.rejects(deployTokens.issue(scriptAgent, randomUUID(), 600), { status: 403 })
  await assert.rejects(deployTokens.issue(scriptAgent, 'invalid', 600), { status: 400 })
  const deployToken = await deployTokens.issue(scriptAgent, project.id, 600)
  await deployTokens.issue(scriptAgent, project.id, 600)
  const { rows: handshakes } = await scoped.query("SELECT count(*)::int AS count FROM public.audit_events WHERE action='mcp.handshake'")
  assert.equal(handshakes[0].count, 1)
  await assertState('connected')

  const checkDeploy = token => scoped.connect().then(async db => {
    try { return await deployTokens.authenticate(db, token) } finally { db.release() }
  })
  assert.equal((await checkDeploy(deployToken)).project.id, project.id)
  await assert.rejects(checkDeploy(script.access_token), { status: 401 })
  await scoped.query("UPDATE public.users SET status='suspended' WHERE id=$1", [u.id])
  await assert.rejects(auth.authenticate(script.access_token), { status: 401 })
  await assert.rejects(checkDeploy(deployToken), { status: 403 })
  await assert.rejects(auth.refresh({ refresh_token: script.refresh_token }), { oauth: 'invalid_grant' })
  await scoped.query("UPDATE public.users SET status='active' WHERE id=$1", [u.id])
  await scoped.query("UPDATE public.projects SET access_status='blocked' WHERE id=$1", [project.id])
  await assert.rejects(checkDeploy(deployToken), { status: 403 })
  await scoped.query("UPDATE public.projects SET access_status='enabled' WHERE id=$1", [project.id])

  await auth.revokeGrant(owner, scriptAgent.grantId)
  await assert.rejects(auth.authenticate(script.access_token), { status: 401 })
  await assert.rejects(checkDeploy(deployToken), { status: 401 })
  await assertState('disconnected')

  // 6 · Ein neuer Login stellt den Zugang wieder her. Abmelden beendet ihn mit einem Token.
  const signIn = async () => {
    const request = await auth.startLogin({ client_name: 'Codex' })
    await auth.decideLogin(owner, request.approval, true)
    return auth.checkLogin(request.ticket)
  }
  const signedOut = await signIn()
  await auth.revokeToken(signedOut.refresh_token)
  await assert.rejects(auth.authenticate(signedOut.access_token), { status: 401 })

  const releaseAgent = await auth.authenticate((await signIn()).access_token)
  const reconnected = await deployTokens.issue(releaseAgent, project.id, 600)
  const releases = new ReleaseReviews(p, deployTokens, {})
  p.releaseReviews = releases
  const archive = Buffer.from(zipSync({ 'server.mjs': Buffer.from('export {}') }))
  await assertState('connected')

  // Eine Datei, die nie hochgeladen werden darf, lässt das Archiv scheitern.
  const forbiddenFile = Buffer.from(zipSync({ '.env': Buffer.from('SECRET=1') }))
  await assert.rejects(releases.submit(reconnected, forbiddenFile), { status: 422 })
  const [review, retried] = await Promise.all([
    releases.submit(reconnected, archive),
    releases.submit(reconnected, archive),
  ])
  assert.equal(review.id, retried.id)
  assert.equal(review.fileCount, 1)
  assert.equal((await p.project(owner, project.id)).releaseReview.id, review.id)
  assert.equal('local_archive' in review, false)
  // Das Einreichen gilt als Freigabe: Der Release ist sofort approved, ohne Entscheidung im Browser.
  assert.equal(review.status, 'approved')
  assert.ok(review.decidedAt)
  const submittedProgress = await releaseProgress(p, project.id)
  assert.equal(submittedProgress.release.id, review.id)
  assert.equal(submittedProgress.release.status, 'approved')
  // Noch ohne Build-Ziel (p.releaseBuilds folgt erst unten): Der Release endet in dieser Umgebung hier.
  assert.equal(submittedProgress.availability.releaseBuild, false)
  assert.match(submittedProgress.nextStep, /does not build or publish apps yet/)
  const { rows: noJobs } = await scoped.query('SELECT 1 FROM public.release_jobs WHERE project_id = $1', [project.id])
  assert.equal(noJobs.length, 0)

  // Geänderte Quellen sind sofort ein neuer, freigegebener Release. Es gibt keinen offenen Antrag mehr, der sie blockiert.
  const changedArchive = Buffer.from(zipSync({ 'server.mjs': Buffer.from('export const changed = true') }))
  const approved = await releases.submit(reconnected, changedArchive)
  assert.notEqual(approved.id, review.id)
  assert.equal(approved.status, 'approved')
  assert.equal((await releases.submit(reconnected, changedArchive)).id, approved.id)
  assert.equal((await p.project(owner, project.id)).setup.deployment, null)
  // Die Ressourcen der App legt der Worker an. Hier genügt eine feste Antwort, AWS wird nicht gerufen.
  const appResources = {
    read: async () => ({
      repositoryUri: '123456789012.dkr.ecr.eu-central-1.amazonaws.com/ssc/app/' + project.id,
      buildRoleArn: 'arn:aws:iam::123456789012:role/ssc-build/ssc-build-' + project.id,
    }),
  }
  const builds = new ReleaseBuilds(p, {
    region: 'eu-central-1',
    releaseSourceBucket: 'test-release-bucket',
    codeBuildProject: 'test-build-project',
    codeBuildProjectId: project.id,
  }, appResources)
  builds.s3.send = async command => {
    assert.deepEqual(command.input.Body, changedArchive)
    assert.equal(command.input.Key, `projects/${project.id}/releases/${approved.id}.zip`)
    return { VersionId: 'test-source-version' }
  }
  const digest = 'sha256:' + 'a'.repeat(64)
  let startCalls = 0
  builds.codebuild.send = async command => {
    if (command.input.ids) {
      assert.deepEqual(command.input.ids, ['test-build-project:123'])
      return { builds: [{ buildComplete: true, buildStatus: 'SUCCEEDED', exportedEnvironmentVariables: [{ name: 'SSC_IMAGE_DIGEST', value: digest }] }] }
    }
    startCalls++
    assert.equal(command.input.sourceVersion, 'test-source-version')
    assert.equal(command.input.idempotencyToken, `image-${approved.id}`)
    assert.equal(command.input.privilegedModeOverride, true)
    assert.equal(command.input.serviceRoleOverride, 'arn:aws:iam::123456789012:role/ssc-build/ssc-build-' + project.id)
    assert.equal(JSON.parse(command.input.buildspecOverride).version, '0.2')
    return { build: { id: 'test-build-project:123' } }
  }
  await assert.rejects(builds.start(other, project.id, approved.id), { status: 403 })
  await assert.rejects(builds.start(owner, project.id, randomUUID()), { status: 409 })

  // "Start build" im Browser legt nur den Auftrag an. Gebaut wird vom Worker.
  await builds.start(owner, project.id, approved.id)
  const { rows: [queuedJob] } = await scoped.query('SELECT step, status FROM public.release_jobs WHERE release_id = $1', [approved.id])
  assert.deepEqual({ step: queuedJob.step, status: queuedJob.status }, { step: 'ensure_resources', status: 'queued' })
  assert.equal(startCalls, 0)

  // Gleichzeitige Aufrufe starten höchstens einen Build, und der Digest kommt aus dem Build.
  await Promise.all([
    builds.startApproved(project.id, approved.id),
    builds.startApproved(project.id, approved.id),
  ])
  assert.equal(startCalls, 1)
  p.releaseBuilds = builds
  assert.equal((await p.project(owner, project.id)).releaseBuild.status, 'succeeded')
  assert.equal((await builds.read(approved.id)).imageDigest, digest)
  const builtProgress = await releaseProgress(p, project.id)
  assert.equal(builtProgress.build.status, 'succeeded')
  assert.equal(builtProgress.deployment, null)
  assert.match(builtProgress.nextStep, /preview is prepared next/)
  // Upload über S3: Der Client ist ersetzt, Prüfung und Datenbank sind echt.
  const uploads = new ReleaseUploads(p, { releaseSourceBucket: 'test-bucket', region: 'eu-central-1' })
  uploads.s3 = new S3Client({ region: 'eu-central-1', credentials: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret' } })
  const staged = new Map()
  uploads.s3.send = async command => {
    const key = command.input.Key
    const kind = command.constructor.name
    if (kind === 'GetObjectCommand') {
      if (!staged.has(key)) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' })
      return { ContentLength: staged.get(key).length, Body: { transformToByteArray: async () => staged.get(key) } }
    }
    if (kind === 'DeleteObjectCommand') { staged.delete(key); return {} }
    throw new Error('unexpected S3 command ' + kind)
  }
  const uploadSession = { credential: reconnected, projectId: project.id }
  const keyFor = begun => `projects/${project.id}/uploads/${begun.uploadId}.zip`
  const first = await uploads.begin(uploadSession)
  assert.match(first.uploadUrl, new RegExp(`/projects/${project.id}/uploads/${first.uploadId}\\.zip\\?`))
  assert.equal(first.maxBytes, 20 * 1024 * 1024)
  await assert.rejects(uploads.submit(uploadSession, first.uploadId), { status: 404 })
  await assert.rejects(uploads.submit(uploadSession, 'not-a-uuid'), { status: 400 })
  staged.set(keyFor(first), Buffer.from(zipSync({ 'server.mjs': Buffer.from('export {}'), '.env': Buffer.from('SECRET=1') })))
  await assert.rejects(uploads.submit(uploadSession, first.uploadId), { status: 422 })
  assert.equal(staged.has(keyFor(first)), false)
  const big = await uploads.begin(uploadSession)
  staged.set(keyFor(big), Buffer.alloc(20 * 1024 * 1024 + 1))
  await assert.rejects(uploads.submit(uploadSession, big.uploadId), { status: 400 })
  assert.equal(staged.has(keyFor(big)), false)
  const good = await uploads.begin(uploadSession)
  staged.set(keyFor(good), Buffer.from(zipSync({ 'server.mjs': Buffer.from('export const viaUpload = true') })))
  const uploaded = await uploads.submit(uploadSession, good.uploadId)
  assert.equal(uploaded.status, 'approved')
  assert.equal(uploaded.fileCount, 1)
  // Mit Build-Ziel legt das Einreichen den Auftrag selbst an und löst den älteren ab.
  const { rows: jobsAfterUpload } = await scoped.query(
    'SELECT release_id, status FROM public.release_jobs WHERE project_id = $1 ORDER BY created_at',
    [project.id],
  )
  assert.deepEqual(
    jobsAfterUpload.map(job => [job.release_id === uploaded.id, job.status]),
    [[false, 'superseded'], [true, 'queued']],
  )
  assert.equal(staged.has(keyFor(good)), false)
  const elsewhere = { credential: reconnected, projectId: randomUUID() }
  await assert.rejects(uploads.submit(elsewhere, good.uploadId), { status: 404 })

  await auth.revokeGrant(owner, releaseAgent.grantId)
  await assert.rejects(releases.submit(reconnected, archive), { status: 401 })
  await assertState('disconnected')
  // Deployment-Fortschritt: erst unterwegs, dann aktiv. Am Ende des Tests eingefügt, weil
  // eine aktive Bereitstellung projects.active_deployment_id setzt und is_ready/setup.state
  // beeinflusst, was frühere assertState(...)-Aufrufe durcheinanderbrächte.
  // Der Upload-Test weiter oben hat selbst ein neues Release eingereicht (uploaded);
  // das ist jetzt das "aktuellste" und wird hier weiterverwendet.
  const liveRelease = uploaded
  // Ein Deployment setzt in der echten Kette immer einen erfolgreichen Build desselben
  // Releases voraus (siehe LambdaDeployments). Ohne diese Zeile bliebe release_get_status
  // beim Build-Schritt stehen und würde das Deployment nie erwähnen.
  await scoped.query(
    `INSERT INTO public.release_builds(release_id,provider_id,status,image_uri)
     VALUES($1,'test-build-project:456','succeeded',$2)`,
    [liveRelease.id, `test-repo:${liveRelease.id}`],
  )

  const deploymentId = randomUUID()
  await scoped.query(
    `INSERT INTO public.deployments(id,project_id,version_number,created_by_user_id,status,source_object_key,source_object_version,release_id)
     VALUES($1,$2,1,$3,'deploying','source','version',$4)`,
    [deploymentId, project.id, u.id, liveRelease.id],
  )
  const deployingProgress = await releaseProgress(p, project.id)
  assert.equal(deployingProgress.deployment.status, 'deploying')
  assert.equal(deployingProgress.appLive, false)
  assert.match(deployingProgress.nextStep, /preview is being prepared/)

  await scoped.query("UPDATE public.deployments SET status='ready' WHERE id=$1", [deploymentId])
  const previewProgress = await releaseProgress(p, project.id)
  assert.equal(previewProgress.previewReady, true)
  assert.equal(previewProgress.appLive, false)
  assert.match(previewProgress.nextStep, /not published yet/)

  await scoped.query(
    "UPDATE public.deployments SET status='succeeded', image_digest='sha256:test', finished_at=clock_timestamp() WHERE id=$1",
    [deploymentId],
  )
  const succeededNotActiveProgress = await releaseProgress(p, project.id)
  assert.equal(succeededNotActiveProgress.deployment.status, 'succeeded')
  assert.equal(succeededNotActiveProgress.appLive, false)

  await scoped.query('UPDATE public.projects SET active_deployment_id=$2 WHERE id=$1', [project.id, deploymentId])
  const liveProgress = await releaseProgress(p, project.id)
  assert.equal(liveProgress.appLive, true)
  // Ohne Zugriffs-Gateway ist die Version live, aber im Browser noch nicht zu öffnen.
  assert.equal(liveProgress.availability.appHosting, false)
  assert.match(liveProgress.nextStep, /new version is live.*not available in this environment yet/)
  p.appGatewayProjectId = project.id
  const hostedProgress = await releaseProgress(p, project.id)
  assert.equal(hostedProgress.availability.appHosting, true)
  assert.match(hostedProgress.nextStep, /app is live/)

  console.log('OAuth with PKCE, refresh rotation, ticket sign-in, revocation, deploy tokens, access checks, automatic release approval, isolated build submission and release progress passed.')
} finally { await pool.query(`DROP SCHEMA ${schema} CASCADE`); await pool.end() }
