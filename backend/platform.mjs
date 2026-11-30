import { projectLifecycle } from './projectLifecycle.mjs'
import { randomUUID } from 'node:crypto'
import { transaction } from './database.mjs'
import { forbidden, requireActive, requirePlatformAdmin, requireProjectAccess, requireGrantManager, requireProjectSetup, requireProjectDeletion, requireDeletingProjectView } from './authorization.mjs'
import { fail } from './errors.mjs'
import { logger } from './logger.mjs'

const log = logger.child('Platform')

const READY = "(p.mcp_connected_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.deployments d WHERE d.id=p.active_deployment_id AND d.project_id=p.id AND d.status='succeeded'))"
// Verbunden heißt: Ein Agent hat schon an der App gearbeitet, und der Owner ist noch mit einem angemeldet.
const CONNECTED = `(p.access_status='enabled' AND p.mcp_connected_at IS NOT NULL AND EXISTS(
  SELECT 1 FROM public.agent_tokens a JOIN public.users u ON u.id=a.user_id
  WHERE a.revoked_at IS NULL AND a.refresh_expires_at>now()
  AND u.status='active' AND u.id=p.owner_user_id))`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw fail(400, 'A valid ID is required.')
  return value
}
function status(value) {
  if (!['active', 'suspended'].includes(value)) throw fail(400, 'Choose active or suspended.')
  return value
}
export class Platform {
  constructor(pool, issuer) { this.pool = pool; this.issuer = issuer }
  async check() {
    const { rows } = await this.pool.query("SELECT version FROM public.schema_migrations WHERE version='020_agent_login'")
    if (!rows.length) throw new Error('Apply platform database migrations before starting the backend.')
  }
  // Called only with the identity returned by verified Cognito authentication
  // or the trusted server-side session. An existing role/status is never reset.
  async ensureUser(identity) {
    if (!identity || identity.issuer !== this.issuer || !identity.id || !identity.email) throw forbidden()
    return transaction(this.pool, async db => {
      await db.query(`INSERT INTO public.users(cognito_issuer,cognito_subject,email,display_name)
        VALUES($1,$2,$3,$4) ON CONFLICT(cognito_issuer,cognito_subject) DO NOTHING`,
      [identity.issuer, identity.id, identity.email, identity.name || null])
      const { rows } = await db.query('SELECT * FROM public.users WHERE cognito_issuer=$1 AND cognito_subject=$2', [identity.issuer, identity.id])
      const user = requireActive(rows[0])
      log.debug('user ensured', { userId: user.id })
      return user
    })
  }
  async actor(db, identity) {
    if (!identity || identity.issuer !== this.issuer) throw forbidden()
    const { rows } = await db.query('SELECT * FROM public.users WHERE cognito_issuer=$1 AND cognito_subject=$2 FOR SHARE', [identity.issuer, identity.id])
    return requireActive(rows[0])
  }
  async context(db, projectId, userId) {
    const { rows } = await db.query(`SELECT p.*,${READY} AS is_ready,${CONNECTED} AS has_active_mcp_connection,
      EXISTS(SELECT 1 FROM public.project_grants g WHERE g.project_id=p.id AND g.user_id=$2 AND g.revoked_at IS NULL) AS has_grant
      FROM public.projects p WHERE p.id=$1`, [projectId,userId])
    return rows[0]
  }
  async audit(db, actor, action, targets, changes, requestId) {
    await db.query(`INSERT INTO public.audit_events(actor_type,actor_user_id,action,project_id,target_user_id,request_id,changes)
      VALUES('user',$1,$2,$3,$4,$5,$6)`, [actor.id,action,targets.projectId || null,targets.userId || null,requestId,JSON.stringify(changes)])
  }
  async me(identity) {
    return transaction(this.pool, async db => {
      const u = await this.actor(db, identity)
      return { id:u.id, email:u.email, displayName:u.display_name, platformRole:u.platform_role, status:u.status }
    })
  }
  async overview(identity) {
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      const {rows:projects}=await db.query(`SELECT p.id,p.name,p.description,p.owner_user_id,p.created_by_user_id,p.updated_at,p.active_deployment_id,p.slug,p.access_status,p.observed_runtime_state,p.mcp_connected_at,
        latest.status AS latest_deployment_status,
        CASE WHEN p.owner_user_id=$1 THEN latest.version_number
          WHEN p.access_status='enabled' AND p.mcp_connected_at IS NOT NULL THEN active.version_number
        END AS latest_version,
        (p.access_status='enabled' AND p.owner_user_id=$1) AS can_share,
        (p.access_status='enabled' AND ${READY}) AS can_open,
        (p.access_status='enabled' AND p.owner_user_id=$1) AS can_setup,
        (p.access_status<>'deleting' AND p.owner_user_id=$1) AS can_delete,
        pd.status AS deletion_status,
        ${READY} AS is_ready,${CONNECTED} AS has_active_mcp_connection
        FROM public.projects p
        LEFT JOIN public.project_deletions pd ON pd.project_id=p.id
        LEFT JOIN LATERAL (
          SELECT d.status,d.version_number FROM public.deployments d
          WHERE d.project_id=p.id ORDER BY d.version_number DESC LIMIT 1
        ) latest ON true
        LEFT JOIN public.deployments active ON active.id=p.active_deployment_id
          AND active.project_id=p.id AND active.status='succeeded'
        WHERE (p.owner_user_id=$1 OR EXISTS(SELECT 1 FROM public.project_grants g WHERE g.project_id=p.id AND g.user_id=$1 AND g.revoked_at IS NULL))
        ORDER BY p.name,p.id`,[actor.id])
      const {rows:collaborators}=await db.query(`SELECT g.project_id,u.id AS user_id,u.email,u.display_name,u.status,
        g.granted_at,(u.id=p.owner_user_id) AS is_owner
        FROM public.project_grants g JOIN public.projects p ON p.id=g.project_id JOIN public.users u ON u.id=g.user_id
        WHERE g.revoked_at IS NULL AND p.id=ANY($2::uuid[])
        AND u.id<>$1 AND p.access_status='enabled'
        ORDER BY u.email,p.name,g.project_id`,[actor.id,projects.map(p=>p.id)])
      log.debug('overview loaded', { userId: actor.id, projects: projects.length, collaborators: collaborators.length })
      return {projects:projects.map(p=>({...p,setup_state:projectLifecycle(p,p.latest_deployment_status ? {status:p.latest_deployment_status} : null).state})),collaborators}
    })
  }
  async list(identity, type, after) {
    if (after) uuid(after)
    return transaction(this.pool, async db => {
      const actor = await this.actor(db,identity)
      requirePlatformAdmin(actor)
      // Explicit allowlists prevent accidental inclusion of customer content.
      const queries = {
        users: 'SELECT id,email,display_name,platform_role,status,created_at FROM public.users',
        // Der Löschstatus gehört dazu, damit der Admin sieht, ob der Abbau läuft oder gescheitert ist.
        projects: `SELECT id,name,updated_at,active_deployment_id,access_status,desired_runtime_state,observed_runtime_state,deletion_status,deletion_error
          FROM (SELECT p.id,p.name,p.updated_at,p.active_deployment_id,p.access_status,p.desired_runtime_state,p.observed_runtime_state,
            d.status AS deletion_status,d.last_error AS deletion_error
            FROM public.projects p LEFT JOIN public.project_deletions d ON d.project_id=p.id) listed`,
      }
      if (!queries[type]) throw fail(404,'Not found.')
      const { rows } = await db.query(`${queries[type]} WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 51`,[after || null])
      return { items:rows.slice(0,50), nextCursor:rows.length>50 ? rows[49].id : null }
    })
  }
  async setStatus(identity, type, targetId, newStatus, requestId) {
    uuid(targetId); status(newStatus)
    if (type!=='users') throw fail(404,'Not found.')
    return transaction(this.pool, async db => {
      const actor = await this.actor(db,identity); requirePlatformAdmin(actor)
      if (type==='users' && actor.id===targetId) throw fail(409,'You cannot suspend your own account through this endpoint.')
      const { rows } = await db.query(`SELECT id,status FROM public.${type} WHERE id=$1 FOR UPDATE`,[targetId])
      if (!rows[0]) throw fail(404,'Not found.')
      await db.query(`UPDATE public.${type} SET status=$2 WHERE id=$1`,[targetId,newStatus])
      await this.audit(db,actor,`${type}.status_changed`,{userId:targetId},
        {before:rows[0].status,after:newStatus},requestId)
      return { id:targetId,status:newStatus }
    })
  }
  async access(identity, projectId) {
    uuid(projectId)
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      requireProjectAccess(actor,await this.context(db,projectId,actor.id))
      return { projectId,allowed:true }
    })
  }
  // Ohne previewId die veröffentlichte Version für alle mit Zugriff. Mit previewId genau diese
  // fertige Version, auch vor dem Veröffentlichen, dann aber nur für den Owner.
  async appVersion(identity, projectId, previewId) {
    return transaction(this.pool, async db => {
      const actor = await this.actor(db, identity)
      const context = await this.context(db, projectId, actor.id)
      if (previewId) {
        uuid(previewId)
        requireProjectSetup(actor, context)
      } else {
        requireProjectAccess(actor, context)
      }
      const { rows: [deployment] } = await db.query(
        `SELECT runtime, lambda_version AS version, static_files AS files
         FROM public.deployments
         WHERE id = $1 AND project_id = $2 AND status IN ('ready', 'succeeded', 'rolled_back')`,
        [previewId || context.active_deployment_id, projectId],
      )
      if (deployment?.runtime === 'static' && deployment.files) return deployment
      if (!/^\d+$/.test(deployment?.version)) throw forbidden()
      return deployment
    })
  }
  // Schaltet die Vorschau live. Erst hier wird eine Version für andere sichtbar.
  async publish(identity, projectId, deploymentId, requestId) {
    uuid(projectId)
    uuid(deploymentId)

    const check = async db => {
      const actor = await this.actor(db, identity)
      const context = await this.context(db, projectId, actor.id)
      requireProjectSetup(actor, context)
      const { rows: [deployment] } = await db.query(
        `SELECT id, status, runtime, version_number AS version, lambda_version AS "lambdaVersion",
                EXISTS (
                  SELECT 1 FROM public.deployments newer
                  WHERE newer.project_id = mine.project_id AND newer.version_number > mine.version_number
                    AND newer.status IN ('ready', 'succeeded', 'rolled_back')
                ) AS outdated
         FROM public.deployments mine WHERE id = $1 AND project_id = $2`,
        [deploymentId, projectId],
      )
      // Ein zweiter Klick auf dieselbe Version ist kein Fehler.
      const published = deployment?.id === context.active_deployment_id
      if (!published && (deployment?.status !== 'ready' || deployment.outdated)) {
        throw fail(409, 'This preview is no longer current. Refresh the project and try again.')
      }
      return { actor, deployment, published }
    }

    const { deployment, published } = await transaction(this.pool, check)
    if (published) {
      return { version: deployment.version }
    }

    // Statische Versionen haben keine Funktion. Bei allen anderen zeigt zuerst der Alias auf die Version.
    if (deployment.lambdaVersion) {
      if (!this.deployments) {
        throw fail(503, 'Publishing is not available in this environment.')
      }
      await this.deployments.publishAlias(projectId, deployment)
    }

    return transaction(this.pool, async db => {
      // Dieselbe Sperre wie beim Einreichen: Releases eines Projekts laufen nacheinander.
      await db.query("SELECT pg_advisory_xact_lock(hashtext('release:' || $1))", [projectId])
      const current = await check(db)
      if (current.published) {
        return { version: deployment.version }
      }
      const { rowCount } = await db.query(
        `UPDATE public.projects SET active_deployment_id = $2,
           desired_runtime_state = 'running', observed_runtime_state = 'running'
         WHERE id = $1 AND access_status = 'enabled'
           AND (desired_runtime_state = 'running' OR active_deployment_id IS NULL)`,
        [projectId, deploymentId],
      )
      if (rowCount !== 1) {
        throw fail(409, 'The project is blocked or stopped, so the version was not published.')
      }
      await db.query(
        "UPDATE public.deployments SET status = 'succeeded', finished_at = now() WHERE id = $1",
        [deploymentId],
      )
      await this.audit(
        db, current.actor, 'release.published', { projectId }, { version: deployment.version }, requestId,
      )
      return { version: deployment.version }
    })
  }
  // Used for direct project URLs too; membership never exposes owner setup.
  async project(identity, projectId, setupOnly = false) {
    uuid(projectId)
    const details = await transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      const context=await this.context(db,projectId,actor.id)
      const owner=context?.owner_user_id===actor.id
      const admin=actor.platform_role==='platform_admin'
      // Ein Projekt im Abbau zeigt nur den Stand des Abbaus, bis es wirklich weg ist.
      if (context?.access_status==='deleting') {
        requireDeletingProjectView(actor,context)
        return {id:context.id,name:context.name,access_status:'deleting',can_setup:false,can_open:false,can_launch:false,app_url:null,
          is_ready:false,can_delete:false,is_admin_view:admin,deletion:await this.deletionState(db,projectId)}
      }
      // Platform-Admins öffnen jedes Projekt. Sie sehen Metadaten, aber nicht den Inhalt der App.
      if (admin && !owner && !setupOnly) {
        if (!context) throw forbidden()
        return {id:context.id,name:context.name,access_status:context.access_status,can_setup:false,can_open:false,can_launch:false,
          app_url:null,is_ready:context.is_ready,can_delete:true,is_admin_view:true,deletion:null}
      }
      if (setupOnly || owner) requireProjectSetup(actor,context)
      else requireProjectAccess(actor,context)
      const result = {id:context.id,name:context.name,access_status:context.access_status,can_setup:owner,can_delete:owner,is_admin_view:false,deletion:null,can_open:context.access_status==='enabled' && context.has_grant && context.is_ready,is_ready:context.is_ready}
      result.can_launch = result.can_open && (Boolean(this.appGatewayDomain) || this.appGatewayProjectId === projectId)
      // Adresse der App in Produktion. Sie verlangt Anmeldung und Zugriff auf das Projekt.
      result.app_url = result.can_launch && this.appGatewayDomain ? `https://${projectId}.${this.appGatewayDomain}` : null
      // Die Vorschau gehört dem Owner und braucht keine veröffentlichte Version.
      result.can_preview = owner && context.access_status === 'enabled'
        && (Boolean(this.appGatewayDomain) || this.appGatewayProjectId === projectId)
      result.preview_url = result.can_preview && this.appGatewayDomain ? `https://${projectId}.${this.appGatewayDomain}` : null
      if (owner) {
        const { rows: deployments } = await db.query(`
          SELECT id, status, version_number AS version, created_at AS "startedAt",
            finished_at AS "finishedAt", image_digest AS "imageDigest", release_id AS "releaseId"
          FROM public.deployments
          WHERE project_id=$1 AND (
            id=$2 OR id IN (
              SELECT id FROM public.deployments
              WHERE project_id=$1 ORDER BY version_number DESC LIMIT 20
            )
          )
          ORDER BY version_number DESC`, [projectId, context.active_deployment_id])
        const { rows: people } = await db.query(`
          SELECT u.id, u.display_name AS name, u.email, u.status
          FROM public.project_grants g JOIN public.users u ON u.id=g.user_id
          WHERE g.project_id=$1 AND g.revoked_at IS NULL AND u.id<>$2
          ORDER BY u.email`, [projectId, actor.id])
        const { rows: activity } = await db.query(`
          SELECT id, action, created_at AS "createdAt"
          FROM public.audit_events
          WHERE project_id=$1 AND action IN (
            'project.created', 'project.access_granted', 'project.access_revoked',
            'mcp.handshake'
          )
          ORDER BY created_at DESC, id DESC LIMIT 10`, [projectId])
        const latest = deployments[0]
        result.setup = projectLifecycle(context, latest && {
          id: latest.id,
          status: latest.status,
          version_number: latest.version,
          created_at: latest.startedAt,
          finished_at: latest.finishedAt,
        })
        // Offen zur Veröffentlichung ist nur die neueste fertige Version. Ältere sind überholt.
        const newestFinished = deployments.find(item => ['ready', 'succeeded', 'rolled_back'].includes(item.status))
        result.preview = newestFinished?.status === 'ready'
          ? { id: newestFinished.id, version: newestFinished.version }
          : null
        result.details = {
          description: context.description,
          createdAt: context.created_at,
          runtime: context.observed_runtime_state,
          deployments,
          people,
          activity,
        }
        if (this.releaseReviews) result.releaseReview = await this.releaseReviews.latest(db, projectId)
        result.capabilities = {
          mcp: !!this.localMcpEnabled,
          releaseReview: !!this.releaseReviews,
          // Mit der Pipeline wird nach der Freigabe automatisch gebaut und veröffentlicht.
          releaseBuild: Boolean(this.releaseBuilds?.canBuild(projectId)),
          automaticReleaseImage: Boolean(this.releaseBuilds?.canBuild(projectId)),
          publishing: Boolean(this.releaseBuilds?.canBuild(projectId)),
          appHosting: result.can_launch,
        }
      }
      return result
    })
    if (details.releaseReview && details.capabilities.releaseBuild) {
      details.releaseBuild = await this.releaseBuilds.read(details.releaseReview.id)
      details.releaseJob = await this.releaseJobs?.forRelease(details.releaseReview.id) ?? null
    }
    return details
  }
  // Stand des Abbaus für Owner und Platform-Admin. Der Fehlertext zeigt, warum ein Versuch gescheitert ist.
  async deletionState(db, projectId) {
    const { rows:[row] }=await db.query(`SELECT status,attempt_count,last_error,next_attempt_at
      FROM public.project_deletions WHERE project_id=$1`,[projectId])
    if (!row) return null
    return {status:row.status,attemptCount:row.attempt_count,lastError:row.last_error,nextAttemptAt:row.next_attempt_at}
  }
  // Fragt, ob der Abbau fertig ist. Gibt null zurück, wenn das Projekt vollständig gelöscht ist (HTTP 204),
  // sonst den Stand des Abbaus. Ohne Löschauftrag gibt es ein 404.
  async deletionStatus(identity, projectId) {
    uuid(projectId)
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      const { rows:[deletion] }=await db.query('SELECT requested_by_user_id,status FROM public.project_deletions WHERE project_id=$1',[projectId])
      if (!deletion) throw fail(404,'Not found.')
      const { rows:[project] }=await db.query('SELECT owner_user_id FROM public.projects WHERE id=$1',[projectId])
      const allowed=actor.platform_role==='platform_admin' || deletion.requested_by_user_id===actor.id || project?.owner_user_id===actor.id
      if (!allowed) throw forbidden()
      // Erst wenn AWS leer ist, setzt der Worker "done" und löscht die Projektzeile in derselben Transaktion.
      if (deletion.status==='done' && !project) return null
      return this.deletionState(db,projectId)
    })
  }
  async createProject(identity, input, requestId) {
    const name = typeof input?.name === 'string' ? input.name.trim() : ''
    if (!name || name.length > 100) throw fail(400,'Enter a project name between 1 and 100 characters.')
    const description = typeof input?.description === 'string' ? input.description.trim() : ''
    if (description.length > 500) throw fail(400, 'Keep the project description to 500 characters.')
    return transaction(this.pool, async db => {
      const actor = await this.actor(db,identity)
      const id = randomUUID()
      const {rows} = await db.query(`INSERT INTO public.projects(id,owner_user_id,created_by_user_id,name,slug,description)
        VALUES($1,$2,$2,$3,$4,$5) RETURNING id,name`,[id,actor.id,name,`app-${id}`,description || null])
      // The projects_grant_owner database trigger creates the owner's access atomically.
      await this.audit(db,actor,'project.created',{projectId:id},{name},requestId)
      return rows[0]
    })
  }
  async grant(identity, projectId, email, requestId) {
    uuid(projectId)
    if (typeof email !== 'string' || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw fail(400,'Enter a valid email address.')
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      const context=await this.context(db,projectId,actor.id)
      requireGrantManager(actor,context)
      const {rows:users}=await db.query('SELECT id,status FROM public.users WHERE lower(email)=lower($1) FOR SHARE',[email.trim()])
      if(users.length!==1) throw fail(users.length?409:404,users.length?'This email matches multiple accounts. Contact your administrator.':'No registered platform user was found for this email.')
      const target=users[0]
      if(target.status!=='active') throw fail(409,'This account is suspended.')
      const {rows}=await db.query(`INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id)
        VALUES($1,$2,$3) ON CONFLICT(project_id,user_id) DO UPDATE
        SET granted_by_user_id=EXCLUDED.granted_by_user_id,granted_at=clock_timestamp(),revoked_at=NULL,revoked_by_user_id=NULL
        WHERE project_grants.revoked_at IS NOT NULL RETURNING user_id`,[projectId,target.id,actor.id])
      if(rows.length) await this.audit(db,actor,'project.access_granted',{projectId,userId:target.id},{granted:true},requestId)
      return {projectId,userId:target.id,granted:true,alreadyGranted:!rows.length}
    })
  }
  async revoke(identity, projectId, userId, requestId) {
    uuid(projectId);uuid(userId)
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity);const context=await this.context(db,projectId,actor.id)
      requireGrantManager(actor,context)
      if (userId===context.owner_user_id) throw fail(409,'Transfer ownership before removing owner access.')
      const { rows }=await db.query(`UPDATE public.project_grants SET revoked_at=clock_timestamp(),revoked_by_user_id=$3
        WHERE project_id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING user_id`,[projectId,userId,actor.id])
      if (rows.length) await this.audit(db,actor,'project.access_revoked',{projectId,userId},{revoked:true},requestId)
      return { projectId,userId,revoked:true }
    })
  }
  // Löscht ein Projekt endgültig. Hier passiert nur der schnelle Teil: Das Projekt wird sofort gesperrt
  // und ein Auftrag angelegt. Die AWS-Ressourcen baut der Worker ab (backend/projectDeletion.mjs).
  // Erst wenn sie nachweislich weg sind, verschwinden die Datenbankzeilen.
  async deleteProject(identity, projectId, confirmName, requestId) {
    uuid(projectId)
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity)
      await db.query('SELECT 1 FROM public.projects WHERE id=$1 FOR UPDATE',[projectId])
      const context=await this.context(db,projectId,actor.id)
      requireProjectDeletion(actor,context)
      // Der Name wird hier geprüft, nicht nur im Browser. So löscht kein falscher Aufruf ein Projekt.
      if (typeof confirmName!=='string' || confirmName!==context.name) throw fail(400,'Type the exact project name to confirm the deletion.')
      await db.query(`UPDATE public.projects SET access_status='deleting',desired_runtime_state='stopped' WHERE id=$1`,[projectId])
      // Alle Zugänge enden sofort. Das Löschen wartet nicht darauf, dass jemand die Seite schließt.
      await db.query('DELETE FROM public.mcp_deploy_tokens WHERE project_id=$1',[projectId])
      await db.query('DELETE FROM public.app_gateway_tokens WHERE project_id=$1',[projectId])
      // Offene Release-Aufträge werden abgelöst und ihre Generation erhöht, damit ein laufender Schritt
      // nichts mehr fortschreiben kann. Der Lease bleibt stehen: Das Löschen wartet, bis er abgelaufen ist.
      await db.query(`UPDATE public.release_jobs SET status='superseded',generation=generation+1,updated_at=now()
        WHERE project_id=$1 AND status IN ('queued','running')`,[projectId])
      await db.query(`INSERT INTO public.project_deletions(project_id,project_name,requested_by_user_id)
        VALUES($1,$2,$3) ON CONFLICT(project_id) DO NOTHING`,[projectId,context.name,actor.id])
      await this.audit(db,actor,'project.deletion_requested',{projectId},{name:context.name,previousAccessStatus:context.access_status},requestId)
      log.info('project deletion requested', { projectId, userId: actor.id })
      return {projectId,status:'deleting'}
    })
  }
  // Ein hängender oder gescheiterter Abbau bleibt sichtbar. Der Platform-Admin stößt ihn hier sofort
  // erneut an, auch wenn der Worker gerade auf den nächsten Versuch wartet.
  async retryProjectDeletion(identity, projectId, requestId) {
    uuid(projectId)
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity);requirePlatformAdmin(actor)
      const { rows }=await db.query(`UPDATE public.project_deletions
        SET status='queued',attempt_count=0,next_attempt_at=now(),updated_at=now()
        WHERE project_id=$1 AND status IN ('queued','failed') RETURNING project_id`,[projectId])
      if(!rows.length) throw fail(409,'There is no pending deletion for this project.')
      await this.audit(db,actor,'project.deletion_retried',{projectId},{},requestId)
      return {projectId,status:'deleting'}
    })
  }
  async stop(identity, projectId, key, requestId) {
    uuid(projectId)
    if (typeof key!=='string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw fail(400,'An idempotency key of 16–100 letters, digits, hyphens or underscores is required.')
    return transaction(this.pool, async db => {
      const actor=await this.actor(db,identity);requirePlatformAdmin(actor)
      const { rows:existing }=await db.query('SELECT id,project_id,requested_by_user_id,status FROM public.project_operations WHERE idempotency_key=$1',[key])
      if(existing.length){
        if(existing[0].project_id!==projectId || existing[0].requested_by_user_id!==actor.id) throw fail(409,'Idempotency key already used.')
        return {operationId:existing[0].id,status:existing[0].status}
      }
      const { rows }=await db.query(`UPDATE public.projects SET access_status='blocked',desired_runtime_state='stopped' WHERE id=$1 RETURNING id`,[projectId])
      if(!rows.length) throw fail(404,'Not found.')
      const { rows:ops }=await db.query(`INSERT INTO public.project_operations(project_id,requested_by_user_id,operation_type,idempotency_key) VALUES($1,$2,'stop',$3) RETURNING id,status`,[projectId,actor.id,key])
      await this.audit(db,actor,'project.stop_requested',{projectId},{accessStatus:'blocked',desiredRuntimeState:'stopped'},requestId)
      return {operationId:ops[0].id,status:ops[0].status}
    })
  }
}
export function installPlatformRoutes(app, platform) {
  // Every route below requires an authenticated server session. CSRF/origin
  // middleware in app.mjs has already run for every write.
  const handle = action => async (req,res) => {
    if(!req.session.user) throw fail(401,'Sign in to continue.')
    // req.requestId (set in app.mjs) ties this audit_events row to the request's logs.
    res.json(await action(req,req.requestId))
  }
  app.get('/api/platform/overview',handle(req=>platform.overview(req.session.user)))
  app.get('/api/platform/me',handle(req=>platform.me(req.session.user)))
  for(const type of ['users','projects']) {
    app.get(`/api/admin/${type}`,handle(req=>platform.list(req.session.user,type,req.query.after)))
  }
  for(const type of ['users']) {
    app.patch(`/api/admin/${type}/:id/status`,handle((req,id)=>platform.setStatus(req.session.user,type,req.params.id,req.body?.status,id)))
  }
  app.post('/api/projects',handle((req,id)=>platform.createProject(req.session.user,req.body,id)))
  app.get('/api/projects/:id',handle(req=>platform.project(req.session.user,req.params.id)))
  app.get('/api/projects/:id/setup',handle(req=>platform.project(req.session.user,req.params.id,true)))
  app.get('/api/projects/:id/access',handle(req=>platform.access(req.session.user,req.params.id)))
  app.post('/api/projects/:id/deployments/:deploymentId/publish',handle((req,id)=>platform.publish(req.session.user,req.params.id,req.params.deploymentId,id)))
  app.post('/api/projects/:id/grants',handle((req,id)=>platform.grant(req.session.user,req.params.id,req.body?.email,id)))
  app.post('/api/projects/:id/grants/:userId/revoke',handle((req,id)=>platform.revoke(req.session.user,req.params.id,req.params.userId,id)))
  // 202: Der Auftrag ist angenommen, der Abbau in AWS läuft im Hintergrund.
  app.delete('/api/projects/:id',async (req,res)=>{
    if(!req.session.user) throw fail(401,'Sign in to continue.')
    res.status(202).json(await platform.deleteProject(req.session.user,req.params.id,req.body?.confirmName,req.requestId))
  })
  // 200 mit Stand, solange der Abbau läuft. 204, sobald das Projekt vollständig gelöscht ist.
  app.get('/api/projects/:id/deletion',async (req,res)=>{
    if(!req.session.user) throw fail(401,'Sign in to continue.')
    const state=await platform.deletionStatus(req.session.user,req.params.id)
    if(state===null) return res.status(204).end()
    res.json(state)
  })
  app.post('/api/admin/projects/:id/deletion/retry',handle((req,id)=>platform.retryProjectDeletion(req.session.user,req.params.id,id)))
  app.post('/api/admin/projects/:id/stop',handle((req,id)=>platform.stop(req.session.user,req.params.id,req.get('Idempotency-Key'),id)))
}
