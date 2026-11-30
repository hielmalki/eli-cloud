import test from 'node:test'
import assert from 'node:assert/strict'
import { projectLifecycle } from './projectLifecycle.mjs'
const project = {mcp_connected_at:null,is_ready:false,active_deployment_id:null}
test('only persisted connection and successful active deployment advance setup',()=>{
 assert.equal(projectLifecycle(project).state,'created')
 assert.equal(projectLifecycle({...project,observed_runtime_state:'running'}).state,'created')
 assert.equal(projectLifecycle({...project,mcp_connected_at:'2026-11-03',has_active_mcp_connection:true}).state,'connected')
 assert.equal(projectLifecycle(project,{status:'succeeded'}).state,'created')
 assert.equal(projectLifecycle({...project,is_ready:true}).state,'ready')
})
test('publication retry, initial failure and failed update preserve active deployment semantics',()=>{
 const active = {...project,is_ready:true,active_deployment_id:'working'}
 for (const status of ['queued','building','deploying']) assert.equal(projectLifecycle(active,{status}).state,'building')
 assert.equal(projectLifecycle(project,{status:'failed'}).state,'failed')
 const updated=projectLifecycle(active,{status:'failed'})
 assert.equal(updated.state,'ready');assert.equal(updated.updateFailed,true);assert.equal(updated.activeDeploymentId,'working')
})

test('historical handshake without current verified access is disconnected',()=>{
 const previous = {...project,mcp_connected_at:'2026-11-03',has_active_mcp_connection:false}
 assert.equal(projectLifecycle(previous).state,'disconnected')
 assert.equal(projectLifecycle(previous).connectedAt,'2026-11-03')
 assert.equal(projectLifecycle({...previous,has_active_mcp_connection:true}).state,'connected')
 assert.equal(projectLifecycle({...previous,is_ready:true,active_deployment_id:'working'}).state,'ready')
})
