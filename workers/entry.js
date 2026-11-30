// Läuft für jede Anfrage (wrangler.jsonc: assets.run_worker_first = true). Der Worker bedient drei Arten
// von Adressen:
//   - Plattform (eli-cloud.com): Assets aus dist/ und das AWS API Gateway unter /api/*.
//   - MCP (mcp.eli-cloud.com): eigene Adresse für den MCP-Server (/api/mcp) und seine Anmeldung.
//   - Apps (<projekt-id>.eli-cloud.app): Eingang zum App-Gateway. Die App-Domain ist bewusst eine andere
//     Website als die Plattform, damit App-Code die Plattform nicht erreicht.
const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Die OAuth-Metadaten müssen laut RFC unter /.well-known liegen. Das Backend kennt nur Pfade unter /api.
const OAUTH_METADATA_PREFIX = '/.well-known/oauth-'

// Kopfzeile, mit der das Backend den App-Host erfährt (backend/productionAppGateway.mjs).
const APP_HOST_HEADER = 'x-ssc-app-host'

export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url)
    const hostname = requestUrl.hostname
    const mcpHostnames = (env.MCP_HOSTNAMES || '').split(',').map(name => name.trim()).filter(Boolean)

    // Zuerst MCP: mcp.eli-cloud.app liegt unterhalb der App-Domain und darf nicht als App gelten.
    if (mcpHostnames.includes(hostname)) {
      return forwardToApi(request, env, mcpHostPath(requestUrl) + requestUrl.search)
    }

    const appDomain = env.APP_DOMAIN
    if (appDomain && (hostname === appDomain || hostname.endsWith('.' + appDomain))) {
      return handleAppDomain(request, env, requestUrl, appDomain)
    }

    if (requestUrl.pathname.startsWith('/api/')) {
      return forwardToApi(request, env, requestUrl.pathname + requestUrl.search)
    }

    // Die Anleitung für Agents: "fetch https://eli-cloud.com/agent".
    if (requestUrl.pathname === '/agent') {
      return forwardToApi(request, env, '/api/agent' + requestUrl.search)
    }

    if (requestUrl.pathname.startsWith(OAUTH_METADATA_PREFIX)) {
      return forwardToApi(request, env, '/api/oauth' + requestUrl.pathname + requestUrl.search)
    }

    return env.ASSETS.fetch(request)
  },
}

// Auf der MCP-Adresse gehören neben dem MCP-Endpunkt auch Anmeldung und Metadaten zum Server.
// Jeder andere Pfad ist wie bisher der MCP-Endpunkt.
function mcpHostPath({ pathname }) {
  if (pathname.startsWith(OAUTH_METADATA_PREFIX)) return '/api/oauth' + pathname
  if (pathname.startsWith('/api/oauth/')) return pathname
  return '/api/mcp'
}

// Jede veröffentlichte App liegt unter <projekt-id>.<App-Domain>. Das Backend prüft dort Anmeldung und
// Freigabe, der Worker reicht nur weiter und meldet den Host. Die Domain selbst und www leiten auf die
// Plattform um, damit alte Links (zum Beispiel das Publish-Skript) weiter funktionieren.
function handleAppDomain(request, env, requestUrl, appDomain) {
  const hostname = requestUrl.hostname

  if (PROJECT_ID_PATTERN.test(hostname.slice(0, -(appDomain.length + 1)))) {
    return forwardToApi(request, env, '/api/app-gateway' + requestUrl.pathname + requestUrl.search, hostname)
  }

  const platformOrigin = new URL(env.PLATFORM_ORIGIN)
  const isDomainItself = hostname === appDomain || hostname === 'www.' + appDomain
  if (isDomainItself && platformOrigin.hostname !== hostname) {
    // 308 behält die Methode bei, auch ein alter POST an /api/... erreicht die Plattform.
    return Response.redirect(new URL(requestUrl.pathname + requestUrl.search, platformOrigin).href, 308)
  }

  return new Response('Not found.', { status: 404 })
}

async function forwardToApi(request, env, path, appHost) {
  if (!env.API_ORIGIN) {
    return new Response('API_ORIGIN is not configured.', { status: 503 })
  }
  const apiOrigin = env.API_ORIGIN
  const target = new URL(path, apiOrigin)

  // redirect: 'manual' reicht Weiterleitungen der API an den Browser durch. Sonst folgt
  // der Worker ihnen selbst, der Browser bleibt auf der alten Adresse, und relative
  // Pfade wie bei /api/docs → /api/docs/ lösen danach falsch auf.
  // Der App-Host kommt nie vom Client: Eine mitgeschickte Kopfzeile wird immer entfernt und nur für
  // App-Hosts neu gesetzt. Sonst könnte jede Anfrage an /api vorgeben, für eine App bestimmt zu sein.
  const headers = new Headers(request.headers)
  headers.delete(APP_HOST_HEADER)
  if (appHost) headers.set(APP_HOST_HEADER, appHost)

  const init = { method: request.method, headers, redirect: 'manual' }
  if (!['GET', 'HEAD'].includes(request.method)) {
    // Der Körper wird vollständig gelesen statt gestreamt (kein duplex: 'half'),
    // damit Cloudflare eine feste Content-Length statt Chunked Encoding an API
    // Gateway schickt. MCP- und API-Anfragen sind ohnehin klein (Serverlimit 256 kB).
    init.body = await request.arrayBuffer()
  }

  return fetch(target, init)
}
