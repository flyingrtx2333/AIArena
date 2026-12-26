const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const path = require('node:path')
const { turnSounds, synth } = require('../public/games/tetris/sound.js')

const drop = (s) => ({ type: 'place', seat: s })
const pair = [drop('A'), drop('B')]
const attack = [
  ...pair,
  { type: 'clear', seat: 'A', target: 'B', lines: 2, combo: 2, garbage: 2 },
  { type: 'garbage_in', seat: 'B', count: 2 },
]
assert.deepEqual(
  turnSounds(pair).map((e) => e.clip),
  ['drop', 'lock'],
)
assert.deepEqual(
  turnSounds(attack).map((e) => e.clip),
  ['drop', 'lock', 'clear2', 'send', 'combo', 'hit'],
)
assert.deepEqual(
  turnSounds([{ type: 'ko', seat: 'A' }], true).map((e) => e.clip),
  ['ko', 'finish'],
)
for (const name of [
  'drop',
  'lock',
  'clear1',
  'clear2',
  'clear3',
  'clear4',
  'send',
  'combo',
  'hit',
  'ko',
  'finish',
  'on',
]) {
  const a = synth(name)
  assert.deepEqual(a, synth(name))
  assert(a.some((x) => Math.abs(x) > 0.03))
  assert(a.every((x) => Math.abs(x) < 1))
}
const base = 'http://127.0.0.1:8770'
async function test() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      window.played = []
      const f = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.played.push(this.buffer.length)
        return f.apply(this, args)
      }
    })
    // Static game files only. Never select a match, play a real turn or spend model tokens.
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== base || route.request().method() !== 'GET') return route.abort()
      if (url.pathname.startsWith('/api/')) {
        const t = Number(url.searchParams.get('turn'))
        const board = () => Array.from({ length: 20 }, () => Array(10).fill(0))
        const player = () => ({
          board: board(),
          alive: true,
          score: 10,
          lines: 0,
          garbage_pending: 0,
          garbage_sent: 0,
          taunt: '',
          combo: 0,
        })
        const state = {
          turn: t,
          max_turns: 120,
          seats: ['A', 'B'],
          queue: Array(120).fill('O'),
          players: { A: player(), B: player() },
        }
        const events = t ? pair.map((e) => ({ ...e, x: 4, rot: 0, piece: 'O' })) : []
        const match = {
          id: 1,
          latest: 3,
          result: '已结束',
          config: { models: { A: 'local', B: 'local' }, max_turns: 120 },
        }
        return route.fulfill({
          json: url.pathname.endsWith('/status')
            ? { id: 1, matches: [match], models: {}, profiles: {}, speed: 1, streams: {} }
            : url.pathname.endsWith('/calls')
              ? { rows: [] }
              : { state, events },
        })
      }
      return route.fulfill({
        path: path.join(
          __dirname,
          '../public',
          url.pathname === '/games/tetris' ? '/games/tetris/index.html' : url.pathname,
        ),
      })
    })
    await page.goto(base + '/games/tetris')
    const click = (id) => page.locator('#btn-' + id).click()
    const played = () => page.evaluate(() => window.played.length)
    await page.waitForSelector('#rail-list .seat-card', { timeout: 5000 })
    for (const width of [320, 360, 375, 390, 430, 541, 768, 1440]) {
      await page.setViewportSize({ width, height: 845 })
      const state = await page.evaluate(() => {
        const b = (s) => document.querySelector(s).getBoundingClientRect()
        return [
          b('.readout').right,
          b('.transport').left,
          b('.transport').right,
          b('.options').left,
          b('.options').right,
        ]
      })
      assert(
        state[0] <= state[1] + 1 && state[2] <= state[3] + 1 && state[4] <= width,
        JSON.stringify([width, ...state]),
      )
    }
    assert.equal(await played(), 0)
    await click('first')
    await click('step')
    await page.waitForTimeout(1050)
    assert.equal(await played(), 2)
    await click('sound')
    await click('step')
    await page.waitForTimeout(900)
    assert.equal(await played(), 2)
    await page.reload()
    await page.waitForSelector('#rail-list .seat-card')
    assert.equal(await page.locator('#btn-sound').getAttribute('aria-pressed'), 'false')
    await click('sound')
    await page.waitForTimeout(160)
    await click('prev')
    await click('first')
    assert.equal(await played(), 1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await click('step')
    await page.waitForTimeout(240)
    assert.equal(await played(), 2)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await click('play')
    await page.waitForTimeout(780)
    await click('play')
    const paused = await played()
    await page.waitForTimeout(1050)
    assert.equal(await played(), paused)
    assert.deepEqual(errors, [])
    console.log(
      'OK: PCM, event timing, 8 viewports, step, mute, persistence, seek, reduced motion, paused replay',
    )
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
