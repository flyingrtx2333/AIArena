import * as T from '/three.module.min.js'
import { rand, pi, texture } from './shapes.js'

function noise(ctx, w, h, range) {
  const data = ctx.getImageData(0, 0, w, h)
  for (let i = 0; i < data.data.length; i += 4) {
    const d = (rand() - 0.5) * range
    for (let k = 0; k < 3; k++) data.data[i + k] += d
  }
  ctx.putImageData(data, 0, 0)
}
function surface(w, h, draw) {
  return new T.MeshStandardMaterial({ map: texture(w, h, draw), roughness: 0.87 })
}

export const oak = surface(2048, 1408, (ctx, w, h) => {
  ctx.fillStyle = '#996842'
  ctx.fillRect(0, 0, w, h)
  for (let y = 0; y < h; y += 44) {
    for (let x = -Math.floor(rand() * 330); x < w; x += 330) {
      ctx.fillStyle = ['#dca371', '#e4af7c', '#dfa477', '#e8b886', '#e8b383', '#e1aa73'][Math.floor(rand() * 6)]
      ctx.fillRect(x + 1, y + 1, 329, 43)
      ctx.fillStyle = '#fff3'
      ctx.fillRect(x, y + 1, 330, 1.8)
      for (let i = 0; i < 28; i++) {
        const v = y + 3 + rand() * 37
        ctx.beginPath()
        ctx.moveTo(x, v)
        ctx.bezierCurveTo(x + 80, v + rand() * 7 - 3, x + 170, v + rand() * 6 - 3, x + 330, v)
        ctx.strokeStyle = rand() < 0.5 ? '#7d372312' : '#fffad91c'
        ctx.lineWidth = rand() * 2
        ctx.stroke()
      }
    }
  }
  for (const [x, y, a, b] of [
    [0, 0, 0, 130],
    [0, 0, 120, 0],
    [w, 0, w - 122, 0],
    [0, h, 0, h - 70],
  ]) {
    const grad = ctx.createLinearGradient(x, y, a, b)
    grad.addColorStop(0, '#61372794')
    grad.addColorStop(1, '#65341f00')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
  }
  noise(ctx, w, h, 11)
})

export const rug = surface(768, 512, (ctx, w, h) => {
  ctx.fillStyle = '#f9e7c8'
  ctx.fillRect(0, 0, w, h)
  const colors = ['#d67448', '#398c89', '#edb458', '#264e60', '#f7e2be']
  for (const [m, k, s] of [
    [8, 3, 10],
    [19, 0, 6],
    [31, 1, 10],
    [46, 0, 3],
    [59, 1, 2],
  ]) {
    ctx.strokeStyle = colors[k]
    ctx.lineWidth = s
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m)
  }
  for (let i = -3; i <= 3; i++)
    for (let j = -2; j <= 2; j++) {
      const x = w / 2 + i * 92,
        y = h / 2 + j * 75
      const r = Math.abs(i) + Math.abs(j)
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = colors[[(r + 1) % 4, 4, r % 4][k]]
        const a = 43 - k * 15,
          b = 34 - k * 12
        ctx.beginPath()
        ctx.moveTo(x, y - b)
        for (const [dx, dy] of [
          [a, 0],
          [0, b],
          [-a, 0],
        ])
          ctx.lineTo(x + dx, y + dy)
        ctx.fill()
      }
    }
  for (let i = 0; i < h; i += 3) {
    ctx.fillStyle = '#6a36251e'
    ctx.fillRect(0, i, w, 1)
  }
  noise(ctx, w, h, 48)
})

export const tiles = surface(1024, 256, (ctx, w, h) => {
  ctx.fillStyle = '#faf0da'
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 12; i++)
    for (let j = 0; j < 3; j++) {
      const tone = rand() * 8
      ctx.fillStyle = 'hsl(170 26% ' + (56 + tone) + '%)'
      ctx.fillRect((i * w) / 12 + 2, (j * h) / 3 + 2, w / 12 - 4, h / 3 - 4)
      ctx.fillStyle = '#ffffff48'
      ctx.fillRect((i * w) / 12 + 2, (j * h) / 3 + 2, w / 12 - 4, 4)
    }
})

export function picture(variant = 0) {
  return surface(384, 480, (ctx, w, h) => {
    const schemes = [
      ['#f9d69d', '#fff5c6', '#d47f51', '#b15040', '#483766'],
      ['#c4e6e4', '#ffae44', '#599eb0', '#256d7e', '#153c4c'],
      ['#f9dbb1', '#ea6236', '#779973', '#447e67', '#174748'],
    ]
    const colors = schemes[variant]
    ctx.fillStyle = colors[0]
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = colors[1]
    ctx.beginPath()
    ctx.arc(variant === 2 ? 115 : 246, 144, 83, 0, pi * 2)
    ctx.fill()
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = colors[i + 2]
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let x = 0; x <= w; x += 2) ctx.lineTo(x, 220 + i * 80 + 43 * Math.sin(x / 80 + i * 2 + variant))
      ctx.lineTo(w, h)
      ctx.fill()
    }
    ctx.strokeStyle = colors[4]
    ctx.lineWidth = 5
    for (let i = 0; i < 3; i++) {
      const x = 55 + i * 41,
        y = 76 + (i % 2) * 22
      ctx.beginPath()
      ctx.moveTo(x - 13, y - 5)
      ctx.quadraticCurveTo(x, y, x + 2, y + 6)
      ctx.quadraticCurveTo(x + 8, y - 4, x + 19, y - 6)
      ctx.stroke()
    }
    noise(ctx, w, h, 18)
  })
}
export const grass = surface(1024, 1024, (ctx, w, h) => {
  ctx.fillStyle = '#85be54'
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 3400; i++) {
    ctx.fillStyle = rand() < 0.52 ? '#edfa7414' : '#14734c0e'
    ctx.beginPath()
    ctx.arc(rand() * w, rand() * h, rand() * 28, 0, pi * 2)
    ctx.fill()
  }
  for (let i = 0; i < 70000; i++) {
    ctx.fillStyle = rand() < 0.52 ? '#f0ff9e3d' : '#2c704739'
    const x = rand() * w,
      y = rand() * h
    ctx.fillRect(x, y, 1 + rand() * 3, 1 + rand() * 3)
  }
  noise(ctx, w, h, 16)
})
grass.map.wrapS = grass.map.wrapT = T.RepeatWrapping
grass.map.repeat.set(6, 6)
export const water = surface(768, 768, (ctx, w, h) => {
  ctx.fillStyle = '#28becf'
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < 3400; i++) {
    ctx.fillStyle = rand() < 0.7 ? '#d6fff829' : '#097db362'
    ctx.beginPath()
    ctx.ellipse(rand() * w, rand() * h, rand() * 26 + 4, rand() * 5 + 1, -0.07, 0, pi * 2)
    ctx.fill()
  }
})
water.map.wrapS = water.map.wrapT = T.RepeatWrapping
water.roughness = 0.25
water.emissive.set('#0d6177')
