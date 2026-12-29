// Bake the same local scenes as the web lobby at fixed time steps. Neither
// the exporter nor the app opens a match, contacts a server or uses audio.
const { chromium } = require('playwright')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../../public')
const output = process.env.LOBBY_OUTPUT || path.resolve(__dirname, '../Arena/Resources')
const file = id => path.join(output, 'stage-' + id + '.mp4')

// Game.rawValue order is not used for atlas indexing. See LobbyArtwork.swift.
const periods = {
  mafia: 2 / .18, junqi: 8.8, tank: 8.56, tetris: 5.2, starorbit: 13.4,
  bubble: 3, tycoon: 8 / 1.1, tiandao: 5.15, sanguo: 1 / .11, mystery: 6,
}
const games = Object.keys(periods)
const args = process.argv.slice(2)
const targets = args.length ? args : [...games, 'directory']
const codec = ['-c:v', 'libx265', '-tag:v', 'hvc1', '-crf', '20',
  '-x265-params', 'log-level=error:pools=3:frame-threads=2', '-movflags', '+faststart']
const encode = ['-an', '-vf', 'scale=out_color_matrix=bt709,format=yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  ...codec]

// Match the secondary motions to a whole number of cycles per loop. These
// substitutions only apply to the in-memory copy served to the exporter.
function periodic(source, name, id) {
  const frequency = n => (2 * Math.PI * n / periods[id]).toFixed(9)
  function replace(before, after) {
    if (!source.includes(before)) throw Error('Check ' + name + ' for a change to ' + before)
    source = source.replaceAll(before, after)
  }
  if (name === '/hub-boards.js') {
    replace('Math.sin(0.24 * t) * 0.125', 'Math.sin(' + frequency(1) + ' * t) * 0.084')
    replace('Math.cos(0.44 * t)', 'Math.cos(' + frequency(1) + ' * t)')
    replace('1.21 * t', frequency(2) + ' * t')
    replace('Math.sin(t * 2 + i)', 'Math.sin(t * ' + frequency(3) + ' + i)')
  }
  if (name === '/games/junqi/showcase.js') replace('t * 3.8', 't * ' + frequency(5))
  if (name === '/hub-duels.js' && id === 'mafia') {
    replace('t * 0.35', 't * ' + frequency(1))
    replace('t * 1.7', 't * ' + frequency(3))
    replace('t * 1.27', 't * ' + frequency(2))
    replace('t * 0.045', 't * ' + frequency(12 / 148))
    replace('30 + 45 * r', '55.8')
    replace('a + t)', 'a + t * ' + frequency(2) + ')')
    replace('cos(t + a)', 'cos(t * ' + frequency(2) + ' + a)')
  }
  if (name === '/hub-stars.js') {
    replace('12 + (i % 3) * 1.4', String(periods.starorbit))
    replace('t * 0.21', 't * ' + frequency(1))
  }
  if (name === '/games/sanguo/showcase.js') {
    replace('time * .4', 'time * ' + frequency(1))
    replace('time * 1.8', 'time * ' + frequency(3))
  }
  if (name === '/games/tycoon/showcase.js') {
    for (const [f, n] of [[1.5, 2], [2, 2], [3, 3]]) replace('t * ' + f, 't * ' + frequency(n))
  }
  return source
}

async function bake(browser, id) {
  const page = await browser.newPage({ viewport: { width: 1296, height: 644 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' })
    const asset = path.resolve(root, pathname.slice(1))
    if (!asset.startsWith(root + '/') || !fs.existsSync(asset)) return route.abort()
    if (pathname.endsWith('.js')) return route.fulfill({
      contentType: 'text/javascript', body: periodic(fs.readFileSync(asset, 'utf8'), pathname, id),
    })
    return route.fulfill({ path: asset })
  })
  await page.goto('http://localhost/')
  const fps = ['mafia', 'tank', 'junqi', 'tetris'].includes(id) ? 60 : 30
  const frames = Math.round(periods[id] * fps)
  await page.evaluate(async ({id, width}) => {
    const canvas = document.querySelector('canvas')
    const w = canvas.width = width, h = canvas.height = width === 1296 ? 644 : 536
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    const image = async src => {
      const img = new Image()
      img.src = src
      await img.decode()
      return img
    }
    let draw
    if (id === 'tank' || id === 'junqi') {
      const {createBoards} = await import('/hub-boards.js')
      const boards = createBoards()
      if (boards.name === 'fallback') throw Error('WebGL 2 required')
      draw = boards(ctx, w, h, id)
    } else if (id === 'mafia' || id === 'tetris') {
      const {blockDuel, council} = await import('/hub-duels.js')
      draw = id === 'mafia' ? council(ctx, w, h, await image('/hub-mask.webp')) : blockDuel(ctx, w, h)
    } else if (id === 'starorbit') {
      draw = (await import('/hub-stars.js')).starMap(ctx, w, h)
    } else if (id === 'mystery') {
      // The web board fallback is a chessboard. Use the actual lighthouse scene instead.
      const fog = await image('/games/mystery/fog.webp')
      const { glow } = await import('/hub-draw.js')
      draw = t => {
        const a = t * Math.PI / 3
        ctx.drawImage(fog, 0, (h - w * fog.height / fog.width) / 2, w, w * fog.height / fog.width)
        ctx.save()
        ctx.translate(.73 * w, .25 * h)
        ctx.rotate(.18 * Math.sin(a))
        const light = ctx.createLinearGradient(0, 0, -.64 * w, 0)
        light.addColorStop(0, '#fff6bdcc')
        light.addColorStop(1, '#fff9d200')
        ctx.fillStyle = light
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.lineTo(-.64 * w, -.145 * h)
        ctx.lineTo(-.64 * w, .145 * h)
        ctx.fill()
        glow(ctx, 0, 0, 102, '#ffd165', .65 + .32 * Math.cos(a * 2))
        ctx.restore()
        for (let i = 0; i < 75; i++) {
          const f = (i * .0937 + t / 3) % 1
          ctx.fillStyle = 'rgba(176,226,255,' + .44 * Math.sin(Math.PI * f) + ')'
          ctx.fillRect((.36 + .27 * ((i * .31 + .04 * f) % 1)) * w, (.665 + .055 * f) * h, 2 + i % 7, 1.3)
        }
      }
    } else {
      const module = await import('/games/' + id + (id === 'bubble' ? '/stage.js' : '/showcase.js'))
      if (id === 'bubble' || id === 'tycoon') {
        const cast = await import('/games/bubble/characters.js')
        const load = id === 'bubble' ? cast.loadActor : (await import('/games/tycoon/pawns.js')).animateActor
        await Promise.all(Object.values(cast.defaults).map(actor => load(actor)))
      }
      draw = (module.showcase || module[id])(ctx, w, h, null, () => {})
    }
    window.render = t => {
      ctx.fillStyle = '#000001'
      ctx.fillRect(0, 0, w, h)
      ctx.save()
      draw(t, 0, 0)
      ctx.restore()
      return canvas.toDataURL().split(',')[1]
    }
  }, {id, width: fps === 60 ? 1296 : 1080})
  await page.waitForLoadState('networkidle')
  if (errors.length) throw Error(errors.join('\n'))
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
    '-c:v', 'png', '-i', '-', ...encode, file(id)], {stdio:['pipe', 'ignore', 'inherit']})
  const done = once(ff, 'close')
  try {
    for (let i = 0; i < frames; i++) {
      const data = await page.evaluate(t => window.render(t), i * periods[id] / frames)
      if (!ff.stdin.write(Buffer.from(data, 'base64'))) await once(ff.stdin, 'drain')
    }
  } finally {
    ff.stdin.end()
    await page.close()
  }
  if ((await done)[0] !== 0) throw Error('Failed encoding ' + id)
}

// The picker uses one decoder. The layer in each cell crops its own tile
// regardless of the order or number of entries in the current catalog.
function directory() {
  const inputs = [], filters = []
  const duration = 9
  for (const [i, id] of games.entries()) {
    const cycles = Math.max(1, Math.round(duration / periods[id]))
    inputs.push('-stream_loop', String(cycles - 1), '-threads', '2', '-i', file(id))
    filters.push('[' + i + ':v]scale=416:208:force_original_aspect_ratio=increase,crop=416:208,setsar=1,' +
      'setpts=(PTS-STARTPTS)*' + duration / (cycles * periods[id]) +
      ',fps=30,tpad=stop_mode=clone:stop_duration=0.1,trim=end_frame=270[v' + i + ']')
  }
  const tiles = games.map((_, i) => '[v' + i + ']').join('')
  filters.push(tiles + 'xstack=inputs=10:grid=2x5:shortest=1[out]')
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs,
    '-filter_complex_threads', '4', '-filter_complex', filters.join(';'), '-map', '[out]',
    '-an', ...codec, file('directory')])
}

async function main() {
  const browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader']})
  try {
    for (const id of targets) {
      if (id === 'directory') directory()
      else if (id === 'tiandao') fs.copyFileSync(path.join(root, 'games/tiandao/preview.mp4'), file(id))
      else if (games.includes(id)) await bake(browser, id)
      else throw Error('Unknown scene ' + id)
      console.log(id, fs.statSync(file(id)).size)
    }
  } finally { await browser.close() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
