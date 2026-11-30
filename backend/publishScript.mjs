import { readFile } from 'node:fs/promises'

// Das Skript wird einmal pro Container gelesen, nicht pro Anfrage. Es trägt die Adresse
// der Plattform als Vorgabe, damit der Befehl im Prompt ohne zusätzliche Angabe auskommt.
const template = await readFile(new URL('../mcp/publish.mjs', import.meta.url), 'utf8')
const serverPlaceholder = "'__SSC_SERVER_ORIGIN__'"

export function publishScript(origin) {
  return template.replaceAll(serverPlaceholder, `'${origin}'`)
}
