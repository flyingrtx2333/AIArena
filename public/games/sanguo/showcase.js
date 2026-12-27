// The lobby uses only local artwork. No match is opened or advanced here.
import { english } from '/shared/locale.js'

export function sanguo(c, w, h, mask, request) {
  const images = ['river', 'generals'].map(name => {
    const img = new Image()
    img.onload = request
    img.src = '/games/sanguo/' + name + '.webp'
    return img
  })
  const [river, faces] = images
  return (time, x, y) => {
    if (!river.naturalWidth) return
    const zoom = Math.max(w / river.width, h / river.height) * (1.04 + Math.sin(time * .4) * .015)
    c.drawImage(river, (w - river.width * zoom) / 2 + x * w * .01, (h - river.height * zoom) / 2, river.width * zoom, river.height * zoom)
    if (!faces.naturalWidth) return
    const size = Math.min(w / 4.15, h * .41)
    const cw = faces.width / 3, ch = faces.height / 2
    for (const [i, name] of [[-1, '诸葛亮'], [1, '孙尚香'], [0, '赵云']]) {
      const index = i === -1 ? 3 : i * 2
      c.save()
      c.translate(w * .5 + size * (i * .91 + x * .07), h * .47 + size * (.14 * Math.abs(i) + y * .04 + .022 * Math.sin(time * 1.8 + i)))
      c.rotate(i * .18)
      c.shadowColor = '#180909ce'
      c.shadowBlur = size * .19
      c.fillStyle = '#fff0b8'
      c.fillRect(-size / 2 - 2, -.75 * size - 2, size + 4, size * 1.5 + 4)
      c.shadowBlur = 0
      c.drawImage(faces, (index % 3) * cw + 3, Math.floor(index / 3) * ch + 3, cw - 6, ch - 6, -size / 2, -.75 * size, size, 1.5 * size)
      const shade = c.createLinearGradient(0, size * .23, 0, size * .75)
      shade.addColorStop(0, '#120c0b00')
      shade.addColorStop(1, '#120c0bfa')
      c.fillStyle = shade
      c.fillRect(-size / 2, size * .23, size, size * .52)
      c.fillStyle = '#fff2c9'
      c.textAlign = 'center'
      c.font = 'bold ' + size * (english ? .096 : .14) + 'px "Songti SC",serif'
      c.fillText(english ? ['Zhuge Liang', 'Zhao Yun', 'Sun Shangxiang'][i + 1] : name, 0, size * .63)
      c.restore()
    }
    for (let i = 0; i < 65; i++) {
      const t = (i * .217 + time * .11) % 1
      c.fillStyle = i % 2 ? '#ffbc59' : '#ff8954'
      c.globalAlpha = Math.sin(t * Math.PI) * .85
      c.fillRect(w * ((i * .317 + t * .18) % 1), (1 - t) * h, size * .013, size * .009)
    }
  }
}
