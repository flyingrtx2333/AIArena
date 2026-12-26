import { t } from '/shared/locale.js'

// The movement frame already includes the settled amounts. Animate that
// result at the destination without speculating about unopened cards.
export function settle(c, event, x, y, unit, progress, width) {
  const gain = event.delta > 0
  const scale = Math.min(1.2, Math.max(0.74, unit / 87))
  const a = Math.sin(Math.PI * progress)
  c.save()
  c.translate(x, y)
  c.globalAlpha = Math.min(1, (1 - progress) * 4)
  c.lineWidth = 3 * scale
  c.strokeStyle = '#fff6b3'
  const r = unit * (0.4 + 0.41 * progress)
  c.beginPath()
  c.ellipse(0, 0, r, r * 0.48, 0, 0, Math.PI * 2)
  c.stroke()
  c.scale(scale, scale)
  const count = event.delta ? 11 : 6
  for (let i = 0; i < count; i++) {
    const direction = (Math.PI * 2 * i) / count
    const spread = (1 - (1 - progress) ** 3) * (69 + 21 * (i % 3))
    const lift = 4 * progress * (1 - progress) * (i % 2 ? 51 : 91)
    c.save()
    c.translate(Math.cos(direction) * spread, Math.sin(direction) * spread * 0.48 - lift)
    c.rotate(direction + progress * 5)
    if (!event.delta || i % 3 === 0) {
      c.fillStyle = '#fff9ba'
      c.beginPath()
      for (let j = 0; j < 8; j++) {
        const radius = (j % 2 ? 3 : 11) * a
        c.lineTo(radius * Math.cos((j * Math.PI) / 4), radius * Math.sin((j * Math.PI) / 4))
      }
      c.closePath()
      c.fill()
    } else {
      c.scale(0.23 + 0.77 * Math.abs(Math.cos(direction + progress * 8)), 1)
      for (const [radius, color] of [
        [8, '#bb6416'],
        [7, '#fff2a3'],
        [6, '#ffb831'],
      ]) {
        c.fillStyle = color
        c.beginPath()
        c.arc(0, 0, radius, 0, Math.PI * 2)
        c.fill()
      }
      c.fillStyle = '#fff4a5'
      c.fillRect(-1, -4, 2, 8)
    }
    c.restore()
  }
  const label = event.cost ? (event.pair ? '连街双租' : event.action) : event.shield ? '免租' : event.fee ? '付租' : ''
  const amount = event.delta ? (gain ? '+' : '−') + Math.abs(event.delta) : ''
  const text = [t(label), amount].filter(Boolean).join('  ')
  if (text) {
    c.font = '900 19px "Avenir Next","PingFang SC",sans-serif'
    const w = c.measureText(text).width + 35
    const left = Math.max((10 - x) / scale, Math.min(-w / 2, (width - x - 10) / scale - w))
    c.translate(left, Math.max((59 - y) / scale, (-unit * 1.13) / scale - 38 - progress * 31))
    c.beginPath()
    c.roundRect(0, 0, w, 38, 18)
    c.fillStyle = gain ? '#0d695c' : '#182d50'
    c.fill()
    c.lineWidth = 2
    c.strokeStyle = '#ffdb75'
    c.stroke()
    c.fillStyle = '#fff2b5'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, w / 2, 20)
  }
  c.restore()
}
