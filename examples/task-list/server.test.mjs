import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from './server.mjs'
test('same process serves health and task UI, rejects unsupported routes and methods',async()=>{
 const server=createApp()
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try {
  const base=`http://127.0.0.1:${server.address().port}`
  const health=await fetch(base+'/health');assert.equal(health.status,200);assert.deepEqual(await health.json(),{status:'ok'})
  const ui=await fetch(base+'/');assert.match(ui.headers.get('content-type'),/text\/html/);assert.match(await ui.text(),/My tasks/)
  assert.equal((await fetch(base+'/missing')).status,404)
  assert.equal((await fetch(base+'/',{method:'POST'})).status,405)
 } finally {await new Promise(resolve=>server.close(resolve))}
})
