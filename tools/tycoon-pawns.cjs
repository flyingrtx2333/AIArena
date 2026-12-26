// Build the small first-paint atlas with the same renderer as the model gallery.
// Run against a locally started arena, e.g. node tools/tycoon-pawns.cjs 8770
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
async function main() {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + Number(process.argv[2] || 8770) + '/mark.svg')
    const image = await page.evaluate(async () => {
      const { cast, loadActor, drawActor, pose } = await import('/games/bubble/characters.js')
      const ids = Object.keys(cast)
      const canvas = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas')
      const size = 160
      canvas.width = size * 6
      canvas.height = size * Math.ceil(ids.length / 6)
      const c = canvas.getContext('2d')
      c.imageSmoothingQuality = 'high'
      await Promise.all(ids.map((id) => loadActor(id, false)))
      ids.forEach((id, i) =>
        drawActor(c, id, 'A', size * ((i % 6) + 0.5), size * (Math.floor(i / 6) + 1), size, pose('idle')),
      )
      return canvas.toDataURL('image/webp', 0.86).split(',')[1]
    })
    fs.writeFileSync(path.resolve(__dirname, '../public/games/tycoon/pawns.webp'), Buffer.from(image, 'base64'))
  } finally {
    await browser.close()
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
