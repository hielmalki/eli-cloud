import { readFile } from 'node:fs/promises'

const toolsUrl = new URL('./tools.json', import.meta.url)
const resourcesUrl = new URL('./resources.json', import.meta.url)
const promptsUrl = new URL('./prompts.json', import.meta.url)

export const toolCatalog = JSON.parse(await readFile(toolsUrl, 'utf8'))
export const resourceCatalog = JSON.parse(await readFile(resourcesUrl, 'utf8'))
export const promptConfig = JSON.parse(await readFile(promptsUrl, 'utf8'))
