// Render on a fixed clock. No live server, model calls, credentials or wall clock animation.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { chromium } = require('playwright')
const dir = path.resolve(process.argv[2])
const file = (name) => path.join(dir, name)
const stage = path.resolve(__dirname, '../../public')
const plan = JSON.parse(fs.readFileSync(file('plan.json')))
const { fps, duration } = plan
const proof = process.argv.includes('--proof')
const { synth, turnSounds, RATE } = require('../../public/games/tetris/sound.js')
function effects() {
  const n = Math.round(RATE * duration)
  const data = new Float32Array(n * 2)
  const bank = new Map(),
    cues = []
  for (const { start, dur, events, state } of plan.turns) {
    for (const { at, clip, pan } of turnSounds(events, state.result)) {
      if (!bank.has(clip)) bank.set(clip, synth(clip))
      const offset = Math.round((start + dur * at) * RATE)
      const wave = bank.get(clip)
      // Several hits can overlap in the fast-forward portions of a long match.
      const gain = Math.min(1, Math.sqrt(dur / 0.2))
      cues.push([state.turn, clip, offset])
      for (let i = 0; i < wave.length && i + offset < n; i++) {
        data[(offset + i) * 2] += wave[i] * gain * Math.sqrt((1 - pan) / 2)
        data[(offset + i) * 2 + 1] += wave[i] * gain * Math.sqrt((1 + pan) / 2)
      }
    }
  }
  // Reprise the signature sound at the end of the edit.
  const offset = Math.round((plan.outro + 0.09) * RATE)
  const tag = synth('finish')
  for (let i = 0; i < tag.length && i + offset < n; i++) {
    data[2 * (i + offset)] += tag[i] * 0.77
    data[2 * (i + offset) + 1] += tag[i] * 0.77
  }
  fs.writeFileSync(file('effects.f32'), Buffer.from(data.buffer))
  fs.writeFileSync(file('effects.json'), JSON.stringify(cues))
}
async function capture() {
  effects()
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  let encoder
  try {
    const page = await browser.newPage({
      viewport: { width: 1080, height: 1920 },
      reducedMotion: 'no-preference',
    })
    page.on('pageerror', (e) => console.error(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text())
    })
    await page.route('**/*', (route) => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== 'http://reel.local') return route.abort()
      if (pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><canvas width="1080" height="1920"></canvas>',
        })
      const asset = ['/film.js', '/entrance.js'].includes(pathname)
        ? path.join(__dirname, pathname.slice(1))
        : path.join(stage, pathname)
      return route.fulfill({ path: asset })
    })
    await page.goto('http://reel.local/')
    await page.evaluate(async (plan) => {
      const render = await (await import('/film.js')).setup(plan)
      // Check the actual canvas calls on every frame, including transitions.
      const ctx = document.querySelector('canvas').getContext('2d')
      const paint = ctx.fillText.bind(ctx)
      const labels = []
      const decisions = []
      // drawActor blits one half of the two-seat WebGL surface. Check that
      // both faces stay on their respective sides throughout the walk-on.
      const blit = ctx.drawImage.bind(ctx)
      const portraits = new Set()
      ctx.drawImage = (image, ...args) => {
        if (args.length === 8 && image instanceof HTMLCanvasElement && args[2] * 2 === image.width) {
          const [sx, , , , x, y, w, h] = args
          const side = Number(sx > 0)
          const face = ctx.getTransform().transformPoint({ x: x + w / 2, y: y + h * 0.34 })
          if (face.x > 540 * side + 90 && face.x < 540 * (side + 1) - 90 && face.y > 460 && face.y < 1200) {
            portraits.add(side)
          }
        }
        blit(image, ...args)
      }
      let names, notes
      ctx.fillText = (text, x, y, maxWidth) => {
        if (names.includes(text) || notes.includes(text)) {
          const { e, f } = ctx.getTransform()
          const half = Math.min(ctx.measureText(text).width, maxWidth) / 2
          const box = { text, left: e + x - half, right: e + x + half, y: f + y }
          if (names.includes(text)) labels.push(box)
          if (box.y > 805 && box.y < 886 && notes.includes(text)) decisions.push(box)
        }
        paint(text, x, y, maxWidth)
      }
      window.render = (t) => {
        const row = t < plan.outro && plan.turns.findLast((r) => r.start <= t)
        names = row?.names || plan.names
        notes = row ? row.state.seats.map((s) => row.state.players[s].decision?.text) : []
        labels.length = 0
        decisions.length = 0
        portraits.clear()
        const frame = render(t)
        if (plan.stage && t < plan.stage.end && portraits.size !== 2)
          throw Error('Both players must be in shot at ' + t + 's')
        const [a, b] = labels
        if (
          labels.length !== 2 ||
          a.text !== names[0] ||
          b.text !== names[1] ||
          a.y !== b.y ||
          (row && (a.right > 491 || b.left < 589)) ||
          !(a.left >= 12 && a.right < 540 && b.left > 540 && b.right <= 1068)
        )
          throw Error('Missing, split or clipped model names at ' + t + 's')
        if (
          notes.some(Boolean) &&
          (decisions.length !== 2 ||
            decisions.some((d, i) => d.text !== notes[i] || d.left < 67 + 502 * i || d.right > 511 + 502 * i))
        )
          throw Error('Missing or clipped decision at ' + t + 's')
        return frame
      }
    }, plan)
    const count = Math.round(duration * fps)
    if (
      !proof &&
      plan.turns.some(
        (row, i) => Math.ceil(row.start * fps) >= Math.ceil((plan.turns[i + 1]?.start ?? plan.outro) * fps),
      )
    )
      throw Error('Each turn needs at least one visible frame')
    const frames = proof
      ? plan.proofs.map((t) => Math.round(t * fps))
      : Array.from({ length: count }, (_, i) => i)
    if (!proof) {
      encoder = spawn(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'image2pipe',
          '-framerate',
          String(fps),
          '-vcodec',
          'mjpeg',
          '-i',
          '-',
          '-vf',
          'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
          '-colorspace',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '16',
          '-threads',
          '5',
          '-an',
          file('picture.mp4'),
        ],
        { stdio: ['pipe', 'ignore', 'inherit'] },
      )
    }
    for (const i of frames) {
      const bytes = await page.evaluate((t) => window.render(t), i / fps)
      const data = Buffer.from(bytes.split(',')[1], 'base64')
      if (proof || i === Math.round(plan.poster * fps))
        fs.writeFileSync(file(proof ? 'shot-' + String(i).padStart(4, '0') + '.jpg' : 'poster.jpg'), data)
      if (!proof && !encoder.stdin.write(data)) await once(encoder.stdin, 'drain')
      if (proof || i % 90 === 0) console.log('frame', i, count)
    }
    if (encoder) {
      encoder.stdin.end()
      if ((await once(encoder, 'exit'))[0]) throw Error('video encoding failed')
    }
    console.log('Verified both model labels on', frames.length, 'frames')
  } finally {
    if (encoder?.exitCode === null) encoder.kill()
    await browser.close()
  }
}
// Browser and encoder are closed before returning. Playwright can leave idle
// transport timers behind on Node 26, needlessly delaying the mixing pass.
capture().then(
  () => process.exit(0),
  (error) => {
    console.error(error)
    process.exit(1)
  },
)
