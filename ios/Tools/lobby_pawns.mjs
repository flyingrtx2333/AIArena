// Only loaded by the iOS lobby exporter. Keep the game's timing and draw
// enamel counters from our 4 x 4 expression sheets, including idle blinks.
export { pose } from './characters.js?timing'
export const defaults = { A: 'nanxing', B: 'shian', C: 'xiaoyu', D: 'zhixia' }
export const cast = Object.fromEntries(Object.values(defaults).map(id => [id, {}]))
const colors = { A: '#ff7656', B: '#70baff', C: '#39dfbf', D: '#ffa8cf' }
const sheets = new Map()

export async function loadActor(id) {
  if (!sheets.has(id)) {
    const image = new Image()
    image.src = '/ios/duel-' + id + '.webp'
    sheets.set(id, image)
  }
  await sheets.get(id).decode()
}

export function drawActor(c, id, seat, x, feet, size, { index, flip, lift = 0 }) {
  const sheet = sheets.get(id)
  if (!sheet?.naturalWidth) throw Error('Missing original lobby portrait ' + id)
  const w = sheet.naturalWidth / 4, h = sheet.naturalHeight / 4
  const tile = [0, 0, 0, 15, 12, 13, 3, 0, 0, 14, 8, 15, 0, 0, 11, 12][index]
  const d = size * .78
  c.save()
  c.translate(x, feet - size * lift - d * .51)
  c.scale(flip ? -d : d, d)
  c.beginPath()
  c.arc(0, 0, .48, 0, Math.PI * 2)
  const fill = c.createLinearGradient(0, -.48, 0, .48)
  fill.addColorStop(0, colors[seat])
  fill.addColorStop(1, '#22213a')
  c.fillStyle = fill
  c.fill()
  c.lineWidth = .063
  c.strokeStyle = '#513431'
  c.stroke()
  c.lineWidth = .033
  c.strokeStyle = '#fff5cb'
  c.stroke()
  // Let the hair break the top edge, with the coat tucked inside the rim.
  c.beginPath()
  c.arc(0, 0, .465, 0, Math.PI)
  c.lineTo(-.465, -.82)
  c.lineTo(.465, -.82)
  c.clip()
  c.drawImage(sheet, tile % 4 * w, Math.floor(tile / 4) * h, w, h, -.495, -.66, .93, .93 * h / w)
  c.restore()
}
