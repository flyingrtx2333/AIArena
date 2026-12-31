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

  const telemetry = new WeakMap()
  function stroke(a, b, color, width, alpha) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.moveTo(a[0], a[1])
    ctx.lineTo(b[0], b[1])
    ctx.stroke()
  }
  function ring(x, y, r, c, w, alpha, from = 0, to = Math.PI * 2) {
    ctx.globalAlpha = alpha
    ctx.strokeStyle = c
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.arc(x, y, r, from, to)
    ctx.stroke()
  }
  function patrol(x, y, angle, size, tint, alpha) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(size, size)
    ctx.globalAlpha = alpha
    ctx.fillStyle = tint
    ctx.strokeStyle = '#020919'
    ctx.lineWidth = 0.37
    ctx.beginPath()
    ctx.moveTo(1.3, 0)
    ctx.lineTo(-1, 0.78)
    ctx.lineTo(-0.62, 0)
    ctx.lineTo(-1, -0.78)
    ctx.closePath()
    ctx.stroke()
    ctx.fill()
    stroke([-0.6, 0], [-2.2, 0], tint, 0.34, alpha * 0.55)
    ctx.restore()
  }
  function chart(shot, positions, colors, clock, zoom, time, small) {
    if (!shot) return
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    ctx.save()
    for (const [i, j, c, d] of shot.fronts) {
      const a = positions[i],
        b = positions[j]
      const [x, y] = lerp(a, b, 0.5)
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      const h = small ? 6 : Math.min(21, 12 * zoom)
      for (const sign of [-1, 1]) {
        const tint = colors[sign < 0 ? c : d]
        stroke([sign * 2, -h], [sign * 2, h], tint, 5, 0.13)
        stroke([sign * 2, -h], [sign * 2, h], tint, 1.4, 0.69 + 0.24 * Math.sin(clock * 2.8 + i))
      }
      ctx.restore()
    }
    for (const [i, j] of shot.supply) {
      const a = positions[i],
        b = positions[j]
      const tint = colors[shot.leader]
      stroke(a, b, tint, 8, 0.19)
      stroke(a, b, '#ffe4a7', 1.7, 0.84)
      for (const p of [0, 0.5]) {
        const t = (clock * 0.42 + p) % 1
        stroke(lerp(a, b, t), lerp(a, b, Math.min(1, t + 0.054)), '#fff5df', 3.5, 0.92)
      }
    }
    for (const i of shot.critical) {
      const [x, y, r] = positions[i]
      const pulse = (clock * 0.68) % 1
      ring(x, y, r + 11 + pulse * 24, '#ffd691', 1.6, (1 - pulse) * 0.75)
      ring(x, y, r + 10, '#f8c575', 1.8, 0.9)
    }
    for (const i of shot.isolated) {
      const [x, y, r] = positions[i]
      ctx.setLineDash([2, 4])
      ring(x, y, r + 6, '#ffb382', 1.35, 0.65)
      ctx.setLineDash([])
    }
    if (shot.main && !shot.critical.length) {
      const [x, y, r] = positions[shot.main.at]
      const phase = (clock * 0.44) % 1
      const radius = r + (small ? 14 : 24)
      const color = shot.main.claim?.old ? '#ffcc83' : '#d8f7ff'
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + clock * 0.19
        ring(x, y, radius, color, 2, 0.88, a - 0.26, a + 0.26)
      }
      if (time < 5.4) ring(x, y, radius + phase * 27, color, 1, (1 - phase) * 0.48)
    }
    ctx.restore()
  }

  function engagement(e, time, point, colors, zoom) {
    const action = e.action
    if (!action || time < 2.35 || time >= 5.45 || still.matches) return
    let tracks = telemetry.get(e)
    if (!tracks) {
      tracks = new Map(action.tracks.map((t) => [t.id, t]))
      telemetry.set(e, tracks)
    }
    const tick = Math.min(1, (time - 2.35) / 2.8) * action.steps
    const sample = (t, index) => {
      const lo = Math.max(0, Math.min(Math.floor(index), t.path.length - 1))
      const p = t.path[lo],
        q = t.path[lo + 1] || p
      return point(
        e.at,
        p.map((v, k) => v + (q[k] - v) * (index - lo)),
      )
    }
    ctx.save()
    for (const t of tracks.values()) {
      const [x, y] = sample(t, tick)
      if (t.death != null && tick >= t.death) {
        const u = (tick - t.death) / 7
        if (u < 1) {
          ring(x, y, 3 + u * 18, '#ff955b', 3 * (1 - u), 1 - u)
          ring(x, y, 2 + u * 4, '#fff0c1', 6 * (1 - u), 1 - u)
        }
        continue
      }
      const a = sample(t, Math.max(0, tick - 1)),
        b = sample(t, tick + 1)
      patrol(x, y, Math.atan2(b[1] - a[1], b[0] - a[0]), Math.min(5, 2.9 * zoom), colors[t.of], 0.95)
    }
    ctx.globalCompositeOperation = 'lighter'
    for (const [launch, hit, src, dst, damage] of action.shots) {
      if (tick < launch || tick > hit + 2.8) continue
      const ship = tracks.get(src),
        target = tracks.get(dst)
      if (!ship || !target) continue
      const a = sample(ship, launch),
        b = sample(target, hit)
      const p = Math.min(1, (tick - launch) / Math.max(1, hit - launch))
      const tip = a.map((v, k) => v + (b[k] - v) * p)
      const tail = a.map((v, k) => v + (b[k] - v) * Math.max(0, p - 0.58))
      if (tick <= hit) {
        stroke(tail, tip, colors[ship.of], 4, 0.56)
        stroke(tail, tip, '#fbf7fa', 1.4, 0.96)
      } else if (damage) ring(...b, 1.2 + (tick - hit) * 1.7, '#ffaa53', 3, 1 - (tick - hit) / 2.8)
    }
    ctx.restore()
  }

  function draw(
    positions,
    moves,
    battles,
    fleets,
    colors,
    clock,
    zoom,
    enabled,
    used,
    blocked,
    preview,
    leaders,
    broadcast,
    time,
    point,
  ) {
    ctx.clearRect(0, 0, canvas.width / scale, canvas.height / scale)
    if (!enabled) return
    if (still.matches) clock = 0
    const small = innerWidth < 700
    const fade = 1
    ctx.save()
    ctx.lineCap = 'round'
    chart(broadcast, positions, colors, clock, zoom, time, small)
    // Keep every order's arrow. Limit counts at overview scale to the largest fleets.
    let labelsLeft = Math.floor((innerWidth / (battles.length ? 480 : 310)) * zoom)
    for (const [index, e] of moves.entries()) {
      if (!positions[e.src] || !positions[e.at]) continue
      const [x, y, r] = positions[e.src]
      const [u, v, t] = positions[e.encounter] || positions[e.at]
      const len = Math.hypot(u - x, v - y)
      const end = len - t - (e.at === 0 ? 11 : 5)
      if (end < r + 13) continue
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(Math.atan2(v - y, u - x))
      ctx.strokeStyle = ctx.fillStyle = colors[e.c]
      ctx.shadowColor = colors[e.c]
      ctx.shadowBlur = 6
      ctx.globalAlpha = fade * (leaders[index] ? 0.48 : 0.26)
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
      if ((e.encounter && time >= 1.5) || small || len < 64 || e.num < 2 || !labelsLeft ||
          (zoom < 1.65 && battles.some((battle) => battle.at === e.at))) continue
      const [a, b] = leaders[index]
        ? [Math.round(leaders[index][0]), Math.round(leaders[index][1]) - 19]
        : [Math.round((x + u) / 2 + ((v - y) / len) * 19), Math.round((y + v) / 2 - ((u - x) / len) * 19)]
      if (
        blocked(a, b, 20, 11) ||
        used.some(([px, py, w]) => Math.abs(px - a) < w + 19 && Math.abs(py - b) < 26) ||
        positions.some(([px, py, size]) => Math.abs(px - a) < size + 18 && Math.abs(py - b) < size + 10)
      )
        continue
      labelsLeft--
      used.push([a, b, 19])
      ctx.globalAlpha = fade
      ctx.fillStyle = '#090f1cec'
      ctx.beginPath()
      ctx.roundRect(a - 18, b - 10, 36, 20, 7)
      ctx.fill()
      ctx.fillStyle = colors[e.c]
      ctx.beginPath()
      ctx.moveTo(a - 8, b - 5)
      ctx.lineTo(a - 3, b + 5)
      ctx.lineTo(a - 8, b + 3)
      ctx.lineTo(a - 13, b + 5)
      ctx.fill()
      ctx.font = '600 12px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillStyle = '#fff'
      ctx.fillText(e.num, a + 6, b + 4)
    }
    for (const f of fleets) {
      const inBattle = battles.some((e) => e.at === f.at)
      if (inBattle && time >= 2.35 && time < 5.45) continue
      const arrivals = moves.reduce((n, m) => n + (m.at === f.at && m.c === f.c ? m.num : 0), 0)
      const units = f.units - (time < 3.05 ? arrivals : 0)
      if (units <= 0) continue
      const [x, y, r] = positions[f.at]
      const size = small ? 2.55 : Math.min(5, 3.35 * Math.sqrt(zoom))
      const symbols = Math.min(zoom < 1.65 ? (small ? 3 : 5) : 11, units)
      const radius = r + size * 2 + Math.min(zoom < 1.65 ? 4 : 8, units * 0.55)
      for (let i = 0; i < symbols; i++) {
        const angle =
          clock * (0.42 + 0.02 * (f.at % 9)) +
          f.at * 2.19 +
          f.c.charCodeAt(0) * 1.52 +
          i * Math.min(0.73, 5.9 / symbols)
        const a = radius + (i % 2) * size
        patrol(
          x + Math.cos(angle) * a,
          y + Math.sin(angle) * a * 0.8,
          angle + Math.PI / 2,
          size,
          colors[f.c],
          0.95,
        )
      }
    }
    for (const e of battles) {
      if (!positions[e.at]) continue
      engagement(e, e.lane ? 2.35 + (time - 1.5) * 1.44 : time, point, colors, zoom)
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
    if (preview && positions[preview.src] && positions[preview.at]) {
      const [x, y, r] = positions[preview.src],
        [u, v, t] = positions[preview.at]
      const angle = Math.atan2(v - y, u - x)
      const distance = Math.hypot(v - y, u - x)
      const length = distance - t - 9
      ctx.globalAlpha = 1
      ctx.strokeStyle = ctx.fillStyle = '#ffd38c'
      ctx.shadowColor = '#ff913d'
      ctx.shadowBlur = 8
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.arc(u, v, t + 7, 0, Math.PI * 2)
      ctx.stroke()
      if (length > r + 16) {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(angle)
        ctx.beginPath()
        ctx.setLineDash([8, 4])
        ctx.lineDashOffset = -clock * 20
        ctx.moveTo(r + 4, 0)
        ctx.lineTo(length - 8, 0)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(length, 0)
        ctx.lineTo(length - 10, -5)
        ctx.lineTo(length - 10, 5)
        ctx.fill()
        ctx.restore()
      }
      const a = (x + u) / 2,
        b = (y + v) / 2 - 17
      if (!small && !blocked(a, b, 44, 12)) {
        used.push([a, b, 44])
        ctx.fillStyle = '#211708f2'
        ctx.shadowBlur = 0
        ctx.beginPath()
        ctx.roundRect(a - 43, b - 11, 86, 22, 6)
        ctx.fill()
        ctx.textAlign = 'center'
        ctx.fillStyle = '#ffda99'
        ctx.font = '600 12px system-ui, sans-serif'
        ctx.fillText('推演 · ' + preview.count + ' 艘', a, b + 4)
      }
    }
    ctx.restore()
  }
  return { resize, draw }
}
