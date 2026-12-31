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
