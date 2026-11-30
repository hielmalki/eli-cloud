// Grenzen und Pfadregeln für Release-Archive. Der Server wendet sie bei jedem Upload an;
// mcp/publish.mjs enthält dieselben Regeln für den Agenten.
export const maxArchiveBytes = 5 * 1024 * 1024
export const maxSourceBytes = 20 * 1024 * 1024
export const maxFiles = 1000

// Eine Node-App, die ohne Docker-Build veröffentlicht wird, bringt ihre Pakete mit. Dafür gelten
// höhere Grenzen.
export const maxNodeArchiveBytes = 20 * 1024 * 1024
export const maxNodeSourceBytes = 60 * 1024 * 1024
export const maxNodeFiles = 5000

// Ein Pfad innerhalb von node_modules folgt denselben Regeln, nur der Ordnername selbst ist erlaubt.
export function allowedDependencyPath(path) {
  return allowedSourcePath(path.split('/').map(part => part === 'node_modules' ? 'modules' : part).join('/'))
}

export function allowedSourcePath(path) {
  return path.split('/').every(part =>
    part && part !== '.' && part !== '..' &&
    // The control-character range is intentional: it rejects path segments
    // smuggling null bytes or other control characters.
    // eslint-disable-next-line no-control-regex
    !/[\\:\x00-\x1f\x7f]/.test(part) &&
    !/^(\.git|\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.aws|\.codex|\.data|node_modules|id_(rsa|dsa|ecdsa|ed25519))$/i.test(part) &&
    !/\.(pem|key|p12|pfx|sqlite3?|db|bak)$/i.test(part),
  )
}

// Statische Deploys: Jede Datei geht einzeln durch das App-Gateway. Die Grenze je Datei folgt aus
// der größten Antwort, die Lambda hinter API Gateway ausliefern kann.
export const maxStaticFileBytes = 4 * 1024 * 1024
export const maxStaticBytes = 20 * 1024 * 1024
export const maxStaticFiles = 1000
