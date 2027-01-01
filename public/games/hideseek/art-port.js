import * as T from '/three.module.min.js'
import {Parts} from './art-parts.js'

const ivory = 0xffefd4, navy = 0x263f53, yellow = 0xffb71a, orange = 0xf45c24
const half = Math.PI / 2, sides = [-1, 1]

function randomSequence() {
  let value = 341721
  return () => ((value = Math.imul(value, 1664525) + 1013904223 >>> 0) / 4294967296)
}

function painted(w, h, paint) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d'), randomSequence())
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function pavement(c, random, board) {
  c.fillStyle = '#c2bfae'
  c.fillRect(0, 0, 2048, 1536)
  c.scale(64, 64)
  // Asymmetric concrete pours, seams, tyre marks and aggregate under the paint.
  for (const [x, y, w, h, color] of [
    [0, 0, 13.5, 24, '#d7c9b2'], [13.5, 0, 5, 24, '#a4b4b4'],
    [18.5, 0, 13.5, 24, '#c4c1b5'], [0, 10.2, 32, 3.6, '#b6b9ac'],
  ]) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const line = (x1, y1, x2, y2, width, tint) => {
    c.beginPath()
    c.moveTo(x1, y1)
    c.lineTo(x2, y2)
    c.lineWidth = width
    c.strokeStyle = tint
    c.stroke()
  }
  for (const y of [5.6, 10.2, 13.8, 19.3]) {
    line(0, y, 32, y, 0.029, '#5d66594a')
    line(0, y + 0.034, 32, y + 0.034, 0.018, '#fff7e4a0')
  }
  for (const x of [6.8, 13.5, 18.5, 25.4]) {
    line(x, 0, x, 24, 0.025, '#46534c40')
    for (let i = 0; i < 21; i++) {
      const y = random() * 24
      line(x, y, x + (random() - 0.5) * 0.46, y + 0.25, random() * 0.02, '#565d554a')
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = random() * 6.28, radius = 3 + random() * 5
    const x = random() * 32, y = random() * 24
    for (const r of [radius, radius + 1.34]) {
      c.beginPath()
      c.arc(x, y, r, a, a + 0.75)
      c.lineWidth = 0.15
      c.strokeStyle = '#2725210c'
      c.stroke()
    }
  }
  for (const side of sides) {
    c.save()
    if (side < 0) {
      c.translate(32, 24)
      c.rotate(Math.PI)
    }
    const tint = side < 0 ? '#de67419e' : '#238bab9e'
    c.fillStyle = tint
    c.fillRect(0.42, 0.42, 4.48, 2.02)
    c.fillRect(0.42, 2.44, 0.5, 18.8)
    c.fillStyle = '#fff4cc'
    c.font = '900 1.36px sans-serif'
    c.fillText(side < 0 ? '02' : '01', 1.43, 1.97)
    for (const i of [0, 1, 2]) line(3.69 + i * 0.34, 1.04, 3.34 + i * 0.34, 1.84, 0.15, '#fff0bf')
    for (let j = 0; j < 2; j++) {
      const y = j * 11.6 + 2
      for (const dx of [0, 1]) {
        const x = dx ? 12.4 : 2.16, step = dx ? -1 : 1
        for (const k of [0, 1]) {
          const z = y + k * 8.4
          line(x, z + (k ? -1.13 : 1.13), x, z, 0.08, '#fffeeaac')
          line(x - step * 0.04, z, x + step * 1.08, z, 0.08, '#fffeeaac')
        }
      }
    }
    line(13.34, 1.2, 13.34, 9.7, 0.1, '#fceab9')
    line(13.34, 14.3, 13.34, 22.8, 0.1, '#fceab9')
    c.setLineDash([0.64, 0.42])
    line(13.7, 1.25, 13.7, 9.7, 0.09, '#fdbd3a')
    line(13.7, 14.3, 13.7, 22.8, 0.09, '#fdbd3a')
    c.setLineDash([])
    c.save()
    c.translate(15.97, 3.15)
    c.fillStyle = '#ebf3d6a6'
    c.font = '900 0.62px sans-serif'
    c.textAlign = 'center'
    c.fillText('PIER 32', 0, 0)
    c.beginPath()
    c.moveTo(0, 4.86)
    for (const [x,y] of [[0.75,4.11],[0.24,4.11],[0.24,3.05],[-0.24,3.05],[-0.24,4.11],[-0.75,4.11]]) c.lineTo(x,y)
    c.fill()
    c.restore()
    for (const x of [5.5, 21.25]) {
      c.fillStyle = '#8e8979'
      c.fillRect(x, 0.8, 3.04, 0.46)
      for (let i = 0; i < 19; i++) line(x + i * 0.157 + 0.09, 0.84, x + i * 0.157 + 0.09, 1.21, 0.085, '#353e3b')
    }
    c.restore()
  }
  c.strokeStyle = '#f6de85'
  c.lineWidth = 0.15
  c.strokeRect(0.25, 0.25, 31.5, 23.5)
  c.lineWidth = 0.059
  c.strokeStyle = '#fff6e8b2'
  c.beginPath()
  c.arc(16, 12, 1.96, 0, 2 * Math.PI)
  c.stroke()
  for (const y of [6, 18]) {
    c.fillStyle = '#f17c5133'
    c.strokeStyle = '#f3efdcb0'
    c.lineWidth = 0.09
    c.beginPath()
    c.arc(28, y, 1.92, 0, 2 * Math.PI)
    c.fill()
    c.stroke()
    for (const s of sides) {
      line(28 + 1.63 * s, y, 28 + 2.23 * s, y, 0.12, '#f9f0db')
      line(28, y + 1.63 * s, 28, y + 2.23 * s, 0.12, '#f9f0db')
    }
    c.strokeStyle = '#fff5ed80'
    c.setLineDash([0.46, 0.19])
    c.beginPath()
    c.arc(28, y, 1.27, 0, 2 * Math.PI)
    c.stroke()
    c.setLineDash([])
  }
  for (let i = 0; i < 43000; i++) {
    c.fillStyle = i % 2 ? '#655f5530' : '#fff8dea0'
    c.fillRect(random() * 32, random() * 24, random() * 0.04 + 0.005, random() * 0.027 + 0.005)
  }
  // Static wall contact shading remains visible at high camera elevations.
  for (const obj of board?.objects || []) {
    if (obj.kind !== 'wall') continue
    c.save()
    c.translate(obj.x, obj.z)
    c.rotate(-obj.yaw)
    c.fillStyle = '#312f2e'
    c.shadowColor = '#373836ab'
    c.shadowBlur = 21
    c.fillRect(-obj.w / 2, -obj.d / 2, obj.w, obj.d)
    c.restore()
  }
}

function sea(c, random) {
  c.fillStyle = '#26b2c7'
  c.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 570; i++) {
    const x = random() * 512, y = random() * 512, w = random() * 14 + 1
    c.beginPath()
    c.ellipse(x, y, w, 1 + random() * 2.5, 0, 0, Math.PI * 2)
    c.fillStyle = i % 4 === 0 ? '#e3fffda0' : i % 3 ? '#6fe1cf90' : '#148aa840'
    c.fill()
  }
}

function palm(p, x, y, z, s) {
  p.tube(0x895136, x, y + 1.25 * s, z, 0.09 * s, 0.22 * s, 2.65 * s, 0.12)
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5
    const radius = (i % 2 ? 0.79 : 0.67) * s
    const leaf = new T.OctahedronGeometry(1).scale(s * 1.16, 0.19 * s, 0.34 * s)
    p.add(leaf, [0x32984d, 0x96d74a, 0x62ba3d][i % 3],
      x - 0.16 * s + radius * Math.cos(a), y + (i % 2 ? 2.58 : 2.87) * s, z - radius * Math.sin(a),
      i % 2 ? -0.36 : 0.26, 0, a)
  }
}

function dock(p) {
  p.box(0x5e7181, 16, -0.95, 12, 32.68, 1.64, 24.68)
  p.box(0xbcb6a1, 16, -0.125, 12, 32.76, 0.2, 24.76)
  for (const s of sides) {
    for (let i = 0; i < 32; i++) {
      const x = i + 0.5, z = 12 + s * 12.17
      p.box(i % 2 ? navy : yellow, x, 0.018, z, 1, 0.087, 0.28)
      if (i % 4 === 1) {
        p.tube(navy, x, 0.19, z + s * 0.145, 0.125, 0.16, 0.39)
        p.tube(yellow, x, 0.401, z + s * 0.145, 0.165, 0.165, 0.104)
        p.tube(0x233847, x, -0.7, z + s * 0.22, 0.455, 0.455, 0.22, 0, half)
        p.tube(0x617585, x, -0.7, z + s * 0.36, 0.24, 0.24, 0.036, 0, half)
      }
    }
    for (let i = 0; i < 24; i++) {
      const x = 16 + s * 16.17, z = i + 0.5
      p.box(i % 2 ? yellow : navy, x, 0.018, z, 0.28, 0.087, 1)
      if (i % 4 === 1) {
        p.tube(navy, x + s * 0.145, 0.19, z, 0.125, 0.16, 0.39)
        p.tube(yellow, x + s * 0.145, 0.401, z, 0.165, 0.165, 0.104)
        p.box(0x344a5e, x + s * 0.25, -0.75, z, 0.22, 1.12, 0.43)
      }
    }
  }
}

function crane(p, x, z) {
  p.box(0x637b82, x, -1.2, z, 6.6, 2.4, 6.5)
  for (const s of sides) {
    p.box(yellow, x + s * 1.38, 4, z, 0.51, 8.5, 0.51, s * 0.24)
    p.box(navy, x + s * 2.22, 0.46, z, 1.2, 0.92, 1.26)
    p.box(ivory, x + s * 2.09, 1.1, z, 0.65, 0.38, 0.65, s * 0.24)
  }
  p.box(yellow, x, 3.4, z, 3.4, 0.37, 0.48)
  p.box(orange, x, 8.45, z, 3, 1.4, 2.18)
  p.box(0x245065, x + 0.48, 8.68, z, 1.62, 0.68, 2.2)
  for (const sign of sides) {
    p.box(yellow, x + 2, 9.44 + sign * 0.31, z, 12.15, 0.115, 0.61)
    p.box(0x1c384d, x + 0.5 + sign * 0.31, 8.68, z, 0.044, 0.68, 2.25)
  }
  for (let i = 0; i < 22; i++) {
    p.box(yellow, x - 3.77 + i * 0.55, 9.44, z, 0.83, 0.078, 0.49, i % 2 ? 0.81 : -0.81)
  }
  p.box(navy, x - 3.3, 9.05, z, 1.75, 1.48, 1.5)
  p.box(yellow, x, 10.92, z, 0.38, 2.94, 0.36)
  p.box(navy, x + 3.92, 11.01, z, 8.4, 0.074, 0.079, -0.332)
  p.box(navy, x - 1.9, 11.01, z, 4.76, 0.074, 0.079, 0.623)
  p.box(navy, x + 6.55, 7.07, z, 0.067, 4.75, 0.063)
  p.box(yellow, x + 6.55, 4.68, z, 0.45, 0.69, 0.41)
  p.box(orange, x + 6.55, 4.53, z, 0.47, 0.174, 0.42)
}

function vessel(p, x, z) {
  p.rounded(0xcb4134, x, -1.45, z, 16.4, 1.56, 4.71, 0.66)
  p.rounded(navy, x, -0.45, z, 16.9, 1.87, 4.88, 0.68)
  p.rounded(ivory, x, 0.51, z, 16.55, 0.23, 4.71, 0.1)
  p.box(ivory, x - 5.77, 1.92, z, 2.3, 2.66, 3.9)
  p.box(0x17475e, x - 5.77, 2.69, z, 2.34, 0.49, 3.93)
  p.box(orange, x - 5.77, 3.37, z, 2.66, 0.25, 4.3)
  p.tube(navy, x - 5.79, 4.53, z, 0.11, 0.13, 2.26)
  p.box(orange, x - 6.41, 5.37, z, 1.23, 0.62, 0.09)
  for (let i = 0; i < 10; i++) {
    p.tube(ivory, x - 6.64 + i * 1.48, -0.43, z + 2.445, 0.18, 0.18, 0.044, 0, half)
    p.tube(0x0b2735, x - 6.64 + i * 1.48, -0.43, z + 2.468, 0.13, 0.13, 0.045, 0, half)
  }
  for (const s of sides) {
    p.box(0x11778c, x - 5.77 + s * 0.38, 2.69, z, 0.055, 0.52, 3.98)
    p.box(0x14445e, x - 5.75 + s * 0.62, 1.65, z, 0.44, 0.52, 3.97)
    p.sphere(0xb8eddf, x + 0.3, -1.75, z + s * 2.4, 8.3, 0.069, 0.53)
  }
  for (let i = 0; i < 8; i++) {
    const color = [0x1caab0, 0xd46043, 0x4877c0, 0xffb927][i % 4]
    const cx = x - 2.58 + i % 3 * 3.47, cy = 1.36 + Math.floor(i / 3) * 1.55
    p.box(new T.Color(color).multiplyScalar(0.56), cx, cy, z, 3.31, 1.48, 3.87)
    for (let j = 0; j < 8; j++) p.box(color, cx - 1.41 + j * 0.4, cy, z, 0.26, 1.26, 3.96)
    for (const side of sides) p.box(color, cx, cy + side * 0.632, z, 3.29, 0.19, 3.99)
  }
}

function horizon(scene) {
  const coast = new Parts(), random = randomSequence()
  for (let i = 0; i < 38; i++) {
    const a = i * Math.PI / 19
    const distance = 61 + random() * 33
    const x = 16 + Math.cos(a) * distance, z = 12 + Math.sin(a) * distance
    const radius = 6 + random() * 10, rise = 4 + random() * 12
    coast.add(new T.DodecahedronGeometry(1).scale(radius, rise, radius), 0x4c8b91, x, -2.5, z)
    coast.add(new T.DodecahedronGeometry(1).scale(radius * 0.87, rise * 0.61, radius * 0.93), 0x65ad61, x, rise * 0.32, z)
    if (i % 2 === 0) {
      const h = 14 + random() * 15
      for (let k = -2; k <= 2; k++) {
        const r = 2.2 + random() * 2.4
        coast.sphere(0xf9fcff, x + k * 3.45, h + random() * 1.5, z + k * 2, r * 1.6, r, r * 1.3)
      }
    }
  }
  for (const [x, z, r] of [[-10,-9,4.2],[44,11,5],[-12,26,5.2],[35,38,3.7],[1,42,4.8],[14,-26,6.5]]) {
    coast.sphere(0xf5d791, x, -2.1, z, r, 1.72, r * 0.8)
    coast.sphere(0x86c64b, x, -1.28, z, r * 0.82, 1.36, r * 0.61)
    for (let i = -1; i <= 1; i++) palm(coast, x + i * 1.51, -0.24, z + i * 0.78, 1.05 + random() * 0.79)
  }
  crane(coast, -3, -19)
  crane(coast, 33, -20)
  vessel(coast, 13, -11)
  vessel(coast, -25, 15)
  scene.add(coast.mesh({cast:false, receive:false}))
  const sky = new T.SphereGeometry(155, 32, 24)
  const tint = new T.Color(), horizon = new T.Color(0xe0faff), zenith = new T.Color(0x3683ef)
  const positions = sky.attributes.position
  const colors = []
  for (let i = 0; i < positions.count; i++) {
    tint.copy(horizon).lerp(zenith, Math.pow(Math.max(0, positions.getY(i) / 155), 0.48))
    colors.push(tint.r, tint.g, tint.b)
  }
  sky.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const dome = new T.Mesh(sky, new T.MeshBasicMaterial({side:T.BackSide, fog:false, vertexColors:true}))
  dome.position.set(16, 0, 12)
  scene.add(dome)
}

export function environment(scene, board) {
  scene.background = new T.Color(0x91d6fe)
  scene.fog = new T.FogExp2(0xbce5f5, 0.009)
  const sky = new T.HemisphereLight(0xfffdfa, 0xa9cdfd, 1.66)
  const sun = new T.DirectionalLight(0xfff0d8, 2.11)
  sun.position.set(4, 32, 26)
  sun.target.position.set(16, 0, 12)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {left:-22, right:22, bottom:-22, top:22, near:3, far:74})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.00024
  sun.shadow.normalBias = 0.015
  sun.shadow.radius = 2
  scene.add(sky, sun, sun.target)
  const floor = new T.Mesh(new T.PlaneGeometry(32, 24), new T.MeshStandardMaterial({
    map: painted(2048, 1536, (c, random) => pavement(c, random, board)), roughness: 0.95,
  }))
  floor.position.set(16, 0, 12)
  floor.rotation.x = -half
  floor.receiveShadow = true
  scene.add(floor)
  const ocean = painted(512, 512, sea)
  ocean.wrapS = ocean.wrapT = T.RepeatWrapping
  ocean.repeat.set(18, 18)
  const water = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshBasicMaterial({map: ocean}))
  water.position.set(16, -1.73, 12)
  water.rotation.x = -half
  scene.add(water)
  const pier = new Parts()
  dock(pier)
  scene.add(pier.mesh())
  horizon(scene)
}
