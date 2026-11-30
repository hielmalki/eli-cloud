// Prüft das endgültige Löschen eines Projekts gegen echtes PostgreSQL. AWS ist durch Fakes ersetzt.
// Geprüft wird die ganze Kette: sofortige Sperre, Abbau, Datenbankzeilen, Audit-Protokoll.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createDatabase } from '../../backend/database.mjs'
import { Platform } from '../../backend/platform.mjs'
import { ProjectDeletions } from '../../backend/projectDeletion.mjs'

const pool = createDatabase(process.env.DATABASE_URL)
const schema = 'deletion_test_' + randomUUID().replaceAll('-', '')
const replace = sql => sql.replaceAll('public.', schema + '.').replaceAll("'public'", `'${schema}'`)
const scoped = {
  query: (sql, values) => pool.query(replace(sql), values),
  connect: async () => {
    const client = await pool.connect()
    return { query: (sql, values) => client.query(replace(sql), values), release: () => client.release() }
  },
}

const config = {
  region: 'eu-central-1',
  awsAccountId: '123456789012',
  releasePipeline: true,
  releaseSourceBucket: 'test-release-bucket',
  workerLeaseSeconds: 60,
}

const awsError = name => Object.assign(new Error(name), { name })

// AWS nach einem erfolgreichen Abbau: Es gibt nichts mehr.
function emptyAws() {
  const sent = []
  const client = answers => ({
    async send(command) {
      sent.push(command.constructor.name)
      const answer = answers[command.constructor.name]
      if (answer instanceof Error) {
        throw answer
      }
      return answer ?? {}
    },
  })
  return {
    sent,
    clients: {
      lambda: client({ DeleteFunctionCommand: awsError('ResourceNotFoundException'), GetFunctionCommand: awsError('ResourceNotFoundException') }),
      ecr: client({ DeleteRepositoryCommand: awsError('RepositoryNotFoundException'), DescribeRepositoriesCommand: awsError('RepositoryNotFoundException') }),
      logs: client({ DeleteLogGroupCommand: awsError('ResourceNotFoundException'), DescribeLogGroupsCommand: { logGroups: [] } }),
      iam: client({ ListRolePoliciesCommand: awsError('NoSuchEntityException'), GetRoleCommand: awsError('NoSuchEntityException') }),
      s3: client({ ListObjectVersionsCommand: {} }),
    },
  }
}

const count = async (table, column, id) =>
  (await scoped.query(`SELECT count(*)::int AS n FROM public.${table} WHERE ${column} = $1`, [id])).rows[0].n

try {
  await pool.query(`CREATE SCHEMA ${schema}`)
  for (const name of (await readdir(new URL('../migrations/', import.meta.url))).filter(file => file.endsWith('.sql')).sort()) {
    await scoped.query(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'))
  }

  const platform = new Platform(scoped, 'issuer')
  const identity = name => ({ issuer: 'issuer', id: name, email: `${name}@example.test` })
  const ownerIdentity = identity('owner')
  const memberIdentity = identity('member')
  const strangerIdentity = identity('stranger')
  const adminIdentity = identity('admin')
  const owner = await platform.ensureUser(ownerIdentity)
  const member = await platform.ensureUser(memberIdentity)
  await platform.ensureUser(strangerIdentity)
  await platform.ensureUser(adminIdentity)
  await scoped.query("UPDATE public.users SET platform_role = 'platform_admin' WHERE email = 'admin@example.test'")
  await platform.check()

  const project = await platform.createProject(ownerIdentity, { name: 'Billing' }, randomUUID())
  const survivor = await platform.createProject(ownerIdentity, { name: 'Survivor' }, randomUUID())
  await platform.grant(ownerIdentity, project.id, 'member@example.test', randomUUID())

  // Ein Projekt, das schon veröffentlicht war: Freigabe, aktive Version, Ressourcen, Auftrag, MCP-Zugang.
  const releaseId = randomUUID()
  await scoped.query(
    `INSERT INTO public.release_reviews(id, project_id, requested_by_user_id, client_name, status, manifest,
       source_sha256, source_bytes, file_count, source_object_key, source_object_version, decided_at)
     VALUES ($1, $2, $3, 'test', 'approved', '{}', $4, 10, 2, 'projects/x/releases/x.zip', 'v1', now())`,
    [releaseId, project.id, owner.id, 'f'.repeat(64)],
  )
  const { rows: [deployment] } = await scoped.query(
    `INSERT INTO public.deployments(project_id, version_number, created_by_user_id, status, source_object_key,
       source_object_version, image_digest, finished_at, release_id, lambda_version)
     VALUES ($1, 1, $2, 'succeeded', 'k', 'v', $3, now(), $4, '1') RETURNING id`,
    [project.id, owner.id, 'sha256:' + 'a'.repeat(64), releaseId],
  )
  await scoped.query('UPDATE public.projects SET active_deployment_id = $2 WHERE id = $1', [project.id, deployment.id])
  await scoped.query(
    `INSERT INTO public.app_resources(project_id, execution_role_arn, build_role_arn, repository_uri, function_arn, log_group_name)
     VALUES ($1, 'a', 'b', 'c', 'd', 'e')`,
    [project.id],
  )
  await scoped.query("INSERT INTO public.release_jobs(project_id, release_id, status) VALUES ($1, $2, 'running')", [project.id, releaseId])
  const grantId = randomUUID()
  await scoped.query(
    `INSERT INTO public.agent_tokens(id, user_id, client_name, scope, access_hash, access_expires_at, refresh_hash, refresh_expires_at)
     VALUES ($1, $2, 'Codex', 'deploy', 'a', now() + interval '1 hour', 'r', now() + interval '1 day')`,
    [grantId, owner.id],
  )
  await scoped.query(
    `INSERT INTO public.mcp_deploy_tokens(token_hash, agent_token_id, project_id, expires_at)
     VALUES ($1, $2, $3, now() + interval '10 minutes')`,
    ['d'.repeat(64), grantId, project.id],
  )

  // 1 · Wer nicht löschen darf, bekommt 403. Ein falscher Name löscht nichts.
  await assert.rejects(platform.deleteProject(memberIdentity, project.id, 'Billing', randomUUID()), { status: 403 })
  await assert.rejects(platform.deleteProject(strangerIdentity, project.id, 'Billing', randomUUID()), { status: 403 })
  await assert.rejects(platform.deleteProject(ownerIdentity, project.id, 'billing', randomUUID()), { status: 400 })
  await assert.rejects(platform.deleteProject(ownerIdentity, project.id, undefined, randomUUID()), { status: 400 })
  assert.equal((await scoped.query('SELECT access_status FROM public.projects WHERE id = $1', [project.id])).rows[0].access_status, 'enabled')

  // 2 · Der Owner löscht: Das Projekt ist sofort für alle gesperrt und verschwindet aus den Listen.
  assert.deepEqual(await platform.deleteProject(ownerIdentity, project.id, 'Billing', randomUUID()), { projectId: project.id, status: 'deleting' })
  assert.equal((await scoped.query('SELECT access_status FROM public.projects WHERE id = $1', [project.id])).rows[0].access_status, 'deleting')
  await assert.rejects(platform.access(memberIdentity, project.id), { status: 403 })
  // Owner und Admin sehen den Stand des Abbaus. Andere Nutzer bekommen die Projektseite nicht mehr.
  const ownerView = await platform.project(ownerIdentity, project.id)
  assert.equal(ownerView.access_status, 'deleting')
  assert.equal(ownerView.deletion.status, 'queued')
  assert.equal(ownerView.can_open || ownerView.can_delete, false)
  assert.equal((await platform.project(adminIdentity, project.id)).is_admin_view, true)
  await assert.rejects(platform.project(memberIdentity, project.id), { status: 403 })
  await assert.rejects(platform.project(strangerIdentity, project.id), { status: 403 })
  await assert.rejects(platform.grant(ownerIdentity, project.id, 'stranger@example.test', randomUUID()), { status: 403 })
  // Das Projekt bleibt in der Liste, bis AWS wirklich leer ist. Es lässt sich aber nicht mehr öffnen oder löschen.
  const ownerList = (await platform.overview(ownerIdentity)).projects
  assert.deepEqual(ownerList.map(row => row.id).sort(), [project.id, survivor.id].sort())
  const pendingRow = ownerList.find(row => row.id === project.id)
  assert.equal(pendingRow.deletion_status, 'queued')
  assert.equal(pendingRow.can_delete, false)
  assert.equal(pendingRow.can_open, false)
  assert.equal((await platform.overview(memberIdentity)).projects.find(row => row.id === project.id).can_open, false)
  // Der Stand des Abbaus: 200 mit Stand für Auftraggeber und Admin, 403 für Fremde, 404 ohne Auftrag.
  assert.equal((await platform.deletionStatus(ownerIdentity, project.id)).status, 'queued')
  assert.equal((await platform.deletionStatus(adminIdentity, project.id)).status, 'queued')
  await assert.rejects(platform.deletionStatus(strangerIdentity, project.id), { status: 403 })
  await assert.rejects(platform.deletionStatus(ownerIdentity, survivor.id), { status: 404 })
  // Offene Upload-Nachweise enden sofort. Die Anmeldung des Agents gehört zum Konto und bleibt.
  assert.equal(await count('mcp_deploy_tokens', 'project_id', project.id), 0)
  assert.equal(await count('agent_tokens', 'id', grantId), 1)
  assert.equal((await scoped.query("SELECT status FROM public.release_jobs WHERE project_id = $1", [project.id])).rows[0].status, 'superseded')

  // Ein zweiter Aufruf ist harmlos und führt nicht zu einem zweiten Auftrag. Gelöscht wird nicht zweimal.
  await assert.rejects(platform.deleteProject(ownerIdentity, project.id, 'Billing', randomUUID()), { status: 403 })
  assert.equal(await count('project_deletions', 'project_id', project.id), 1)

  // 3 · Der Admin sieht den Auftrag in seiner Liste.
  const listed = (await platform.list(adminIdentity, 'projects')).items.find(row => row.id === project.id)
  assert.equal(listed.access_status, 'deleting')
  assert.equal(listed.deletion_status, 'queued')

  // 4 · Solange ein Release-Schritt noch läuft, wird nichts gelöscht.
  await scoped.query("UPDATE public.release_jobs SET lease_owner = 'w', lease_until = now() + interval '1 minute' WHERE project_id = $1", [project.id])
  const waiting = emptyAws()
  const deletions = new ProjectDeletions(scoped, config, waiting.clients)
  assert.deepEqual(await deletions.runDue(), ['waiting'])
  assert.equal(waiting.sent.length, 0)
  assert.equal(await count('projects', 'id', project.id), 1)

  // 5 · Ein Fehler in AWS lässt Projekt und Zeilen bestehen und wird sichtbar.
  await scoped.query("UPDATE public.release_jobs SET lease_owner = NULL, lease_until = NULL WHERE project_id = $1", [project.id])
  await scoped.query("UPDATE public.project_deletions SET next_attempt_at = now() WHERE project_id = $1", [project.id])
  const denied = emptyAws()
  denied.clients.lambda = { send: async () => { throw awsError('AccessDeniedException') } }
  assert.deepEqual(await new ProjectDeletions(scoped, config, denied.clients).runDue(), ['retry'])
  assert.equal(await count('projects', 'id', project.id), 1)
  const failing = (await scoped.query('SELECT status, attempt_count, last_error FROM public.project_deletions WHERE project_id = $1', [project.id])).rows[0]
  assert.equal(failing.status, 'queued')
  assert.equal(failing.attempt_count, 1)
  assert.match(failing.last_error, /AccessDeniedException/)

  // Nach zu vielen Fehlversuchen bleibt der Auftrag sichtbar stehen, und nur ein Admin startet ihn neu.
  await scoped.query("UPDATE public.project_deletions SET status = 'failed' WHERE project_id = $1", [project.id])
  await assert.rejects(platform.retryProjectDeletion(ownerIdentity, project.id, randomUUID()), { status: 403 })
  await platform.retryProjectDeletion(adminIdentity, project.id, randomUUID())
  assert.equal((await scoped.query('SELECT status, attempt_count FROM public.project_deletions WHERE project_id = $1', [project.id])).rows[0].attempt_count, 0)
  // Auch ein wartender Auftrag lässt sich sofort neu anstoßen. Ein Projekt ohne Löschauftrag nicht.
  await platform.retryProjectDeletion(adminIdentity, project.id, randomUUID())
  await assert.rejects(platform.retryProjectDeletion(adminIdentity, survivor.id, randomUUID()), { status: 409 })

  // 6 · Danach läuft der Abbau durch: AWS wird abgeräumt, dann verschwinden die Zeilen.
  const done = emptyAws()
  assert.deepEqual(await new ProjectDeletions(scoped, config, done.clients).runDue(), ['done'])
  assert.ok(done.sent.includes('DeleteFunctionCommand'))
  assert.ok(done.sent.includes('DeleteLogGroupCommand'))
  for (const [table, column] of [['projects', 'id'], ['deployments', 'project_id'], ['project_grants', 'project_id'],
    ['app_resources', 'project_id'], ['release_reviews', 'project_id'], ['release_jobs', 'project_id'],
    ['mcp_deploy_tokens', 'project_id']]) {
    assert.equal(await count(table, column, project.id), 0, `${table} is empty for the deleted project`)
  }
  assert.equal((await scoped.query('SELECT status FROM public.project_deletions WHERE project_id = $1', [project.id])).rows[0].status, 'done')
  // Erst jetzt meldet der Stand "fertig" (null wird zu HTTP 204), und das Projekt ist aus der Liste verschwunden.
  assert.equal(await platform.deletionStatus(ownerIdentity, project.id), null)
  assert.deepEqual((await platform.overview(ownerIdentity)).projects.map(row => row.id), [survivor.id])

  // 7 · Andere Projekte bleiben unberührt, und das Audit-Protokoll bleibt erhalten.
  assert.equal(await count('projects', 'id', survivor.id), 1)
  assert.equal(await count('project_grants', 'project_id', survivor.id), 1)
  const actions = (await scoped.query('SELECT action FROM public.audit_events WHERE project_id = $1 ORDER BY created_at, id', [project.id])).rows.map(row => row.action)
  for (const action of ['project.created', 'project.access_granted', 'project.deletion_requested', 'project.deleted']) {
    assert.ok(actions.includes(action), `audit keeps ${action}`)
  }
  assert.equal(member.id !== owner.id, true)

  // 8 · Der Platform-Admin löscht auch ein Projekt, das ihm nicht gehört. Gesperrte Projekte gehen ebenfalls.
  const foreign = await platform.createProject(ownerIdentity, { name: 'Foreign app' }, randomUUID())
  await scoped.query("UPDATE public.projects SET access_status = 'blocked' WHERE id = $1", [foreign.id])
  await platform.deleteProject(adminIdentity, foreign.id, 'Foreign app', randomUUID())
  assert.deepEqual(await new ProjectDeletions(scoped, config, emptyAws().clients).runDue(), ['done'])
  assert.equal(await count('projects', 'id', foreign.id), 0)

  // 9 · Ohne AWS-Zugang wird ein Projekt mit Ressourcen nie nur aus der Datenbank entfernt.
  const withResources = await platform.createProject(ownerIdentity, { name: 'Has resources' }, randomUUID())
  await scoped.query(
    `INSERT INTO public.app_resources(project_id, execution_role_arn, build_role_arn, repository_uri, function_arn, log_group_name)
     VALUES ($1, 'a', 'b', 'c', 'd', 'e')`,
    [withResources.id],
  )
  await platform.deleteProject(ownerIdentity, withResources.id, 'Has resources', randomUUID())
  assert.deepEqual(await new ProjectDeletions(scoped, { ...config, releasePipeline: false }).runDue(), ['retry'])
  assert.equal(await count('projects', 'id', withResources.id), 1)

  console.log('Project deletion passed: permissions, confirmation by name, immediate lock, waiting for release steps, AWS failures, admin retry, ordered row removal, audit trail, other projects untouched.')
} finally {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  await pool.end()
}
