// Original vector sprites in a 100-unit tile, rasterized once at high resolution.
export const colors = { A: '#35adff', B: '#ff566b', C: '#ffa91a', D: '#ab7aff' }
const tones = {
  A: ['#b7fcff', '#22c2ff', '#135ce0', '#143690'],
  B: ['#ffdad0', '#ff6375', '#d61955', '#951848'],
  C: ['#fff598', '#ffc223', '#f07416', '#ac401d'],
  D: ['#f5ccff', '#c98bff', '#833dea', '#512191'],
}
const tau = Math.PI * 2
export function oval(c, x, y, w, h, color, rot = 0) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, w, h, rot, 0, tau)
  c.fill()
}
export function box(c, x, y, w, h, r, color) {
  c.fillStyle = color
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
export function path(c, d, color, stroke, width) {
  const p = new Path2D(d)
  if (color) { c.fillStyle = color; c.fill(p) }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(p) }
}
export function gradient(c, a, b, ...colors) {
  const g = c.createLinearGradient(0, a, 0, b)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
export function ring(c, x, y, r, color, size, a = 0, b = tau) {
  c.beginPath()
  c.strokeStyle = color
  c.arc(x, y, r, a, b)
  c.lineWidth = size
  c.stroke()
}
function lens(c, x, y, r, color) {
  const light = c.createRadialGradient(x - r * .36, y - r * .5, 0, x, y, r)
  ;['#f9ffff', color, '#18a4eb', '#1765c8', '#81efff'].forEach((v, i) => light.addColorStop(i / 4, v))
  oval(c, x, y, r, r, light)
  ring(c, x, y, r - 1, '#defdff', 3)
  oval(c, x - r * .38, y - r * .54, r * .25, r * .12, '#fff', -.55)
  oval(c, x - r * .66, y - r * .21, r * .075, r * .075, '#fff')
}
function diver(c, s) {
  const [light, mid, dark, edge] = tones[s]
  const skin = gradient(c, -48, 24, light, mid, dark)
  for (const sign of [-1, 1]) {
    c.save()
    c.scale(sign, 1)
    oval(c, 18, 36, 16, 10, edge, .18)
    oval(c, 18, 33, 15, 8, mid, .18)
    oval(c, 32, 18, 9, 16, edge, -.55)
    oval(c, 31, 16, 8, 14, mid, -.55)
    if (s === 'A') {
      path(c, 'M20 -23 Q24 -43 44 -48 Q45 -27 34 -15Z', skin, edge, 3)
      path(c, 'M29 -26 L40 -41 L37 -25', '#a7f5ff')
    } else if (s === 'B') {
      oval(c, 28, -32, 13, 15, edge, .4)
      oval(c, 28, -33, 10, 12, skin, .4)
      oval(c, 29, -33, 6, 7, '#ffcdc0')
    } else if (s === 'D') {
      for (let k = 0; k < 3; k++) {
        oval(c, 37, -26 + k * 10, 6, 14, edge, 1 + k * .35)
        oval(c, 37, -27 + k * 10, 4, 12, '#f19bff', 1 + k * .35)
      }
    }
    c.restore()
  }
  oval(c, 0, 19, 29, 25, edge)
  oval(c, 0, 17, 26, 24, skin)
  oval(c, 0, 21, 20, 17, '#fff8dc')
  box(c, -27, 10, 54, 13, 6, '#153651')
  box(c, -25, 10, 50, 8, 4, s === 'C' ? '#fb6670' : '#ffca3b')
  oval(c, 0, -7, 41, 36, edge)
  oval(c, 0, -9, 38.6, 34, skin)
  if (s === 'C') {
    path(c, 'M-7 -40 Q-23 -58 1 -45 Q19 -58 9 -39', '#ffbf28', edge, 3)
  }
  oval(c, -12, -32, 11, 3, '#ffffff91', -.23)
  box(c, -39, -18, 78, 20, 8, edge)
  box(c, -36, -24, 72, 42, 20, '#102c49')
  box(c, -33, -21, 66, 35, 17, '#fffbef')
  box(c, -29, -18, 58, 29, 14, gradient(c, -18, 11, '#369ca5', '#102145', '#183858'))
  for (const sign of [-1, 1]) {
    oval(c, 12 * sign, -3, 4.4, 8.5, '#ddffff')
    oval(c, 12 * sign, -6, 3.2, 4.6, '#fff')
  }
  path(c, 'M-19 -14 L-25 -5 M-11 -14 L-16 -7', null, '#ffffff4d', 3)
  if (s === 'A' || s === 'C') {
    path(c, 'M33 5 Q44 5 42 -10 L42 -34', null, '#122d43', 10)
    path(c, 'M33 5 Q44 5 42 -10 L42 -34', null, '#79efe1', 5)
    box(c, 35, -39, 14, 9, 3, '#ff764d')
  }
}
function crate(c) {
  box(c, -47, -39, 94, 87, 13, '#803e25')
  box(c, -45, -38, 90, 81, 10, gradient(c, 20, 43, '#f08d32', '#b75021'))
  box(c, -47, -49, 94, 84, 12, '#984023')
  box(c, -44, -46, 88, 78, 10, gradient(c, -46, 30, '#ffed9b', '#f8a839', '#d66a25'))
  box(c, -35, -37, 70, 60, 5, '#a34a23')
  for (let i = 0; i < 3; i++) {
    const px = -33 + 22 * i
    box(c, px, -33, 21, 55, 3, gradient(c, -32, 20, '#cb6625', '#fb9b32', '#ffc464'))
    box(c, px + 4, -28 + 8 * (i % 2), 3, 24, 1.5, '#803e2536')
  }
  for (const d of ['M-34 -36 L34 22', 'M-34 22 L34 -36']) {
    path(c, d, null, '#ba5925', 14)
    path(c, d, null, '#ffbe56', 10)
  }
  path(c, 'M-33 19 L32 -37 M-34 -42 H34', null, '#ffe79b', 3)
  for (const x of [-36, 36]) for (const y of [-37, 23]) {
    oval(c, x, y, 3, 3, '#8f4c34')
    oval(c, x, y - 1, 2, 2, '#6b6762')
  }
}
function rock(c) {
  box(c, -48, -38, 96, 87, 19, '#1b5667')
  box(c, -46, -39, 92, 84, 17, gradient(c, 14, 44, '#177483', '#3c9e97'))
  box(c, -48, -52, 96, 85, 18, '#14686d')
  box(c, -45, -50, 90, 79, 16, gradient(c, -50, 26, '#c0ffe0', '#6ddfc0', '#44b4a6'))
  box(c, -39, -44, 78, 66, 13, gradient(c, -44, 22, '#93efc1', '#61cdb5'))
  for (let i = 0; i < 5; i++) {
    c.save()
    c.translate(0, -9)
    c.rotate(i * tau / 5)
    oval(c, 0, -13, 8, 12, '#369887')
    oval(c, -1, -11, 8, 12, '#49af98')
    c.restore()
  }
  oval(c, 0, -9, 8, 8, '#83dfaa')
  path(c, 'M-37 -25 Q-37 -41 -23 -41 L-9 -41', null, '#d9ffdd', 4)
  path(c, 'M29 29 L27 42 M-19 31 L-17 42', null, '#176576', 4)
}
function palm(c) {
  oval(c, 0, 14, 42, 33, '#06556c61')
  for (let i = 0; i < 8; i++) {
    c.save()
    c.rotate(tau * i / 8)
    c.scale(1, i % 2 ? 1 : .84)
    path(c, 'M0 0 Q-19 -22 3 -49 L1 -33 L8 -39 Q18 -19 0 0', i % 2 ? '#14a26d' : '#138b73', '#067764', 2)
    path(c, 'M0 0 Q-19 -22 3 -49 Q-4 -23 0 0', i % 2 ? '#99e562' : '#69d87a')
    c.restore()
  }
  for (const [x, y] of [[-6, -2], [6, -4], [0, 6]]) oval(c, x, y, 5, 5, '#ef9b3f')
}
function item(c, id) {
  const tone = { shield: '#9254ff', reach: '#ff5b24', capacity: '#149be9' }[id]
  oval(c, 0, 2, 36, 36, '#573f3577')
  oval(c, 0, -3, 35, 35, '#fff')
  oval(c, 0, -3, 31, 31, tone)
  if (id === 'capacity') {
    lens(c, -7, 1, 15, '#9fffff')
    lens(c, 10, -14, 10, '#a6ffff')
  } else if (id === 'reach') {
    path(c, 'M-24 -3H24 M0 -27V21 M-22 -3l6 -6m-6 6l6 6M22 -3l-6 -6m6 6l-6 6M0 -25l-6 6m6 -6l6 6M0 19l-6 -6m6 6l6 -6', null, '#fff', 5)
  } else {
    path(c, 'M0 -23Q10 -16 17 -16Q20 8 0 17Q-20 8 -17 -16Q-10 -16 0 -23Z', '#fff')
    path(c, 'M0 -16V10Q12 3 12 -11Z', '#d6b5ff')
  }
}
const sprites = new Map()
export function sprite(c, name, x, y, size, angle = 0) {
  if (!sprites.has(name)) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 300
    const g = canvas.getContext('2d')
    g.translate(150, 150)
    g.scale(2.5, 2.5)
    g.lineJoin = g.lineCap = 'round'
    if (tones[name]) diver(g, name)
    else if (name === '+') crate(g)
    else if (name === '#') rock(g)
    else if (name === 'palm') palm(g)
    else if (name === 'bomb') lens(g, 0, 0, 44, '#53f7ff')
    else item(g, name)
    sprites.set(name, canvas)
  }
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.drawImage(sprites.get(name), -.6 * size, -.6 * size, 1.2 * size, 1.2 * size)
  c.restore()
}
