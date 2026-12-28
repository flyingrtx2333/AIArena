// Real HTTP and Chromium. Only the SMTP transport is replaced, with an in-memory inbox.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const path = require('node:path')
const { createInterface } = require('node:readline')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'members-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_')))
Object.assign(env, {
  ORBIT_PORT: '19563',
  ORBIT_SHARE: '0',
  ORBIT_OWNER_FILE: path.join(tmp, 'owner'),
  ORBIT_DB: path.join(tmp, 'arena.db'),
  ORBIT_MODEL_PATH: path.join(tmp, 'empty'),
  ORBIT_PROFILES: path.join(tmp, 'profiles'),
})
const base = 'http://127.0.0.1:' + env.ORBIT_PORT
const serverCode = [
  'import runpy,re,smtplib',
  'class Inbox:',
  '    def __init__(self,host,port,**kwargs): assert (host,port)==("smtp.example.test",465)',
  '    def __enter__(self): return self',
  '    def __exit__(self,*args): pass',
  '    def login(self,user,password): assert user=="test-user" and password=="test-only"',
  '    def send_message(self,msg):',
  '        assert str(msg["To"]).endswith("@example.test")',
  '        code=re.search(r"\\d{6}",msg.get_body(preferencelist=("plain",)).get_content())',
  '        print("INBOX",msg["To"],code.group() if code else "test")',
  'smtplib.SMTP_SSL=smtplib.SMTP=Inbox',
  'runpy.run_path("server.py",run_name="__main__")',
].join('\n')
const proof = 'evidence/rooms'
fs.mkdirSync(proof, { recursive: true })
const api = (p, data, url = '/api/rooms') => p.request.post(base + url, { data, headers: { Origin: base } })
const inbox = new Map()
const shot = async (p, name) => {
  await p.waitForSelector('#login[open]')
  const before = p.viewportSize()
  for (const width of [320, 390, 1280]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : 844 })
    await p.waitForTimeout(120)
    assert.ok(
      await p
        .locator('#login')
        .evaluate((n) => n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().right <= innerWidth),
      name + ' overflow ' + width,
    )
    if (name.startsWith('owner') && width !== 320)
      assert.ok(
        await p.locator('.oc-body').evaluate((n) => n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1),
        name + ' settings do not fit ' + width,
      )
    if (width !== 320)
      await p
        .locator('#login')
        .screenshot({
          path: path.join(proof, 'account-' + name + (width === 390 ? '-phone' : '') + '.jpg'),
          quality: 93,
        })
  }
  await p.setViewportSize(before)
}
const submit = (p) => p.click('#account-content [type=submit]')
async function testAvatar(admin, guest) {
  const file = admin.locator('#avatar-file')
  const save = async () => {
    await admin.click('#owner-profile [type=submit]')
    await admin.waitForSelector('#owner-profile [role=status]:not(:empty)')
  }
  assert.equal(await admin.locator('.avatar-grid button').count(), 21)
  const faces = await admin.locator('.avatar-grid [data-face]').evaluateAll(buttons => buttons.map(b => b.dataset.face))
  assert.equal(new Set(faces).size, 21)
  for (const face of faces)
    assert.ok((await admin.request.get(base + '/shared/actors/faces/' + face + '.webp')).ok(), face)
  await file.setInputFiles({ name: 'wrong.png', mimeType: 'image/png', buffer: Buffer.from('<svg/>') })
  await admin.waitForSelector('#account-error:visible')
  const source = path.resolve('public/games/tycoon/bay.webp')
  const chooser = admin.waitForEvent('filechooser')
  await admin.click('#upload-avatar')
  await (await chooser).setFiles(source)
  await admin.click('#cancel-crop')
  await admin.waitForSelector('[data-face=gemini][aria-pressed=true]:visible')
  await file.setInputFiles(source)
  const crop = admin.locator('.avatar-crop canvas')
  await crop.waitFor()
  const original = await crop.evaluate(c => c.toDataURL())
  await admin.locator('#avatar-zoom').fill('2')
  await crop.press('ArrowLeft')
  assert.notEqual(original, await crop.evaluate(c => c.toDataURL()))
  const zoomed = await crop.evaluate(c => c.toDataURL())
  const box = await crop.boundingBox()
  await admin.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await admin.mouse.down()
  await admin.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6)
  await admin.mouse.up()
  assert.notEqual(zoomed, await crop.evaluate(c => c.toDataURL()))
  await shot(admin, 'owner-crop')
  const pixels = await crop.evaluate(c => Array.from(c.getContext('2d').getImageData(80, 80, 1, 1).data))
  const edited = await crop.evaluate(c => c.toDataURL())
  for (const [status, message] of [[413, '头像超过服务器上传限制，裁剪已保留'], [200, '未能确认资料已保存，请重试']]) {
    await admin.route('**/api/member/owner-profile', route =>
      route.fulfill({ status, contentType: 'text/html', body: '<html>Proxy response</html>' }), { times: 1 })
    await admin.click('#owner-profile [type=submit]')
    await admin.getByText(message, { exact: true }).waitFor()
    assert.equal(await crop.evaluate(c => c.toDataURL()), edited)
    assert.equal(await admin.innerText('#owner-profile [role=status]'), '')
  }
  await save()
  assert.ok(await admin.isHidden('#account-error'))
  const account = (await (await admin.request.get(base + '/api/hub/summary')).json()).account
  assert.match(account.avatar, /^custom-[0-9a-f]{32}$/)
  const pathName = '/api/avatars/' + account.avatar + '.png'
  const image = await guest.request.get(base + pathName)
  assert.equal(image.headers()['content-type'], 'image/png')
  assert.match(image.headers()['cache-control'], /private/)
  assert.equal(image.headers()['x-arena-asset'], undefined)
  await admin.reload()
  await admin.click('#account')
  await admin.click('.oc-side [data-page=owner]')
  await admin.waitForSelector('#owner-profile')
  for (const selector of ['#account', '.oc-identity', '.oc-preview']) {
    const url = await admin.locator(selector + ' .account-face').evaluate(n => n.style.backgroundImage)
    assert.ok(url.includes(pathName))
  }
  assert.deepEqual(await admin.evaluate(async url => {
    const img = await createImageBitmap(await (await fetch(url)).blob())
    const c = document.createElement('canvas').getContext('2d')
    c.drawImage(img, 0, 0)
    return [img.width, img.height, ...c.getImageData(80, 80, 1, 1).data]
  }, pathName), [160, 160, ...pixels])
  await shot(admin, 'owner-uploaded')
  const room = await (await api(admin, { action: 'create', game: 'junqi', size: 4 })).json()
  assert.equal(room.seats.A.avatar, account.avatar)
  const table = await admin.context().newPage()
  await table.goto(base + '/games/junqi?room=' + room.id)
  const badge = table.locator('#room-panel [data-side=A] .seat-choice i')
  await badge.waitFor({ timeout: 9000 })
  assert.ok(await badge.evaluate((n, src) => n.style.backgroundImage.includes(src), pathName))
  assert.deepEqual(await (await api(admin, { action: 'read', id: room.id, seen: room.stamp })).json(), { unchanged: true })
  await admin.click('[data-face=gemini]')
  await save()
  assert.equal((await guest.request.get(base + pathName)).status(), 404)
  const updated = await (await api(admin, { action: 'read', id: room.id, seen: room.stamp })).json()
  assert.equal(updated.seats.A.avatar, 'gemini')
  await table.waitForSelector('#room-panel [data-side=A] .seat-choice i[style*="faces/gemini.webp"]', { timeout: 6500 })
  await table.close()
  assert.ok((await api(admin, { action: 'close', id: room.id, closeVersion: updated.closeVersion })).ok())
}
const pair = async (p, pass) => {
  await p.fill('#new-password', pass)
  await p.fill('#confirm-password', pass)
}
async function test() {
  const server = spawn(process.env.PYTHON || 'python3', ['-u', '-c', serverCode], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let browser
  try {
    await new Promise((ok, fail) => {
      createInterface({ input: server.stdout }).on('line', (line) => {
        if (line.includes(base)) ok()
        if (line.startsWith('INBOX ')) {
          const [, address, code] = line.split(' ')
          inbox.set(address, code)
        }
      })
      server.on('exit', () => fail(Error('server stopped')))
      server.on('error', fail)
    })
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
    const adminContext = await browser.newContext()
    const memberContext = await browser.newContext()
    const admin = await adminContext.newPage(),
      p = await memberContext.newPage(),
      guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    for (const page of [admin, p, guest]) {
      page.setDefaultTimeout(9000)
      page.on('pageerror', (e) => errors.push(e.message))
    }
    await guest.goto(base + '/en/')
    await guest.click('#account')
    await guest.getByRole('button', { name: 'Email code' }).click()
    await guest.waitForSelector('.mail-unavailable')
    assert.ok(await guest.isDisabled('#send-code'))
    assert.equal(
      (await api(guest, { purpose: 'login', email: 'nobody@example.test' }, '/api/member/code')).status(),
      503,
    )
    assert.equal(inbox.size, 0)
    // Simulate a mobile landing without the Strict cookie, followed by a
    // same-origin account click with a valid session.
    const stale = await adminContext.newPage()
    await stale.setViewportSize({ width: 440, height: 860 })
    await stale.goto(base)
    await stale.waitForSelector('#account:visible')
    const probes = []
    stale.on('request', req => {
      const path = new URL(req.url()).pathname
      if (['/api/hub/navigation', '/api/member/me'].includes(path)) probes.push(path)
    })
    await admin.goto(base)
    await require('./owner.cjs')(admin, env.ORBIT_OWNER_FILE)
    await stale.click('#account')
    await stale.waitForSelector('#login.owner-center[open] .oc-widget', { timeout: 9000 })
    assert.deepEqual(probes, ['/api/hub/navigation'])
    assert.equal(await stale.locator('.sign-in').count(), 0)
    await stale.close()
    console.log('Mobile guest landing restores the owner center without a member request')
    await admin.click('#account')
    await admin.click('.oc-side [data-page=owner]')
    await admin.waitForSelector('#owner-profile')
    assert.equal(await admin.inputValue('#login-name'), 'arena')
    await admin.fill('#nickname', '夜航员')
    await admin.click('#owner-profile [data-face=gemini]')
    await admin.fill('#new-password', 'unfinished')
    await admin.click('#owner-profile [type=submit]')
    await admin.waitForSelector('#owner-profile [role=status]:not(:empty)')
    assert.equal(await admin.innerText('.oc-identity b'), '夜航员')
    assert.equal(await admin.innerText('#account span'), '夜航员')
    await admin.reload()
    await admin.click('#account')
    await admin.click('.oc-side [data-page=owner]')
    await admin.waitForSelector('#owner-profile [data-face=gemini][aria-pressed=true]')
    assert.equal(await admin.inputValue('#login-name'), 'arena')
    assert.equal(await admin.inputValue('#nickname'), '夜航员')
    await shot(admin, 'owner')
    await testAvatar(admin, guest)
    const created = await (await api(admin, { action: 'create', game: 'mafia', size: 6, name: '房主' })).json()
    assert.equal(created.seats.A.name, '夜航员')
    assert.equal(created.seats.A.avatar, 'gemini')
    assert.ok(created.canManageModels)
    assert.ok((await api(admin, { action: 'close', id: created.id, closeVersion: created.closeVersion })).ok())
    assert.equal((await api(guest, {}, '/api/member/owner-profile')).status(), 403)
    console.log('Owner avatar, in-game nickname, login separation and host identity OK')
    await admin.click('.oc-side [data-page=smtp]')
    await admin.waitForSelector('#smtp-host')
    await shot(admin, 'smtp')
    await admin.fill('#smtp-host', 'smtp.example.test')
    await admin.fill('#smtp-user', 'test-user')
    await admin.fill('#smtp-secret', 'test-only')
    await admin.fill('#smtp-sender', 'arena@example.test')
    await admin.click('#smtp-settings [type=submit]')
    await admin.waitForSelector('#test-email:enabled')
    assert.equal(await admin.inputValue('#smtp-secret'), '')
    await admin.fill('#test-email', 'test@example.test')
    await admin.click('#smtp-test [type=submit]')
    await admin.waitForSelector('[data-result=accepted]')
    assert.equal(inbox.get('test@example.test'), 'test')
    assert.ok(!(await (await api(admin, {}, '/api/member/smtp')).text()).includes('test-only'))
    await shot(admin, 'mail')
    console.log('Independent SMTP settings, test mail and masked status OK')
    await admin.goto(base + '/en/history')
    await admin.click('#account')
    await admin.click('.oc-side [data-page=owner]')
    await admin.waitForSelector('#owner-profile [data-face=gemini][aria-pressed=true]')
    await shot(admin, 'owner-en')
    const email = 'summer@example.test',
      password = 'Royal sand and clouds 123'
    const guestTab = await memberContext.newPage()
    await guestTab.goto(base + '/history')
    await guestTab.waitForSelector('#account:visible')
    await p.goto(base)
    await p.route('**/api/hub/navigation', route => route.fulfill({ status: 503 }), { times: 1 })
    await p.click('#account')
    await p.waitForSelector('#account-error:visible')
    assert.equal(await p.locator('.sign-in').count(), 0)
    await p.click('#login [data-retry-account]')
    await p.waitForSelector('#mail-code')
    await shot(p, 'login')
    assert.equal(await p.locator('#login input').count(), 2)
    assert.equal(await p.locator('#login .member-cloud, [data-page=register]').count(), 0)
    assert.match(await p.innerText('#login'), /首次登录自动注册/)
    const ownerRoute = []
    const observeLogin = req => {
      const path = new URL(req.url()).pathname
      if (['/api/login', '/api/member/code', '/api/member/login'].includes(path)) ownerRoute.push(path)
    }
    p.on('request', observeLogin)
    for (const button of ['#send-code', '#login [type=submit]']) {
      await p.fill('#email', 'flyingrtx')
      await p.click(button)
      assert.equal(await p.inputValue('#login-name'), 'flyingrtx')
      assert.ok(await p.locator('#login-password').evaluate(el => document.activeElement === el))
      await p.click('[data-page=login]')
    }
    await p.fill('#email', 'flyingrtx')
    await p.press('#email', 'Enter')
    await p.fill('#login-password', 'Invalid test password')
    await submit(p)
    await p.waitForSelector('#account-error:visible')
    assert.deepEqual(ownerRoute, ['/api/login'])
    p.off('request', observeLogin)
    await p.click('[data-page=login]')
    console.log('Owner username routes to password login without a code request')
    await p.fill('#email', email)
    await p.click('[data-page=password-login]')
    assert.equal(await p.inputValue('#login-name'), email)
    await p.click('[data-page=login]')
    assert.equal(await p.inputValue('#email'), email)
    const firstSent = Date.now()
    await p.click('#send-code')
    await p.waitForSelector('#account-ok:visible')
    await p.reload()
    await p.click('#account')
    await p.waitForSelector('#mail-code')
    assert.ok(await p.isDisabled('#send-code'))
    assert.equal(await p.inputValue('#email'), email)
    await p.fill('#mail-code', inbox.get(email))
    await submit(p)
    await p.waitForSelector('#account .account-face')
    const summary = await (await p.request.get(base + '/api/hub/summary')).json()
    assert.ok(summary.canCreateRooms && summary.spectator && summary.account.member)
    assert.equal(summary.account.hasPassword, false)
    await guestTab.click('#account')
    await guestTab.waitForSelector('#login.member-center[open] .account-id', { timeout: 9000 })
    assert.equal(await guestTab.locator('.sign-in').count(), 0)
    await guestTab.close()
    assert.match(summary.account.name, /^玩家[0-9a-f]{6}$/)
    assert.deepEqual(summary.models, {})
    for (const path of ['status', 'frame?id=1&turn=0', 'timeline?id=1', 'calls?id=1', 'counterplay?id=1']) {
      const responses = await Promise.all(['/api/', '/api/games/starorbit/'].map(prefix => p.request.get(base + prefix + path)))
      assert.equal(responses[0].status(), responses[1].status())
      assert.deepEqual(await responses[0].json(), await responses[1].json())
    }
    for (const url of [
      '/api/member/smtp',
      '/api/member/users',
      '/api/member/owner-profile',
      '/api/providers',
      '/api/control',
      '/api/games/starorbit/control',
      '/api/games/mafia/control',
      '/api/account',
    ])
      assert.equal((await api(p, {}, url)).status(), 403)
    await p.click('#account')
    await p.waitForSelector('#my-rooms .library-empty')
    assert.equal(await p.getAttribute('#my-rooms a', 'href'), '/rooms#lobby')
    const center = await p.locator('#login').boundingBox()
    for (const tab of ['saved', 'recent', 'rooms']) {
      await p.click(`[data-library=${tab}]`)
      await p.waitForSelector('#login .library-empty:visible')
      assert.equal(await p.getAttribute(`[data-library=${tab}]`, 'aria-pressed'), 'true')
      assert.deepEqual(await p.locator('#login').boundingBox(), center)
    }
    await p.click('[data-page=profile]')
    await p.waitForSelector('.avatar-grid i')
    assert.equal(await p.locator('.avatar-grid i').count(), 21)
    assert.equal(await p.locator('#upload-avatar,#avatar-file').count(), 0)
    await p.click('[data-face=gemini]')
    await p.fill('#nickname', '夏日微风')
    await p.waitForTimeout(600)
    await shot(p, 'profile')
    await submit(p)
    await p.waitForSelector('#logout')
    assert.ok((await p.innerText('.account-id')).includes('夏日微风'))
    console.log('Registration, resend countdown, profile and admin boundary OK')
    // Launch offline with local seats. Mafia now requires a configured model.
    await p.click('#my-rooms .library-empty a')
    await p.click('#room-games [data-game=tycoon]')
    await p.waitForSelector('#room-panel:visible')
    const id = new URL(p.url()).searchParams.get('room')
    assert.ok(id)
    await p.click('[data-side=B] [data-room=reserve]')
    await p.waitForSelector('[data-side=B] [data-room=copy]')
    const info = await (await api(p, { id, action: 'read' })).json()
    assert.deepEqual(Object.keys(info.options), ['local'])
    assert.equal(info.seats.A.name, '夏日微风')
    assert.equal((await api(guest, { action: 'create', game: 'tycoon', size: 4 })).status(), 403)
    await guest.goto(base + '/games/tycoon?room=' + id + '#invite=' + info.invites.B)
    await guest.fill('#take-seat input', '七七')
    await guest.click('#room-go')
    await guest.click('[data-room=ready]')
    await p.waitForSelector('[data-room=start]:enabled')
    assert.equal((await api(guest, { id, action: 'start', ticket: info.ticket })).status(), 403)
    await p.goto(base)
    const { ref } = await (await api(p, {}, '/api/member/me')).json()
    const replay = { game: 'tetris', id: 42, created: 1700000000, turns: 10, players: ['A', 'B'] }
    assert.ok((await api(p, { ref, changes: [{ replay, saved: true, position: 4 }] }, '/api/member/sync')).ok())
    await p.click('#account')
    await p.waitForSelector('#my-rooms .room-entry')
    await p.click('[data-library=saved]')
    await p.waitForSelector('.replay-entry a[href*="turn=4"]')
    await p.click('.replay-entry button')
    await p.waitForSelector('.member-cloud .library-empty')
    await p.click('[data-library=recent]')
    await p.click('.replay-entry button')
    await p.waitForSelector('.replay-entry button[aria-label="取消收藏"]')
    await p.click('.member-cloud article > button')
    await p.click('dialog.ar-decision [data-accept]')
    await p.waitForSelector('.member-cloud .library-empty')
    await p.click('[data-library=saved]')
    await p.waitForSelector('.replay-entry a')
    await p.click('[data-library=rooms]')
    await shot(p, 'center')
    await p.click('[data-page=security]')
    await p.click('[data-page=password]')
    assert.equal(await p.inputValue('#email'), email)
    assert.ok(await p.locator('#email').evaluate(n => n.readOnly))
    assert.equal(await p.locator('#login-password').count(), 0)
    await p.waitForTimeout(Math.max(0, firstSent + 62000 - Date.now()))
    inbox.delete(email)
    await p.click('#send-code')
    await p.waitForSelector('#account-ok:visible')
    await p.fill('#mail-code', inbox.get(email))
    await pair(p, password)
    await submit(p)
    await p.click('[data-page=security]')
    await p.waitForSelector('[data-page=email]')
    await p.click('[data-page=home]')
    await p.click('#logout')
    await p.waitForSelector('#account[aria-label="登录 / 注册"]')
    await p.click('#account')
    await p.click('[data-page=password-login]')
    await p.fill('#login-name', email)
    await p.fill('#login-password', password)
    await submit(p)
    await p.waitForSelector('#account .account-face')
    await p.click('#account')
    await p.click('#my-rooms .room-entry')
    await p.waitForSelector('[data-room=start]:enabled')
    assert.equal(new URL(p.url()).searchParams.get('room'), id)
    await p.click('[data-room=start]')
    await guest.waitForSelector('[data-room=ready]', { state: 'hidden' })
    console.log('Member host, invited guest, room return and launch OK')
    await p.goto(base)
    await p.click('#account')
    await p.click('[data-page=security]')
    await p.click('[data-page=email]')
    const replacement = 'autumn@example.test'
    await p.fill('#email', replacement)
    const sentAt = Date.now()
    await p.click('#send-code')
    await p.waitForSelector('#account-ok:visible')
    await p.fill('#mail-code', inbox.get(replacement))
    await p.fill('#login-password', password)
    await submit(p)
    await p.getByText(replacement, { exact: true }).waitFor()
    await p.click('[data-page=security]')
    await p.click('[data-page=password]')
    await p.fill('#login-password', password)
    await pair(p, 'A different test password 456')
    await submit(p)
    await p.click('[data-page=security]')
    await p.waitForSelector('#logout-all')
    await p.click('#logout-all')
    await p.waitForSelector('#account[aria-label="登录 / 注册"]')
    console.log('Email change, password change, logout-all OK')
    await p.click('#account')
    await p.click('[data-page=password-login]')
    await p.click('[data-page=reset]')
    await p.fill('#email', replacement)
    await p.waitForTimeout(Math.max(0, sentAt + 62000 - Date.now()))
    inbox.delete(replacement)
    await p.click('#send-code')
    await p.waitForSelector('#account-ok:visible')
    await p.fill('#mail-code', inbox.get(replacement))
    await pair(p, 'Rainy afternoons in April 789')
    await submit(p)
    await p.waitForSelector('#login-name')
    assert.equal(await p.inputValue('#login-name'), replacement)
    await p.fill('#login-password', 'Rainy afternoons in April 789')
    await submit(p)
    await p.waitForSelector('#account .account-face')
    for (const game of ['mafia', 'junqi']) {
      await p.goto(base + '/games/' + game + '?play')
      await p.waitForSelector('#room-panel:visible')
      assert.ok(new URL(p.url()).searchParams.has('room'))
    }
    await p.goto(base)
    await p.click('#account')
    await p.locator('#my-rooms a').nth(2).waitFor()
    await shot(p, 'all-games')
    assert.deepEqual(errors, [])
    console.log('Password recovery and all three games OK')
  } finally {
    await browser?.close()
    server.kill()
    fs.rmSync(tmp, { force: true, recursive: true })
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
