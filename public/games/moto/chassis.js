import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'
import { attachment, flexMesh, shellAt } from './flex.js'
import { damageUpdates, dentBike, forkBend, fragment } from './damage.js'

const { PI, sin, cos } = Math
const axis = new T.Vector3(0, 1, 0)
const v = (a) => new T.Vector3(...a)

// Base colour (sRGB), roughness, metalness, emission and varnish coverage.
// One texel per finish lets the whole chassis share a single draw call.
const finishes = {
  lacquer: [null, 0.325, 0.42, 0, 0.96],
  trim: [0xe2dfd4, 0.35, 0.24, 0, 0.64],
  seat: [0x27272c, 0.79, 0],
  housing: [0x141419, 0.52, 0],
  vent: [0x07070a, 0.92, 0],
  shield: [0x131e2a, 0.17, 0.38, 0, 0.88],
  alloy: [0x555459, 0.38, 0.76],
  steel: [0xbbb9b6, 0.29, 0.91],
  rim: [0x2c2a2f, 0.35, 0.65],
  edge: [0xedeae4, 0.2, 0.87],
  titanium: [0xa89c91, 0.31, 0.87],
  bronze: [0xae7651, 0.39, 0.67],
  fork: [0xe89c39, 0.27, 0.68],
  carbon: [0x292932, 0.44, 0.18, 0, 0.45],
  glass: [0x47040a, 0.195, 0.13, 0x620006, 0.98],
  lamp: [0xbecad2, 0.21, 0.48, 0xe7f5ff],
}
const keys = Object.keys(finishes)
function strip(values, srgb = true) {
  const tex = new T.DataTexture(
    new Uint8Array(values.flatMap((value) => [value >> 16, value >> 8, value, 255])),
    values.length,
    1,
  )
  if (srgb) tex.colorSpace = T.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}
const surface = strip(
  Object.values(finishes).map(
    ([, rough, metal, , coat = 0]) =>
      (Math.round(coat * 255) << 16) | (Math.round(rough * 255) << 8) | Math.round(metal * 255),
  ),
  false,
)
const lights = strip(Object.values(finishes).map((row) => row[3] || 0))

function sculpt() {
  const positions = [],
    normals = [],
    uv = [],
    machining = [],
    indices = []
  function add(shape, finish, pos, rot, scale) {
    shape.applyMatrix4(
      new T.Matrix4().compose(
        v(pos),
        rot?.isQuaternion ? rot : new T.Quaternion().setFromEuler(new T.Euler(...rot)),
        v(scale),
      ),
    )
    const start = positions.length / 3
    const p = shape.attributes.position,
      n = shape.attributes.normal
    const u = (keys.indexOf(finish) + 0.5) / keys.length
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i))
      normals.push(n.getX(i), n.getY(i), n.getZ(i))
      uv.push(u, 0.5)
      // Preserve lathe coordinates through merging and crash deformation.
      const tex = shape.attributes.uv
      machining.push(tex?.getX(i) ?? p.getX(i), tex?.getY(i) ?? p.getZ(i))
    }
    for (let i = 0; i < (shape.index?.count ?? p.count); i++)
      indices.push(start + (shape.index?.getX(i) ?? i))
    shape.dispose()
  }
  return {
    box: (f, pos, size, rot = []) => add(new T.BoxGeometry(), f, pos, rot, size),
    oval: (f, pos, size, rot = []) => add(new T.SphereGeometry(1, 14, 9), f, pos, rot, size),
    bar(f, a, b, r, top = r, sides = 12) {
      const dir = v(b).sub(v(a))
      add(
        new T.CylinderGeometry(top, r, dir.length(), sides),
        f,
        v(a).lerp(v(b), 0.5).toArray(),
        new T.Quaternion().setFromUnitVectors(axis, dir.normalize()),
        [1, 1, 1],
      )
    },
    hoop(f, x, r, tube, depth = 1) {
      add(new T.TorusGeometry(r, tube, 6, 40), f, [x, 0, 0], [0, PI / 2, 0], [1, 1, depth])
    },
    // A turned profile can roll over the rim and back into an open bore.
    lathe(f, a, b, rows) {
      const dir = v(b).sub(v(a))
      const path = rows.map(([t, radius]) => new T.Vector2(radius, t * dir.length()))
      add(
        new T.LatheGeometry(path, 24),
        f,
        a,
        new T.Quaternion().setFromUnitVectors(axis, dir.normalize()),
        [1, 1, 1],
      )
    },
    // Longitudinal sections specified as z, centre height, half-width and half-depth.
    // Across the tail the same form runs left to right, curving into the cowl.
    shell(f, rows, transverse = false) {
      const p = [],
        idx = [],
        uv = [],
        sides = transverse ? 12 : 28
      const curve = (n) => Math.sign(n) * Math.abs(n) ** 0.69
      for (const [z, y, w, h, depth = 0] of rows) {
        const off = p.length / 3
        for (let j = 0; j < sides; j++) {
          const a = ((j + 0.5) * 2 * PI) / sides
          p.push(w * curve(cos(a)) - depth, y + h * curve(sin(a)), z)
          if (transverse) uv.push(Math.abs(z), curve(sin(a)))
          const k = off + j,
            l = off + ((j + 1) % sides)
          if (off) idx.push(k - sides, l - sides, k, l - sides, l, k)
        }
      }
      const end = p.length / 3 - sides
      for (let j = 1; j < sides - 1; j++) idx.push(0, j + 1, j, end, end + j, end + j + 1)
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
      if (transverse) {
        g.rotateY(PI / 2)
        g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      }
      g.setIndex(idx)
      g.computeVertexNormals()
      add(g, f, [0, 0, 0], [], [1, 1, 1])
    },
    finish() {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      g.setAttribute('machining', new T.Float32BufferAttribute(machining, 2))
      g.setIndex(indices)
      return g
    },
  }
}

// The tread and bump share the same groove pattern. The centre is worn smooth
// and dusty, with dark shoulders and narrow sidewalls on the front wheel.
function rubber() {
  const rand = seeded(341)
  return paint(256, 1024, (c, w, h) => {
    const grain = c.createImageData(w, h)
    for (let x = 0; x < w; x++) {
      const offset = Math.abs(x - w / 2) / (w / 2)
      const base = 19 + 33 * Math.exp(-offset * offset * 6) + rand() * 8 + 4 * cos(137 * offset)
      for (let y = 0; y < h; y++) {
        const n = base + rand() * 19 - 9
        grain.data.set([n, n - 1, n, 255], (y * w + x) * 4)
      }
    }
    c.putImageData(grain, 0, 0)
    for (const d of [-1, 1]) {
      c.save()
      c.translate(w / 2, d === 1 ? 22 : 0)
      c.scale(d, 1)
      for (let y = -64; y < h + 64; y += 64) {
        c.beginPath()
        c.moveTo(10, y)
        c.bezierCurveTo(35, y + 16, 42, y + 58, 82, y + 65)
        c.moveTo(43, y + 3)
        c.quadraticCurveTo(62, y + 31, 76, y + 33)
        c.lineCap = 'round'
        c.lineWidth = 8
        c.strokeStyle = '#565354'
        c.stroke()
        c.lineWidth = 6
        c.strokeStyle = '#0a090b'
        c.stroke()
      }
      // Double bead ridges, moulded sidewall lettering and the fine ribs
      // separating the tread compound from the carcass.
      c.fillStyle = '#393838'
      for (const x of [86, 89, 114, 118]) c.fillRect(x, -22, 1, h + 22)
      for (let y = -22; y < h; y += 6) c.fillRect(81, y, 4, 1)
      c.restore()
      c.save()
      c.translate(w / 2 + d * 102, h / 2)
      c.rotate((d * PI) / 2)
      c.font = 'bold 13px sans-serif'
      c.textAlign = 'center'
      c.fillStyle = '#525153'
      for (const x of [-384, -128, 128, 384]) {
        c.fillText('SIERRA   //   SPORT', x, 4)
        c.fillRect(x + 92, 0, 59, 2)
      }
      c.restore()
    }
  })
}

// The two wheels can spin down at different rates after a fall. Share the
// tread texture, but integrate it over each tyre's own rolling distance.
function compound(map) {
  const material = new T.MeshStandardMaterial({ map, bumpMap: map })
  const sweep = { value: 0 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.treadSweep = sweep
    shader.fragmentShader =
      'uniform float treadSweep;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      vec2 footprint = fwidth(vMapUv);
      diffuseColor *= textureGrad(map, vMapUv, vec2(footprint.x, 0.), vec2(0., max(footprint.y,treadSweep)));
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      float shoulder=smoothstep(.14,.37,abs(vMapUv.x-.5));
      float groove=1.-smoothstep(.003,.01,diffuseColor.g);
      float roughnessFactor=roughness-.18*shoulder+.19*groove;
    `,
        )
  }
  return {
    material,
    update(speed, wet) {
      sweep.value = Math.abs(speed) / (2 * PI * 0.328 * 1150)
      material.roughness = 0.69 - wet * 0.29
      material.bumpScale = 0.012 / (1 + 88 * sweep.value)
      material.color.setScalar(1 - wet * 0.41)
    },
  }
}

// Shared linear detail map. Mip filtering removes subpixel brush marks and
// metallic flakes from the wide camera without shimmer as the wheel turns.
function detailMap() {
  const rand = seeded(127)
  const tex = paint(256, 256, (c, w, h) => {
    const tile = c.createImageData(w, h)
    for (let y = 0; y < h; y++) {
      const band = rand() * 0.56 + 0.24
      for (let x = 0; x < w; x++) {
        const lathe = band + 0.38 * (rand() - 0.5)
        const hole = Math.hypot((x % 16) - 7.5, (y % 16) - 7.5)
        const grain = 0.54 + 0.33 * (rand() - 0.5) - 0.31 * (1 - T.MathUtils.smoothstep(hole, 1.5, 3))
        tile.data.set([lathe * 255, rand() * 255, grain * 255, 255], 4 * (y * w + x))
      }
    }
    c.putImageData(tile, 0, 0)
  })
  tex.colorSpace = T.NoColorSpace
  return tex
}

function tire(rear) {
  const p = [],
    uv = [],
    idx = []
  const half = [
    [0, 0.328],
    [0.38, 0.324],
    [0.66, 0.315],
    [0.83, 0.302],
    [0.96, 0.285],
    [1, 0.267],
    [1.004, 0.257],
    [0.98, 0.236],
    [0.85, 0.208],
  ]
  const profile = [
    ...half
      .slice(1)
      .reverse()
      .map(([x, r]) => [-x, r]),
    ...half,
  ]
  const n = profile.length
  for (let i = 0; i <= 64; i++) {
    const a = (i * PI) / 32
    for (const [j, [x, r]] of profile.entries()) {
      const k = p.length / 3
      p.push(x * (rear ? 0.1 : 0.071), r * sin(a), r * cos(a))
      uv.push(j / (n - 1), i / 64)
      if (i && j) idx.push(k - n - 1, k - n, k, k - n - 1, k, k - 1)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  // The texture wraps once per turn. Keep the highlight continuous at the UV seam.
  const normal = g.attributes.normal
  for (let j = 0; j < n; j++) {
    const end = normal.count - n + j
    const sum = new T.Vector3()
      .fromBufferAttribute(normal, j)
      .add(new T.Vector3().fromBufferAttribute(normal, end))
      .normalize()
    normal.setXYZ(j, sum.x, sum.y, sum.z)
    normal.setXYZ(end, sum.x, sum.y, sum.z)
  }
  return g
}

function wheel(rear) {
  const b = sculpt()
  const width = rear ? 0.072 : 0.053
  b.hoop('rim', 0, 0.205, 0.014, width / 0.012)
  for (const d of [-1, 1]) {
    b.hoop('rim', d * width, 0.213, 0.009)
    b.hoop('lacquer', d * (width + 0.008), 0.215, 0.0038)
    b.hoop('steel', d * 0.05, rear ? 0.098 : 0.14, 0.016, 0.27)
    for (let j = 0; j < 6; j++) {
      const a = (j * PI) / 3
      b.bar(
        'alloy',
        [0, 0.033 * sin(a), 0.033 * cos(a)],
        [d * 0.038, 0.203 * sin(a + 0.29), 0.203 * cos(a + 0.29)],
        0.023,
        0.009,
        6,
      )
      b.bar(
        'rim',
        [d * 0.05, 0.032 * sin(a), 0.032 * cos(a)],
        [d * 0.05, (rear ? 0.094 : 0.137) * sin(a - 0.2), (rear ? 0.094 : 0.137) * cos(a - 0.2)],
        0.013,
        0.007,
        5,
      )
    }
  }
  b.bar('steel', [-0.125, 0, 0], [0.125, 0, 0], 0.04)
  return b.finish()
}

// The stainless lip doubles back inside the carbon end cap. Inner faces
// run in reverse axial order so that the bore is visible from the rear.
function exhaust(f, d) {
  const point = (t, dx = 0, dy = 0) => [
    d * (0.286 - 0.014 * t) + dx,
    0.365 + 0.176 * t + 0.927 * dy,
    0.38 + 0.435 * t - 0.375 * dy,
  ]
  const tube = (m, ...rows) => f.lathe(m, point(0), point(1), rows)
  f.bar('bronze', [d * 0.135, 0.209, -0.183], point(0.025), 0.031)
  tube('titanium', [0, 0.03], [0.11, 0.072], [0.14, 0.076], [0.76, 0.08])
  tube('carbon', [0.754, 0.08], [0.79, 0.082], [0.87, 0.079], [0.945, 0.067], [0.964, 0.06], [0.964, 0.045])
  tube('edge', [0.946, 0.051], [0.986, 0.05], [1, 0.048], [1, 0.044])
  tube('alloy', [1, 0.044], [0.992, 0.041], [0.935, 0.04])
  tube('vent', [0.935, 0.04], [0.76, 0.039], [0.76, 0])
  for (const t of [0.14, 0.48, 0.753]) {
    const r = 0.078 + t * 0.006
    tube('steel', [t - 0.01, r - 0.004], [t, r], [t + 0.027, r], [t + 0.036, r - 0.003])
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3
    const bolt = (t) => point(t, 0.057 * cos(a), 0.057 * sin(a))
    f.bar('titanium', bolt(0.955), bolt(0.973), 0.0045, 0.004, 6)
  }
  const lug = point(0.5, 0, 0.09)
  f.bar('alloy', point(0.5, 0, 0.072), lug, 0.019, 0.016, 6)
  f.bar('alloy', [d * 0.18, 0.716, 0.452], lug, 0.021, 0.014, 6)
  f.bar('rim', [d * 0.17, 0.769, 0.662], lug, 0.019, 0.012, 6)
  f.bar('steel', lug, point(0.5, d * 0.022, 0.09), 0.011, 0.01, 6)
}

// Independent left and right smoked lenses sit in a recessed carrier.
// The shell stores the lens height in its own coordinates for the light guides.
function taillight(frame, lamp, d) {
  const rows = [
    [0.004, 0.919, 0.024, 0.016, 0.922],
    [0.016, 0.921, 0.03, 0.03, 0.924],
    [0.078, 0.931, 0.031, 0.031, 0.918],
    [0.138, 0.95, 0.026, 0.025, 0.902],
    [0.169, 0.966, 0.019, 0.017, 0.884],
    [0.185, 0.977, 0.009, 0.004, 0.87],
  ]
  if (d < 0) rows.reverse()
  frame.shell(
    'carbon',
    rows.map(([x, y, w, h, z]) => [d * x, y, w + 0.01, h + 0.009, z - 0.02]),
    true,
  )
  lamp.shell(
    'glass',
    rows.map(([x, ...profile]) => [d * x, ...profile]),
    true,
  )
}

function fairing() {
  const f = sculpt(),
    bars = sculpt(),
    sides = []
  f.shell('rim', [
    [-0.52, 0.37, 0.19, 0.13],
    [-0.15, 0.43, 0.235, 0.22],
    [0.29, 0.44, 0.181, 0.16],
  ])
  f.shell('housing', [
    [-0.5, 0.34, 0.149, 0.105],
    [-0.28, 0.343, 0.268, 0.166],
    [0.012, 0.264, 0.241, 0.101],
    [0.24, 0.25, 0.19, 0.047],
  ])
  f.shell('lacquer', [
    [-0.62, 0.55, 0.105, 0.11],
    [-0.43, 0.54, 0.25, 0.22],
    [0.16, 0.33, 0.235, 0.14],
    [0.34, 0.26, 0.16, 0.05],
  ])
  f.shell('lacquer', [
    [-0.57, 0.81, 0.15, 0.12],
    [-0.3, 0.84, 0.315, 0.21],
    [0.04, 0.81, 0.274, 0.16],
    [0.2, 0.77, 0.17, 0.06],
  ])
  f.shell('seat', [
    [-0.19, 0.765, 0.26, 0.045],
    [0.24, 0.773, 0.236, 0.07],
    [0.4, 0.848, 0.219, 0.053],
    [0.515, 0.923, 0.203, 0.057],
    [0.63, 0.969, 0.181, 0.048],
    [0.712, 0.997, 0.158, 0.043],
    [0.764, 1.008, 0.135, 0.037],
    [0.799, 1.012, 0.109, 0.031],
    [0.816, 1.013, 0.087, 0.023],
    [0.827, 1.01, 0.062, 0.011],
  ])
  f.shell('carbon', [
    [0.16, 0.697, 0.23, 0.074],
    [0.48, 0.713, 0.234, 0.041],
    [0.84, 0.87, 0.157, 0.062],
    [0.893, 0.925, 0.153, 0.036],
  ])
  f.shell('lacquer', [
    [0.1, 0.721, 0.255, 0.076],
    [0.45, 0.78, 0.258, 0.098],
    [0.6, 0.851, 0.243, 0.096],
    [0.727, 0.911, 0.229, 0.094],
    [0.812, 0.953, 0.214, 0.069],
    [0.867, 0.978, 0.196, 0.048],
    [0.9, 0.986, 0.166, 0.036],
    [0.923, 0.988, 0.125, 0.028],
    [0.944, 0.99, 0.067, 0.011],
    [0.948, 0.99, 0.036, 0.006],
  ])
  f.shell('carbon', [
    [0.566, 0.966, 0.185, 0.016],
    [0.668, 0.984, 0.165, 0.034],
    [0.776, 1.002, 0.134, 0.018],
    [0.81, 1.006, 0.109, 0.014],
    [0.842, 1.004, 0.089, 0.014],
  ])
  // Front cowl, intake, smoked screen and wheel hugger.
  f.shell('lacquer', [
    [-1.004, 0.818, 0.073, 0.023],
    [-0.851, 0.866, 0.248, 0.104],
    [-0.64, 0.873, 0.29, 0.164],
    [-0.52, 0.715, 0.276, 0.135],
  ])
  f.shell('vent', [
    [-1.01, 0.824, 0.06, 0.016],
    [-0.967, 0.851, 0.092, 0.027],
    [-0.8, 0.87, 0.128, 0.06],
  ])
  f.shell('shield', [
    [-0.936, 0.872, 0.055, 0.012],
    [-0.745, 1.035, 0.168, 0.04],
    [-0.568, 1.138, 0.185, 0.017],
  ])
  f.shell('lacquer', [
    [-1.04, 0.517, 0.063, 0.029],
    [-0.88, 0.647, 0.109, 0.021],
    [-0.74, 0.68, 0.106, 0.027],
    [-0.634, 0.658, 0.107, 0.022],
    [-0.51, 0.599, 0.07, 0.03],
  ])
  f.shell('carbon', [
    [0.386, 0.508, 0.105, 0.018],
    [0.531, 0.64, 0.119, 0.029],
    [0.7, 0.674, 0.115, 0.014],
    [0.803, 0.67, 0.084, 0.008],
  ])
  f.box('rim', [0, 0.783, 0.862], [0.208, 0.126, 0.018], [-0.34, 0, 0])
  for (const d of [-1, 1]) {
    const pipe = sculpt(),
      lamp = sculpt()
    // Swingarm and fork, trailing brake caliper and axle ends.
    f.bar('alloy', [d * 0.137, 0.32, 0.72], [d * 0.191, 0.46, 0.02], 0.046, 0.075, 7)
    f.bar('steel', [d * 0.14, 0.32, 0.72], [d * 0.173, 0.54, 0.145], 0.016, 0.033)
    f.bar('steel', [d * 0.161, 0.328, 0.72], [d * 0.192, 0.328, 0.72], 0.026, 0.025, 6)
    f.bar('rim', [d * 0.191, 0.328, 0.72], [d * 0.196, 0.328, 0.72], 0.011)
    f.bar('fork', [d * 0.115, 0.341, -0.747], [d * 0.126, 0.951, -0.485], 0.033, 0.042)
    f.bar('steel', [d * 0.115, 0.33, -0.747], [d * 0.115, 0.49, -0.683], 0.042)
    f.box('bronze', [d * 0.078, 0.41, -0.61], [0.079, 0.145, 0.073], [0.46, 0, 0])
    bars.bar('housing', [d * 0.078, 0.99, -0.46], [d * 0.385, 1.008, -0.36], 0.025)
    bars.bar('steel', [d * 0.382, 1.008, -0.36], [d * 0.4, 1.008, -0.36], 0.024)
    f.bar('rim', [d * 0.12, 0.49, -0.05], [d * 0.17, 0.82, 0.519], 0.043)
    f.bar('steel', [d * 0.211, 0.53, 0.05], [d * 0.276, 0.43, 0.27], 0.023)
    f.bar('steel', [d * 0.21, 0.395, 0.13], [d * 0.339, 0.395, 0.13], 0.025)
    exhaust(pipe, d)
    f.bar('alloy', [d * 0.193, 0.437, -0.086], [d * 0.265, 0.437, -0.086], 0.143, 0.127, 16)
    f.bar('rim', [d * 0.264, 0.437, -0.086], [d * 0.278, 0.437, -0.086], 0.106, 0.096, 16)
    for (let i = 0; i < 8; i++) {
      const a = (i * PI) / 4
      const y = 0.437 + sin(a) * 0.116,
        z = -0.086 + cos(a) * 0.116
      f.bar('steel', [d * 0.265, y, z], [d * 0.272, y, z], 0.009, 0.008, 6)
    }
    f.bar('alloy', [d * 0.163, 0.685, 0.274], [d * 0.231, 0.738, -0.325], 0.054, 0.075, 6)
    f.bar('rim', [d * 0.241, 0.448, -0.391], [d * 0.276, 0.791, -0.311], 0.036, 0.054)
    f.bar('titanium', [d * 0.183, 0.306, 0.316], [d * 0.223, 0.691, -0.234], 0.019, 0.03)
    f.bar('trim', [d * 0.218, 0.801, 0.477], [d * 0.165, 0.961, 0.83], 0.015, 0.024)
    f.oval('lacquer', [d * 0.243, 0.684, -0.431], [0.053, 0.139, 0.272], [0.59, 0, d * 0.112])
    f.oval('housing', [d * 0.285, 0.698, -0.441], [0.016, 0.072, 0.204], [0.66, 0, d * 0.112])
    f.oval('trim', [d * 0.296, 0.732, -0.473], [0.008, 0.013, 0.18], [0.67, 0, d * 0.065])
    f.bar('rim', [d * 0.095, 0.548, -0.92], [d * 0.055, 0.513, -1.046], 0.007)
    f.bar('housing', [d * 0.057, 0.53, -1.042], [d * 0.017, 0.531, -1.049], 0.009, 0.014, 8)
    f.bar('rim', [d * 0.092, 0.892, -0.925], [d * 0.231, 0.939, -0.814], 0.01, 0.022)
    f.bar('trim', [d * 0.098, 0.913, -0.91], [d * 0.226, 0.959, -0.809], 0.005, 0.007)
    f.bar('steel', [d * 0.145, 1.052, -0.736], [d * 0.146, 1.052, -0.746], 0.008, 0.008, 6)
    f.bar('housing', [d * 0.056, 0.838, -0.969], [d * 0.216, 0.885, -0.85], 0.036, 0.048)
    f.bar('lamp', [d * 0.062, 0.842, -0.997], [d * 0.223, 0.893, -0.879], 0.012, 0.018)
    taillight(f, lamp, d)
    f.bar('housing', [d * 0.097, 0.86, 0.832], [d * 0.209, 0.853, 0.809], 0.012)
    f.oval('shield', [d * 0.215, 0.854, 0.812], [0.048, 0.018, 0.021])
    f.bar('titanium', [d * 0.188, 0.859, 0.82], [d * 0.242, 0.851, 0.826], 0.005)
    f.bar('rim', [d * 0.076, 0.82, 0.858], [d * 0.076, 0.862, 0.817], 0.012)
    f.bar('steel', [d * 0.085, 0.815, 0.861], [d * 0.085, 0.821, 0.872], 0.006, 0.005, 6)
    sides.push({ pipe: pipe.finish(), lamp: lamp.finish() })
  }
  return { body: f.finish(), bars: bars.finish().translate(0, 0, 0.46), sides }
}

function mirror(d) {
  const f = sculpt()
  f.bar('rim', [d * 0.2, 0.973, -0.68], [d * 0.38, 1.093, -0.74], 0.017)
  f.oval('housing', [d * 0.381, 1.091, -0.74], [0.089, 0.046, 0.054])
  f.oval('shield', [d * 0.381, 1.091, -0.709], [0.072, 0.037, 0.031])
  return f.finish().translate(-d * 0.38, -1.09, 0.74)
}

function attach(parent, geometry, material) {
  const mesh = new T.Mesh(geometry, material)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

let parts
export function chassis(lean, color, number, scene) {
  parts ??= {
    frame: fairing(),
    mirrors: [mirror(-1), mirror(1)],
    rims: [wheel(true), wheel(false)],
    tires: [tire(true), tire(false)],
    rubber: rubber(),
    detail: detailMap(),
  }
  const map = strip(Object.values(finishes).map((row) => row[0] ?? parseInt(color.slice(1), 16)))
  const material = new T.MeshPhysicalMaterial({
    map,
    clearcoat: 1,
    clearcoatMap: surface,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.15,
    metalness: 1,
    roughness: 1,
    metalnessMap: surface,
    roughnessMap: surface,
    emissive: 0xffffff,
    emissiveMap: lights,
  })
  material.userData.bikeFinish = true
  const wear = new T.Vector2()
  const braking = { value: 0 }
  const damp = { value: 0 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wear = { value: wear }
    shader.uniforms.relief = { value: parts.detail }
    shader.uniforms.braking = braking
    shader.uniforms.damp = damp
    shader.vertexShader =
      'attribute vec2 machining; varying vec2 finishUV; varying vec3 panelPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\npanelPos=position; finishUV=machining;',
      )
    shader.fragmentShader =
      'varying vec2 finishUV; varying vec3 panelPos; uniform vec2 wear; uniform sampler2D relief; uniform float braking; uniform float damp;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      #include <map_fragment>
      float abrasion = panelPos.x < 0. ? wear.x : wear.y;
      float u = panelPos.z;
      float v = panelPos.y-.77-.17*u;
      float pattern = sin(v*462.+4.*sin(v*58.)+sin(u*8.))+.28*sin(u*63.+v*340.);
      pattern += .45*sin(231.*u + 482.*v)*sin(9.*u-54.*v);
      float scar = smoothstep(.63,1.,pattern)*smoothstep(.185,.248,abs(panelPos.x))
          *(1.-smoothstep(.015,.165,abs(v)))*smoothstep(.08,.88,abrasion)
          *smoothstep(.12,.92,.47+.53*cos(9.*u+48.*v));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.6,.55,.48),scar);
      int finishId=int(vMapUv.x*${keys.length}.);
      bool seat=finishId==${keys.indexOf('seat')};
      bool carbon=finishId==${keys.indexOf('carbon')};
      bool enamel=finishId==${keys.indexOf('lacquer')};
      bool hot=finishId==${keys.indexOf('titanium')};
      bool brushed=hot||finishId==${keys.indexOf('steel')}||finishId==${keys.indexOf('alloy')};
      vec2 detailUV=brushed?finishUV:finishUV*6.+panelPos.y*vec2(3.1,4.5);
      vec3 detail=texture2D(relief,detailUV).rgb-.5;
      if(brushed){
        diffuseColor.rgb*=.94+detail.r*.23;
        if(hot){
          // Oxide shifts from straw to blue near the outlet weld.
          float weld=smoothstep(.682,.762,panelPos.z);
          vec3 tint=mix(vec3(1.,.91,.78),vec3(.49,.59,.94),weld);
          diffuseColor.rgb*=tint*(.78+.22*smoothstep(.01,.12,abs(panelPos.z-.735)));
        }
      }
      if(carbon){
        // Twill is visible only while individual bundles resolve.
        vec2 cell=vec2(panelPos.x+panelPos.y*.55,panelPos.z-panelPos.y*.73)*244.;
        vec2 freq=fwidth(cell);
        float weave=1.-smoothstep(.3,.95,max(freq.x,freq.y));
        float warp=mod(floor(cell.x)+floor(cell.y),4.)<2.?cell.x:cell.y;
        diffuseColor.rgb*=.97+.18*detail.r-.23*cos(6.283*warp)*weave;
      }
      if(enamel){
        // Inset pinstripe under the lacquer follows the tail taper. Its
        // distance is measured in the same local coordinates as crash wear.
        if(panelPos.z>.43){
          float q=abs(panelPos.x)+.22*(panelPos.z-.61);
          float edge=max(.002,fwidth(q));
          float stripe=1.-smoothstep(.011,.011+edge,abs(q-.172));
          float pin=1.-smoothstep(.002,.002+edge,abs(q-.154));
          float fade=smoothstep(.48,.78,panelPos.z)*(1.-scar);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.011,.017,.025),stripe*fade);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.75,.71,.6),pin*fade);
        }
        // Pigment beneath the varnish. Small flakes affect only the base lobe.
        diffuseColor.rgb*=(.84+detail.g*.29)*(.67+.33*smoothstep(.24,.81,panelPos.y));
      }
      if(seat){
        diffuseColor.rgb*=.91+.94*detail.b;
        vec2 turn=vec2(abs(panelPos.x),max(panelPos.z-.593,0.)*.78);
        float seam=length(turn)-.158;
        float edge=max(fwidth(seam),.0005);
        float stitches=abs(abs(seam)-.0035);
        float thread=1.-smoothstep(.0006,.0006+edge,stitches);
        float arc=atan(turn.y,turn.x+.001)*.158+min(panelPos.z-.593,0.);
        float seamLight=smoothstep(-.19,.27,sin(621.*arc));
        diffuseColor.rgb*=.83+.17*smoothstep(.001,.004,abs(seam));
        diffuseColor.rgb+=vec3(.13,.108,.092)*thread*seamLight*min(.0017/edge,1.);
        float ribs=1.-smoothstep(.001,.004,abs(mod(panelPos.z,.031)-.0155));
        diffuseColor.rgb*=1.-.44*ribs*(1.-smoothstep(-.06,-.02,seam));
      }
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        if(brushed)roughnessFactor+=.21*detail.r;
        if(seat)roughnessFactor+=.29*detail.b;
        if(enamel)roughnessFactor+=.13*detail.g;
        roughnessFactor=mix(roughnessFactor,.62,scar);
      `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
        #include <emissivemap_fragment>
        // The rim stays lit. The recessed row of diode cells brightens under braking.
        if(finishId==${keys.indexOf('glass')}){
          float x=finishUV.x;
          float h=finishUV.y;
          float aa=clamp(.5*fwidth(h),.025,.52);
          float strip=1.-smoothstep(.18-aa,.18+aa,abs(h-.4));
          float bank=1.-smoothstep(.27-aa,.27+aa,abs(h+.27));
          float p=(x+.002*h)*82.;
          float rib=smoothstep(.34,.49,abs(fract(p)-.5))*(1.-smoothstep(.16,.8,fwidth(p)));
          float line=smoothstep(.007,.018,x)*(1.-smoothstep(.164,.18,x));
          vec3 led=vec3(2.9,.04,.008)*strip+vec3(1.42,.016,.003)*bank*(1.-.84*rib);
          totalEmissiveRadiance+=line*led*(1.+vec3(2.1,4.,3.)*braking);
        }
      `,
        )
        .replace(
          '#include <lights_physical_fragment>',
          `
        #include <lights_physical_fragment>
        // Water forms a thin coat on the unpainted fender and seat.
        if(seat||carbon||enamel) {
          material.clearcoat=mix(material.clearcoat,.98,damp*.72);
          material.clearcoatRoughness=mix(material.clearcoatRoughness,.084+.08*detail.g,damp);
        }
        material.clearcoat*=1.-scar;
      `,
        )
  }
  const frame = attach(lean, parts.frame.body, material)
  const mirrors = parts.mirrors.map((geometry, i) => {
    const d = i ? 1 : -1
    const mesh = attach(lean, geometry, material)
    const home = new T.Vector3(d * 0.38, 1.09, -0.74)
    return { d, mesh, home }
  })
  const bars = attach(lean, parts.frame.bars, material)
  bars.position.z = -0.46
  const fixtures = parts.frame.sides.map(({ pipe, lamp }) => ({
    pipe: attach(lean, pipe, material),
    lamp: attach(lean, lamp, material),
  }))
  const plate = paint(256, 144, (c, w, h) => {
    c.fillStyle = '#0e1015'
    c.fillRect(0, 0, w, h)
    c.lineWidth = 5
    c.strokeStyle = '#8c9296'
    c.strokeRect(3, 3, w - 6, h - 6)
    c.fillStyle = '#f1f3fa'
    c.font = 'italic 1000 119px sans-serif'
    c.textAlign = 'center'
    c.fillText(number, 125, 116)
    c.fillStyle = color
    c.fillRect(14, 26, 12, 92)
  })
  const sign = attach(
    lean,
    new T.PlaneGeometry(0.198, 0.113),
    new T.MeshStandardMaterial({ map: plate, roughness: 0.48 }),
  )
  sign.position.set(0, 0.787, 0.878)
  sign.rotation.x = -0.34
  const tires = parts.rims.map(() => compound(parts.rubber))
  const wheels = parts.rims.map((rim, i) => {
    const w = attach(lean, rim, material)
    w.position.set(0, 0.328, i ? -0.74 : 0.72)
    attach(w, parts.tires[i], tires[i].material)
    return w
  })
  let damaged, previous
  function alignFront(x, y, z) {
    const front = wheels[1]
    // The fork follows the frame. A rigid tyre cannot sink below the asphalt.
    front.position.set(x, Math.max(0.326, y), z)
    front.rotation.order = 'YXZ'
    front.userData.skew = -x * 1.42
    front.rotation.z = -x * 0.77
  }
  const update = damageUpdates((hits, field) => {
    if (hits.length) {
      damaged ??= parts.frame.body.clone()
      const { position, uv } = damaged.attributes
      if (!field) {
        flexMesh(damaged, null)
        position.copyArray(parts.frame.body.attributes.position.array)
      }
      uv.copyArray(parts.frame.body.attributes.uv.array)
      dentBike(field ? parts.frame.body.attributes.position : position, uv, hits, keys, !!field)
      if (!field) damaged.computeVertexNormals()
    }
    frame.geometry = hits.length ? damaged : parts.frame.body
    if (!field) {
      const { skew, bend } = forkBend(hits)
      alignFront(skew, 0.328, -0.74 + bend)
    }
    for (const m of mirrors)
      m.hit = hits.find((h) => h.power > 0.55 && (h.side === m.d || (h.nose && h.power > 0.87)))
  })
  function damage(hits, t, path, life) {
    update(hits, t)
    const pose = shellAt(hits?.field, t)
    if (pose !== previous) {
      previous = pose
      if (pose && !damaged) damaged = parts.frame.body.clone()
      if (pose || hits?.field) {
        if (damaged) flexMesh(damaged, pose, parts.frame.body)
        frame.geometry = pose ? damaged : parts.frame.body
        alignFront(...attachment(pose, 0, 0.328, -0.74))
      }
      const [x, y, z] = attachment(pose, 0, 0.328, 0.72)
      wheels[0].position.set(x, Math.max(0.326, y), z)
      sign.position.set(...attachment(pose, 0, 0.787, 0.878))
      fixtures.forEach(({ lamp }, i) => {
        const x = i ? 0.085 : -0.085
        const [a, b, c] = attachment(pose, x, 0.933, 0.917)
        lamp.position.set(a - x, b - 0.933, c - 0.917)
      })
      const grip = attachment(pose, 0, 1, -0.46)
      bars.position.set(grip[0], grip[1] - 1, grip[2])
    }
    wear.fromArray(life.damage)
    bars.rotation.y = life.wobble * 0.28
    fixtures.forEach(({ pipe, lamp }, i) => {
      lamp.visible = life.damage[i] < 0.84
      pipe.rotation.z = -(i * 2 - 1) * 0.26 * life.damage[i]
      pipe.rotation.x = 0.19 * life.damage[i]
      pipe.position.y = 0.072 * life.damage[i]
    })
    for (const { mesh, d, hit, home } of mirrors) {
      if (!hit) {
        if (mesh.parent !== lean) lean.add(mesh)
        mesh.position.set(...attachment(pose, home.x, home.y, home.z))
        mesh.rotation.set(0, 0, 0)
        continue
      }
      if (mesh.parent !== scene) scene.add(mesh)
      const piece = fragment({ ...hit, side: d }, t)
      const p = path(piece.s, piece.x, piece.h)
      mesh.position.copy(p.pos)
      mesh.rotation.set(
        p.slope + piece.spin * 8.7 * (1 - piece.rest),
        piece.spin * d * 4.3,
        d * piece.spin * 6.7 * (1 - piece.rest),
      )
    }
  }
  function reset() {
    for (const { mesh } of mirrors) if (mesh.parent !== lean) lean.add(mesh)
  }
  function finish(wet, brake) {
    damp.value = wet
    braking.value = brake
  }
  return { wheels, tires, fixtures, damage, finish, reset }
}
