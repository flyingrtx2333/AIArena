// Only for disposable local servers, never reconfigure the shared arena.
const fs = require('node:fs')
const password = require('node:crypto').randomBytes(24).toString('hex')

module.exports = async function signIn(page, file) {
  const url = new URL(page.url())
  if (url.hostname !== '127.0.0.1' || url.port === '8770' || !file) throw Error('Use an isolated test server')
  const first = fs.existsSync(file + '.initial')
  await page.click('#account')
  await page.fill('#login-name', 'arena')
  await page.fill('#login-password', first ? fs.readFileSync(file + '.initial', 'utf8').trim() : password)
  await page.click('#login [type=submit]')
  if (first) {
    await page.fill('#new-password', password)
    await page.fill('#confirm-password', password)
    await page.click('#login [type=submit]')
  }
  await page.waitForSelector('#model-count-pill.ready:not([hidden])', { state: 'attached' })
}
