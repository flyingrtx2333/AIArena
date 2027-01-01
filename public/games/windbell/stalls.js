import * as T from '/three.module.min.js'
import { buildings } from './world.js'

const tau = Math.PI * 2
const oak = 0xffe7c2,
  brass = 0xb27d45,
  walnut = 0xac7754

function chalkboard(title, lines, seed) {
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 512
  const c = canvas.getContext('2d')
  c.fillStyle = '#233335'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.strokeStyle = '#d6d0af'
  c.lineWidth = 2
  c.strokeRect(16, 16, 352, 480)
  c.fillStyle = '#eedc93'
  c.textAlign = 'center'
  c.font = 'italic bold 56px "Savoye LET", "Snell Roundhand", cursive'
  c.fillText(title, 192, 97, 315)
  c.beginPath()
  c.moveTo(49, 120)
  c.quadraticCurveTo(180, 114, 334, 118)
  c.stroke()
  c.font = 'italic 32px "Chalkboard SE", Georgia, serif'
  c.fillStyle = '#fcfff2'
  lines.forEach(([dish, price], i) => {
    const y = 170 + i * 62
    c.textAlign = 'left'
    c.fillText(dish, 42, y, 228)
    c.textAlign = 'right'
    c.fillText(price, 341, y)
  })
  c.strokeStyle = '#d6d79a'
  for (const dir of [-1, 1]) {
    c.save()
    c.translate(192, 426)
    c.scale(dir, 1)
    c.beginPath()
    c.moveTo(0, 20)
    c.quadraticCurveTo(51, 31, 109, -20)
    c.stroke()
    for (let i = 0; i < 5; i++) {
      const x = 23 + i * 17
      const y = 23 - (x * x) / 265
      for (const sign of [-1, 1]) {
        c.beginPath()
        c.ellipse(x + 8, y + sign * 9, 11, 4, sign * 0.83 - 0.24, 0, tau)
        c.stroke()
      }
    }
    c.restore()
  }
  for (let i = 0; i < 8000; i++) {
    c.fillStyle = i % 2 ? '#465e5e59' : '#101c1c49'
    c.fillRect(seed() * 384, seed() * 512, seed() * 6, 1.5)
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return new T.MeshStandardMaterial({ map, roughness: 0.81 })
}

function fishShape() {
  // A narrow, spindled body tapering into a forked tail. A silvery flank
  // grades into the dark dorsal stripe and belly in the mesh vertices.
  const body = new T.LatheGeometry(
    [
      [0, -0.48],
      [0.022, -0.35],
      [0.088, -0.16],
      [0.114, 0.08],
      [0.092, 0.26],
      [0.034, 0.39],
      [0, 0.41],
    ].map(([x, y]) => new T.Vector2(x, y)),
    10,
  )
  const coords = body.getAttribute('position')
  const colors = []
  for (let i = 0; i < coords.count; i++) {
    const z = coords.getZ(i)
    const tint = new T.Color(z < -0.04 ? 0x355366 : z > 0.035 ? 0xf2f1dc : 0x8ab9c7)
    colors.push(tint.r, tint.g, tint.b)
  }
  body.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  body.rotateZ(-Math.PI / 2)
  return body
}

export function stalls(scene, materials) {
  let seed = 1911
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const batches = new Map()
  const face = new T.Object3D(),
    part = new T.Object3D()
  function place({ x, z, d, rot }) {
    face.position.set(x + Math.sin(rot) * d * 0.5, 0, z + Math.cos(rot) * d * 0.5)
    face.rotation.y = rot
    face.updateMatrix()
  }
  function add(geometry, mat, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    const k = geometry.id + ':' + mat.id
    if (!batches.has(k)) batches.set(k, { geometry, mat, items: [] })
    part.position.set(x, y, z)
    part.scale.set(w, h, d)
    part.rotation.set(rx, ry, rz)
    part.updateMatrix()
    batches.get(k).items.push({ matrix: part.matrix.clone().premultiply(face.matrix), color: new T.Color(tint) })
  }
  const { wood, metal, plain } = materials
  const box = new T.BoxGeometry(),
    plane = new T.PlaneGeometry()
  const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 16)
  const taper = new T.CylinderGeometry(0.5, 0.35, 1, 16)
  const ball = new T.IcosahedronGeometry(0.5, 0)
  const smooth = new T.SphereGeometry(0.5, 8, 5)
  const leaf = new T.BufferGeometry()
  leaf.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      [
        0, -0.5, 0, -0.49, -0.08, 0, 0.49, -0.08, 0, 0, 0.015, 0.18, -0.36, 0.28, 0.04, 0.36, 0.28, 0.04, 0, 0.5,
        0.18,
      ],
      3,
    ),
  )
  leaf.setIndex([0, 2, 3, 0, 3, 1, 1, 3, 4, 2, 5, 3, 3, 5, 6, 3, 6, 4])
  leaf.computeVertexNormals()
  const green = plain.clone()
  green.side = T.DoubleSide
  const twine = new T.TorusGeometry(0.5, 0.027, 5, 18)
  const stave = new T.LatheGeometry(
    [
      [0, 0],
      [0.43, 0],
      [0.5, 0.5],
      [0.43, 1],
      [0, 1],
    ].map(([x, y]) => new T.Vector2(x, y)),
    18,
  )
  const silver = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.37, roughness: 0.33 })
  const fish = fishShape()
  const chalk = [
    chalkboard(
      'Campanella',
      [
        ['Colazione', '8'],
        ['Brioche', '3'],
        ['Espresso', '2'],
        ['Crostata', '4'],
      ],
      rand,
    ),
    chalkboard(
      'Menu del giorno',
      [
        ['Risotto', '16'],
        ['Insalata', '8'],
        ['Limonata', '4'],
        ['Tiramisù', '6'],
      ],
      rand,
    ),
    chalkboard(
      'Pesce fresco',
      [
        ['Orata', '22'],
        ['Sardine', '9'],
        ['Spigola', '24'],
        ['Cozze', '8'],
      ],
      rand,
    ),
    chalkboard(
      'Aperitivo',
      [
        ['Olive', '4'],
        ['Focaccia', '5'],
        ['Spritz', '8'],
        ['Gelato', '4'],
      ],
      rand,
    ),
  ]
  function menu(x, kind) {
    const z = 0.39
    for (const dir of [-1, 1]) {
      const u = x + 0.291 * dir
      for (const side of [-1, 1]) add(box, wood, oak, u, 0.56, z + 0.09 * side, 0.062, 1.13, 0.057, -side * 0.155)
      add(cylinder, metal, brass, u, 1.023, z + 0.053, 0.029, 0.038, 0.029, Math.PI / 2)
    }
    add(box, wood, oak, x, 0.62, z + 0.076, 0.585, 0.882, 0.061, -0.155)
    add(plane, chalk[kind], 0xffffff, x, 0.626, z + 0.109, 0.518, 0.768, 1, -0.155)
    add(box, wood, oak, x, 1.095, z, 0.683, 0.058, 0.091)
  }

  function pot(x, s) {
    const tint = rand() > 0.5 ? 0xac5134 : 0xc76b48
    const z = 0.35,
      y = 0.42 * s
    add(taper, plain, tint, x, y * 0.5, z, 0.435 * s, y, 0.435 * s)
    add(cylinder, plain, tint, x, y * 0.916, z, 0.48 * s, 0.087 * s, 0.48 * s)
    add(cylinder, plain, 0x47362d, x, y, z, 0.393 * s, 0.035 * s, 0.393 * s)
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4
      const r = s * (0.07 + rand() * 0.085)
      const h = (0.08 + rand() * 0.15) * s
      const u = x + r * Math.sin(a),
        v = z + r * Math.cos(a)
      add(
        leaf,
        green,
        [0x44662d, 0x65843c, 0x879843][i % 3],
        u,
        y + h * 0.71,
        v,
        0.095 * s,
        h * 2.4,
        0.18 * s,
        Math.cos(a) * 0.71,
        a,
        -Math.sin(a) * 0.71,
      )
      if (i % 2 === 0) {
        add(leaf, green, 0x566c34, u, y + h * 0.8, v, 0.032 * s, h * 1.67, 0.059 * s)
        for (let j = 0; j < 4; j++)
          add(
            ball,
            plain,
            [0xc83337, 0xe05c61, 0xf4c7b8][i % 3],
            u + 0.026 * s * Math.cos((j * tau) / 4),
            y + h * 1.68 + 0.007 * (j % 2),
            v + 0.024 * s * Math.sin((j * tau) / 4),
            0.068 * s,
            0.055 * s,
            0.067 * s,
          )
      }
    }
  }

  function barrel(x, y, z, d) {
    const h = d * 1.29
    add(stave, wood, oak, x, y, z, d, h, d)
    for (let i = 0; i < 4; i++) {
      const r = d * (i === 0 || i === 3 ? 0.916 : 0.987)
      add(cylinder, metal, 0x594f49, x, y + h * (0.082 + 0.277 * i), z, r, 0.036, r)
    }
    add(cylinder, wood, walnut, x, y + h + 0.006, z, d * 0.79, 0.015, d * 0.79)
    add(cylinder, metal, brass, x + d * 0.16, y + h + 0.022, z, 0.051, 0.026, 0.051)
  }
  function crate(x, y, z, w, d, h) {
    add(box, wood, oak, x, y + 0.02, z, w, 0.036, d)
    for (const side of [-1, 1]) {
      for (const end of [-1, 1])
        add(
          box,
          wood,
          walnut,
          x + side * (w * 0.5 - 0.039),
          y + h * 0.5,
          z + end * (d * 0.5 - 0.04),
          0.049,
          h,
          0.045,
        )
      for (let k = 0; k < 3; k++) {
        const v = y + ((k + 0.5) * h) / 3
        const c = k === 2 ? oak : 0xe7c296
        add(box, wood, c, x, v, z + side * d * 0.5, w, h * 0.268, 0.026)
        add(box, wood, c, x + side * w * 0.5, v, z, 0.023, h * 0.268, d)
      }
    }
  }

  function seafood(x, y, z, variant) {
    const w = 0.94,
      d = 0.666
    crate(x, y, z, w, d, 0.18)
    const base = y + 0.156
    add(box, plain, 0xb4c1c2, x, base - 0.045, z, w - 0.048, 0.071, d - 0.05)
    for (let i = 0; i < 30; i++) {
      add(
        ball,
        plain,
        i % 3 === 0 ? 0xcddbdc : 0xeff6f1,
        x + (rand() - 0.5) * 0.807,
        base - 0.012,
        z + (rand() - 0.5) * 0.58,
        0.093,
        0.059,
        0.085,
        rand(),
        rand(),
        0,
      )
    }
    if (variant === 3) {
      // Mussels on crushed ice
      for (let i = 0; i < 59; i++) {
        const a = i * 2.39,
          r = 0.42 * Math.sqrt(i / 60)
        const u = x + r * Math.cos(a),
          v = z + r * 0.64 * Math.sin(a)
        const b = base + 0.02 + (1 - r / 0.42) * 0.097
        add(smooth, metal, i % 2 ? 0x27434c : 0x243140, u, b, v, 0.135, 0.052, 0.074, 0.185, a, 0.29)
        add(smooth, plain, 0xe3924f, u, b + 0.01, v, 0.127, 0.029, 0.071, 0.24, a, 0.29)
        add(smooth, metal, 0x273341, u, b + 0.025, v, 0.132, 0.039, 0.074, 0.63, a, 0.29)
      }
      return
    }
    for (let i = 0; i < 6; i++) {
      const u = x + ((i % 2) - 0.5) * 0.41,
        v = z + (Math.floor(i / 2) - 1) * 0.188
      const length = 0.34 + rand() * 0.053
      const a = (rand() - 0.5) * 0.2 + (variant === 1 ? Math.PI : 0)
      const c = Math.cos(a),
        s = Math.sin(a)
      const tint = [0xe7efff, 0xffd1af, 0xbdeaff][variant]
      add(fish, silver, tint, u, base + 0.029, v, length, length * 0.74, length * 1.34, 0, a)
      for (const dir of [-1, 1]) {
        add(
          ball,
          plain,
          0x566b70,
          u - c * length * 0.445,
          base + 0.033,
          v + s * length * 0.445 + dir * length * 0.068,
          0.084,
          0.022,
          0.034,
          0,
          a + dir * 0.62,
        )
      }
      add(ball, plain, 0x292628, u + c * length * 0.245, base + 0.058, v - s * length * 0.245, 0.019, 0.018, 0.019)
    }
    for (let i = 0; i < 3; i++)
      add(smooth, plain, 0xffc835, x - 0.26 + i * 0.238, base + 0.082, z + 0.25, 0.083, 0.065, 0.07)
  }
  function basket(x, y, z) {
    // Stack coils of wicker between uprights, then fill with local citrus.
    add(taper, wood, oak, x, y + 0.108, z, 0.508, 0.215, 0.508)
    for (let i = 0; i < 9; i++) {
      const r = 0.394 + i * 0.017
      add(twine, plain, i % 2 ? 0xc08545 : 0xd79d5c, x, y + 0.019 + i * 0.024, z, r, r, r, -Math.PI / 2)
    }
    for (let i = 0; i < 15; i++) {
      const a = (i * tau) / 15
      add(
        box,
        wood,
        oak,
        x + 0.232 * Math.cos(a),
        y + 0.113,
        z + 0.232 * Math.sin(a),
        0.016,
        0.219,
        0.018,
        0.31 * Math.sin(a),
        0,
        -0.31 * Math.cos(a),
      )
      const r = i < 10 ? 0.184 : 0.087
      add(
        smooth,
        plain,
        i % 3 ? 0xfbc43a : 0xf8ea56,
        x + Math.cos(a) * r,
        y + (i < 10 ? 0.237 : 0.295),
        z + Math.sin(a) * r,
        0.11,
        0.091,
        0.109,
      )
    }
    add(smooth, plain, 0xffe354, x, y + 0.353, z, 0.116, 0.094, 0.101)
  }
  function fishmonger() {
    for (let i = 0; i < 4; i++) {
      const x = -5.97 + i * 1.015
      for (const side of [-1, 1])
        for (const end of [-1, 1])
          add(box, wood, oak, x + side * 0.398, 0.386, 0.557 + end * 0.302, 0.077, 0.772, 0.074)
      add(box, wood, oak, x, 0.768, 0.563, 1.015, 0.066, 0.809)
      for (let j = 0; j < 4; j++)
        add(box, wood, j % 2 ? oak : 0xe3c5a1, x, 0.195 + j * 0.161, 0.871, 0.978, 0.15, 0.057)
      seafood(x, 0.799, 0.554, i)
    }
    barrel(-1.96, 0, 0.58, 0.587)
    basket(-1.96, 0.778, 0.58)
    barrel(4.3, 0, 0.65, 0.655)
    for (let i = 0; i < 3; i++) crate(5.11, i * 0.322, 0.52, 0.74, 0.6, 0.32)
    basket(5.11, 0.968, 0.52)
    crate(5.94, 0, 0.546, 0.718, 0.607, 0.333)
    crate(5.94, 0.336, 0.546, 0.718, 0.607, 0.333)
    barrel(5.94, 0.67, 0.539, 0.468)
    for (let i = 0; i < 3; i++) {
      const x = -6.184 + i * 0.19,
        y = 1.83 - 0.073 * i
      add(box, plain, 0xb1956c, x, (y + 2.72) * 0.5, 0.49, 0.011, 2.72 - y, 0.011)
      add(smooth, plain, i % 2 ? 0xe56f39 : 0xbf563e, x, y, 0.49, 0.141, 0.235, 0.14)
      add(cylinder, plain, 0xf2e8d8, x, y, 0.49, 0.147, 0.049, 0.147)
    }
    menu(-1.148, 2)
  }
  for (const b of buildings) {
    const x = b.w * 0.5
    if (b.kind === 'inn') {
      place(b)
      menu(-1.965, 0)
      for (const dir of [-1, 1]) {
        pot(dir * 1.455, 1)
        pot(dir * (x - 0.84), 0.95)
      }
    } else if (b.kind === 'market') {
      place(b)
      fishmonger()
    } else if (b.kind === 'workshop') {
      place(b)
      for (const dir of [-1, 1]) {
        barrel(dir * (x - 0.83), 0, 0.336, 0.392)
        crate(dir * (x - 1.57), 0, 0.32, 0.76, 0.417, 0.355)
        crate(dir * (x - 1.57), 0.36, 0.32, 0.76, 0.417, 0.355)
      }
    } else if (b.kind === 'shop') {
      place(b)
      const sign = rand() < 0.5 ? -1 : 1
      menu(sign * (x - 0.935), rand() > 0.5 ? 3 : 1)
      pot(-sign * (x - 0.892), 0.88)
      pot(-sign * (x - 1.385), 0.655)
    }
  }
  for (const { geometry, mat, items } of batches.values()) {
    const mesh = new T.InstancedMesh(geometry, mat, items.length)
    mesh.name = 'windbell-shops'
    mesh.castShadow = mesh.receiveShadow = true
    for (const [i, { matrix, color }] of items.entries()) {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, color)
    }
    scene.add(mesh)
  }
}
