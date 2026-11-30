import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

// Erzwingt den AWS-Modus aus vite.config.ts: /api geht an API Gateway, Vite läuft per HTTPS auf localhost.
// Entspricht `API_TARGET=aws npm run dev`, ohne lokales Backend zu starten.
process.env.API_TARGET = 'aws'

const certificateDirectory = join(homedir(), '.ssc-local-tls')

try {
  const server = await createServer()

  await server.listen()
  server.printUrls()
  console.log('AWS sign-in test: https://localhost:5173/sign-in')
} catch (error) {
  if (error.code === 'ENOENT' && error.path?.startsWith(certificateDirectory)) {
    console.error(`Missing local HTTPS certificate or key in ${certificateDirectory}.`)
  } else {
    console.error(error.message)
  }
  process.exitCode = 1
}
