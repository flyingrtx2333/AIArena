// From the repository root: node tools/tetris-reel/pack-studio.cjs
// Embed the local module graph in an import map so that file:// also works.
const fs = require('node:fs'),
  path = require('node:path')
const root = path.resolve('public')
const folder = path.join(root, 'games/tetris/actors/studio')
const imports = {}
function include(file) {
  const name = 'arena/' + path.relative(root, file)
  if (imports[name]) return name
  const type = file.endsWith('.json') ? 'application/json' : 'text/javascript'
  if (!file.startsWith(root + path.sep)) throw Error('Outside public: ' + file)
  const code = fs
    .readFileSync(file, 'utf8')
    .replace(
      /from\s*["'](\.\.?\/[^"']+)["']/g,
      (_, spec) => 'from ' + JSON.stringify(include(path.resolve(path.dirname(file), spec))),
    )
  imports[name] = 'data:' + type + ';base64,' + Buffer.from(code).toString('base64')
  return name
}
const main = include(path.join(folder, 'viewer.js'))
const html = fs
  .readFileSync(path.join(folder, 'index.html'), 'utf8')
  .replace(
    '<script type="module" src="./viewer.js"></script>',
    '<script type="importmap">' +
      JSON.stringify({ imports }) +
      '</script><script type="module">import "' +
      main +
      '"</script>',
  )
fs.mkdirSync('evidence/portrait-studio', { recursive: true })
fs.writeFileSync('evidence/portrait-studio/AIArena-3D.html', html)
console.log('Packed', Object.keys(imports).length, 'modules', html.length)
