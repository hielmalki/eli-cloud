import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const html = await readFile(new URL('./index.html', import.meta.url))
export function createApp() {
  return createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return }
    if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"status":"ok"}'); return }
    if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return }
    res.writeHead(404); res.end('Not found')
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createApp()
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0')
  process.on('SIGTERM', () => server.close())
  process.on('SIGINT', () => server.close())
}
