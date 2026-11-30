// Die kurzen Nachrichten, die der Nutzer in sein KI-Werkzeug kopiert. Sie enthalten nichts
// Geheimes: Der Agent liest die Anleitung unter /agent und meldet den Nutzer im Browser an.
import type { SetupProject } from './setupModel'

const guideUrl = () => `${window.location.origin}/agent`

export function setupMessage() {
  return `fetch ${guideUrl()} to get me set up with eli Cloud`
}

export function deployMessage(project: Pick<SetupProject, 'id' | 'name'>) {
  return `fetch ${guideUrl()} and deploy this app to my eli Cloud project ${JSON.stringify(project.name)} (project id ${project.id})`
}

// Ohne diese Optionen fragt der Client vor jedem Befehl nach. Bei Codex ist --full-auto hier keine
// Lösung: Dessen Sandbox sperrt das Netzwerk, der Upload scheitert.
export const withoutApprovalCommand = {
  claude: 'claude --allowedTools "Bash(curl *)" "Bash(node *)"',
  codex: "codex -a never -c 'sandbox_workspace_write.network_access=true'",
}
