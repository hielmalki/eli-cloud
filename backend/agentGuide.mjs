import { readFile } from 'node:fs/promises'

// Die Anleitung, die ein Agent unter /agent liest. Sie wird einmal pro Container gelesen und trägt
// die Adressen dieser Umgebung, damit die Befehle darin ohne Anpassung laufen.
const template = await readFile(new URL('../mcp/agent-guide.md', import.meta.url), 'utf8')

export function agentGuide({ appOrigin, mcpUrl }) {
  return template
    .replaceAll('{{appOrigin}}', appOrigin)
    .replaceAll('{{mcpUrl}}', mcpUrl)
}
