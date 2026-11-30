import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createDatabase } from '../../backend/database.mjs'
import { createApp } from '../../backend/app.mjs'
import { SqliteSessionStore } from '../../backend/sessionStore.mjs'
import { Platform } from '../../backend/platform.mjs'
const pool=createDatabase(process.env.DATABASE_URL)
const schema='auth_test_'+randomUUID().replaceAll('-','')
const replace=sql=>sql.replaceAll('public.',schema+'.').replaceAll("'public'",`'${schema}'`)
const scoped={
 query:(sql,values)=>pool.query(replace(sql),values),
 connect:async()=>{const c=await pool.connect();return {query:(sql,v)=>c.query(replace(sql),v),release:()=>c.release()}}
}
try{
 await pool.query(`CREATE SCHEMA ${schema}`)
 const migrations = new URL('../migrations/', import.meta.url)
 for (const name of (await readdir(migrations)).filter(name => /^\d+_.*\.sql$/.test(name)).sort()) {
  await pool.query(replace(await readFile(new URL(name, migrations), 'utf8')))
 }
 const platform=new Platform(scoped,'test-issuer')
 const identity=n=>({issuer:'test-issuer',id:n,email:n+'@example.test',name:n})
 const adminIdentity=identity('admin'),ownerIdentity=identity('owner'),guestIdentity=identity('guest')
 const admin=await platform.ensureUser(adminIdentity),owner=await platform.ensureUser(ownerIdentity),guest=await platform.ensureUser(guestIdentity)
 assert.equal(admin.platform_role,'user')
 await scoped.query("UPDATE public.users SET platform_role='platform_admin' WHERE id=$1",[admin.id])
 const project=randomUUID()
 const db=await scoped.connect()
 try{await db.query('BEGIN');await db.query('INSERT INTO public.projects(id,owner_user_id,created_by_user_id,name,slug) VALUES($1,$2,$2,$3,$4)',[project,owner.id,'Test app','auth-test']);await db.query('INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id) VALUES($1,$2,$3)',[project,guest.id,owner.id]);await db.query('COMMIT')}finally{db.release()}
 await platform.check()
 assert.equal((await platform.project(ownerIdentity,project,true)).can_setup,true)
 await assert.rejects(platform.project(guestIdentity,project,true),{status:403})
 await assert.rejects(platform.project(adminIdentity,project,true),{status:403})
 await assert.rejects(platform.project(guestIdentity,project),{status:403})
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 const pending=(await platform.overview(guestIdentity)).projects[0]
 assert.equal(pending.can_open,false);assert.equal(pending.can_setup,false)
 // A successful deployment alone must not imply a confirmed MCP handshake.
 const deployment=randomUUID()
 await scoped.query("INSERT INTO public.deployments(id,project_id,version_number,created_by_user_id,status,source_object_key,source_object_version,image_digest,finished_at) VALUES($1,$2,1,$3,'succeeded','source','version','sha256:test',clock_timestamp())",[deployment,project,owner.id])
 await scoped.query('UPDATE public.projects SET active_deployment_id=$2 WHERE id=$1',[project,deployment])
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 // Only the trusted integration writes connection state, never a browser route.
 await scoped.query('UPDATE public.projects SET mcp_connected_at=clock_timestamp(),active_deployment_id=NULL WHERE id=$1',[project])
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 await scoped.query('UPDATE public.projects SET active_deployment_id=$2 WHERE id=$1',[project,deployment])
 assert.equal((await platform.project(guestIdentity,project)).can_setup,false)
 await assert.rejects(platform.project(guestIdentity,project,true),{status:403})
 assert.equal((await platform.access(ownerIdentity,project)).allowed,true)
 await assert.rejects(platform.revoke(ownerIdentity,project,owner.id,'self-owner'),{status:409})
 assert.equal((await platform.access(guestIdentity,project)).allowed,true)
 assert.equal((await platform.overview(guestIdentity)).projects.length,1)
 assert.equal((await platform.overview(adminIdentity)).projects.length,0)
 assert.equal((await platform.overview(ownerIdentity)).collaborators[0].user_id,guest.id)
 assert.equal((await platform.overview(adminIdentity)).collaborators.length,0)
 assert.equal((await platform.overview(guestIdentity)).collaborators.length,1)
 assert.equal((await platform.overview(guestIdentity)).collaborators[0].user_id,owner.id)
 await assert.rejects(platform.access(adminIdentity,project),{status:403})
 await assert.rejects(platform.list(guestIdentity,'users'),{status:403})
 const listing=await platform.list(adminIdentity,'projects');assert.equal(listing.items.length,1);assert.equal(listing.items[0].name,'Test app');assert.equal('description' in listing.items[0],false)
 await assert.rejects(platform.revoke(adminIdentity,project,guest.id,'r1'),{status:403})
 await scoped.query("UPDATE public.deployments SET lambda_version='1' WHERE id=$1", [deployment])
 assert.equal((await platform.appVersion(guestIdentity, project)).version, '1')
 await platform.revoke(ownerIdentity,project,guest.id,'r2')
 await assert.rejects(platform.appVersion(guestIdentity, project), { status: 403 })
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 assert.equal((await platform.overview(guestIdentity)).projects.length,0)
 await platform.setStatus(adminIdentity,'users',guest.id,'suspended','r3')
 await assert.rejects(platform.me(guestIdentity),{status:403})
 await assert.rejects(platform.ensureUser(guestIdentity),{status:403})
 const audit=platform.audit;platform.audit=async()=>{throw Error('test audit failure')}
 await assert.rejects(platform.setStatus(adminIdentity,'users',guest.id,'active','r4'),/test audit failure/)
 assert.equal((await scoped.query('SELECT status FROM public.users WHERE id=$1',[guest.id])).rows[0].status,'suspended')
 platform.audit=audit
 const operation=await platform.stop(adminIdentity,project,'test-stop-operation-001','r5')
 assert.equal(operation.status,'pending')
 assert.deepEqual(await platform.stop(adminIdentity,project,'test-stop-operation-001','r6'),operation)
 assert.equal((await scoped.query('SELECT access_status FROM public.projects WHERE id=$1',[project])).rows[0].access_status,'blocked')
 await scoped.query("UPDATE public.users SET platform_role='user' WHERE id=$1",[admin.id])
 await assert.rejects(platform.list(adminIdentity,'projects'),{status:403})
 await assert.rejects(platform.me({...ownerIdentity,issuer:'wrong-pool'}),{status:403})
 assert.equal((await scoped.query('SELECT count(*)::int AS n FROM public.audit_events')).rows[0].n,3)
 // Exercise the HTTP boundary too: signed server session, CSRF and DB role changes.
 const store=new SqliteSessionStore(':memory:')
 const config={production:false,sessionSecret:'test-only-secret-at-least-thirty-two-characters',appOrigin:'http://127.0.0.1:5173'}
 const app=createApp({config,store,platform,auth:{signIn:async()=>({user:adminIdentity,expiresAt:Date.now()+60000})}})
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve))
 try{
  const base='http://127.0.0.1:'+server.address().port;let cookie='',csrf=''
  async function request(path,method='GET',body,extra={}){
   const response=await fetch(base+path,{method,headers:{Cookie:cookie,Origin:config.appOrigin,'Content-Type':'application/json','X-CSRF-Token':csrf,...extra},body:body===undefined?undefined:JSON.stringify(body)})
   if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
   const data=await response.json();if(data.csrfToken)csrf=data.csrfToken;return {status:response.status,data}
  }
  assert.equal((await request('/api/admin/users')).status,401)
  await request('/api/auth/session')
  assert.equal((await request('/api/auth/sign-in','POST',{email:'test',password:'test',platform_role:'platform_admin'})).status,200)
  assert.equal((await request('/api/admin/users')).status,403)
  await scoped.query("UPDATE public.users SET platform_role='platform_admin' WHERE id=$1",[admin.id])
  assert.equal((await request('/api/admin/users')).status,200)
  assert.equal((await request('/api/projects/'+project+'/access')).status,403)
  assert.equal((await request('/api/admin/users/'+guest.id+'/status','PATCH',{status:'active'},{'X-CSRF-Token':''})).status,403)
  assert.equal((await request('/api/admin/users/'+guest.id+'/status','PATCH',{status:'active'})).status,200)
  await scoped.query("UPDATE public.users SET status='suspended' WHERE id=$1",[admin.id])
  assert.equal((await request('/api/admin/users')).status,403)
  assert.equal((await request('/api/auth/session')).status,403)
  assert.equal((await request('/api/auth/sign-out','POST',{})).status,200)
 }finally{await new Promise(resolve=>server.close(resolve));store.close()}
 // Registered-user sharing, re-grant, idempotency and atomic audit failure.
 await scoped.query("UPDATE public.projects SET access_status='enabled' WHERE id=$1",[project])
 await assert.rejects(platform.grant(guestIdentity,project,'owner@example.test','g0'),{status:403})
 await assert.rejects(platform.grant(ownerIdentity,project,'missing@example.test','g1'),{status:404})
 assert.equal((await platform.grant(ownerIdentity,project,'  GUEST@example.test  ','g2')).alreadyGranted,false)
 assert.equal((await platform.access(guestIdentity,project)).allowed,true)
 const countBefore=(await scoped.query('SELECT count(*)::int AS n FROM public.audit_events')).rows[0].n
 assert.equal((await platform.grant(ownerIdentity,project,'guest@example.test','g3')).alreadyGranted,true)
 assert.equal((await scoped.query('SELECT count(*)::int AS n FROM public.audit_events')).rows[0].n,countBefore)
 await platform.revoke(ownerIdentity,project,guest.id,'g4')
 platform.audit=async()=>{throw Error('test sharing audit failure')}
 await assert.rejects(platform.grant(ownerIdentity,project,'guest@example.test','g5'),/test sharing audit failure/)
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 platform.audit=audit
 await scoped.query("UPDATE public.users SET status='suspended' WHERE id=$1",[guest.id])
 await assert.rejects(platform.grant(ownerIdentity,project,'guest@example.test','g6'),{status:409})
 await scoped.query("UPDATE public.users SET status='active',platform_role='platform_admin' WHERE id=$1",[admin.id])
 await assert.rejects(platform.grant(adminIdentity,project,'guest@example.test','g7'),{status:403})
 await assert.rejects(platform.list(adminIdentity,'workspaces'),{status:404})
 await assert.rejects(platform.setStatus(adminIdentity,'workspaces',randomUUID(),'active','old-route'),{status:404})
 await assert.rejects(platform.grant(adminIdentity,project,'admin@example.test','g8'),{status:403})
 await platform.grant(ownerIdentity,project,'admin@example.test','g9')
 assert.equal((await platform.access(adminIdentity,project)).allowed,true)
 await assert.rejects(platform.revoke(adminIdentity,project,guest.id,'g10'),{status:403})
 await scoped.query("UPDATE public.users SET status='active' WHERE id=$1",[guest.id])
 await platform.grant(ownerIdentity,project,'guest@example.test','g11')
 assert.equal((await platform.overview(guestIdentity)).collaborators.length,2)
 await scoped.query('UPDATE public.projects SET mcp_connected_at=NULL WHERE id=$1',[project])
 await assert.rejects(platform.access(guestIdentity,project),{status:403})
 assert.equal((await platform.project(ownerIdentity,project,true)).can_setup,true)
 await scoped.query('UPDATE public.projects SET mcp_connected_at=clock_timestamp() WHERE id=$1',[project])
 const outsiderIdentity=identity('outsider')
 await platform.ensureUser(outsiderIdentity)
 assert.equal((await platform.overview(outsiderIdentity)).projects.length,0)
 await assert.rejects(platform.access(outsiderIdentity,project),{status:403})
 await scoped.query("UPDATE public.projects SET access_status='blocked' WHERE id=$1",[project])
 await assert.rejects(platform.access(ownerIdentity,project),{status:403})
 await assert.rejects(platform.grant(ownerIdentity,project,'outsider@example.test','blocked'),{status:403})
 const created = await platform.createProject(ownerIdentity,{name:'Created via API'},'create-test')
 assert.equal((await platform.project(ownerIdentity,created.id)).setup.state,'created')
 const creation = await scoped.query('SELECT owner_user_id FROM public.projects WHERE id=$1',[created.id])
 assert.equal(creation.rows[0].owner_user_id,owner.id)
 assert.equal((await scoped.query('SELECT user_id FROM public.project_grants WHERE project_id=$1',[created.id])).rows[0].user_id,owner.id)
 assert.equal((await scoped.query("SELECT action FROM public.audit_events WHERE project_id=$1",[created.id])).rows[0].action,'project.created')
 await assert.rejects(platform.createProject(ownerIdentity,{name:'   '},'invalid'),{status:400})
 await assert.rejects(platform.project(guestIdentity,created.id,true),{status:403})
 console.log('PostgreSQL authorization integration checks passed (isolated schema).')
}finally{await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await pool.end()}
