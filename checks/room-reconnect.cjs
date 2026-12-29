// Disposable four-human table. No model, shared session or production room.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { chromium } = require('playwright')

async function run() {
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'room-reconnect-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ORBIT_')))
  const base = 'http://127.0.0.1:19568'
  const owner = path.join(tmp, 'owner')
  const server = spawn(env.PYTHON || 'python3', ['-u', 'server.py'], {
    env: { ...env, ORBIT_PORT: '19568', ORBIT_SHARE: '0', ORBIT_OWNER_FILE: owner,
      ORBIT_DB: path.join(tmp, 'arena.db'), ORBIT_MODEL_PATH: path.join(tmp, 'empty'),
      ORBIT_PROFILES: path.join(tmp, 'profiles') },
  })
  let browser, log = ''
  server.stderr.on('data', chunk => { log += chunk })
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => { if (String(chunk).includes(base)) resolve() })
      server.on('error', reject)
      server.on('exit', () => reject(Error('test server stopped')))
    })
    browser = await chromium.launch({ channel: 'chrome' })
    const host = await browser.newPage()
    host.setDefaultTimeout(10000)
    const errors = []
    host.on('pageerror', err => errors.push(err.message))
    await host.goto(base)
    await require('./owner.cjs')(host, owner)
    const post = (p, data, origin = base) => p.request.post(base + '/api/rooms', { data, headers: { Origin: origin } })
    const send = async (p, data) => {
      const res = await post(p, data)
      const result = await res.json()
      assert.equal(res.status(), 200, result.error)
      return result
    }
    const { id } = await send(host, { action: 'create', game: 'junqi', size: 4, name: '南' })
    const read = { action: 'read', id }
    const deny = async (p, data, code, origin) => {
      const res = await post(p, data, origin)
      assert.equal(res.status(), 403)
      const result = await res.json()
      assert.deepEqual(Object.keys(result).sort(), ['code', 'error'])
      assert.equal(result.code, code)
    }
    const visitor = await browser.newContext()
    await deny(visitor, read, 'session_required')
    await deny(visitor, { ...read, invite: 'bad-invitation' }, 'invite_invalid')
    await deny(host, read, 'forbidden', 'https://example.invalid')
    await deny(host, { ...read, id: 'xxxxxxxxxxxxxxxx' }, 'room_unavailable')
    const edit = async (p, action, fields) => send(p, { action, id, ticket: (await send(host, read)).ticket, ...fields })
    const join = async (p, seat) => {
      const room = await edit(host, 'reserve', { seat })
      await send(p, { id, action: 'join', seat, name: seat, invite: room.invites[seat] })
    }
    await join(visitor, 'B')
    await edit(host, 'remove', { seat: 'B' })
    await deny(visitor, read, 'seat_required')
    const guests = [visitor, await browser.newContext(), await browser.newContext()]
    for (const [i, p] of guests.entries()) await join(p, 'BCD'[i])
    for (const p of guests) await edit(p, 'ready', { ready: true })
    const started = await edit(host, 'start')
    await host.goto(base + '/games/junqi?room=' + id)
    await host.waitForSelector('#start:visible')
    const dialog = host.locator('#room-error')
    const reads = [], writes = []
    let failures = 1
    await host.route('**/api/rooms', route => {
      const body = route.request().postDataJSON()
      if (body.action === 'read') {
        reads.push(body)
        if (failures > 0) {
          failures--
          return route.fulfill({ status: 403, json: { code: 'session_required', error: '未识别到登录或访客凭证，请用原账号或原浏览器重连' } })
        }
      } else if (body.action !== 'social') writes.push(body.action)
      return route.continue()
    })
    const readOK = () => host.waitForResponse(res => res.url() === base + '/api/rooms' &&
      res.status() === 200 && res.request().postDataJSON().action === 'read')
    await readOK()
    assert.equal(reads.length, 2)
    assert.ok(reads[0].seen)
    assert.equal(reads[1].seen, undefined)
    assert.equal(await dialog.isVisible(), false)
    failures = 3
    await dialog.waitFor()
    assert.equal(reads.length, 5)
    assert.match(await dialog.innerText(), /原账号/)
    await host.waitForTimeout(1000)
    assert.equal(reads.length, 5)
    await dialog.getByRole('button', { name: '重新连接' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await readOK()
    assert.ok(reads.every(body => body.id === id))
    assert.equal(reads[5].seen, undefined)
    assert.ok(reads[6].seen)
    assert.deepEqual(writes, [])
    assert.deepEqual(errors, [])
    const restored = await send(host, read)
    assert.equal(restored.match, started.match)
    assert.equal(restored.me, started.me)
    assert.equal(restored.state.turn, started.state.turn)
    for (const reason of ['origin', 'session_required', 'invite_invalid', 'room_unavailable', 'seat_required']) {
      assert.ok(log.includes('reason=' + reason))
    }
    assert.ok(!log.includes(id) && !log.includes('bad-invitation'))
    console.log('Room denials, retry, reconnect, same match and polling verified')
  } finally {
    await browser?.close()
    server.kill()
    if (server.exitCode === null && !server.signalCode) await new Promise(resolve => server.once('exit', resolve))
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
run().catch(err => { console.error(err); process.exitCode = 1 })
