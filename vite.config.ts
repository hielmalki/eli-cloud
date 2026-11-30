import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Zwei Betriebsarten, gesteuert über die Umgebungsvariable API_TARGET:
//
//   npm run dev                  -> /api läuft gegen das lokale Backend (backend/index.mjs)
//   API_TARGET=aws npm run dev   -> /api läuft gegen API Gateway (Lambda)
//
// Im AWS-Modus läuft Vite per HTTPS auf localhost. Das Lambda-Backend erwartet
// APP_ORIGIN=https://localhost:5173 und lehnt andere Origins beim Schreiben ab.
// Die Zertifikate liegen in ~/.ssc-local-tls (siehe dev:aws).
const API_TARGET = process.env.API_TARGET === 'aws' ? 'aws' : 'local'

const LOCAL_BACKEND_URL = `http://127.0.0.1:${process.env.AUTH_PORT || 3001}`
const AWS_API_URL = process.env.SSC_AWS_API_ORIGIN
if (API_TARGET === 'aws' && !AWS_API_URL) {
  throw new Error('Set SSC_AWS_API_ORIGIN to your API Gateway URL for the AWS development target.')
}
const CERTIFICATE_DIRECTORY = join(homedir(), '.ssc-local-tls')

function localHttps() {
  return {
    cert: readFileSync(join(CERTIFICATE_DIRECTORY, 'localhost.pem')),
    key: readFileSync(join(CERTIFICATE_DIRECTORY, 'localhost-key.pem')),
  }
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Lokal nur am Loopback, im AWS-Modus wie APP_ORIGIN unter localhost mit HTTPS.
    host: API_TARGET === 'aws' ? 'localhost' : '127.0.0.1',
    https: API_TARGET === 'aws' ? localHttps() : undefined,
    proxy: {
      '/api': {
        target: API_TARGET === 'aws' ? AWS_API_URL! : LOCAL_BACKEND_URL,
        changeOrigin: true,
      },
      // Wie der Worker (workers/entry.js): Anleitung und OAuth-Metadaten kommen aus dem Backend.
      '^/(agent$|\\.well-known/oauth-)': {
        target: API_TARGET === 'aws' ? AWS_API_URL! : LOCAL_BACKEND_URL,
        changeOrigin: true,
        rewrite: path => path === '/agent' ? '/api/agent' : `/api/oauth${path}`,
      },
    },
  },
})
