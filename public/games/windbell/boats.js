import * as T from '/three.module.min.js'

const waterline = -0.94
const tau = Math.PI * 2
const white = 0xf3eee0,
  sailcloth = 0xefe7d0,
  orange = 0xe25324,
  steel = 0xc2ccc9,
  rubber = 0x1a2529,
  rope = 0xccac78
const glass = 0x203f4d,
  cedar = 0x955930,
  teak = 0xae815b,
  glow = 0xffe0a3
const cube = new T.BoxGeometry(),
  rail = new T.CylinderGeometry(1, 1, 1, 7),
  buoy = new T.SphereGeometry(1, 10, 7)
const yAxis = new T.Vector3(0, 1, 0)
const vec = (p) => new T.Vector3(...p)
const midpoint = (a, b) => a.map((v, i) => (v + b[i]) / 2)

// The hull, deck, rigging and hardware share one draw call per rocking vessel.
class Ship {
  points = []
  normals = []
  colors = []
  finish = []
  indices = []
  vertex(p, n, color) {
    this.points.push(...p)
    this.normals.push(...n)
    const c = new T.Color(color)
    this.colors.push(c.r, c.g, c.b)
    this.finish.push(
      color === steel ? 0.28 : color === glass ? 0.085 : 0.64,
      color === steel ? 0.84 : color === glass ? 0.41 : 0.035,
      color === glow ? 4 : color === glass ? 0.24 : color === teak ? -1 : 0,
    )
  }
  face(color, a, b, c, d) {
    const normal = vec(b)
      .sub(vec(a))
      .cross(vec(c).sub(vec(a)))
      .normalize()
    const offset = this.points.length / 3
    for (const p of [a, b, c]) this.vertex(p, normal, color)
    this.indices.push(offset, offset + 1, offset + 2)
    if (d) {
      this.vertex(d, normal, color)
      this.indices.push(offset, offset + 2, offset + 3)
    }
  }
  fit(shape, color, pos, scale, q = new T.Quaternion()) {
    const offset = this.points.length / 3,
      p = new T.Vector3(),
      n = new T.Vector3()
    const s = vec(scale),
      v = vec(pos)
    for (let i = 0; i < shape.attributes.position.count; i++) {
      p.fromBufferAttribute(shape.attributes.position, i).multiply(s).applyQuaternion(q).add(v)
      n.fromBufferAttribute(shape.attributes.normal, i).divide(s).normalize().applyQuaternion(q)
      this.vertex(p, n, color)
    }
    for (const i of shape.index.array) this.indices.push(offset + i)
  }
  box(color, x, y, z, w, h, d) {
    this.fit(cube, color, [x, y, z], [w, h, d])
  }
  rod(color, a, b, r = 0.021) {
    const v = vec(b).sub(vec(a))
    const length = v.length()
    this.fit(
      rail,
      color,
      midpoint(a, b),
      [r, length, r],
      new T.Quaternion().setFromUnitVectors(yAxis, v.normalize()),
    )
  }
  build(material) {
    const g = new T.BufferGeometry()
    for (const [name, values] of [
      ['position', this.points],
      ['normal', this.normals],
      ['color', this.colors],
      ['finish', this.finish],
    ])
      g.setAttribute(name, new T.Float32BufferAttribute(values, 3))
    g.setIndex(this.indices)
    const mesh = new T.Mesh(g, material)
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
}

// A finer entry, a transom stern and a sheer line rising towards the bow.
const beam = (t) => 1.39 * (0.86 + 0.49 * t - 1.33 * t ** 3.25)
const deck = (t) => 0.72 + 0.43 * t ** 4 + 0.09 * (1 - t) ** 3
const station = (t) => t * 8.8 - 4.4
function hull(s, paint, small, far) {
  const bands = [
    [-0.56, 0.42, 0x5b3630],
    [-0.12, 0.75, 0x963f2c],
    [0.115, 0.915, white],
    [0.17, 0.939, paint],
    [0.71, 0.989, paint],
    [0.81, 1, white],
    [0.865, 1, paint],
    [0.91, 1, rubber],
    [0.965, 1, white],
    [1, 1, cedar],
    [1, 0.957, white],
    [0.81, 0.951, paint],
  ]
  const section = (t, side, [height, width]) => [
    side * beam(t) * width,
    height * deck(t),
    station(t) * (height < 0 ? 0.95 : 1),
  ]
  const count = far ? 10 : 20
  for (let j = 0; j < count; j++) {
    const a = j / count,
      b = (j + 1) / count
    for (const side of [-1, 1]) {
      for (let k = 1; k < bands.length; k++) {
        const last = bands[k - 1],
          next = bands[k]
        s.face(
          last[2],
          section(a, side, last),
          section(b, side, last),
          section(b, side, next),
          section(a, side, next),
        )
        if (side === 1 && (j === 0 || j === count - 1)) {
          const end = j === 0 ? 0 : 1
          s.face(
            last[2],
            section(end, -1, last),
            section(end, 1, last),
            section(end, 1, next),
            section(end, -1, next),
          )
        }
      }
      const edge = (t) => [side * beam(t) * 0.95, deck(t) * 0.81, station(t)]
      const center = (t) => [0, deck(t) * 0.81, station(t)]
      s.face(teak, center(a), edge(a), edge(b), center(b))
      if (far) continue
      const rim = (t, h) => [side * beam(t) * 0.95, deck(t) + h, station(t)]
      s.rod(white, rim(a, 0), rim(b, 0), 0.042)
      if (small) continue
      if (j % 4 === 0) s.rod(steel, rim(a, 0), rim(a, 0.49))
      for (const h of [0.22, 0.49]) s.rod(steel, rim(a, h), rim(b, h), h === 0.49 ? 0.018 : 0.008)
    }
  }
  if (far) return
  if (!small) s.rod(steel, [0, deck(1), 4.4], [0, deck(1) + 0.49, 4.4])
  for (const side of [-1, 1]) {
    if (!small) {
      s.rod(steel, [0, deck(1) + 0.49, 4.4], [side * 0.25, deck(0.97) + 0.49, 4.16], 0.018)
    }
    for (const t of [0.16, 0.46, 0.66]) {
      const z = station(t)
      const x = (beam(t) + 0.081) * side
      s.rod(rope, [x - side * 0.2, deck(t), z], [x, 0.58, z], 0.012)
      s.fit(buoy, t === 0.46 ? orange : white, [x, 0.34, z], [0.11, 0.297, 0.11])
      s.rod(rubber, [x, 0.53, z], [x, 0.62, z], 0.054)
    }
  }
}

function wheelhouse(s, paint) {
  s.box(white, 0, 1.08, 0.55, 1.85, 0.95, 2.16)
  s.box(glass, 0, 1.97, 0.55, 1.814, 0.85, 2.08)
  s.box(white, 0, 2.42, 0.55, 2.08, 0.11, 2.59)
  s.box(paint, 0, 2.48, 0.55, 2.1, 0.035, 2.6)
  s.box(white, 0, 2.58, 0.18, 1.02, 0.17, 1.17)
  for (const side of [-1, 1]) {
    for (const z of [-0.49, 0.24, 0.92, 1.59]) s.box(white, 0.904 * side, 1.95, z, 0.083, 0.86, 0.083)
    for (const x of [-0.32, 0.32]) s.box(white, x, 1.95, 0.55 + 1.05 * side, 0.063, 0.86, 0.068)
    s.box(paint, 0.924 * side, 1.19, 0.8, 0.01, 0.15, 1.45)
    s.box(white, side * 0.91, 1.22, 0.07, 0.095, 1.16, 0.8)
    s.box(glass, side * 0.961, 1.52, 0.05, 0.02, 0.42, 0.58)
    s.box(steel, side * 0.98, 1.19, -0.15, 0.03, 0.04, 0.129)
    s.rod(steel, [side * 0.87, 2.49, -0.46], [side * 0.94, 3.46, -0.46])
    s.rod(steel, [side * 0.87, 2.49, 0.45], [side * 0.94, 3.46, -0.46])
    s.fit(buoy, side === -1 ? 0xc43021 : 0x408c64, [side * 0.87, 2.58, 1.53], [0.08, 0.09, 0.08])
    // Circular life preservers with contrasting fabric bands.
    const point = (a) => [side * 1.04, 1.29 + 0.319 * Math.cos(a), 1.09 + 0.319 * Math.sin(a)]
    for (let i = 0; i < 24; i++)
      s.rod(i % 6 < 2 ? white : orange, point((i * tau) / 24), point(((i + 1) * tau) / 24), 0.069)
    for (let k = 0; k < 3; k++) {
      s.rod(steel, [side * 0.86, 0.66, -3.49 + k * 0.34], [side * 1.58, 2.43, -3.87 + k * 0.35], 0.012)
      const z = -1.02 - k * 0.64
      s.box(k === 1 ? 0x227ca2 : orange, side * 0.71, 0.79, z, 0.73, 0.37, 0.61)
      s.box(rubber, side * 0.71, 0.98, z, 0.64, 0.025, 0.49)
      for (let i = 0; i < 6; i++)
        s.box(0xbab8a4, side * 1.086, 0.79, z - 0.245 + i * 0.095, 0.01, 0.28, 0.016)
    }
  }
  s.rod(steel, [-0.94, 3.46, -0.46], [0.94, 3.46, -0.46])
  s.rod(steel, [0, 3.46, -0.46], [0, 4.52, -0.46], 0.041)
  s.rod(white, [0.9, 3.46, -0.46], [1.1, 5.44, -0.46], 0.01)
  s.box(glow, 0, 4.56, -0.46, 0.104, 0.2, 0.104)
  s.rod(steel, [0, 3.46, -0.46], [0, 3.46, -3.54], 0.039)
  s.rod(rope, [0, 4.13, -0.46], [0, 3.46, -3.54], 0.016)
  s.rod(rope, [0, 3.46, -3.54], [0, 1.05, -3.54], 0.014)
  s.box(white, 0, 0.68, -3.54, 0.6, 0.15, 0.46)
  s.rod(rope, [-0.2, 0.91, -3.54], [0.2, 0.91, -3.54], 0.17)
  for (const side of [-1, 1]) {
    s.box(steel, 0.235 * side, 0.835, -3.54, 0.048, 0.24, 0.21)
    s.rod(steel, [0.174 * side, 0.91, -3.54], [0.215 * side, 0.91, -3.54], 0.21)
  }
  s.box(white, 0, 3.57, -0.46, 0.7, 0.149, 0.12)
  s.box(white, 0, 0.93, 2.49, 0.94, 0.48, 0.58)
}

function yacht(s, paint, far) {
  const mast = 9.9
  s.rod(steel, [0, 0.6, 0.52], [0, mast, 0.52], 0.055)
  s.rod(steel, [0, 2.05, 0.53], [0, 2.05, -3.36], 0.052)
  s.rod(steel, [-1.1, 5.34, 0.52], [1.1, 5.34, 0.52], 0.037)
  for (const z of [-4.34, 4.34]) s.rod(steel, [0, mast - 0.1, 0.52], [0, z > 0 ? 1.1 : 0.84, z], 0.014)
  for (const side of [-1, 1]) {
    const shroud = [side * 1.1, 5.34, 0.52]
    s.rod(steel, [0, mast, 0.52], shroud, 0.013)
    s.rod(steel, shroud, [side * 1.14, 0.76, 0.52], 0.013)
    s.box(white, side * 0.52, 0.85, -0.07, 0.84, 0.49, 3.62)
    for (let j = 0; j < 4; j++) s.box(glass, side * 0.942, 0.931, -1.27 + j * 0.82, 0.039, 0.18, 0.69)
  }
  s.box(sailcloth, 0, 1.139, -0.04, 1.944, 0.14, 3.66)
  s.box(glass, 0, 1.248, -0.81, 1.273, 0.09, 1.43)
  if (!far) {
    s.rod(paint, [0, 2.2, 0.54], [0, 2.2, -3.37], 0.155)
    for (let i = 0; i < 6; i++) {
      const z = -3.14 + i * 0.65
      s.rod(white, [0, 2.2, z], [0, 2.2, z + 0.046], 0.161)
    }
    // Cockpit benches, companionway, winches and helm.
    s.box(cedar, 0, 0.864, -1.91, 0.76, 0.46, 0.127)
    for (let j = 0; j < 4; j++) s.box(rubber, 0, 0.786 + j * 0.067, -1.98, 0.541, 0.014, 0.015)
    for (const side of [-1, 1]) {
      s.box(white, 0.91 * side, 0.758, -3.02, 0.49, 0.266, 2.03)
      s.box(teak, 0.91 * side, 0.908, -3.02, 0.488, 0.057, 2.05)
      s.rod(steel, [0.804 * side, 1.21, -1.371], [0.804 * side, 1.35, -1.371], 0.081)
      s.rod(steel, [0.804 * side, 1.35, -1.371], [0.804 * side, 1.39, -1.371], 0.103)
    }
    s.rod(steel, [0, 0.59, -3.17], [0, 1.26, -3.17], 0.078)
    const rim = (a) => [0.362 * Math.cos(a), 1.241 + 0.362 * Math.sin(a), -3.17 + 0.072 * Math.sin(a)]
    for (let i = 0; i < 24; i++) {
      const p = rim((i * tau) / 24)
      s.rod(cedar, p, rim(((i + 1) * tau) / 24), 0.022)
      if (i % 4 === 0) s.rod(steel, [0, 1.241, -3.17], p, 0.009)
    }
    s.box(glow, 0, mast, 0.52, 0.13, 0.14, 0.13)
    s.face(orange, [0, 9.66, 0.52], [0.41, 9.33, -0.57], [0, 9.11, 0.52])
    return
  }
  // A cambered mainsail and genoa, with horizontal reinforcement strips.
  for (const side of [-1, 1]) {
    const section = (t, u) => {
      const z = side === 1 ? 3.82 : -3.88
      return [
        (1 - t) * (0.95 * Math.sin(u * Math.PI) + 0.35 * u),
        (side === 1 ? 1.48 : 2.14) + 7.55 * t + 0.18 * u,
        0.52 + z * u * (1 - t),
      ]
    }
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 7; j++) {
        const a = i / 12,
          b = (i + 1) / 12,
          c = j / 7,
          d = (j + 1) / 7
        s.face(
          i === 2 || i === 9 ? paint : sailcloth,
          section(a, c),
          section(a, d),
          section(b, d),
          section(b, c),
        )
      }
  }
}

function skiff(s, paint) {
  for (const z of [-2.94, -1.24, 0.54, 2.18]) {
    s.box(white, 0, 0.756, z, beam((z + 4.4) / 8.8) * 1.84, 0.1, 0.48)
  }
  s.box(rubber, 0, 0.34, -4.57, 0.25, 1.26, 0.41)
  s.box(rubber, 0, 0.91, -4.64, 0.51, 0.69, 0.86)
  s.box(paint, 0, 0.91, -4.65, 0.52, 0.19, 0.87)
  for (const side of [-1, 1]) {
    s.rod(cedar, [side * 0.33, 0.86, -3.45], [side * 0.74, 0.91, 1.83], 0.049)
    s.box(white, side * 0.334, 0.87, -3.11, 0.27, 0.09, 0.71)
  }
}

function finish(wood) {
  const night = { value: 0 }
  const material = new T.MeshStandardMaterial({ side: T.DoubleSide, vertexColors: true })
  material.defines = { ...material.defines, ...(wood ? { TEAK_DECK: 1 } : {}) }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.boatNight = night
    shader.uniforms.teak = { value: wood }
    shader.vertexShader =
      'attribute vec3 finish; varying vec3 vFinish; varying vec3 vHull;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFinish=finish; vHull=position;',
      )
    shader.fragmentShader =
      'uniform float boatNight; uniform sampler2D teak; varying vec3 vFinish; varying vec3 vHull;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
          #include <color_fragment>
          float plank=vHull.x/.155;
          float edge=smoothstep(.018,.025+fwidth(plank),abs(fract(plank)-.5));
          if(vFinish.z<0.){
            #ifdef TEAK_DECK
              vec2 board=vec2(vHull.z+floor(plank)*.37, vHull.x)*.52;
              diffuseColor.rgb*=.49+texture2D(teak,board).rgb*2.18;
            #endif
            diffuseColor.rgb*=.33+.67*edge;
          }
          diffuseColor.rgb*=mix(.66,1.,smoothstep(.0,.41,vHull.y));
        `,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=vFinish.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vFinish.y;')
        .replace(
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance+=vec3(1.,.51,.16)*boatNight*max(0.,vFinish.z);',
        )
  }
  return { material, night }
}

// Each gull is a folded pair of wings built around a moving elbow.
function gulls(scene) {
  const count = 13
  const positions = new T.BufferAttribute(new Float32Array(count * 11 * 3), 3)
  const indices = [],
    colors = []
  for (let i = 0; i < count; i++) {
    const j = i * 11
    for (const k of [0, 1, 2, 0, 2, 3, 1, 4, 2, 0, 5, 6, 0, 6, 3, 5, 7, 6, 0, 8, 9, 0, 9, 10, 0, 10, 8])
      indices.push(k + j)
    for (let v = 0; v < 11; v++)
      colors.push(...new T.Color(v === 4 || v === 7 ? 0x162435 : 0xffefe0).toArray())
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', positions)
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  const birds = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }))
  birds.frustumCulled = false
  scene.add(birds)
  return (t) => {
    for (let i = 0; i < count; i++) {
      const angle = t * (0.142 + i * 0.0017) + i * 2.42
      const radius = 28 + i * 0.94
      const x = 5 + radius * Math.sin(angle),
        z = 45 + radius * 0.66 * Math.cos(angle)
      const y = 8.25 + i * 0.78 + 2.1 * Math.sin(angle * 2.4)
      const yaw = Math.atan2(Math.cos(angle), -0.66 * Math.sin(angle))
      const phase = t * 5.75 + i * 3.8
      const lift = 0.18 + Math.min(0, Math.sin(angle * 7)) * 0.45 * Math.sin(phase)
      const point = (k, dx, dy, dz) =>
        positions.setXYZ(
          i * 11 + k,
          x + dx * Math.cos(yaw) + dz * Math.sin(yaw),
          y + dy,
          z + dz * Math.cos(yaw) - dx * Math.sin(yaw),
        )
      point(0, 0, 0, 0.18)
      point(3, 0, 0, -0.14)
      for (const side of [-1, 1]) {
        const j = side === 1 ? 1 : 5
        point(j, side * 0.36, lift, 0.13)
        point(j + 1, side * 0.38, lift * 0.95, -0.083)
        point(side === 1 ? 4 : 7, side * 0.78, lift * 1.8 - 0.19 - 0.13 * Math.cos(phase), -0.21)
      }
      point(8, -0.096, -0.045, -0.29)
      point(9, 0.096, -0.045, -0.29)
      point(10, 0, -0.067, 0.39)
    }
    positions.needsUpdate = true
  }
}

export function boats(scene, materials) {
  const { material, night } = finish(materials?.wood?.map)
  const fleet = []
  function launch(kind, x, z, yaw, scale, paint) {
    const s = new Ship(),
      small = kind === 'skiff',
      far = kind === 'offshore'
    hull(s, paint, small, far)
    if (small) skiff(s, paint)
    else if (kind === 'fishing') wheelhouse(s, paint)
    else yacht(s, paint, far)
    const mesh = s.build(material)
    mesh.scale.setScalar(scale)
    mesh.castShadow = !far
    mesh.position.set(x, waterline, z)
    mesh.rotation.order = 'YXZ'
    scene.add(mesh)
    fleet.push({ mesh, x, z, yaw, scale, far })
    return mesh
  }
  const fishing = launch('fishing', 2.55, 40.6, -0.046, 1, 0x086864)
  const sailing = launch('yacht', 11.45, 41.4, Math.PI + 0.013, 1, 0x254969)
  for (const [x, z, yaw, scale, c] of [
    [-51, 38.6, 1.17, 0.77, 0xa83b29],
    [-42, 40, 1.61, 0.61, 0x217a9a],
    [-32, 38.2, 0.56, 0.61, 0xe59c20],
    [-17, 38, 2.46, 0.68, 0x116782],
    [24, 37.7, -2.11, 0.72, 0xa33520],
    [39, 38, 1.34, 0.69, 0x2d8073],
    [49, 38, 1.71, 0.72, 0x28597d],
  ])
    launch('skiff', x, z, yaw, scale, c)
  launch('fishing', -24, 40, -0.82, 0.84, 0x285575)
  launch('yacht', 31, 40.1, 2.72, 0.83, 0xb64226)
  for (const [x, z, yaw, size, hue] of [
    [-17, 89, 1.52, 1.12, 0x2d8291],
    [84, 138, -1.41, 1.56, 0x16364a],
    [9, 168, 1.57, 1.32, 0xd25c33],
    [-118, 116, -1.54, 0.98, 0xbd4220],
  ]) {
    launch('offshore', x, z, yaw, size, hue)
  }
  const lines = []
  const cordMaterial = new T.MeshStandardMaterial({ color: rope, roughness: 0.83 })
  function tie(mesh, side, fore, z) {
    const t = fore ? 0.895 : 0.094
    const start = new T.Vector3(7 - 2.4 * side, 0.27, z)
    const local = new T.Vector3(beam(t) * 0.93, deck(t) + 0.01, station(t))
    const end = new T.Vector3()
    const cord = new T.Mesh(rail, cordMaterial)
    scene.add(cord)
    lines.push(() => {
      end.copy(local).applyQuaternion(mesh.quaternion).add(mesh.position)
      cord.position.lerpVectors(start, end, 0.5)
      cord.scale.set(0.023, end.distanceTo(start), 0.023)
      cord.quaternion.setFromUnitVectors(yAxis, end.sub(start).normalize())
    })
  }
  tie(fishing, 1, false, 37)
  tie(fishing, 1, true, 45)
  tie(sailing, -1, true, 37)
  tie(sailing, -1, false, 45)
  const flight = gulls(scene)
  function update(t, dark) {
    night.value = dark
    for (const { mesh, x, z, yaw, scale, far } of fleet) {
      const phase = t * 1.42 + x * 0.71 + z * 0.87
      mesh.position.y = waterline + 0.057 * Math.sin(phase) + 0.021 * Math.sin(phase * 1.74)
      mesh.rotation.set(
        0.012 * Math.sin(phase + 0.2),
        yaw + 0.015 * Math.sin(t * 0.37 + x),
        0.032 * Math.cos(phase * 0.78),
      )
      if (far) {
        const run = t * scale * 0.83 * Math.sin(yaw) + x + 208
        mesh.position.x = T.MathUtils.euclideanModulo(run, 416) - 208
        mesh.position.z = z + 7 * Math.sin(t * 0.056 + x)
        mesh.rotation.z += 0.088
      }
    }
    for (const move of lines) move()
    flight(t)
  }
  update(0, 0)
  return update
}
