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
  glass: [0x600511, 0.21, 0.11, 0x510002, 0.95],
  led: [0xb40907, 0.26, 0.1, 0xff2008, 0.4],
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
    bar(f, a, b, r, top = r, sides = 12, open = false) {
      const dir = v(b).sub(v(a))
      add(
        new T.CylinderGeometry(top, r, dir.length(), sides, 1, open),
        f,
        v(a).lerp(v(b), 0.5).toArray(),
        new T.Quaternion().setFromUnitVectors(axis, dir.normalize()),
        [1, 1, 1],
      )
    },
    hoop(f, x, r, tube, depth = 1) {
      add(new T.TorusGeometry(r, tube, 6, 40), f, [x, 0, 0], [0, PI / 2, 0], [1, 1, depth])
    },
    // Longitudinal sections specified as z, centre height, half-width and half-depth.
    shell(f, rows) {
      const p = [],
        idx = [],
        sides = 28
      const curve = (n) => Math.sign(n) * Math.abs(n) ** 0.69
      for (const [z, y, w, h] of rows) {
        const off = p.length / 3
        for (let j = 0; j < sides; j++) {
          const a = ((j + 0.5) * 2 * PI) / sides
          p.push(w * curve(cos(a)), y + h * curve(sin(a)), z)
          const k = off + j,
            l = off + ((j + 1) % sides)
          if (off) idx.push(k - sides, l - sides, k, l - sides, l, k)
        }
      }
      const end = p.length / 3 - sides
      for (let j = 1; j < sides - 1; j++) idx.push(0, j + 1, j, end, end + j, end + j + 1)
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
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
  const map = paint(256, 1024, (c, w, h) => {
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
  const rubber = new T.MeshStandardMaterial({ map, roughness: 0.74, bumpMap: map, bumpScale: 0.009 })
  rubber.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      float shoulder=smoothstep(.14,.37,abs(vMapUv.x-.5));
      float groove=1.-smoothstep(.003,.01,diffuseColor.g);
      float roughnessFactor=mix(.73,.51,shoulder)+.145*groove;
    `,
    )
  }
  return rubber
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

// Each titanium muffler ends in a recessed bore. The outlet is uncapped so
// the lip, inner sleeve and soot are visible separately from behind.
function exhaust(f, d) {
  const point = (t) => [d * (0.286 - 0.014 * t), 0.365 + 0.176 * t, 0.38 + 0.435 * t]
  const tube = (m, a, b, r, top = r, open = false) => f.bar(m, point(a), point(b), r, top, 24, open)
  f.bar('bronze', [d * 0.135, 0.209, -0.183], point(0.025), 0.031)
  tube('titanium', 0, 0.14, 0.04, 0.079)
  tube('titanium', 0.14, 0.8, 0.079, 0.083)
  for (const t of [0.14, 0.49, 0.76]) tube('steel', t, t + 0.034, 0.085)
  tube('titanium', 0.8, 0.91, 0.083, 0.074)
  tube('housing', 0.91, 0.932, 0.075)
  tube('steel', 0.932, 0.995, 0.075, 0.068, true)
  tube('edge', 0.995, 1, 0.068, 0.058, true)
  tube('titanium', 0.992, 0.997, 0.058, 0.051, true)
  tube('rim', 0.969, 0.97, 0.059)
  tube('vent', 0.971, 0.972, 0.047)
  tube('steel', 0.971, 0.989, 0.047, 0.046, true)
  // Socket heads on the rolled steel end cap, in the same merged mesh.
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3
    const bolt = (t) => {
      const [x, y, z] = point(t)
      return [x + 0.063 * cos(a), y + 0.0584 * sin(a), z - 0.0236 * sin(a)]
    }
    f.bar('alloy', bolt(0.996), bolt(1.005), 0.0045, 0.004, 6)
  }
  for (const x of [-1, 1])
    f.bar('edge', [d * 0.274 + x * 0.068, 0.49, 0.71], [d * 0.274 + x * 0.068, 0.515, 0.747], 0.006)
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
    [0.67, 0.981, 0.164, 0.045],
    [0.81, 1.008, 0.093, 0.027],
  ])
  f.shell('housing', [
    [0.16, 0.697, 0.23, 0.074],
    [0.48, 0.713, 0.234, 0.041],
    [0.84, 0.87, 0.157, 0.062],
    [0.893, 0.925, 0.153, 0.036],
  ])
  f.shell('lacquer', [
    [0.1, 0.721, 0.255, 0.076],
    [0.45, 0.78, 0.258, 0.098],
    [0.7, 0.903, 0.228, 0.104],
    [0.81, 0.951, 0.215, 0.073],
    [0.873, 0.982, 0.199, 0.048],
    [0.91, 0.997, 0.163, 0.031],
    [0.928, 1.001, 0.137, 0.018],
  ])
  f.shell('shield', [
    [0.56, 0.926, 0.15, 0.022],
    [0.743, 0.986, 0.126, 0.044],
    [0.88, 1.015, 0.062, 0.019],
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
  f.shell('housing', [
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
    // Twin swept light strips below the seat and an exposed undertray.
    f.bar('housing', [-d * 0.014, 0.922, 0.888], [d * 0.165, 0.961, 0.871], 0.052, 0.043)
    lamp.bar('glass', [-d * 0.009, 0.924, 0.918], [d * 0.163, 0.957, 0.902], 0.035, 0.026)
    lamp.bar('led', [d * 0.15, 0.948, 0.928], [d * 0.151, 0.965, 0.928], 0.006, 0.006, 8)
    for (const y of [0.916, 0.935]) {
      lamp.bar('led', [-d * 0.004, y, 0.952], [d * 0.153, y + 0.032, 0.928], 0.006, 0.006, 8)
    }
    f.bar('housing', [d * 0.097, 0.86, 0.832], [d * 0.209, 0.853, 0.809], 0.012)
    f.oval('shield', [d * 0.215, 0.854, 0.812], [0.048, 0.018, 0.021])
    f.bar('titanium', [d * 0.188, 0.859, 0.82], [d * 0.242, 0.851, 0.826], 0.005)
    f.bar('rim', [d * 0.076, 0.82, 0.858], [d * 0.076, 0.862, 0.817], 0.012)
    f.bar('steel', [d * 0.085, 0.811, 0.87], [d * 0.085, 0.813, 0.878], 0.006)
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
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wear = { value: wear }
    shader.uniforms.relief = { value: parts.detail }
    shader.uniforms.braking = braking
    shader.vertexShader =
      'attribute vec2 machining; varying vec2 finishUV; varying vec3 panelPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\npanelPos=position; finishUV=machining;',
      )
    shader.fragmentShader =
      'varying vec2 finishUV; varying vec3 panelPos; uniform vec2 wear; uniform sampler2D relief; uniform float braking;\n' +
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
        float seam=abs(panelPos.x)-(.195-.14*(panelPos.z-.35));
        float edge=max(fwidth(seam),.001);
        float thread=1.-smoothstep(.001,.001+edge,abs(seam));
        diffuseColor.rgb+=vec3(.055,.044,.041)*thread*smoothstep(-.15,.35,sin(534.*panelPos.z))*min(.003/edge,1.);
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
        // Segmented emitters behind a continuous smoked lens.
        if(finishId==${keys.indexOf('led')}){
          float p=abs(panelPos.x)*72.;
          float rib=smoothstep(.35,.48,abs(fract(p)-.5))*(1.-smoothstep(.16,.8,fwidth(p)));
          totalEmissiveRadiance*=vec3(2.6,3.5,1.5)*(1.-.84*rib)*(1.+braking*1.6);
        }
        if(finishId==${keys.indexOf('glass')})totalEmissiveRadiance*=1.+braking*1.9;
      `,
        )
        .replace(
          '#include <lights_physical_fragment>',
          `
        #include <lights_physical_fragment>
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
  const wheels = parts.rims.map((rim, i) => {
    const w = attach(lean, rim, material)
    w.position.set(0, 0.328, i ? -0.74 : 0.72)
    attach(w, parts.tires[i], parts.rubber)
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
      const grip = attachment(pose, 0, 1, -0.46)
      bars.position.set(grip[0], grip[1] - 1, grip[2])
    }
    wear.fromArray(life.damage)
    braking.value = T.MathUtils.clamp(-life.pitch * 1.3, 0, 1)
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
  return { wheels, damage, reset }
}
