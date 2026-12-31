import * as T from '/three.module.min.js'
import { paint } from './textures.js'

const { sin, cos, PI, max, abs } = Math
const { lerp } = T.MathUtils

// Shell rings in metres, from the rolled neck opening to the crown.
// [back height, half width, tail, nose, chin drop]. +Z faces the chase camera.
const rings = [
  [-0.043, 0.124, 0.11, -0.169, 0.069],
  [-0.036, 0.137, 0.128, -0.192, 0.078],
  [-0.021, 0.144, 0.144, -0.202, 0.07],
  [0.0, 0.149, 0.157, -0.202, 0.05],
  [0.02, 0.152, 0.165, -0.197, 0.028],
  [0.046, 0.154, 0.173, -0.186, 0.018],
  [0.077, 0.155, 0.177, -0.175, 0.006],
  [0.109, 0.151, 0.174, -0.165, 0.001],
  [0.136, 0.144, 0.166, -0.15, 0],
  [0.159, 0.134, 0.15, -0.131, 0],
  [0.181, 0.117, 0.131, -0.107, 0],
  [0.198, 0.092, 0.103, -0.083, 0],
  [0.212, 0.064, 0.076, -0.053, 0],
  [0.22, 0.035, 0.049, -0.025, 0],
  [0.223, 0.0, 0.012, 0.012, 0],
]
function profile(angle, row, lift = 0) {
  const i = Math.min(Math.floor(row), rings.length - 2)
  const [h, r, tail, nose, drop] = rings[i].map((n, j) => lerp(n, rings[i + 1][j], row - i))
  const z = cos(angle),
    front = max(0, -z)
  return [
    sin(angle) * (r + lift) * (1 - 0.08 * front * front),
    h - drop * front,
    lerp(nose, tail, (1 + z) * 0.5) + lift * z,
  ]
}

// The rear number sits on the centreline at u=.5, just below the extractor.
function lacquer(team, number) {
  const map = paint(768, 384, (c) => {
    c.fillStyle = team
    c.fillRect(0, 0, 768, 384)
    c.translate(384, 0)
    const dark = '#10151d',
      silver = '#e1e1d8'
    function panel(color, path) {
      c.fillStyle = color
      c.fill(new Path2D(path))
    }
    for (const d of [1, -1]) {
      c.save()
      c.scale(d, 1)
      panel(dark, 'M-1 0H55L23 84 47 153 114 116 62 218 19 243H-1Z')
      panel('#454e57', 'M-1 0H3L14 40 4 89H-1Z')
      panel(silver, 'M62 2L32 81 52 140 55 128 39 76Z')
      panel('#373e49', 'M8 19L20 0 7 86 22 186 9 171Z')
      panel(dark, 'M41 265L186 116 324 201 248 224 151 212Z')
      panel(silver, 'M99 236L195 145 245 179 195 165Z')
      panel(dark, 'M-1 329L148 257 199 266 301 235 203 306 56 348H-1Z')
      panel(silver, 'M4 322L195 224 145 268 81 295Z')
      panel('#434958', 'M26 372L227 298 170 342Z')
      panel(dark, 'M236 361L355 276 308 345Z')
      panel(dark, 'M295 277L359 268 349 275 304 282Z')
      panel('#303949', 'M2 253L49 242 29 255 8 265Z')
      panel(silver, 'M93 311L203 267 166 284Z')
      panel(silver, 'M68 223L118 144 102 178Z')
      panel('#252936', 'M320 321L384 299V351L364 338Z')
      c.restore()
    }
    c.textAlign = 'center'
    c.fillStyle = silver
    c.font = 'italic 1000 48px "Arial Black",sans-serif'
    c.fillText(number, -3, 228, 79)
    c.fillStyle = dark
    c.fillRect(-384, 353, 768, 31)
    c.fillRect(-384, 280, 768, 3)
    for (const x of [-384, 384]) {
      c.fillStyle = dark
      c.fillRect(x - 27, 252, 54, 43)
      c.fillStyle = '#525966'
      for (let i = 0; i < 4; i++) c.fillRect(x - 23, 257 + i * 10, 46, 3)
    }
    const shade = c.createLinearGradient(0, 274, 0, 384)
    shade.addColorStop(0, '#13151c00')
    shade.addColorStop(1, '#13151cc9')
    c.fillStyle = shade
    c.fillRect(-384, 274, 768, 110)
  })
  map.wrapT = T.ClampToEdgeWrapping
  return map
}

// Each family of panels shares a draw call, including small vents and visor pivots.
function panels(material) {
  const vertices = [],
    uv = [],
    colors = [],
    triangles = [],
    seams = []
  function grid(nx, ny, point, color = '#ffffff', closed = false) {
    const c = new T.Color(color)
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const n = vertices.length / 3,
          u = i / nx,
          v = j / ny
        vertices.push(...point(u, v))
        uv.push(u, v)
        if (material.vertexColors) colors.push(c.r, c.g, c.b)
        if (i && j) triangles.push(n - nx - 2, n - nx - 1, n, n - nx - 2, n, n - 1)
        if (closed && i === nx) seams.push([n - nx, n])
      }
    }
  }
  function finish() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    if (material.vertexColors) g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setIndex(triangles)
    g.computeVertexNormals()
    const n = g.attributes.normal,
      v = new T.Vector3(),
      other = new T.Vector3()
    for (const [a, b] of seams) {
      v.fromBufferAttribute(n, a).add(other.fromBufferAttribute(n, b)).normalize()
      for (const i of [a, b]) n.setXYZ(i, v.x, v.y, v.z)
    }
    const mesh = new T.Mesh(g, material)
    mesh.receiveShadow = mesh.castShadow = true
    return mesh
  }
  return { grid, finish }
}

function buildHelmet() {
  const shell = panels(
    new T.MeshPhysicalMaterial({
      metalness: 0.14,
      roughness: 0.3,
      clearcoat: 0.8,
      clearcoatRoughness: 0.18,
    }),
  )
  shell.grid(
    48,
    rings.length - 1,
    (u, v) => profile((u - 0.5) * 2 * PI, v * (rings.length - 1)),
    undefined,
    true,
  )

  const trim = panels(
    new T.MeshStandardMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      metalness: 0.19,
      roughness: 0.46,
    }),
  )
  const black = '#090c10',
    carbon = '#232833'
  trim.grid(48, 2, (u, v) => profile((u - 0.5) * 2 * PI, 1.03 * v, 0.0018), black, true)
  trim.grid(
    48,
    1,
    (u, v) => {
      const [x, y, z] = profile((u - 0.5) * 2 * PI, 0, 0.0018)
      return [x * v, y * v, z * v]
    },
    black,
    true,
  )

  // A swept lip over a recessed rear extractor.
  for (const d of [-1, 1]) {
    trim.grid(14, 2, (u, v) => profile(d * (0.045 + 0.56 * u), 7.05 + v * 0.57 + 0.19 * u, 0.002), black)
    for (const u of [0.21, 0.38, 0.55]) {
      trim.grid(2, 1, (t, v) => profile(d * (u + 0.025 * t), 7.01 + v * 0.65 + 0.31 * u, 0.003), '#414553')
    }
  }
  trim.grid(
    28,
    3,
    (u, v) => {
      const f = 2 * u - 1,
        inset = 1 - f ** 4
      const [x, y, z] = profile(f * 0.735, 7.61 + v * 0.75 + 0.26 * abs(f), 0.001)
      return [x, y, z + inset * lerp(0.021, 0, v)]
    },
    carbon,
  )
  trim.grid(
    28,
    1,
    (u, v) => {
      const f = 2 * u - 1
      const [x, y, z] = profile(f * 0.735, 7.61 + 0.26 * abs(f), 0.001)
      return [x, y - 0.002 * (1 - v), z + (1 - f ** 4) * 0.021 * v]
    },
    black,
  )

  // Curved shield narrows above the hinge and stands proud of the rubber seal.
  function shield(u, v, seal) {
    const f = 2 * u - 1,
      t = f * f
    return profile(
      PI + f * (seal ? 1.56 : 1.49),
      lerp(4.12 + 1.15 * t, 7.91 - 0.99 * t, v),
      seal ? 0.005 : 0.01 + 0.006 * sin(PI * v),
    )
  }
  trim.grid(32, 6, (u, v) => shield(u, -0.041 + v * 1.092, true), black)
  for (const d of [-1, 1]) {
    for (const [r, x, tint] of [
      [0.027, 0.162, black],
      [0.02, 0.164, carbon],
      [0.009, 0.165, '#7d8391'],
      [0.005, 0.166, black],
    ]) {
      trim.grid(
        16,
        1,
        (u, v) => [d * x, 0.068 + r * v * cos(2 * PI * u), 0.002 + r * v * sin(2 * PI * u)],
        tint,
      )
    }
    trim.grid(8, 4, (u, v) => profile(PI + d * (u * 0.37 + 0.08), 2.65 + 0.5 * u + 0.63 * v, 0.002), black)
    trim.grid(8, 5, (u, v) => profile(PI + d * (u * 0.32 + 0.33 + 0.18 * v), 8.33 + 1.48 * v, 0.004), carbon)
    trim.grid(8, 2, (u, v) => profile(PI + d * (u * 0.27 + 0.34 + 0.18 * v), 8.38 + 0.43 * v, 0.006), black)
  }
  const visor = panels(
    new T.MeshPhysicalMaterial({
      color: '#345975',
      metalness: 0.91,
      roughness: 0.13,
      clearcoat: 1,
      clearcoatRoughness: 0.09,
      envMapIntensity: 1.38,
    }),
  )
  visor.grid(36, 8, (u, v) => shield(u, v, false))
  const drops = []
  for (let j = 0; j < 40; j++) {
    const u = (j * 0.618) % 1
    const p = shield(0.1 + 0.8 * u, 0.5 + 0.43 * Math.sin(j * 33), false)
    p[2] -= 0.004
    drops.push(p)
  }
  return { shell: shell.finish(), trim: trim.finish(), visor: visor.finish(), drops }
}

// Geometry and hardware stay identical across the grid. Paint is rider-specific.
let parts
export function racingHelmet(parent, color, number) {
  parts ??= buildHelmet()
  const shell = parts.shell.clone()
  shell.material = parts.shell.material.clone()
  shell.material.map = lacquer(color, number)
  const beads = new T.InstancedMesh(
    new T.SphereGeometry(1, 6, 4),
    new T.MeshStandardMaterial({ color: '#b7e5fc', roughness: 0.06, metalness: 0.58, transparent: true }),
    parts.drops.length,
  )
  const dot = new T.Object3D()
  parts.drops.forEach((point, i) => {
    dot.position.fromArray(point)
    dot.scale.setScalar(0.002 + (0.004 * (i % 5)) / 4)
    dot.scale.y *= 1.5
    dot.updateMatrix()
    beads.setMatrixAt(i, dot.matrix)
  })
  parent.add(shell, parts.trim.clone(), parts.visor.clone(), beads)
  return (wet) => {
    beads.visible = wet > 0.02
    beads.material.opacity = 0.88 * wet
  }
}
