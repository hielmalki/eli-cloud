// Upgrade populated 001 data, including a suspended workspace, without losing history.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createDatabase } from '../../backend/database.mjs'
import { Platform } from '../../backend/platform.mjs'
const pool=createDatabase(process.env.DATABASE_URL)
const schema='upgrade_test_'+randomUUID().replaceAll('-','')
const replace=sql=>sql.replaceAll('public.',schema+'.').replaceAll("'public'",`'${schema}'`)
const query=(sql,args)=>pool.query(replace(sql),args)
const scoped={query,connect:async()=>{const c=await pool.connect();return{query:(sql,args)=>c.query(replace(sql),args),release:()=>c.release()}}}
try{
 await pool.query(`CREATE SCHEMA ${schema}`)
 await query(await readFile(new URL('../migrations/001_platform.sql',import.meta.url),'utf8'))
 const platform=new Platform(scoped,'test-issuer')
 const identity=name=>({issuer:'test-issuer',id:name,email:name+'@example.test'})
 const ownerIdentity=identity('owner'),adminIdentity=identity('former-team-admin'),memberIdentity=identity('member')
 const owner=await platform.ensureUser(ownerIdentity),admin=await platform.ensureUser(adminIdentity),member=await platform.ensureUser(memberIdentity)
 const team=randomUUID(),project=randomUUID(),auditId=randomUUID()
 const db=await scoped.connect()
 try{
  await db.query('BEGIN')
  await db.query("INSERT INTO public.workspaces(id,name,owner_user_id) VALUES($1,'Old team',$2)",[team,owner.id])
  await db.query("INSERT INTO public.workspace_memberships(workspace_id,user_id,role) VALUES($1,$2,'member'),($1,$3,'admin')",[team,owner.id,admin.id])
  await db.query("INSERT INTO public.projects(id,workspace_id,owner_user_id,created_by_user_id,name,slug) VALUES($1,$2,$3,$3,'Existing app','existing')",[project,team,owner.id])
  await db.query('INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id) VALUES($1,$2,$3)',[project,member.id,owner.id])
  await db.query("INSERT INTO public.audit_events(id,actor_type,actor_user_id,action,workspace_id,project_id,request_id) VALUES($1,'user',$2,'original.event',$3,$4,'original-request')",[auditId,owner.id,team,project])
  await db.query('COMMIT')
 }finally{db.release()}
 const originalAudit=(await query('SELECT * FROM public.audit_events WHERE id=$1',[auditId])).rows[0]
 const originalGrant=(await query('SELECT * FROM public.project_grants WHERE project_id=$1',[project])).rows[0]
 // A second project must stay blocked when its former team was suspended.
 const team2=randomUUID(),blocked=randomUUID()
 await query(`BEGIN;
 INSERT INTO public.workspaces(id,name,owner_user_id,status) VALUES('${team2}','Suspended','${owner.id}','suspended');
 INSERT INTO public.workspace_memberships(workspace_id,user_id) VALUES('${team2}','${owner.id}');
 INSERT INTO public.projects(id,workspace_id,owner_user_id,created_by_user_id,name,slug) VALUES('${blocked}','${team2}','${owner.id}','${owner.id}','Blocked app','blocked');
 COMMIT;`)
 await query(await readFile(new URL('../migrations/002_project_permissions.sql',import.meta.url),'utf8'))
 await query(await readFile(new URL('../migrations/003_project_readiness.sql',import.meta.url),'utf8'))
 assert.deepEqual((await query('SELECT * FROM public.audit_events WHERE id=$1',[auditId])).rows[0],originalAudit)
 assert.deepEqual((await query('SELECT * FROM public.project_grants WHERE project_id=$1 AND user_id=$2',[project,member.id])).rows[0],originalGrant)
 assert.equal((await query('SELECT count(*)::int AS n FROM public.legacy_project_workspaces')).rows[0].n,2)
 assert.equal((await platform.project(ownerIdentity,project,true)).can_setup,true)
 await assert.rejects(platform.access(ownerIdentity,project),{status:403})
 await assert.rejects(platform.access(memberIdentity,project),{status:403})
 await assert.rejects(platform.access(ownerIdentity,blocked),{status:403})
 assert.equal((await platform.overview(adminIdentity)).projects.length,0)
 await assert.rejects(platform.grant(adminIdentity,project,'former-team-admin@example.test','legacy-escalation'),{status:403})
 await assert.rejects(query("UPDATE public.legacy_workspace_memberships SET role='member' WHERE user_id=$1",[admin.id]),{code:'42501'})
 assert.equal((await query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=$1 AND table_name='projects' AND column_name='workspace_id'",[schema])).rows[0].n,0)
 console.log('Populated migration preservation and former-team-admin denial passed.')
}finally{await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await pool.end()}
