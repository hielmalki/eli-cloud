import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from './app.mjs'
import { openapiSpec } from './openapi.mjs'
import { SqliteSessionStore } from './sessionStore.mjs'

const config = {
  production: false,
  region: 'eu-central-1',
  poolId: 'eu-central-1_TestPool',
  clientId: 'test-client',
  clientSecret: 'test-client-secret',
  sessionSecret: 'test-session-secret-with-at-least-32-characters',
  appOrigin: 'http://127.0.0.1:5173',
  issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_TestPool',
}

// Produktion verlangt eine HTTPS-Adresse (siehe loadConfig), sonst entspricht die
// Konfiguration der lokalen.
const productionConfig = {
  ...config,
  production: true,
  appOrigin: 'https://app.example.test',
}

async function withApp(run, appConfig = config) {
  const store = new SqliteSessionStore(':memory:')
  const server = createApp({ config: appConfig, auth: {}, store }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.on('listening', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  try {
    await run(base)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    store.close()
  }
}

test('die Spezifikation beschreibt die zentralen Routen', () => {
  assert.equal(openapiSpec.openapi, '3.0.3')
  assert.deepEqual(openapiSpec.servers.map((server) => server.url), ['/api'])

  const expectedRoutes = {
    '/auth/session': ['get'],
    '/auth/sign-in': ['post'],
    '/auth/sign-out': ['post'],
    '/me': ['get'],
    '/platform/overview': ['get'],
    '/admin/users/{id}/status': ['patch'],
    '/projects': ['post'],
    '/projects/{id}': ['get', 'delete'],
    '/projects/{id}/deletion': ['get'],
    '/admin/projects/{id}/deletion/retry': ['post'],
    '/projects/{id}/grants': ['post'],
    '/oauth/token': ['post'],
    '/oauth/register': ['post'],
    '/agent-login': ['post'],
    '/connect/agents': ['get'],
    '/releases/publish.mjs': ['get'],
    '/waitlist': ['post'],
    '/contact': ['post'],
    '/mcp': ['post'],
  }

  for (const [path, methods] of Object.entries(expectedRoutes)) {
    assert.ok(openapiSpec.paths[path], `${path} fehlt in der Spezifikation`)
    for (const method of methods) {
      assert.ok(openapiSpec.paths[path][method], `${method.toUpperCase()} ${path} fehlt`)
    }
  }
})

test('jede $ref in der Spezifikation zeigt auf einen vorhandenen Baustein', () => {
  const references = [...JSON.stringify(openapiSpec).matchAll(/"\$ref":"#\/([^"]+)"/g)]
  assert.ok(references.length > 0)

  for (const [, pointer] of references) {
    const target = pointer.split('/').reduce((node, key) => node?.[key], openapiSpec)
    assert.ok(target, `#/${pointer} existiert nicht`)
  }
})

test('/api/openapi.json liefert lokal die Spezifikation ohne Sitzung', async () => {
  await withApp(async (base) => {
    const response = await fetch(`${base}/api/openapi.json`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /application\/json/)
    assert.equal(response.headers.get('set-cookie'), null)

    const body = await response.json()
    assert.equal(body.info.title, openapiSpec.info.title)
    assert.deepEqual(Object.keys(body.paths), Object.keys(openapiSpec.paths))
  })
})

test('/api/docs liefert lokal die Swagger-Oberfläche ohne Sitzung', async () => {
  await withApp(async (base) => {
    const page = await fetch(`${base}/api/docs/`)
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-type'), /text\/html/)
    assert.equal(page.headers.get('set-cookie'), null)
    assert.match(await page.text(), /swagger-ui/)

    const script = await fetch(`${base}/api/docs/swagger-ui-bundle.js`)
    assert.equal(script.status, 200)
    assert.equal(script.headers.get('set-cookie'), null)
    await script.arrayBuffer()
  })
})

test('/api/docs without a trailing slash redirects locally so the relative assets still resolve', async () => {
  await withApp(async (base) => {
    const noSlash = await fetch(`${base}/api/docs`, { redirect: 'manual' })
    assert.equal(noSlash.status, 302)
    assert.equal(noSlash.headers.get('location'), '/api/docs/')

    const followed = await fetch(`${base}/api/docs`)
    assert.equal(followed.status, 200)
    assert.match(await followed.text(), /swagger-ui/)
  })
})

test('in Produktion gibt es weder Swagger-Oberfläche noch Spezifikation', async () => {
  await withApp(async (base) => {
    const paths = [
      '/api/docs',
      '/api/docs/',
      '/api/docs/swagger-ui-bundle.js',
      '/api/openapi.json',
    ]

    for (const path of paths) {
      const response = await fetch(`${base}${path}`, { redirect: 'manual' })
      assert.equal(response.status, 404, `${path} muss in Produktion 404 liefern`)
      await response.arrayBuffer()
    }
  }, productionConfig)
})
