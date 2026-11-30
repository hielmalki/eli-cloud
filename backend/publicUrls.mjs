// Die Adressen, unter denen Agents die Plattform erreichen. Ohne SSC_MCP_URL liegt der MCP-Server
// auf der Plattform selbst; in Produktion hat er mit mcp.eli-cloud.com eine eigene Adresse.
export function publicUrls(config) {
  const mcp = new URL(config.mcpUrl ?? `${config.appOrigin}/api/mcp`)
  // Der Anmeldeserver gehört zur selben Adresse wie der MCP-Server (RFC 8414 und RFC 9728).
  const issuer = mcp.origin
  const path = mcp.pathname === '/' ? '' : mcp.pathname

  return {
    appOrigin: config.appOrigin,
    mcpUrl: mcp.href,
    issuer,
    resourceMetadataUrl: `${issuer}/.well-known/oauth-protected-resource${path}`,
  }
}
