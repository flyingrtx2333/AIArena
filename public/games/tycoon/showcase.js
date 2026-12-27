import { defaults, pose } from '../bubble/characters.js'
import { previews, pawn } from './pawns.js'

// The lobby has a wide, shallow canvas. Feather the edge of the bay into the stage.
export function tycoon(c, w, h, mask, request) {
  const bay = new Image(),
    tiles = new Image()
  bay.onload = tiles.onload = request
  bay.src = '/games/tycoon/bay.webp'
  tiles.src = '/games/tycoon/compact/tiles.webp'
  previews().then(request)
  const size = Math.min(w / 1.95, h)
  const scale = size * 1.92
  const gradient = c.createLinearGradient((w - scale) / 2, 0, (w + scale) / 2, 0)
  for (const pos of [0, 0.14, 0.86, 1]) gradient.addColorStop(pos, pos === 0 || pos === 1 ? '#000001' : '#00000100')
  const ocean = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, scale * 0.86)
  ocean.addColorStop(0, '#45bfce')
  ocean.addColorStop(0.54, '#047792')
  ocean.addColorStop(1, '#000001')
  function toy(icon, x, y, d) {
    if (!tiles.naturalWidth) return
    const a = tiles.naturalWidth / 4,
      b = tiles.naturalHeight / 4
    c.drawImage(tiles, (icon % 4) * a, Math.floor(icon / 4) * b, a, b, x - d / 2, y - d / 2, d, d)
  }
  return (t, dx, dy) => {
    c.fillStyle = ocean
    c.fillRect(0, 0, w, h)
    if (bay.naturalWidth) {
      c.drawImage(bay, (w - scale) / 2, (h - size) / 2, scale, scale / 1.5)
      c.fillStyle = gradient
      c.fillRect(0, 0, w, h)
    }
    c.translate(w / 2 + dx * size * 0.025, h / 2 + dy * size * 0.02)
    const offset = Math.min(w * 0.39, size * 1.14)
    toy(14, -offset, -size * (0.18 + Math.sin(t * 1.5) * 0.05), size * 0.39)
    toy(10, offset, size * (0.1 + Math.sin(t * 2) * 0.04), size * 0.43)
    const seats = ['A', 'C', 'B', 'D']
    for (const [i, s] of seats.entries()) {
      const x = (i - 1.5) * size * 0.33,
        y = size * 0.417
      c.beginPath()
      c.ellipse(x, y, size * 0.16, size * 0.045, 0, 0, Math.PI * 2)
      c.fillStyle = '#fff4c9'
      c.strokeStyle = '#eca535'
      c.lineWidth = size * 0.015
      c.fill()
      c.stroke()
      const motion = pose(Math.floor(t * 1.1) % 4 === i ? 'cheer' : 'idle', t + i)
      pawn(c, defaults[s], s, x, y + Math.sin(t * 3 + i) * size * 0.01, size * 0.43, motion)
    }
  }
}
