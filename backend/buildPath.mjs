// Entscheidet, ob eine hochgeladene Server-App ohne Docker-Build veröffentlicht werden kann.
// Der schnelle Weg gilt nur, wenn nichts gebaut werden muss: ein Node-Server, dessen Pakete schon
// im Archiv liegen und keinen nativen Code enthalten. Alles andere baut CodeBuild wie bisher.

// "node server.mjs" oder "node ./src/server.js", ohne weitere Argumente und ohne Shell-Syntax.
const startPattern = /^node\s+(?:\.\/)?([\w-][\w./-]*\.[cm]?js)$/

// Skripte, die vor dem Start etwas erzeugen würden. Sie liefen nur im Docker-Build.
const buildScripts = ['preinstall', 'install', 'postinstall', 'prestart', 'build']

// Mit diesen Dateien bestimmt die App ihren Build selbst.
const buildDescriptions = ['Dockerfile', 'railpack.json']

// Neueste Node-Hauptversion der Lambda-Laufzeit, die der schnelle Weg verwendet.
export const zipNodeMajor = 22

export const isDependencyPath = path => path.split('/').includes('node_modules')

const isNativeFile = path => path.endsWith('.node') || path.split('/').at(-1) === 'binding.gyp'

const image = reason => ({ runtime: 'image', reason })

export function chooseBuildPath(paths, packageJson) {
  if (packageJson === null) {
    return image('There is no package.json.')
  }
  if (buildDescriptions.some(name => paths.includes(name))) {
    return image('The app brings its own build description.')
  }

  let manifest
  try {
    manifest = JSON.parse(packageJson)
  } catch {
    return image('package.json is not valid JSON.')
  }

  const entry = startPattern.exec(manifest?.scripts?.start?.trim() ?? '')?.[1]
  if (!entry || !paths.includes(entry)) {
    return image('The start script is not a plain "node <file>" command.')
  }
  const script = buildScripts.find(name => manifest.scripts[name])
  if (script) {
    return image(`The "${script}" script has to run during a build.`)
  }
  if (manifest.workspaces) {
    return image('Workspaces need a build.')
  }

  const wantedMajor = /\d+/.exec(manifest.engines?.node ?? '')?.[0]
  if (wantedMajor && Number(wantedMajor) > zipNodeMajor) {
    return image(`The app asks for a newer Node.js than ${zipNodeMajor}.`)
  }

  const hasDependencies = Object.keys(manifest.dependencies ?? {}).length > 0
  if (hasDependencies && !paths.some(path => path.startsWith('node_modules/'))) {
    return image('The dependencies are not part of the upload.')
  }
  if (paths.some(path => isDependencyPath(path) && isNativeFile(path))) {
    return image('A dependency contains native code.')
  }

  return { runtime: 'zip', entry }
}
