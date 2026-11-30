import { readFile } from 'node:fs/promises'

const requirementsUrl = new URL('./app-requirements.json', import.meta.url)

export const requirements = JSON.parse(await readFile(requirementsUrl, 'utf8'))
