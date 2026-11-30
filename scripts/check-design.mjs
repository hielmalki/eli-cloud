// Prüft die Vorgaben des Entwurfs: unveränderte Basis-Stylesheets, keine eigenen Farben oder Pixelwerte,
// keine verbotenen Begriffe in der Oberfläche.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = new URL('../src/', import.meta.url).pathname

const BASE_FILES = {
  'styles/tokens.css': '1a1ba530b22d8fa63c9b6eb72179bcbc66e321b337af077fee938724259bb017',
  'styles/components.css': 'ac86e2f3ba7c3e64675e79af1b554d98a27c06b7930b18cdb4923523c0dc38c5',
  // Das Design-System von eli Cloud kommt aus dem Design-Export und bleibt unverändert.
  'styles/eli/tokens.css': '7425fea8c395974efc53d53c491003df6a679b6b4998667f8a4f8806a5e7bc85',
  'styles/eli/bundle.css': '300e9d6e17c7df76661de5481008db3efc50cea3d2b18a0fc90390ca5c5c3cb4',
}
const FORBIDDEN_WORDS = /\b(aws|server|container|lambda)\b/i
// Die Landing-Seite ist Marketing: Sie muss benennen dürfen, was die Plattform einem erspart.
const WORDS_ALLOWED_IN = ['pages/landing/']
// The landing redesign owns a scoped palette; platform base tokens stay locked.
const COLOR_TOKEN_FILES = new Set(['pages/landing/landing-tokens.css'])
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i
const PIXELS = /\b\d*\.?\d+px\b/

const problems = []

for (const [file, expected] of Object.entries(BASE_FILES)) {
  const actual = createHash('sha256').update(readFileSync(join(root, file))).digest('hex')
  if (actual !== expected) problems.push(`${file}: weicht vom Entwurf ab (Hash ${actual.slice(0, 12)}…)`)
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

for (const path of walk(root)) {
  const rel = relative(root, path)
  if (rel in BASE_FILES || !/\.(tsx?|css)$/.test(rel)) continue
  readFileSync(path, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      const where = `${rel}:${i + 1}`
      if (!COLOR_TOKEN_FILES.has(rel) && COLOR.test(line)) problems.push(`${where}: eigene Farbe, nutze eine Variable aus tokens.css`)
      if (PIXELS.test(line)) problems.push(`${where}: eigener Pixelwert, nutze eine Variable aus tokens.css`)
      if (/\.tsx?$/.test(rel) && !WORDS_ALLOWED_IN.some((allowed) => rel === allowed || (allowed.endsWith('/') && rel.startsWith(allowed))) && FORBIDDEN_WORDS.test(line)) problems.push(`${where}: verbotener Begriff`)
    })
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log('Design-Prüfung bestanden.')
