import assert from 'node:assert/strict'
import test from 'node:test'
import worker from './entry.js'

const env = {
  API_ORIGIN: 'https://api.example.test',
  PLATFORM_ORIGIN: 'https://eli-cloud.com',
  APP_DOMAIN: 'eli-cloud.app',
  MCP_HOSTNAMES: 'mcp.eli-cloud.com,mcp.eli-cloud.app',
  ASSETS: { fetch: async () => new Response('asset') },
}

async function withFetchStub(response, run) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (target, init) => {
    calls.push({ target: String(target), init })
    return response
  }

  try {
    await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

test('API requests are forwarded with redirects passed through to the browser', async () => {
  const redirect = new Response(null, { status: 302, headers: { location: '/api/docs/' } })

  await withFetchStub(redirect, async calls => {
    const response = await worker.fetch(new Request('https://eli-cloud.com/api/docs'), env)

    assert.equal(calls[0].target, 'https://api.example.test/api/docs')
    assert.equal(calls[0].init.redirect, 'manual')
    assert.equal(response.status, 302)
    assert.equal(response.headers.get('location'), '/api/docs/')
  })
})

test('non-API paths are served from the asset binding, not forwarded', async () => {
  await withFetchStub(new Response('unused'), async calls => {
    const response = await worker.fetch(new Request('https://eli-cloud.com/'), env)

    assert.equal(await response.text(), 'asset')
    assert.equal(calls.length, 0)
  })
})

test('app hosts go to the app gateway with the host reported by the worker, never by the client', async () => {
  await withFetchStub(new Response('app'), async calls => {
    const headers = { 'x-ssc-app-host': 'attacker.example.com', cookie: '__Host-ssc_app=abc' }
    await worker.fetch(new Request('https://11111111-1111-4111-8111-111111111111.eli-cloud.app/page?x=1', { headers }), env)

    assert.equal(calls[0].target, 'https://api.example.test/api/app-gateway/page?x=1')
    assert.equal(calls[0].init.headers.get('x-ssc-app-host'), '11111111-1111-4111-8111-111111111111.eli-cloud.app')
    assert.equal(calls[0].init.headers.get('cookie'), '__Host-ssc_app=abc')
  })
})

test('a client-supplied app host header is removed from ordinary API and MCP requests', async () => {
  await withFetchStub(new Response('api'), async calls => {
    const headers = { 'x-ssc-app-host': '11111111-1111-4111-8111-111111111111.eli-cloud.app' }
    await worker.fetch(new Request('https://eli-cloud.com/api/app-gateway/', { headers }), env)
    await worker.fetch(new Request('https://mcp.eli-cloud.com/', { headers }), env)

    assert.equal(calls[0].init.headers.get('x-ssc-app-host'), null)
    assert.equal(calls[1].init.headers.get('x-ssc-app-host'), null)
  })
})

test('both MCP addresses reach the MCP endpoint, the old one is not mistaken for an app', async () => {
  await withFetchStub(new Response('mcp'), async calls => {
    await worker.fetch(new Request('https://mcp.eli-cloud.com/?x=1'), env)
    await worker.fetch(new Request('https://mcp.eli-cloud.app/?x=1'), env)

    assert.equal(calls[0].target, 'https://api.example.test/api/mcp?x=1')
    assert.equal(calls[1].target, 'https://api.example.test/api/mcp?x=1')
    assert.equal(calls[1].init.headers.get('x-ssc-app-host'), null)
  })
})

test('the app domain itself redirects to the platform and keeps path, query and method', async () => {
  await withFetchStub(new Response('unused'), async calls => {
    for (const host of ['eli-cloud.app', 'www.eli-cloud.app']) {
      const response = await worker.fetch(new Request(`https://${host}/api/releases/publish.mjs?x=1`), env)

      assert.equal(response.status, 308)
      assert.equal(response.headers.get('location'), 'https://eli-cloud.com/api/releases/publish.mjs?x=1')
    }
    assert.equal(calls.length, 0)
  })
})

test('other names below the app domain are not apps and are not forwarded', async () => {
  await withFetchStub(new Response('unused'), async calls => {
    const response = await worker.fetch(new Request('https://anything.eli-cloud.app/'), env)

    assert.equal(response.status, 404)
    assert.equal(calls.length, 0)
  })
})

test('the agent guide and the OAuth metadata come from the backend, other paths stay assets', async () => {
  await withFetchStub(new Response('api'), async calls => {
    await worker.fetch(new Request('https://eli-cloud.com/agent'), env)
    await worker.fetch(new Request('https://eli-cloud.com/.well-known/oauth-protected-resource/api/mcp'), env)
    const asset = await worker.fetch(new Request('https://eli-cloud.com/agents'), env)

    assert.deepEqual(calls.map(call => call.target), [
      'https://api.example.test/api/agent',
      'https://api.example.test/api/oauth/.well-known/oauth-protected-resource/api/mcp',
    ])
    assert.equal(await asset.text(), 'asset')
  })
})

test('the MCP address serves its sign-in routes next to the MCP endpoint', async () => {
  await withFetchStub(new Response('api'), async calls => {
    await worker.fetch(new Request('https://mcp.eli-cloud.com/mcp'), env)
    await worker.fetch(new Request('https://mcp.eli-cloud.com/.well-known/oauth-authorization-server'), env)
    await worker.fetch(new Request('https://mcp.eli-cloud.com/api/oauth/authorize?client_id=a'), env)

    assert.deepEqual(calls.map(call => call.target), [
      'https://api.example.test/api/mcp',
      'https://api.example.test/api/oauth/.well-known/oauth-authorization-server',
      'https://api.example.test/api/oauth/authorize?client_id=a',
    ])
  })
})
