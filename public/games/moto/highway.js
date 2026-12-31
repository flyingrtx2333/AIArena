import * as T from '/three.module.min.js'
import { newBlock } from './architecture.js'
import { paint, seeded } from './textures.js'

const { sin, cos, PI } = Math
const towns = ['San Ignacio', 'Las Palmas', 'El Cobre', 'Valle Seco', 'La Sierra']
const destinations = {
  pass: ['Saltos', 'Río Frío', 'Mirador', 'La Cumbre', 'Peña Azul'],
  snow: ['Nevado', 'Los Alpes', 'Pico Alto', 'Glaciar', 'La Nieve'],
  forest: ['Cedros', 'Los Pinos', 'El Bosque', 'Robledal', 'La Cabaña'],
  dunes: ['El Sol', 'Salinas', 'El Oasis', 'Las Dunas', 'El Faro'],
}
const places = ['GASOLINA', 'MOTEL', 'MERCADO', 'TALLER', 'CAFÉ']
const colors = ['#ce3824', '#228083', '#d58a19', '#22609a', '#b93349']

// Reserve the same strip of level ground for the forecourt and its entrance.
export function frontage(s, side) {
  const i = Math.round((s - 182) / 437)
  return (i % 2 ? 1 : -1) === side && i >= 0
    ? 1 - T.MathUtils.smoothstep(Math.abs(s - 182 - i * 437), 32, 56)
    : 0
}

function palm() {
  const v = [],
    rgb = [],
    indices = [],
    rand = seeded(153)
  for (let i = 0; i < 23; i++) {
    const theta = i * 2.399,
      length = 0.21 + 0.18 * rand(),
      dip = 0.1 + i * 0.015
    const dx = cos(theta),
      dz = sin(theta)
    const at = (t, x, h) => {
      v.push(length * t * dx - x * dz, 1 + 0.36 * t - (dip + 0.135) * t * t + h, length * t * dz + x * dx)
      const c = new T.Color(i > 17 ? '#82702c' : i % 2 ? '#799233' : '#557320').multiplyScalar(
        0.61 + t * 0.76,
      )
      rgb.push(c.r, c.g, c.b)
    }
    for (let j = 0; j < 12; j++) {
      const t = j / 12
      const w = 0.01 + 0.027 * sin(t * PI)
      for (const side of [-1, 1]) {
        const k = v.length / 3
        at(t, 0, 0)
        at(t + 0.08, 0, 0)
        at(t + 0.15, side * w, -0.024)
        at(t + 0.092, side * w, -0.02 - rand() * 0.016)
        indices.push(k, k + 1, k + 2, k, k + 2, k + 3)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

function enamel(text, color, guide = false) {
  return paint(768, 256, (c, w, h) => {
    c.fillStyle = color
    c.fillRect(0, 0, w, h)
    c.strokeStyle = '#f7f6df'
    c.lineWidth = 8
    c.beginPath()
    c.roundRect(10, 10, w - 20, h - 20, 18)
    c.stroke()
    c.font = guide ? '650 112px sans-serif' : 'italic 1000 145px sans-serif'
    c.textAlign = 'center'
    c.fillStyle = '#fffbe8'
    c.fillText(text, guide ? 320 : 384, guide ? 168 : 176, guide ? 540 : 670)
    if (guide) {
      c.lineWidth = 18
      c.lineJoin = 'round'
      c.beginPath()
      c.moveTo(668, 205)
      c.lineTo(668, 58)
      c.moveTo(618, 110)
      c.lineTo(668, 54)
      c.lineTo(718, 110)
      c.stroke()
    }
  })
}

export function highway(group, path, track, batch, strip, asphalt, art) {
  if (track.world === 'city' || track.world === 'coast') return []
  const blocks = newBlock(art.village, false)
  const alpine = ['forest', 'pass', 'snow'].includes(track.world)
  const rnd = seeded(track.sun + 433)
  const wood = [],
    steel = [],
    buildings = [],
    pipes = [],
    crowns = []
  const box = new T.BoxGeometry()
  const tube = new T.CylinderGeometry(1, 1, 1, 12)
  const place = (s, x, y) => {
    const p = path(s, x, y)
    p.slope = 0
    return p
  }
  const post = (s, x, y, w, h, d, c) => steel.push([place(s, x, y), w, h, d, 0, c])
  const board = (s, x, h, width, tex, angle = 0) => {
    const support = place(s, x, h)
    // Sign is printed on one face only. A zinc back is visible from the reverse camera.
    const normal = new T.Vector3(0, 0, 1).applyAxisAngle(new T.Vector3(0, 1, 0), -support.yaw + angle)
    const p = place(s, x, h)
    p.pos.addScaledVector(normal, 0.051)
    steel.push([support, width + 0.04, width / 3 + 0.04, 0.08, angle, '#999995'])
    batch(
      group,
      new T.PlaneGeometry(),
      new T.MeshStandardMaterial({
        map: tex,
        roughness: 0.55,
        emissiveMap: tex,
        emissive: '#555454',
      }),
      [[p, width, width / 3, 1, angle]],
    )
  }

  // Rural three-phase service. Each span is a shallow catenary between
  // real insulator positions, including the grade and stagger of the poles.
  const cable = []
  let previous
  const side = track.kind === 1 ? 1 : -1
  for (let s = -48; s < track.length + 223; s += 36) {
    const x = side * (9.42 + 0.28 * sin(s * 0.07)),
      y = 8.7 + 0.3 * cos(s * 0.14)
    wood.push([place(s, x, y * 0.5 - 0.35), 0.176, y + 1.27, 0.176, 0, '#856349'])
    wood.push([place(s, x, y), 2.89, 0.14, 0.16, 0, '#886147'])
    post(s, x, y - 0.42, 0.217, 0.096, 0.217, '#585351')
    if (s % 144 === 24) {
      pipes.push([place(s, x - side * 0.31, y - 1.49), 0.27, 0.94, 0.27, 0, '#7b898a'])
      pipes.push([place(s, x - side * 0.31, y - 1.0), 0.295, 0.056, 0.295, 0, '#c1c2b6'])
      post(s, x, y - 1.92, 0.91, 0.09, 0.18, '#534e44')
    }
    const next = []
    for (let j = 0; j < 3; j++) {
      const dx = x + (j - 1) * 1.19
      post(s, dx, y + 0.15, 0.105, 0.31, 0.105, '#37342f')
      pipes.push([place(s, dx, y + 0.225), 0.108, 0.108, 0.108, 0, '#6a7466'])
      const tip = place(s, dx, y + 0.3).pos
      next.push(tip)
      if (!previous) continue
      const point = (t) => {
        const p = previous[j].clone().lerp(tip, t)
        p.y -= (0.62 + j * 0.082) * 4 * t * (1 - t)
        return p.toArray()
      }
      for (let k = 0; k < 10; k++) {
        cable.push(...point(k / 10), ...point((k + 1) / 10))
      }
    }
    previous = next
  }
  const lines = new T.BufferGeometry()
  lines.setAttribute('position', new T.Float32BufferAttribute(cable, 3))
  group.add(
    new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x3f3a35, transparent: true, opacity: 0.79 })),
  )

  const limits = paint(256, 256, (c, w, h) => {
    c.fillStyle = '#f8f5ed'
    c.fillRect(0, 0, w, h)
    c.lineWidth = 22
    c.strokeStyle = '#cd2820'
    c.beginPath()
    c.arc(128, 128, 110, 0, PI * 2)
    c.stroke()
    c.fillStyle = '#181820'
    c.font = 'bold 122px sans-serif'
    c.textAlign = 'center'
    c.fillText('80', 128, 170)
  })
  const speed = []
  for (let s = 117; s < track.length - 50; s += 342) {
    post(s + 0.12, 7.98, 1.22, 0.093, 2.74, 0.093, '#aaa69d')
    speed.push([place(s, 7.98, 2.03), 1.08, 1.08, 0.042, -0.14])
  }
  batch(group, box, new T.MeshStandardMaterial({ map: limits, roughness: 0.68 }), speed, true)
  const concrete = asphalt.clone()
  concrete.repeat.set(4, 12)
  const dirt = new T.MeshStandardMaterial({ map: concrete, color: '#cbbcb1', roughness: 0.91 })
  const facade = asphalt.clone()
  facade.repeat.set(3, 2)
  const stucco = new T.MeshStandardMaterial({ map: facade, roughness: 0.87 })
  stucco.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec3 mottling=texture2D(map,vMapUv).rgb;
      float vertical=fract(vMapUv.y*.5);
      float dirt=smoothstep(.0,.25,vertical)*smoothstep(0.,.09,1.-vertical);
      diffuseColor.rgb*=(.53+1.7*mottling)*(.72+.28*dirt);
    `,
    )
  }
  const parked = []
  for (let i = 0, s = 182; s < track.length - 86; s += 437, i++) {
    const d = i % 2 ? 1 : -1
    const id = (i + track.kind) % places.length
    const color = colors[id]
    const guide = s - 113
    for (const dx of [-1.64, 1.64]) post(guide + 0.42, 10.05 + dx, 1.61, 0.108, 3.87, 0.108, '#999f9a')
    board(guide, 10.05, 3.14, 4.72, enamel((destinations[track.world] || towns)[id], '#066445', true), -0.12)
    const lanes = [
      [6.99, -0.014],
      [8, -0.021],
      [11, -0.05],
      [26, -0.06],
    ].map(([x, y]) => [x * d, y])
    if (d < 0) lanes.reverse()
    strip(group, path, s - 27, s + 27, lanes, dirt, 5)
    const put = (along, x, y, w, h, depth, tint) =>
      buildings.push([place(s + along, d * x, y), w, h, depth, 0, tint])
    // Each module has its own tangent and foundations sunk into the bank.
    for (let j = -1; j <= 1; j++) {
      const a = j * 12
      const kind = (alpine ? 2 : 0) + ((i + j + 3) % 2)
      const h = (kind === 0 ? 4.7 : 6.85) + rnd() * 1.12
      const depth = 9.76 + rnd() * 1.45
      const setback = 21.6 + rnd() * 0.97
      const at = place(s + a, d * setback, h * 0.5 - 0.3)
      blocks.add(kind, at, 7.42, h + 0.58, depth, rnd() < 0.35 ? '#d3d3bd' : '#f0ebe1')
      // Ridge, downspouts and a recessed footing cast shadows on the elevation.
      const front = setback - 3.71
      put(a, setback, -0.61, 7.59, 1.42, depth + 0.07, '#756f63')
      for (const q of [-1, 1]) {
        put(a + q * (depth * 0.5 - 0.26), front - 0.08, h * 0.5, 0.145, h, 0.135, '#654d38')
      }
      if (alpine) {
        const cap = track.world === 'snow' ? '#e7edf5' : j % 2 ? '#542c1f' : '#453e35'
        for (const q of [-1, 1]) {
          const roof = place(s + a, d * setback + q * 2.18, h + 0.83)
          buildings.push([roof, 4.87, 0.32, depth + 1.17, 0, cap, -q * 0.42])
          put(a, setback + q * 4.19, h - 0.15, 0.26, 0.24, depth + 1.04, '#4e4131')
        }
        for (let k = 0; k < 10; k++)
          put(a, setback, h + 0.092 + 0.177 * k, 7.52 - 0.734 * k, 0.19, depth, '#78543e')
        put(a - 1.57, setback + 2, h + 1.95, 0.68, 2.07, 0.78, '#75685b')
        put(a - 1.57, setback + 2, h + 3.03, 0.91, 0.19, 0.99, cap)
        if (kind === 2) put(a, front - 0.44, h * 0.476, 1.08, 0.19, depth, '#483626')
      } else {
        put(a, setback, h + 0.09, 7.89, 0.24, depth + 0.57, '#e0cca4')
        put(a, setback, h + 0.37, 7.38, 0.39, depth - 0.13, color)
        put(a - 1.6, setback, h + 1, 1.74, 1.18, 1.92, '#a39988')
        for (let k = 0; k < 7; k++)
          put(a - 1.6, setback - 0.89, h + 0.66 + k * 0.098, 0.08, 0.045, 1.64, '#4f534d')
        if (kind === 0) {
          for (const q of [-1, 1]) put(a + q * 4.03, front - 1.46, 1.85, 0.09, 4.1, 0.09, '#564239')
          put(a, front - 0.89, h * 0.8, 2.07, 0.23, depth + 0.4, color)
        }
      }
    }
    if (id === 0 || id === 3) {
      put(0, 13, 4.55, 7.85, 0.48, 17.38, color)
      put(0, 13, 4.23, 7.76, 0.16, 17.26, '#f3e9c9')
      for (const z of [-5, 5]) {
        put(z, 13, 2.05, 0.34, 4.4, 0.34, '#c2c3bf')
        put(z, 13, 0.11, 1.68, 0.25, 3.4, '#918c77')
        for (const offset of [-1, 1]) {
          put(z + offset, 13, 1, 0.67, 1.61, 0.67, color)
          put(z + offset, 13, 1.4, 0.7, 0.51, 0.7, '#24232b')
          put(z + offset, 12.62, 1.386, 0.034, 0.225, 0.44, '#a4d2bf')
          put(z + offset, 13, 1.73, 0.89, 0.143, 0.89, '#e5c887')
          put(z + offset + 0.414, 13, 0.881, 0.092, 1.03, 0.109, '#13171b')
        }
      }
    }
    for (const a of [-14, 12]) {
      const pane = d * 13.22
      // One car per row leaves the pump islands and the highway clear.
      const bay = a < 0 ? -1.5 : 1.5
      parked.push({
        s: s + a + bay * 2.43,
        x: pane,
        v: 0,
        angle: (d * Math.sign(a) * PI) / 2,
        model: (i + (a < 0 ? 2 : 0)) % 3,
        paint: (3 * i + (a < 0 ? 1 : 6)) % 8,
      })
      for (let n = -2; n <= 2; n++) {
        const loc = place(s + a + n * 2.43, pane, -0.006)
        loc.slope = path(s + a + n * 2.43).slope
        buildings.push([loc, 5.41, 0.024, 0.092, 0, '#ede6d6'])
      }
      for (const k of [-1, 1]) {
        const near = s + a + k * 3.64
        pipes.push([place(near, d * 16.44, 0.34), 0.086, 0.8, 0.086, 0, '#f2b318'])
        pipes.push([place(near, d * 16.44, 0.6), 0.09, 0.12, 0.09, 0, '#342d29'])
      }
    }
    const sign = s - 22
    post(sign + 0.26, d * 12, 2.66, 0.31, 5.67, 0.31, '#6c6756')
    board(sign, d * 12, 6.35, 5.55, enamel(places[id], color), -d * 0.25)
    if (!alpine)
      for (const offset of [-28, -19, 18, 25]) {
        const h = 6.4 + rnd() * 5.3,
          x = d * ((offset === -28 ? 18.5 : 16.4) + rnd() * 1.65)
        pipes.push([place(s + offset, x, h * 0.5 - 0.2), 0.16, h + 0.49, 0.16, 0, '#805638'])
        crowns.push([place(s + offset, x, 0), h, h, h, rnd() * 6.28, '#d1ddaf'])
      }
  }
  batch(group, box, new T.MeshStandardMaterial({ roughness: 0.91 }), wood, true)
  batch(group, box, new T.MeshStandardMaterial({ roughness: 0.46, metalness: 0.36 }), steel, true)
  batch(group, tube, new T.MeshStandardMaterial({ roughness: 0.69 }), pipes, true)
  if (!alpine)
    batch(group, palm(), new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), crowns, true)
  batch(group, box, stucco, buildings, true)
  blocks.build(group, batch)
  return parked
}
