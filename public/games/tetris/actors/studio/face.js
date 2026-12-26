import * as T from '../../../../three.module.min.js'
import { Part, ink, clamp, sin, PI } from './mesh.js'

const css = (c) => '#' + c.toString(16).padStart(6, '0')
function gradient(ctx, y, h, ...colors) {
  const g = ctx.createLinearGradient(0, y, 0, y + h)
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c))
  return g
}
function oval(c, x, y, w, h, fill, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, w, h, angle, 0, 2 * PI)
  c.fillStyle = fill
  c.fill()
}
function stroke(c, color, width) {
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

// Draw in a shared, head-local coordinate system. The eyebrows, whites, iris,
// lid margins and lashes are separate curves; the eyelid clips all eye paint.
function drawEye(c, s, iris, pose) {
  const { eye, mood, nuance } = pose
  const shut = clamp(Math.max(eye[0], s === -1 ? nuance[0] : 0))
  const happy = clamp(mood[1] + nuance[2]),
    shock = clamp(eye[3]),
    worry = clamp(mood[2])
  const angry = clamp(nuance[3]),
    ink = '#382036'
  const open = (1 - shut) * (0.98 + 0.22 * shock - 0.15 * angry)
  const center = shut * (0.045 - 0.137 * happy)
  const top = center - 0.147 * open,
    bottom = center + 0.123 * open
  c.save()
  c.scale(s, 1)
  c.translate(0.463, 0.183)
  c.scale(1.085, 1.064)
  c.rotate(-0.055 - 0.12 * angry + 0.18 * worry)
  const brow = -0.285 - 0.06 * mood[0] - 0.04 * shock - 0.016 * s * mood[3]
  c.beginPath()
  c.moveTo(-0.232, brow + 0.044 * angry - 0.067 * worry)
  c.quadraticCurveTo(-0.01, brow - 0.122, 0.211, brow - 0.035)
  c.quadraticCurveTo(-0.02, brow - 0.079, -0.226, brow + 0.066 * angry - 0.067 * worry + 0.02)
  c.fillStyle = '#683e50'
  c.fill()
  const lid = () => {
    c.moveTo(-0.234, center + 0.031)
    c.bezierCurveTo(-0.148, top * 1.36 - 0.011, 0.084, top * 1.33 - 0.026, 0.24, center - 0.066 * open)
  }
  c.beginPath()
  lid()
  c.bezierCurveTo(0.207, bottom * 1.34, 0.021, bottom * 1.39, -0.234, center + 0.031)
  c.closePath()
  if (open > 0.09) {
    c.save()
    c.clip()
    c.fillStyle = gradient(c, top, 0.13, '#b6a3ba', '#f8f5ff', '#fffdfc')
    c.fillRect(-0.3, -0.3, 0.6, 0.6)
    const x = 0.061 * eye[1] * s - 0.029,
      y = 0.043 * eye[2] - 0.015,
      r = 0.142 - 0.023 * shock
    oval(c, x, y, r + 0.011, r * 1.26 + 0.008, ink)
    oval(c, x, y, r, r * 1.26, gradient(c, y - r, r * 2.12, '#211939', '#29264f', css(iris), css(iris), '#c7ffff'))
    oval(c, x, y - 0.013, r * 0.39, r * 0.73, '#1c1939')
    oval(c, x, y - 0.018, r * 0.23, r * 0.43, '#151433')
    oval(c, x + 0.005, y + 0.091, 0.071, 0.026, '#fff9da78')
    for (let i = 0; i < 10; i++) {
      const a = 0.19 + i * 0.31
      oval(c, x + Math.cos(a) * r * 0.79, y + sin(a) * r * 1.04, 0.003, 0.014, '#e5faff8c', a - PI / 2)
    }
    oval(c, x - 0.061 * s, y - 0.079, 0.044, 0.037, 'white', 0.5 * s)
    oval(c, x + 0.087 * s, y + 0.026, 0.016, 0.018, 'white')
    oval(c, x - 0.066 * s, y + 0.073, 0.009, 0.01, '#fffcca')
    c.restore()
    c.beginPath()
    c.moveTo(0.236, center - 0.066 * open)
    c.quadraticCurveTo(0.202, 0.126 * open, 0.1, bottom - 0.006)
    stroke(c, '#744052', 0.011)
    oval(c, -0.11, bottom + 0.028, 0.027, 0.008, '#fff9f2')
  }
  c.beginPath()
  lid()
  c.lineTo(0.3, center - 0.07 * open - 0.046)
  c.quadraticCurveTo(0.279, center - 0.024, 0.196, center + 0.055 * open)
  c.bezierCurveTo(0.234, top * 1.14, 0.001, top * 1.47, -0.154, top * 0.6 + 0.009)
  c.lineTo(-0.234, center + 0.031)
  c.fillStyle = ink
  c.fill()
  c.beginPath()
  lid()
  stroke(c, ink, 0.016)
  for (let i = 0; i < 2; i++) {
    const x = 0.188 + 0.04 * i,
      y = top * 0.6 + 0.025 * i
    c.beginPath()
    c.moveTo(x, y + 0.02)
    c.quadraticCurveTo(x + 0.055, y + 0.012, x + 0.073, y - 0.05)
    c.lineTo(x + 0.022, y - 0.005)
    c.fill()
  }
  c.beginPath()
  c.moveTo(-0.174, top - 0.017)
  c.quadraticCurveTo(-0.106, top - 0.077, 0.037, top - 0.059)
  stroke(c, '#a34b556b', 0.008)
  c.restore()
}

function paint(c, design, pose) {
  c.fillStyle = css(design.skin)
  c.fillRect(0, 0, 768, 512)
  c.save()
  c.translate(384, 187)
  c.scale(300, 280)
  c.lineCap = 'round'
  for (const side of [-1, 1]) {
    const x = side * 0.54
    const blush = c.createRadialGradient(x, 0.39, 0, x, 0.39, 0.3)
    blush.addColorStop(0, '#f26a775c')
    blush.addColorStop(1, '#fa7d8200')
    oval(c, x, 0.39, 0.34, 0.19, blush)
    for (let i = -2; i <= 2; i++) oval(c, x + i * 0.044, 0.377, 0.005, 0.021, '#e0767a6e', 0.6)
    drawEye(c, side, (side === 1 && design.rightEye) || design.iris, pose)
  }
  oval(c, -0.012, 0.469, 0.012, 0.021, '#b46564ab', 0.32)
  oval(c, 0.015, 0.444, 0.013, 0.009, '#fffbeb')
  const [jaw, round, wide, smile] = pose.lip
  const h = 0.219 * clamp(jaw),
    w = 0.151 + 0.061 * wide + 0.036 * smile - 0.062 * round
  const edge = 0.685 - 0.048 * smile - h * 0.17
  c.beginPath()
  c.moveTo(-w, edge)
  c.quadraticCurveTo(0, edge + 0.106 * smile * (1 - clamp(h * 10)) - h * 0.53, w, edge)
  if (h > 0.012) {
    c.bezierCurveTo(w * 0.76, edge + h * 1.31, -w * 0.76, edge + h * 1.31, -w, edge)
    stroke(c, '#883946', 0.014)
    c.save()
    c.clip()
    c.fillStyle = '#762c43'
    c.fillRect(-0.3, 0.44, 0.6, 0.58)
    oval(c, 0, edge + h, 0.137, 0.56 * h, '#ff8992')
    if (h > 0.084 && round < 0.5) oval(c, 0, edge - h * 0.3, w, 0.041, '#fffbef')
    c.restore()
  } else stroke(c, '#883946', 0.012)
  oval(c, 0, edge + h + 0.04 + 0.042 * smile, 0.041, 0.008, '#fff4e688')
  c.restore()
}

export function face(parent, d, mat) {
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 512
  const ctx = canvas.getContext('2d', { alpha: false })
  const map = new T.CanvasTexture(canvas)
  map.generateMipmaps = false
  map.minFilter = T.LinearFilter
  const geo = new Part()
  // Horizontal skull sections, chin to crown. Anterior extent is independent
  // of the occipital radius so a profile retains a nose, lips and chin.
  const rows = [
    [-1.058, 0.012, 0.012, 0.647],
    [-1.025, 0.143, 0.131, 0.553],
    [-0.98, 0.242, 0.237, 0.458],
    [-0.91, 0.378, 0.356, 0.374],
    [-0.82, 0.497, 0.473, 0.289],
    [-0.7, 0.63, 0.612, 0.192],
    [-0.57, 0.736, 0.715, 0.093],
    [-0.45, 0.8, 0.791, 0.032],
    [-0.29, 0.85, 0.854, -0.024],
    [-0.13, 0.88, 0.889, -0.049],
    [0.03, 0.897, 0.907, -0.047],
    [0.25, 0.916, 0.924, -0.04],
    [0.46, 0.893, 0.88, -0.056],
    [0.68, 0.79, 0.79, -0.08],
    [0.86, 0.624, 0.69, -0.08],
    [1.02, 0.42, 0.47, -0.09],
    [1.12, 0.014, 0.02, -0.1],
  ]
  const slices = rows.flatMap((r, i) =>
    i ? Array.from({ length: 4 }, (_, k) => r.map((q, j) => q + ((rows[i - 1][j] - q) * (3 - k)) / 4)) : [r],
  )
  geo.loft(d.skin, slices, 88, (p, a) => {
    const bump = (y, w, h) => Math.exp(-((p.x / w) ** 2) - ((p.y - y) / h) ** 2)
    if (Math.abs(a) < 1.5) {
      p.z += 0.061 * bump(-0.452, 0.071, 0.072) + 0.041 * bump(-0.348, 0.089, 0.19) + 0.018 * bump(-0.68, 0.15, 0.083)
      p.z += 0.014 * Math.exp(-(((Math.abs(p.x) - 0.36) / 0.24) ** 2) - ((p.y + 0.18) / 0.19) ** 2)
    }
    return [p, d.skin, clamp(0.5 + (a * 300) / 768), clamp(1 - (187 - p.y * 280) / 512)]
  })
  geo.finish(parent, ink(map), 'face')
  const ears = new Part()
  for (const s of [-1, 1]) {
    ears.ball(d.skin, 0.862 * s, -0.281, -0.02, 0.147, 0.215, 0.096, -0.36 * s)
    ears.ball(0xe99890, 0.91 * s, -0.27, 0.043, 0.086, 0.13, 0.039, -0.36 * s)
  }
  ears.finish(parent, mat, 'ears')
  return (pose) => {
    paint(ctx, d, pose)
    map.needsUpdate = true
  }
}
