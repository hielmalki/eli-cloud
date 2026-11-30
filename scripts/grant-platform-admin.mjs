// Explicit local operator command. There is deliberately no public role-change API.
import { randomUUID } from 'node:crypto'
import { createDatabase, transaction } from '../backend/database.mjs'
import { uuid } from '../backend/platform.mjs'
const id=uuid(process.argv[2])
const pool=createDatabase(process.env.DATABASE_URL,{production:process.env.NODE_ENV==='production'})
try {
 await transaction(pool,async db=>{
  const {rows}=await db.query('SELECT id,status,platform_role FROM public.users WHERE id=$1 FOR UPDATE',[id])
  if(!rows[0] || rows[0].status!=='active')throw Error('Choose an existing active platform user ID.')
  if(rows[0].platform_role==='platform_admin')return
  await db.query("UPDATE public.users SET platform_role='platform_admin' WHERE id=$1",[id])
  await db.query(`INSERT INTO public.audit_events(actor_type,action,target_user_id,request_id,changes)
    VALUES('system','user.platform_admin_granted',$1,$2,$3)`,[id,randomUUID(),JSON.stringify({method:'local_operator_command',before:'user',after:'platform_admin'})])
 })
 console.log('Platform admin role assigned to the specified account.')
} finally { await pool.end() }
