// Cold browser contexts, one warm server. Reads only public pages.
const { chromium } = require('playwright')
const origin = new URL('http://127.0.0.1:' + (process.env.ORBIT_PORT || 8770))
const routes = ['/', '/rooms', '/history', '/games/junqi', '/games/mafia', '/games/tank']

async function measure(browser, route) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  try {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150, downloadThroughput: 1500000, uploadThroughput: 500000,
    })
    // Record removal even when the game becomes usable before window.load.
    const game = route.startsWith('/games/')
    if (game) await page.addInitScript(() => {
      let seen = false
      new MutationObserver((_, observer) => {
        if (document.getElementById('game-loading')) seen = true
        else if (seen) {
          performance.mark('game-ready')
          observer.disconnect()
        }
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto(new URL(route, origin).href)
    if (game) await page.waitForFunction(() => performance.getEntriesByName('game-ready').length)
    else await page.waitForSelector('#btn-leaderboard:enabled')
    return await page.evaluate(() => {
      const [doc] = performance.getEntriesByType('navigation')
      const resources = performance.getEntriesByType('resource')
      const stamp = name => Math.round(performance.getEntriesByName(name)[0].startTime)
      return {
        ttfb: Math.round(doc.responseStart), fcp: stamp('first-contentful-paint'),
        load: Math.round(doc.loadEventEnd), js: resources.filter(r => r.name.endsWith('.js')).length,
        ...(performance.getEntriesByName('game-ready').length && { ready: stamp('game-ready') }),
      }
    })
  } finally {
    await page.close()
  }
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  try {
    const samples = new Map(routes.map(route => [route, []]))
    for (let round = 0; round < 5; round++) {
      for (const [route, rows] of samples) rows.push(await measure(browser, route))
    }
    console.table(Array.from(samples, ([route, rows]) => {
      const result = { route }
      for (const key of Object.keys(rows[0])) {
        result[key] = rows.map(row => row[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
      }
      return result
    }))
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
