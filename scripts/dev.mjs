import { spawn } from 'node:child_process'

// API_TARGET=aws: nur Vite starten, /api geht an API Gateway. Kein lokales Backend nötig.
const useAwsBackend = process.env.API_TARGET === 'aws'

const children = []
if (!useAwsBackend) {
  children.push(spawn(process.execPath, ['--env-file-if-exists=.env.local', 'backend/index.mjs'], { stdio: 'inherit' }))
}
children.push(spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }))
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exitCode = code
}
for (const child of children) {
  child.on('error', () => stop(1))
  child.on('exit', (code) => stop(code ?? 1))
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
