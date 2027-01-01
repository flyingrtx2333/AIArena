// Build from the public tree into memory. Only code and public manifests
// participate. Textures, workers and audio retain their original URLs.
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const root = process.cwd()
const request = JSON.parse(fs.readFileSync(0, 'utf8'))
// A running Python listener can pick up this script before it restarts.
const icon = request.icon ?? 'data:image/svg+xml;base64,' + fs.readFileSync('mark.svg', 'base64')
// One invocation covers both graphs. Never reuse file contents across refreshes.
const checked = new Set()
const modules = new Map()
const url = file => '/' + path.relative(root, file).split(path.sep).join('/')
const asset = output => '/_assets/' + path.basename(output)

// Share frequently used helpers within each group. Keep game code out of
// the lobby and avoid tiny requests for helpers also used by lazy dialogs.
const sharedPaths = names => new Set(names.map(name => '/shared/' + name + '.js'))
const lobbyShared = sharedPaths([
  'locale', 'model-text', 'avatars', 'room-links', 'dialog', 'member-cloud', 'game-icons', 'standings', 'credits',
])
const gameShared = sharedPaths([
  'locale', 'dialog', 'model-text', 'model-names', 'pricing', 'game-loading',
  'providers-modal', 'replay', 'portraits', 'history-costs', 'usage-data', 'usage-filters', 'token-format',
  // The new arenas share lineup and match dialogs but have no voice track.
  // Keep the game shell together across these different import combinations.
  'lineup', 'match-history', 'usage-modal', 'voice',
])
const perGame = sharedPaths(['animated-seats', 'seat-cues', 'speed-menu'])
const commonEntry = 'shared:common'

function setup(build, { scripts, styles }) {
  const shared = scripts.includes('/shared/rooms.js') ? lobbyShared : gameShared
  build.onLoad({ filter: /.*/, namespace: 'shared' }, () => ({
    loader: 'js', resolveDir: root,
    contents: [...shared].map(file => 'export * from "' + file + '"').join('\n'),
  }))
  build.onResolve({ filter: /^style:/ }, ({ path }) => ({ path, namespace: 'page' }))
  build.onLoad({ filter: /.*/, namespace: 'page' }, ({ path }) => ({
    loader: 'css', resolveDir: root,
    contents: styles[Number(path.slice(6))].map(file => '@import "' + file + '";').join('\n'),
  }))
  build.onResolve({ filter: /.*/ }, args => {
    if (/^(data:|#|https?:)/.test(args.path)) return { path: args.path, external: true }
    const file = args.path.startsWith('/') ? path.join(root, args.path) : path.resolve(args.resolveDir, args.path)
    const name = url(file)
    // Keep static imports inside the group pointed at the real modules
    // (including locale's top-level await). A lazy request for an already
    // shared dependency such as pricing can use the group's exports.
    if (shared.has(name) && args.namespace !== 'shared') {
      if (args.kind === 'dynamic-import' || !shared.has(url(args.importer))) {
        return { path: 'common', namespace: 'shared' }
      }
    }
    if (args.kind === 'url-token' && name === '/mark.svg') {
      // The loading mask appears before any other image is guaranteed to be ready.
      return { path: icon, external: true }
    }
    if (args.kind === 'url-token' || name === '/three.module.min.js' ||
        (args.kind === 'dynamic-import' && (!name.startsWith('/shared/') || name.startsWith('/shared/actors/studio/')))) {
      return { path: name, external: true }
    }
    // Give tiny game-specific helpers one identity per game. esbuild can
    // then inline them and strip unused exports, with no extra request.
    const game = perGame.has(name) && /^\/games\/(\w+)\//.exec(url(args.importer))
    const resolved = game ? { path: file, suffix: '?' + game[1] } : { path: file }
    if (checked.has(file)) return resolved
    if (!fs.realpathSync.native(file).startsWith(root + path.sep) || name.startsWith('/games/strike/') ||
        !(/\.(js|css)$/.test(name) || ['/shared/game-categories.json', '/shared/model-names.json', '/shared/voice-presets.json', '/shared/openrouter-rates.json', '/games/mafia/reactions.json', '/games/mafia/rules.json', '/games/windbell/cast.json', '/games/windbell/campus-cast.json'].includes(name))) {
      throw Error('Unexpected input ' + name)
    }
    checked.add(file)
    return resolved
  })
  build.onLoad({ filter: /\.js$/ }, ({ path: file }) => {
    if (!modules.has(file)) {
      let code = fs.readFileSync(file, 'utf8')
      if (code.includes('import.meta.url')) {
        const original = 'new URL(' + JSON.stringify(url(file)) + ', location.origin).href'
        code = code.replaceAll('import.meta.url', original)
      }
      modules.set(file, code)
    }
    return { contents: modules.get(file), loader: 'js' }
  })
}

async function pack(group) {
  const { scripts, styles } = group
  const { outputFiles, metafile } = await esbuild.build({
    entryPoints: [...scripts, ...styles.map((_, i) => 'style:' + i)],
    bundle: true, format: 'esm', splitting: true, target: 'es2022', minify: true,
    legalComments: 'inline', charset: 'utf8', metafile: true, write: false, outdir: 'out',
    entryNames: 'app-[hash]', chunkNames: 'part-[hash]',
    plugins: [{ name: 'public-paths', setup: build => setup(build, group) }],
  })
  const entries = {}, imports = {}, files = {}, renderers = []
  for (const [file, info] of Object.entries(metafile.outputs)) {
    const entry = info.entryPoint
    if (entry) {
      // The locale module is the shared script tag on every page.
      const name = entry === commonEntry ? '/shared/locale.js'
        : entry.startsWith('page:') ? entry.slice(5) : '/' + entry
      // A module script uses side effects only. When esbuild emits a wrapper
      // that only re-exports one shared chunk, load that chunk directly.
      // Leave dynamic imports intact: they still need the original export names.
      const [dep] = info.imports
      const wrapper = scripts.includes(name) && !Object.keys(info.inputs).length &&
        info.imports.length === 1 && dep.kind === 'import-statement' && !dep.external
      entries[name] = asset(wrapper ? dep.path : file)
    }
    if (info.inputs['shared/actors/renderer.js']) renderers.push(asset(file))
    imports[asset(file)] = info.imports.filter(i => i.kind === 'import-statement')
      .map(i => i.external ? i.path : asset(i.path))
  }
  for (const file of outputFiles) files[asset(file.path)] = file.text
  // Watch each physical source once, irrespective of its per-game suffix.
  const inputs = Object.keys(metafile.inputs)
    .filter(p => p !== commonEntry && !p.startsWith('page:'))
    .map(p => p.split('?')[0])
  return { entries, imports, files, inputs, renderers }
}
const output = request.groups ? Promise.all(request.groups.map(pack)) : pack(request)
output
  .then(results => process.stdout.write(JSON.stringify(results)))
  .catch(() => { process.exitCode = 1 })
