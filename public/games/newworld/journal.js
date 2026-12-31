import { colors, landmarks } from './inhabitants.js'

// North is up. The only inputs are this person's observations and their own walked path.
export function drawJournal(canvas, caption, camp, land, seat) {
  const a = camp.people[seat],
    trail = a.trail ?? [],
    marks = landmarks(camp, land, seat)
  caption.textContent = a.step.toFixed(1) + ' 米　·　' + marks.length + ' 处见闻'
  const ctx = canvas.getContext('2d')
  const points = [...marks.map((m) => m.p), ...trail, a]
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z)
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...zs),
    bottom = Math.max(...zs)
  const scale = Math.min(11, 210 / (right - left || 1), 108 / (bottom - top || 1))
  const x = (p) => 125 + (p.x - (right + left) / 2) * scale,
    y = (p) => 69 + (p.z - (top + bottom) / 2) * scale
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  ctx.clearRect(0, 0, 250, 139)
  ctx.strokeStyle = '#effffc20'
  ctx.lineWidth = 0.7
  ctx.beginPath()
  for (let t = -25; t <= 25; t += 5) {
    const column = x({ x: t }),
      row = y({ z: t })
    ctx.moveTo(column, 0)
    ctx.lineTo(column, 139)
    ctx.moveTo(0, row)
    ctx.lineTo(250, row)
  }
  ctx.stroke()
  ctx.fillStyle = '#cfdbdc'
  ctx.font = '10px sans-serif'
  ctx.fillText('N', 232, 15)
  ctx.fillText('5 m', 8, 129)
  ctx.fillRect(8, 132, scale * 5, 1)
  function dot(p, r, fill) {
    ctx.beginPath()
    ctx.arc(x(p), y(p), r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
  }
  const ink = { 石块: '#dcdbe4', 树: '#8dce86', 水边: '#6cd9fd', 有果实的灌木: '#ff796b', 空灌木: '#b3a694' }
  for (const { p, type, current } of marks) {
    ctx.globalAlpha = current ? 1 : 0.45
    dot(p, 3, ink[type])
  }
  ctx.globalAlpha = 1
  ctx.strokeStyle = colors[seat]
  ctx.lineWidth = 1.6
  ctx.beginPath()
  for (const p of [...trail, a]) ctx.lineTo(x(p), y(p))
  ctx.stroke()
  dot(a, 5.6, '#132227')
  dot(a, 4, colors[seat])
  dot(a, 1.6, 'white')
}
