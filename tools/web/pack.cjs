// Build from the public tree into memory. Only code and public manifests
// participate. Textures, workers and audio retain their original URLs.
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const root = process.cwd()
const { scripts, styles } = JSON.parse(fs.readFileSync(0, 'utf8'))
const url = file => '/' + path.relative(root, file).split(path.sep).join('/')
const asset = output => '/_assets/' + path.basename(output)

function setup(build) {
  build.onResolve({ filter: /^style:/ }, ({ path }) => ({ path, namespace: 'page' }))
  build.onLoad({ filter: /.*/, namespace: 'page' }, ({ path }) => ({
    loader: 'css', resolveDir: root,
    contents: styles[Number(path.slice(6))].map(file => '@import "' + file + '";').join('\n'),
  }))
  build.onResolve({ filter: /.*/ }, args => {
    if (/^(data:|#|https?:)/.test(args.path)) return { path: args.path, external: true }
    const file = args.path.startsWith('/') ? path.join(root, args.path) : path.resolve(args.resolveDir, args.path)
    const name = url(file)
    if (args.kind === 'url-token' && name === '/mark.svg') {
      // The loading mask appears before any other image is guaranteed to be ready.
      return { path: 'data:image/svg+xml;base64,' + fs.readFileSync(file, 'base64'), external: true }
    }
    if (args.kind === 'url-token' || name === '/three.module.min.js' ||
        (args.kind === 'dynamic-import' && !name.startsWith('/shared/'))) {
      return { path: name, external: true }
    }
    if (!fs.realpathSync(file).startsWith(root + path.sep) || name.startsWith('/games/strike/') ||
        !(/\.(js|css)$/.test(name) || ['/shared/model-names.json', '/shared/openrouter-rates.json', '/games/mafia/reactions.json'].includes(name))) {
      throw Error('Unexpected input ' + name)
    }
    return { path: file }
  })
  build.onLoad({ filter: /\.js$/ }, args => {
    const code = fs.readFileSync(args.path, 'utf8')
    if (code.includes('import.meta.url')) {
      const original = 'new URL(' + JSON.stringify(url(args.path)) + ', location.origin).href'
      return { contents: code.replaceAll('import.meta.url', original), loader: 'js' }
    }
  })
}

async function pack() {
  const { outputFiles, metafile } = await esbuild.build({
    entryPoints: [...scripts, ...styles.map((_, i) => 'style:' + i)],
    bundle: true, format: 'esm', splitting: true, target: 'es2022', minify: true,
    legalComments: 'inline', charset: 'utf8', metafile: true, write: false, outdir: 'out',
    entryNames: 'app-[hash]', chunkNames: 'part-[hash]',
    plugins: [{ name: 'public-paths', setup }],
  })
  const entries = {}, imports = {}, files = {}, renderers = []
  for (const [file, info] of Object.entries(metafile.outputs)) {
    const entry = info.entryPoint
    if (entry) entries[entry.startsWith('page:') ? entry.slice(5) : '/' + entry] = asset(file)
    if (info.inputs['games/tetris/actors/renderer.js']) renderers.push(asset(file))
    imports[asset(file)] = info.imports.filter(i => i.kind === 'import-statement')
      .map(i => i.external ? i.path : asset(i.path))
  }
  for (const file of outputFiles) files[asset(file.path)] = file.text
  const inputs = Object.keys(metafile.inputs).filter(p => !p.startsWith('page:'))
  process.stdout.write(JSON.stringify({ entries, imports, files, inputs, renderers }))
}
pack().catch(() => { process.exitCode = 1 })
