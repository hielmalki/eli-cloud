import test from 'node:test'
import assert from 'node:assert/strict'
import { requireProjectAccess, requirePlatformAdmin, requireGrantManager, requireProjectSetup, requireProjectDeletion, requireDeletingProjectView } from './authorization.mjs'
const user={id:'u',status:'active',platform_role:'user'}
const context={is_ready:true,workspace_status:'active',access_status:'enabled',has_grant:true,membership_status:'active',owner_user_id:'other',workspace_owner_id:'other',team_role:'member'}
test('platform admin has no implicit app access or grant management',()=>{
 const admin={...user,platform_role:'platform_admin'}
 requirePlatformAdmin(admin)
 assert.throws(()=>requireProjectAccess(admin,{...context,has_grant:false}),{status:403})
 assert.throws(()=>requireGrantManager(admin,context),{status:403})
})
test('current user/project/grant state all gate app access',()=>{
 requireProjectAccess(user,context)
 assert.throws(()=>requireProjectAccess({...user,status:'suspended'},context),{status:403})
 for(const [key,value] of [['access_status','blocked'],['access_status','archived'],['has_grant',false]])
  assert.throws(()=>requireProjectAccess(user,{...context,[key]:value}),{status:403})
})
test('only project owners manage grants; legacy team roles confer no rights',()=>{
 requireGrantManager(user,{...context,owner_user_id:'u'})
 assert.throws(()=>requireGrantManager(user,{...context,team_role:'admin'}),{status:403})
 assert.throws(()=>requireGrantManager(user,{...context,workspace_owner_id:'u'}),{status:403})
 assert.throws(()=>requireGrantManager(user,{...context,team_role:'admin',membership_status:'removed'}),{status:403})
 assert.throws(()=>requirePlatformAdmin(user),{status:403})
})

test('setup is owner-only, while app access requires verified readiness',()=>{
 const pending={...context,is_ready:false}
 requireProjectSetup(user,{...pending,owner_user_id:user.id})
 assert.throws(()=>requireProjectAccess(user,pending),{status:403})
 assert.throws(()=>requireProjectSetup(user,pending),{status:403})
 assert.throws(()=>requireProjectSetup({...user,platform_role:'platform_admin'},pending),{status:403})
 assert.throws(()=>requireProjectSetup(user,{...pending,owner_user_id:user.id,access_status:'blocked'}),{status:403})
})

test('owners and platform admins may delete, everyone else may not',()=>{
 const admin={...user,platform_role:'platform_admin'}
 requireProjectDeletion(user,{...context,owner_user_id:'u'})
 requireProjectDeletion(admin,context)
 assert.throws(()=>requireProjectDeletion(user,context),{status:403})
 assert.throws(()=>requireProjectDeletion({...user,status:'suspended'},{...context,owner_user_id:'u'}),{status:403})
 assert.throws(()=>requireProjectDeletion(user,undefined),{status:403})
})

test('blocked and archived projects can be deleted, but not twice',()=>{
 const owned={...context,owner_user_id:'u'}
 requireProjectDeletion(user,{...owned,access_status:'blocked'})
 requireProjectDeletion(user,{...owned,access_status:'archived'})
 assert.throws(()=>requireProjectDeletion(user,{...owned,access_status:'deleting'}),{status:403})
})

test('a project that is being deleted may only be viewed by its owner or a platform admin',()=>{
 const admin={...user,platform_role:'platform_admin'}
 const owned={...context,owner_user_id:'u'}
 const deleting={...owned,access_status:'deleting'}
 requireDeletingProjectView(user,deleting)
 requireDeletingProjectView(admin,{...deleting,owner_user_id:'someone-else'})
 assert.throws(()=>requireDeletingProjectView(user,{...deleting,owner_user_id:'someone-else'}),{status:403})
 assert.throws(()=>requireDeletingProjectView(user,owned),{status:403})
})
