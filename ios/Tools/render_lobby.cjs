// Render only the project's original illustrations. Labels, controls and lists are SwiftUI.
const { chromium } = require("playwright")
const fs = require("node:fs")
const path = require("node:path")
const root = path.resolve(__dirname, "../../public")
const output = path.resolve(__dirname, "../Arena/Resources")
const entries = ["mafia","junqi","tank","starorbit","bubble","tycoon","tiandao","tetris","sanguo"]

async function generate(browser) {
  const page = await browser.newPage({
    viewport: { width: 540, height: 268 }, deviceScaleFactor: 2, reducedMotion: "reduce"
  })
  page.on("pageerror", e => { throw e })
  await page.route("**/*", route => {
    const url = new URL(route.request().url())
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html",
      body: '<style>body{margin:0}canvas{width:100vw;height:100vh}</style><canvas></canvas>' })
    const file = path.resolve(root, url.pathname.slice(1))
    if (file.startsWith(root + "/") && fs.existsSync(file)) return route.fulfill({ path:file })
    return route.abort()
  })
  await page.goto("http://localhost/")
  // Use the same colors, paths and gradient as the web history and ranks.
  const marks = await page.evaluate(async () => {
    const { BRAND_SVGS, brandSvg } = await import("/logos.js")
    const result = {}
    for (const key of Object.keys(BRAND_SVGS)) {
      const svg = brandSvg(key).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ')
      const img = new Image()
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)
      await img.decode()
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 60
      canvas.getContext("2d").drawImage(img, 0, 0, 60, 60)
      result[key] = canvas.toDataURL()
    }
    return result
  })
  for (const [key, url] of Object.entries(marks)) await save("mark-"+key+".png", url)
  if (process.argv.includes("--logos-only")) return
  await page.evaluate(async () => {
    const {createShowcase} = await import("/hub-scenes.js")
    window.scenes = createShowcase(document.querySelector("canvas"))
    window.icons = (await import("/shared/game-icons.js")).games
  })
  async function save(file, url) {
    if (process.argv.includes("--sanguo-only") && !file.includes("-sanguo.")) return
    const data = Buffer.from(url.split(",")[1],"base64")
    if (data.length < 100) throw new Error("Empty artwork for " + file)
    fs.writeFileSync(path.join(output,file),data)
    console.log(file, data.length)
  }
  async function vector(id) {
    return page.evaluate(async key => {
      const img = new Image()
      const canvas = document.createElement("canvas")
      canvas.width = key ? 88 : 588
      canvas.height = key ? 88 : 128
      const svg = key ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'+window.icons[key]+'</svg>'
                       : await fetch("/logos/ai-arena.svg").then(r=>r.text())
      img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg)
      await img.decode()
      canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height)
      return canvas.toDataURL()
    },id)
  }
  await save("wordmark.png",await vector(null))
  for (const id of entries) {
    if (process.argv.includes("--sanguo-only") && id !== "sanguo") continue
    await save("icon-"+id+".png",await vector(id))
    await page.evaluate(id=>window.scenes.select(id),id)
    await page.waitForLoadState("networkidle")
    await page.waitForTimeout(950)
    await save("stage-"+id+".webp",await page.evaluate(()=>document.querySelector("canvas").toDataURL("image/webp",0.96)))
  }
}
;(async()=>{
  const browser = await chromium.launch({channel:"chrome",args:["--enable-unsafe-swiftshader"]})
  try { await generate(browser) } finally { await browser.close() }
})().catch(e=>{ console.error(e); process.exitCode = 1 })
