import { defaults, drawActor, loadActor, pose } from '../bubble/characters.js'

// The lobby only needs the idle poses.
export function junqi(c, w, h, _mask, request) {
  Promise.all(Object.values(defaults).map((id) => loadActor(id, false))).then(request)
  const scale = Math.min(w / 2.6, h) / 600
  const pieces = [
    ['B', '军长', '#ff867a', '#c3344c'],
    ['A', '司令', '#559dff', '#2452c4'],
    ['C', '军旗', '#3ddbbb', '#078a80'],
    ['D', '工兵', '#bc8bff', '#793ad2'],
  ]
  return (t, dx, dy) => {
    c.translate(w / 2, h / 2)
    c.scale(scale, scale)
    const sky = c.createRadialGradient(0, 90, 10, 0, 90, 980)
    sky.addColorStop(0, '#284f99')
    sky.addColorStop(0.56, '#192b69')
    sky.addColorStop(1, '#000001')
    c.fillStyle = sky
    c.fillRect(-w / scale, -h / scale, (w * 2) / scale, (h * 2) / scale)
    c.translate(dx * 14, dy * 8)
    for (let i = 0; i < 85; i++) {
      c.fillStyle = 'rgba(180,219,255,' + (0.5 + 0.38 * Math.cos(i * 17 + t * 1.4)) + ')'
      c.beginPath()
      c.arc(850 * Math.sin(i * 127), 315 - ((i * 71 + t * 13) % 650), (i % 4) + 0.6, 0, Math.PI * 2)
      c.fill()
    }
    for (const [i, [s, word, top, bottom]] of pieces.entries()) {
      const x = (i - 1.5) * 356,
        y = (i === 0 || i === 3 ? 129 : 167) + 8 * Math.cos(t * 2 + i)
      c.save()
      c.translate(x, y)
      const tile = c.createLinearGradient(0, -26, 0, 66)
      tile.addColorStop(0, top)
      tile.addColorStop(1, bottom)
      for (const depth of [14, 0]) {
        c.beginPath()
        c.roundRect(-133, depth - 24, 266, 92, 24)
        c.fillStyle = depth ? '#131d53' : tile
        c.fill()
        c.strokeStyle = depth ? bottom : '#ffffff99'
        c.lineWidth = 4
        c.stroke()
      }
      c.font = '900 58px "PingFang SC",sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillStyle = 'white'
      c.fillText(word, 0, 23)
      c.shadowColor = '#10194566'
      c.shadowBlur = 15 * scale
      c.shadowOffsetY = 5 * scale
      drawActor(c, defaults[s], s, 0, -10 - 10 * Math.abs(Math.sin(t * 2 + i)), 389, pose('idle'))
      c.restore()
    }
  }
}
