import * as T from '/three.module.min.js'

export function seeded(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

export function paint(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  return tex
}

export function surface(sand = false) {
  const rand = seeded(sand ? 211 : 907)
  return paint(1024, 1024, (c, w, h) => {
    const data = c.createImageData(w, h)
    const base = sand ? [209, 151, 93] : [75, 75, 79]
    const grain = new Float32Array(w * h)
    // Tileable, multi-scale aggregate. Fine road grain remains visible at a grazing angle.
    for (const n of [4, 16, 64, 256, 1024]) {
      const values = Float32Array.from({ length: n * n }, () => rand() - 0.5)
      const strength = (n === w ? 68 : n === 256 ? 38 : 13) * (sand ? 1.6 : 1)
      for (let j = 0; j < h; j++) {
        const y = (j * n) / h,
          v = y % 1,
          y0 = Math.floor(y) * n,
          y1 = (y0 + n) % (n * n)
        for (let i = 0; i < w; i++) {
          const x = (i * n) / w,
            u = x % 1,
            x0 = Math.floor(x),
            x1 = (x0 + 1) % n
          const a = values[y0 + x0] * (1 - u) + values[y0 + x1] * u
          const b = values[y1 + x0] * (1 - u) + values[y1 + x1] * u
          grain[j * w + i] += strength * (a * (1 - v) + b * v)
        }
      }
    }
    for (let i = 0; i < grain.length; i++) {
      for (let k = 0; k < 3; k++) data.data[i * 4 + k] = base[k] + grain[i]
      data.data[i * 4 + 3] = 255
    }
    c.putImageData(data, 0, 0)
    if (sand) return
    for (const x of [4, 132, 386, 638, 892, 1020]) {
      const g = c.createLinearGradient(x - 80, 0, x + 80, 0)
      g.addColorStop(0, '#110c0800')
      g.addColorStop(0.5, x === 4 || x === 1020 ? '#f2ba744f' : '#110c082c')
      g.addColorStop(1, '#110c0800')
      c.fillStyle = g
      c.fillRect(x - 80, 0, 160, h)
    }
    for (let i = 0; i < 110; i++) {
      const x = rand() * w,
        y = rand() * h
      c.strokeStyle = i % 4 ? '#17141037' : '#17141057'
      c.lineWidth = rand() * 2 + 0.35
      c.beginPath()
      c.moveTo(x, y)
      for (let j = 1; j < 18; j++) c.lineTo(x + j * 4 + rand() * 4, y + Math.sin(j * 0.5) * 6 + rand() * 6)
      c.stroke()
    }
    for (let i = 0; i < 65; i++) {
      c.fillStyle = '#100f0f1a'
      c.fillRect(40 + rand() * 945, rand() * h, rand() * 2, rand() * 250)
    }
    c.fillStyle = '#ffb620e3'
    for (const x of [501, 516]) c.fillRect(x, 0, 7, h)
    c.fillStyle = '#fffbebdd'
    for (const x of [26, 987]) c.fillRect(x, 0, 11, h)
    for (const x of [264, 752]) c.fillRect(x, 310, 8, 414)
    for (let i = 0; i < 4200; i++) {
      c.fillStyle = '#42372b60'
      c.fillRect(rand() * w, rand() * h, rand() * 3, rand() * 4)
    }
  })
}

export function sign(text, color, w = 512, h = 128) {
  return paint(w, h, (c) => {
    c.fillStyle = color
    c.fillRect(0, 0, w, h)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = color === '#ffcc00' ? '#131621' : '#fff'
    c.font = `italic 1000 ${h * 0.78}px "Arial Black", sans-serif`
    c.fillText(text, w * 0.49, h * 0.54, w * 0.89)
  })
}

export function halo() {
  return paint(96, 96, (c) => {
    const g = c.createRadialGradient(48, 48, 0, 48, 48, 47)
    g.addColorStop(0, '#fff')
    g.addColorStop(0.3, '#ffffff99')
    g.addColorStop(1, '#ffffff00')
    c.fillStyle = g
    c.fillRect(0, 0, 96, 96)
  })
}

export function disposeGroup(root) {
  const trash = new Set()
  root.traverse((o) => {
    if (!o.material) return
    if (o.isInstancedMesh) trash.add(o)
    trash.add(o.geometry)
    trash.add(o.material)
    if (o.material.map) trash.add(o.material.map)
  })
  for (const resource of trash) resource.dispose()
  root.removeFromParent()
}
