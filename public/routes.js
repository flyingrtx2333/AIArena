// Fleet orders and salvo markers are projected from the visible turn only.
// Keep geometry in world space and render the symbols in screen pixels.
export function createRoutes(canvas) {
  const ctx = canvas.getContext('2d')
  let scale = 1
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  function resize(w, h, ratio) {
    scale = ratio
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
  }

  function draw(positions, moves, battles, fleets, colors, clock, zoom, enabled, used) {
    ctx.clearRect(0, 0, canvas.width / scale, canvas.height / scale)
    if (!enabled || zoom >= 2) return
    if (still.matches) clock = 0
    const small = innerWidth < 700
    const fade = Math.min(1, (2 - zoom) * 2)
    ctx.save()
    ctx.lineCap = 'round'
    for (const e of moves) {
      if (!positions[e.src] || !positions[e.at]) continue
      const [x, y, r] = positions[e.src]
      const [u, v, t] = positions[e.at]
      const len = Math.hypot(u - x, v - y)
      const end = len - t - (e.at === 0 ? 11 : 5)
      if (end < r + 13) continue
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(Math.atan2(v - y, u - x))
      ctx.strokeStyle = ctx.fillStyle = colors[e.c]
      ctx.shadowColor = colors[e.c]
      ctx.shadowBlur = 6
      ctx.globalAlpha = fade * 0.82
      ctx.lineWidth = small ? 1.2 : 1.7
      ctx.setLineDash([6, 5])
      ctx.lineDashOffset = -clock * 12
      ctx.beginPath()
      ctx.moveTo(r + 4, 0)
      ctx.lineTo(end - 5, 0)
      ctx.stroke()
      ctx.globalAlpha = fade
      ctx.beginPath()
      ctx.moveTo(end, 0)
      ctx.lineTo(end - 9, -4)
      ctx.lineTo(end - 6, 0)
      ctx.lineTo(end - 9, 4)
      ctx.fill()
      ctx.restore()
      if (small || len < 64 || e.num < 2) continue
      const a = Math.round((x + u) / 2 + ((v - y) / len) * 19)
      const b = Math.round((y + v) / 2 - ((u - x) / len) * 19)
      if (
        used.some(([px, py, w]) => Math.abs(px - a) < w + 19 && Math.abs(py - b) < 26) ||
        positions.some(([px, py, size]) => Math.abs(px - a) < size + 18 && Math.abs(py - b) < size + 10)
      )
        continue
      used.push([a, b, 19])
      ctx.globalAlpha = fade
      ctx.fillStyle = '#060c18ee'
      ctx.strokeStyle = colors[e.c]
      ctx.beginPath()
      ctx.roundRect(a - 17, b - 9, 34, 18, 3)
      ctx.fill()
      ctx.stroke()
      ctx.font = '600 11px Menlo, monospace'
      ctx.textAlign = 'center'
      ctx.fillStyle = colors[e.c]
      ctx.fillText('» ' + e.num, a, b + 4)
    }
    for (const f of fleets) {
      if (battles.some((e) => e.at === f.at) || moves.some((e) => e.at === f.at && f.c === e.c)) continue
      const [x, y, r] = positions[f.at]
      ctx.fillStyle = colors[f.c]
      ctx.globalAlpha = fade
      const size = small ? 3 : 4
      for (let i = 0; i < Math.min(3, Math.ceil(f.units / 3)); i++) {
        const u = x + r + 5 + size * i
        ctx.beginPath()
        ctx.moveTo(u + size, y)
        ctx.lineTo(u, y - size)
        ctx.lineTo(u, y + size)
        ctx.fill()
      }
    }
    for (const e of battles) {
      if (!positions[e.at]) continue
      const [x, y, r] = positions[e.at]
      const radius = r + (small ? 5 : 10) + 1.4 * Math.sin(clock * 3)
      const arc = (Math.PI * 2) / e.participants.length
      ctx.lineWidth = small ? 1.5 : 2.25
      ctx.globalAlpha = fade
      e.participants.forEach((c, i) => {
        const a = i * arc + clock * 0.38
        ctx.strokeStyle = colors[c]
        ctx.beginPath()
        ctx.arc(x, y, radius, a + 0.13, a + arc - 0.13)
        ctx.stroke()
      })
    }
    ctx.restore()
  }
  return { resize, draw }
}
