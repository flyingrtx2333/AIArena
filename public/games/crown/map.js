// Tactical projection in simulated metres. No future paths or model orders.
export function drawMap(canvas, d, frame, colors, hidden, mini = false) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const ratio = Math.min(2, devicePixelRatio || 1)
  const ctx = canvas.getContext('2d')
  if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
    canvas.width = w * ratio
    canvas.height = h * ratio
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  const compact = w < 540
  const k = Math.min(w / 60, h / (mini ? 36 : compact ? 48 : 45)),
    mx = w * 0.5 - 46 * k,
    my = h * 0.5 - 10 * k
  function pt([x, y]) {
    return [mx + x * k, my + y * k]
  }
  function path(points, color, width) {
    ctx.beginPath()
    for (const p of points) ctx.lineTo(...pt(p))
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  const size = mini ? Math.min(11, w / 20) : Math.max(11, Math.min(18, w / 68))
  ctx.fillStyle = '#151f1e'
  ctx.fillRect(0, 0, w, h)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#d1cc9f14'
  ctx.lineWidth = 1
  for (let x = mx % (k * 5); x < w; x += k * 5) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = my % (k * 5); y < h; y += k * 5) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  let seed = 1531
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < (mini ? 0 : 820); i++) {
    const x = random() * w,
      y = random() * h
    if (x > mx + 27 * k && x < mx + 70 * k && y > my - 4 * k && y < my + 25 * k) continue
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 0.42 * k, y + 0.97 * k)
    ctx.lineTo(x - 0.42 * k, y + 0.97 * k)
    ctx.closePath()
    ctx.fillStyle = '#52736435'
    ctx.fill()
  }
  for (const [x, y, r, b] of d.walls) {
    ctx.fillStyle = '#2d3631'
    ctx.strokeStyle = '#8b8c7359'
    ctx.fillRect(...pt([x, y]), (r - x) * k, (b - y) * k)
    ctx.strokeRect(...pt([x, y]), (r - x) * k, (b - y) * k)
  }
  for (const lane of Object.values(d.routes)) {
    const road = [d.nodes['东门'], ...lane, d.nodes['王城']]
    path(road, '#554c3b', k * 1.8)
    ctx.setLineDash([4, 6])
    path(road, '#e7cb9277', 1)
    ctx.setLineDash([])
  }
  ctx.textAlign = 'center'
  ctx.font = '600 ' + size + 'px serif'
  for (const [name, p] of Object.entries(d.nodes)) {
    if (mini || (compact && !['王城', '东门'].includes(name))) continue
    const [x, y] = pt(p)
    ctx.fillStyle = '#958160'
    ctx.beginPath()
    ctx.arc(x, y, 0.67 * k, 0, 7)
    ctx.fill()
    ctx.fillStyle = '#e4cda0'
    if (compact) ctx.fillText(name, x + (name === '王城' ? 22 : 25), y + 3)
    else
      ctx.fillText(
        name,
        x + (name === '王城' ? 3.8 * k : 0),
        y + (['林径', '古井'].includes(name) ? -2.2 * k : 2.45 * k),
      )
  }
  if (frame.dark) {
    ctx.fillStyle = '#090710bc'
    ctx.beginPath()
    ctx.arc(...pt(frame.dark), 9 * k, 0, 7)
    ctx.fill()
  }
  const taken = []
  for (const [i, a] of frame.units.entries()) {
    const [x, y] = pt(a),
      id = hidden ? a[5] : i
    const clr = colors[id],
      rad = i === 8 ? size * 0.68 : size * 0.51
    if (!a[3]) {
      ctx.fillStyle = '#c7b698'
      ctx.fillText('×', x, y)
      continue
    }
    if (i < 6)
      path(
        d.frames.slice(Math.max(0, frame.t - 12), frame.t + 1).map((f) => f.units[i]),
        clr + '85',
        2,
      )
    ctx.fillStyle = clr
    ctx.strokeStyle = '#0f1617'
    ctx.beginPath()
    ctx.arc(x, y, rad, 0, 7)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#181914'
    ctx.font = 'bold ' + size * 0.78 + 'px sans-serif'
    ctx.fillText(i < 6 ? String(id + 1) : '!', x, y + size * 0.28)
    if (mini || compact) {
      if (i === frame.holder) {
        ctx.fillStyle = '#ffd473'
        ctx.font = 'bold ' + size * 1.7 + 'px serif'
        ctx.fillText('♛', x, y - rad)
      }
      continue
    }
    let lx = x,
      ly = y - rad - 6
    for (
      let j = 0;
      j < 10 && taken.some(([px, py]) => Math.abs(px - lx) < size * 3 && Math.abs(py - ly) < size * 1.4);
      j++
    ) {
      ly += size * 1.55
      if (ly > h - 14) {
        lx += size * 3
        ly = y - rad - 6
      }
    }
    taken.push([lx, ly])
    ctx.font = '600 ' + size + 'px serif'
    ctx.lineWidth = 3
    const label = (frame.holder === i ? '♛ ' : '') + d.names[id]
    ctx.strokeText(label, lx, ly)
    ctx.fillStyle = clr
    ctx.fillText(label, lx, ly)
  }
  if (frame.drop) {
    ctx.fillStyle = '#ffd473'
    ctx.fillText('♛', ...pt(frame.drop))
  }
}
