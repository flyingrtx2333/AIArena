import * as T from '/three.module.min.js'
import { seeded } from './textures.js'

const { PI, sin, cos } = Math
const tau = 2 * PI
const steel = 0x4c5960,
  rust = 0xb34728,
  ivory = 0xf2e5c6,
  glass = 0x274555,
  timber = 0x724327,
  amber = 0xffbf58
const up = new T.Vector3(0, 1, 0)

// Local x points away from the road, z towards incoming racers. A site is
// rigid in the road's tangent frame. Parts with equal draw state share a batch.
function workshop(scans) {
  const box = new T.BoxGeometry()
  const solid = new T.MeshStandardMaterial({ roughness: 0.72, metalness: 0.12 })
  const shapes = {
    box: [box, solid],
    light: [box, new T.MeshBasicMaterial()],
    drum: [new T.CylinderGeometry(0.5, 0.5, 1, 16), solid],
    lantern: [new T.SphereGeometry(0.5, 10, 7), new T.MeshBasicMaterial()],
    roof: [new T.CylinderGeometry(0.06, 0.5, 1, 16), solid],
    stone: [
      new T.DodecahedronGeometry(0.5, 1),
      new T.MeshStandardMaterial({ map: scans[0].clone(), roughness: 0.94 }),
    ],
  }
  const part = new T.Object3D()
  const delta = new T.Vector3()
  function kit(node, animate) {
    const batches = new Map()
    function add(shape, x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0) {
      part.position.set(x, y, z)
      part.scale.set(w, h, d)
      if (rx.isQuaternion) part.quaternion.copy(rx)
      else part.rotation.set(rx, ry, rz, 'YXZ')
      part.updateMatrix()
      if (!batches.has(shape)) batches.set(shape, [])
      batches.get(shape).push([part.matrix.clone(), color])
    }
    function beam(a, b, r, color, lit = false) {
      delta.fromArray(b).sub(part.position.fromArray(a))
      const length = delta.length()
      const mid = part.position.addScaledVector(delta, 0.5)
      add(
        lit ? 'light' : 'box',
        mid.x,
        mid.y,
        mid.z,
        r,
        length,
        r,
        color,
        new T.Quaternion().setFromUnitVectors(up, delta.normalize()),
      )
    }
    function moving(x, y, z, build, move) {
      const child = new T.Group()
      child.position.set(x, y, z)
      node.add(child)
      const sub = kit(child, animate)
      build(sub)
      sub.finish()
      animate.push((t) => move(child, t))
    }
    function finish() {
      for (const [shape, rows] of batches) {
        const mesh = new T.InstancedMesh(...shapes[shape], rows.length)
        rows.forEach(([matrix, color], i) => {
          mesh.setMatrixAt(i, matrix)
          mesh.setColorAt(i, new T.Color(color))
        })
        mesh.castShadow = mesh.receiveShadow = !mesh.material.isMeshBasicMaterial
        mesh.computeBoundingSphere()
        node.add(mesh)
      }
    }
    return {
      node,
      beam,
      moving,
      finish,
      ...Object.fromEntries(Object.keys(shapes).map((key) => [key, add.bind(null, key)])),
    }
  }
  return kit
}

function shore(k, rand, x, z) {
  for (let i = 0; i < 21; i++) {
    const a = i * 2.4,
      r = Math.sqrt(i) * 3.6
    k.stone(
      x + r * cos(a),
      -1,
      z + r * sin(a),
      7 + rand() * 8,
      Math.max(4, 15 - r * 0.66),
      6 + rand() * 6,
      0x9b9893,
      0.23,
      a,
      0.17,
    )
  }
}

function beacon(k, rand) {
  const x = 34
  shore(k, rand, x, 0)
  k.drum(x, 4, 0, 9, 5, 9, 0xb0a393)
  for (let j = 0; j < 6; j++) {
    const w = 7 - j * 0.52
    k.drum(x, 8.4 + 3.8 * j, 0, w, 3.81, w, j % 2 ? 0xc83422 : ivory)
    if (j % 2 === 0) k.box(x - w * 0.5, 8.2 + 3.8 * j, 0, 0.15, 1.6, 0.78, glass)
  }
  k.drum(x, 29.5, 0, 6.5, 0.65, 6.5, steel)
  k.drum(x, 31.2, 0, 3.8, 3.1, 3.8, glass)
  k.roof(x, 33.8, 0, 5.2, 2.2, 5.2, rust)
  k.drum(x, 35.6, 0, 0.12, 3, 0.12, steel)
  for (let j = 0; j < 12; j++) {
    const a = (j * tau) / 12
    k.box(x + 3 * cos(a), 30.33, 3 * sin(a), 0.075, 1.25, 0.075, steel)
    k.beam(
      [x + 3 * cos(a), 30.9, 3 * sin(a)],
      [x + 3 * cos(a + tau / 12), 30.9, 3 * sin(a + tau / 12)],
      0.096,
      steel,
    )
  }
  k.moving(
    x,
    31.4,
    0,
    (l) => l.light(0, 0, 0, 4, 1.55, 1.95, 0xffeb9f),
    (o, t) => (o.rotation.y = t * 1.6),
  )
  k.box(x - 5, 6, 4, 6, 4, 8, ivory)
  for (const d of [-1, 1]) k.box(x - 5 + d * 1.6, 8.8, 4, 3.9, 0.35, 8.8, rust, 0, 0, -d * 0.46)
}

function boat(k, rand, x, z, i) {
  const paint = [0xe45032, 0x00aac7, 0xffc336, 0x184886][i % 4]
  const h = 14 + rand() * 10
  k.moving(
    x,
    0,
    z,
    (b) => {
      b.drum(0, 0.25, 0, 13, 1.9, 4.4, ivory)
      b.drum(0, 0.28, 0, 13.1, 0.32, 4.5, paint)
      b.box(-1, 1.5, 0, 4.7, 0.72, 2.6, glass)
      b.box(0, h * 0.5, 0, 0.18, h, 0.18, steel)
      // Fill the two sails with a convex belly, taper to the masthead.
      for (const d of [-1, 1]) {
        const v = [],
          idx = [],
          colors = []
        const n = 10
        for (let row = 0; row <= n; row++) {
          for (let col = 0; col <= 6; col++) {
            const u = col / 6,
              t = row / n,
              w = (1 - 0.98 * t) * u
            v.push(
              d * w * (d > 0 ? 6 : 5),
              2.25 + t * (h * (d > 0 ? 0.98 : 0.85) - 2.25) + w * 0.71,
              (1 - t) * sin(PI * u) * 1.25 + 0.4 * w,
            )
            colors.push(
              ...new T.Color((row >= 6 && row < 9) || (row === 2 && d < 0) ? paint : 0xfff4d8).toArray(),
            )
            const j = row * 7 + col
            if (row * col) idx.push(j - 8, j - 7, j, j - 8, j, j - 1)
          }
        }
        const geo = new T.BufferGeometry()
        geo.setAttribute('position', new T.Float32BufferAttribute(v, 3))
        geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
        geo.setIndex(idx)
        geo.computeVertexNormals()
        b.node.add(new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide })))
      }
    },
    (o, t) => {
      o.position.y = 0.13 * sin(1.5 * t + i)
      o.rotation.set(0.04 * sin(t + i), -0.62 + i * 0.27, 0.06 * cos(t * 0.86 + i))
    },
  )
}

function port(k, rand) {
  k.box(44, 0, 0, 23, 6, 62, 0x7d7c73)
  for (let j = -3; j < 4; j++) {
    const levels = 1 + Math.floor(rand() * 3)
    for (let l = 0; l < levels; l++) {
      k.box(38, 4.3 + 2.6 * l, j * 7, 3, 2.54, 6.8, [rust, 0x1b6d88, 0xf0c365, 0x4a8073][(l + j + 3) % 4])
      for (let i = -3; i <= 3; i++) k.box(36.5, 4.3 + 2.6 * l, j * 7 + i * 0.86, 0.09, 2.44, 0.07, steel)
    }
  }
  for (const z of [-14, 15]) {
    for (const d of [-1, 1]) {
      k.beam([44, 3, z + d * 5], [39, 23, z + d * 1.6], 1.1, 0xf9a327)
      k.beam([34, 3, z + d * 5], [39, 21, z + d * 1.6], 0.83, 0xf9a327)
      k.beam([39, 32, z + d * 1.6], [18, 21, z + d * 1.6], 0.13, steel)
      k.beam([39, 32, z + d * 1.6], [52, 21, z + d * 1.6], 0.13, steel)
      k.box(39, 26, z + d * 1.6, 0.85, 12, 0.85, 0xf9a327)
      k.box(35, 21, z + d * 1.6, 35, 1.4, 0.74, 0xe7991f)
    }
    k.box(36, 19, z, 3, 2.9, 4, ivory)
    k.box(34.45, 19, z, 0.2, 1.7, 3.6, glass)
    k.box(48, 22, z, 5, 3, 4, steel)
    for (const a of [-1, 1]) k.box(24, 16, z + a, 0.09, 10, 0.09, steel)
    k.box(24, 11, z, 3, 0.72, 3, amber)
  }
}

function frame(k, x, z, h, r, color) {
  for (const a of [-1, 1])
    for (const d of [-1, 1]) {
      k.beam([x + a * r, -2, z + d * r], [x + a * r * 0.76, h, z + d * r * 0.76], 0.34, color)
      for (let j = 0; j < 3; j++) {
        const b = (j * h) / 3,
          t = ((j + 1) * h) / 3,
          w = r * (1 - j * 0.08),
          u = w - r * 0.08
        k.beam([x + a * w, b, z + d * w], [x - a * u, t, z + d * u], 0.17, color)
        k.beam([x + a * w, b, z + d * w], [x + a * u, t, z - d * u], 0.17, color)
      }
    }
  k.box(x, h, z, r * 2.6, 0.54, r * 2.6, color)
}

function cabin(k, x, y, z, size, snow = false) {
  const siding = snow ? 0x873b2e : timber
  k.box(x, y + 1.75, z, size, 3.5, size, siding)
  for (let j = 0; j < 5; j++) k.box(x, y + 0.22 + j * 0.31, z, size + 0.13, 0.07, size + 0.13, 0x472c21)
  for (const d of [-1, 1]) {
    k.box(x + (d * size) / 2, y + 2.44, z, 0.15, 1.56, size - 0.41, glass)
    k.box(x, y + 2.44, z + (d * size) / 2, size - 0.41, 1.56, 0.15, glass)
    for (let i = -2; i <= 2; i++) {
      const c = (i + d) % 3 ? 0x7c9ca3 : 0xffc075
      k.light(x + d * (size * 0.5 + 0.09), y + 2.45, z + i * size * 0.17, 0.08, 1.22, size * 0.135, c)
      k.light(x + i * size * 0.17, y + 2.45, z + d * (size * 0.5 + 0.09), size * 0.135, 1.22, 0.08, c)
    }
  }
  k.box(x, y + 3.55, z, size + 1, 0.33, size + 1, 0x492f22)
  k.roof(x, y + 5, z, (size + 1.2) * 1.47, 3, (size + 1.2) * 1.47, snow ? 0xf2f6ff : rust)
  k.box(x + size * 0.3, y + 5.8, z - 0.8, 0.82, 2.8, 0.8, steel)
}

function fence(k, x, snow = false) {
  const c = snow ? 0xd1371e : 0x965e38
  for (let j = -5; j <= 5; j++) {
    const z = j * 3
    k.box(x, 0.55, z, 0.17, 5, 0.17, c)
    for (let l = 0; l < 2 && j < 5; l++) k.box(x, 1.44 + 0.87 * l, z + 1.5, 0.15, 0.15, 3.05, c)
    if (snow) k.light(x, 2.86, z, 0.19, 0.33, 0.19, ivory)
  }
}

function lodge(k, snow) {
  k.box(19, 1.2, 0, 11, 8, 11, 0x625449)
  cabin(k, 19, 5.2, 0, 10, snow)
  k.box(18, 5.17, 0, 12.6, 0.55, 12.6, timber)
  for (let j = -5; j <= 5; j++) {
    k.box(11.9, 5.96, j, 0.11, 1.45, 0.11, timber)
    if (j % 2) k.box(12, 2, j, 0.38, 6, 0.38, timber)
  }
  k.box(11.9, 6.66, 0, 0.15, 0.14, 11, timber)
  fence(k, 10.9, snow)
}

function logging(k, rand) {
  for (const j of [-1, 1]) {
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i < 6 - row; i++) {
        const x = 13.45 + row * 0.54 + i * 1.08,
          z = j * 6.2 + rand() * 0.72
        const y = 1.9 + row * 0.94
        k.drum(x, y, z, 1.09, 10.6, 1.09, 0x572f1a, PI / 2)
        for (const d of [-1, 1]) k.drum(x, y, z + d * 5.34, 0.93, 0.09, 0.93, 0xdcab6d, PI / 2)
      }
    }
    for (const dz of [-4, 4]) k.box(12.82, 2.4, j * 6 + dz, 0.32, 6, 0.26, 0xb77027)
  }
  k.box(22, 3, 0, 10, 12, 26, 0x84553f)
  for (const d of [-1, 1]) k.box(22 + 2.8 * d, 9.9, 0, 6.16, 0.4, 27, 0x475966, 0, 0, -d * 0.35)
  for (let i = -4; i <= 4; i++) k.box(16.92, 7.3, i * 2.67, 0.2, 1.95, 2.3, glass)
}

function lift(k) {
  // A closed haul rope with two vertical return bullwheels. Carriers remain
  // level on both runs and follow the cable sag, including through a seek.
  const r = 2.4,
    span = 22
  const height = (x) => 19 + 0.009 * x * x + 0.16 * x
  for (const d of [-1, 1]) {
    const x = span * d,
      y = height(x)
    k.drum(x, y / 2 - 1, 0, 1.34, y + 2, 1.34, steel)
    k.box(x, y, 0, 1.3, 1.2, 8.4, steel)
    k.box(x, y - 2, 0, 1.48, 0.51, 1.48, rust)
    k.drum(x, y + 0.32, 0, r * 2, 0.56, r * 2, rust)
    k.light(x, y + 0.82, 0, 0.4, 0.52, 0.4, amber)
    for (let j = -span; j < span; j += 2)
      k.beam([j, height(j), d * r], [j + 2, height(j + 2), d * r], 0.095, steel)
  }
  const run = 2 * span,
    half = run + PI * r
  for (let i = 0; i < 4; i++) {
    const color = i % 2 ? 0xf1351a : 0xff9a14
    k.moving(
      0,
      0,
      0,
      (b) => {
        b.box(0, -1, 0, 0.15, 2, 0.15, steel)
        b.box(0, -3.35, 0, 3.28, 2.6, 2.72, color)
        b.box(0, -3, 0, 3.35, 1.26, 2.8, glass)
        b.box(0, -2.11, 0, 3.48, 0.25, 2.89, ivory)
        for (let j = -1; j <= 1; j++) b.box(j * 1.6, -3, 0, 0.1, 1.37, 2.84, steel)
        b.light(0, -4.09, 0, 3.32, 0.13, 2.75, ivory)
      },
      (o, t) => {
        const u = (t * 4 + (i * half) / 2) % (2 * half),
          v = u % half,
          d = u < half ? 1 : -1
        const a = Math.max(0, (v - run) / r)
        const x = d * (Math.min(v, run) - span + r * sin(a))
        o.position.set(x, height(T.MathUtils.clamp(x, -span, span)), d * r * cos(a))
        o.rotation.y = a + (d < 0 ? PI : 0)
      },
    )
  }
  fence(k, 11.7, true)
}

function camp(k, snow) {
  fence(k, 11, snow)
  for (let i = -1; i <= 1; i++) {
    const x = 15 + (i + 1) * 2,
      z = i * 9
    if (snow) {
      for (const d of [-1, 1]) k.box(x, 0.8, z + d * 1.5, 0.12, 12, 0.12, i ? rust : glass)
      k.box(x, 5.9, z, 0.08, 1.45, 3, i ? 0xd3230d : 0x1768ce)
      k.box(x, 5.9, z, 0.12, 0.19, 3, ivory)
    } else {
      const color = [0xc45518, 0x2a8e81, 0xefaf31][i + 1]
      k.drum(x, 0.3, z, 6, 4, 6, color)
      k.roof(x, 3.91, z, 6.5, 3.5, 6.5, color)
      k.box(x - 2.92, 1.44, z, 0.15, 1.85, 1.57, glass)
      k.drum(x, 6, z, 0.09, 2, 0.09, timber)
      k.box(x, 6.7, z + 0.85, 0.08, 0.76, 1.7, ivory)
    }
  }
}

function falls(k, rand, animate) {
  const height = 20 + rand() * 10
  for (let i = -6; i <= 6; i++) {
    const h = height * (1 - Math.abs(i) * 0.055) + rand() * 5
    k.stone(27 + rand() * 2, h * 0.32, i * 3.5, 17, h * 1.49, 11 + rand() * 8, 0xc7cdce, 0.09, rand(), 0.07)
    for (let j = 0; j < 4; j++) {
      k.stone(
        21 + rand() * 2,
        h * (0.12 + j * 0.208),
        i * 3.5,
        8 + rand() * 4,
        8 + rand() * 5,
        9,
        0xc4c7c5,
        0.1,
        rand(),
        0.3,
      )
    }
    k.stone(18 + rand() * 4, 1, i * 3, 9, 9 + rand() * 8, 9, 0x79827f, 0.1, rand(), 0.4)
  }
  const water = new T.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 v;varying float dist;void main(){v=uv;
      vec4 eye=modelViewMatrix*vec4(position,1.);
      dist=length(eye.xyz);
      gl_Position=projectionMatrix*eye;}`,
    fragmentShader: `varying vec2 v; varying float dist;uniform float time;
    void main(){
      float x=v.x+.009*sin(v.y*12.+time);
      float f=sqrt(1.-v.y)*39.-time*10.;
      float jet=smoothstep(.12,.44,.55+.37*cos(x*19.)+.19*sin(47.*x));
      float sheet=jet*(.63+.12*sin(95.*x+sin(f))+.1*sin(268.*x+sin(1.41*f))+.12*cos(f+16.*x));
      float mist=1.-smoothstep(.08,.31,v.y);
      float edge=smoothstep(.0,.19,min(x,1.-x)+mist*.08);
      gl_FragColor=vec4(mix(vec3(.047,.088,.12),vec3(.31,.39,.45),sheet*.68+mist*.28),
      edge*(sheet+.19+mist*.31)*smoothstep(.0,.11,v.y)*smoothstep(.0,.11,1.-v.y)*(1.-smoothstep(65.,230.,dist)));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  })
  animate.push((t) => (water.uniforms.time.value = t))
  const curtain = new T.PlaneGeometry(14, height, 16, 28)
  const { position, uv } = curtain.attributes
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i)
    position.setXYZ(i, 12 + 8 * v ** 5 + sin(u * 16) * 0.6, 1 + height * v, 16 * (u - 0.5) * (1.5 - v * 0.72))
  }
  k.node.add(new T.Mesh(curtain, water))
  fence(k, 11)
}

function wall(k, bridge) {
  for (let i = -3; i <= 3; i++) {
    const x = 17 + Math.abs(i) * 0.44,
      z = i * 6
    if (bridge) {
      k.box(x, 4, z, 3.2, 21, 2.2, 0x857c70)
      for (const d of [-1, 1]) k.beam([x, 9, z], [x, 14, z + 3 * d], 1.42, 0x938778)
      k.box(x, 14, z, 5.1, 1.4, 6.8, 0x877d6f)
      k.box(x, 15, z, 4, 0.79, 6.8, 0x5c6065)
    } else {
      k.box(x, 2.4, z, 5, 14, 6.25, 0x73797c, 0, 0, -0.18)
      k.box(x - 2.6, 2.2, z, 0.86, 14, 0.86, 0xa2a198, 0, 0, -0.18)
      k.box(x, 9.46, z, 6, 0.55, 6.46, 0x8b9190)
      for (let j = 0; j < 3; j++) k.box(x - 2.65 + j * 0.39, 1.3 + j * 2.09, z, 0.26, 0.12, 6, steel)
    }
    const h = bridge ? 15.4 : 9.77
    k.box(x - 2, h + 1, z, 0.13, 2, 0.13, steel)
    k.light(x - 2, h + 1.98, z, 0.26, 0.42, 0.26, amber)
    k.box(x - 2, h + 1.42, z, 0.09, 0.09, 6.5, steel)
  }
}

function solar(k) {
  for (let i = 0; i < 3; i++)
    for (let j = -3; j <= 3; j++) {
      const x = 13.8 + i * 4.9,
        y = 3.5 + i * 2.6,
        z = j * 5.5
      k.box(x, y / 2 - 1, z, 0.2, y + 2, 0.23, steel)
      k.box(x, y, z, 4.52, 0.27, 5.35, 0x133558, 0, 0, 0.54)
      for (let d = -2; d <= 2; d++) {
        k.box(x - 0.09, y + 0.15, z + d * 1.32, 4.56, 0.042, 0.05, ivory, 0, 0, 0.54)
        k.box(x - 0.09 + d * 0.95, y + 0.15 + d * 0.57, z, 0.052, 0.054, 5.35, ivory, 0, 0, 0.54)
      }
    }
  frame(k, 18, 21, 11, 1.35, steel)
  k.drum(18, 12.65, 21, 3.8, 3.3, 3.8, steel)
  k.drum(18, 12.77, 21, 3.84, 1.2, 3.84, amber)
  k.roof(18, 14.83, 21, 4.1, 1.1, 4.1, steel)
  k.light(18, 15.46, 21, 0.52, 0.26, 0.52, amber)
}

function derrick(k) {
  frame(k, 18, 0, 16, 3, steel)
  frame(k, 18, 0, 28, 1.66, rust)
  k.box(18, 30, 0, 2.6, 4, 2.6, ivory)
  k.light(18, 32.1, 0, 0.6, 0.6, 0.6, amber)
  for (const j of [-1, 1]) {
    k.drum(16, 1.5, 11 * j, 6, 9, 6, 0xbebab1)
    k.drum(16, 4.7, 11 * j, 6.07, 0.63, 6.07, rust)
    k.roof(16, 6.54, 11 * j, 6.2, 1.15, 6.2, steel)
  }
}

function oasis(k, rand) {
  for (let i = -3; i <= 3; i++) {
    const x = 14 + rand() * 7,
      z = i * 5,
      h = 8 + rand() * 10
    k.beam([x, -1, z], [x - 1.5, h, z], 0.49, timber)
    for (let j = 0; j < 11; j++) {
      const a = j * 2.4,
        w = 3 + rand() * 2,
        y = rand() * 2.5 - 0.3
      const mid = [x - 1.5 + w * 0.54 * cos(a), h + y, z + w * 0.54 * sin(a)]
      const tint = [0x688434, 0x617537, 0x486333][j % 3]
      k.beam([x - 1.5, h, z], mid, 0.67, tint)
      k.beam(mid, [x - 1.5 + w * cos(a), h + y - 1.75, z + w * sin(a)], 0.54, tint)
    }
  }
  camp(k, false)
}

function wheel(k) {
  const x = 31,
    y = 23,
    r = 18
  for (const d of [-1, 1])
    for (const a of [-1, 1]) {
      k.beam([x + d * 7, 0, a * 11], [x + d * 2, y, 0], 0.92, 0xe5d5bf)
      k.beam([x + d * 7, 0.1, a * 10], [x + d * 2, y - 0.7, 0], 0.19, 0xffb864, true)
    }
  k.box(x, y, 0, 7, 2, 2, ivory)
  k.drum(x, y, 0, 4, 7.2, 4, steel, 0, 0, PI / 2)
  for (const d of [-1, 1]) {
    k.light(x + d * 3.62, y, 0, 0.12, 1.92, 1.92, 0xff8a66, PI / 4)
    if (d === 1)
      for (let i = -6; i <= 6; i++) {
        const z = i * 3
        const h = 5 + 0.02 * z * z
        if (i % 6 === 0) k.box(18, 4, z, 0.14, 18, 0.14, steel)
        if (i < 6) k.beam([18, h, z], [18, 5 + 0.02 * (z + 3) ** 2, z + 3], 0.07, steel)
        k.light(18, h - 0.24, z, 0.42, 0.5, 0.42, i % 2 ? 0xffb852 : 0x66dbff)
      }
    k.box(20, 1, d * 16, 10, 2, 6, 0x785561)
    k.roof(20, 4, d * 16, 11, 4, 11, d > 0 ? 0xe34a38 : 0x1c739b)
  }
  k.moving(
    x,
    y,
    0,
    (b) => {
      const point = (a, x, r) => [x, r * cos(a), r * sin(a)]
      for (let j = 0; j < 32; j++) {
        const a = (tau * j) / 32,
          n = (tau * (j + 1)) / 32
        const c = [0x5cddff, 0xff669a, 0xffc24c, 0xa999ff][Math.floor(j / 8)]
        for (const d of [-1, 1]) {
          b.beam(point(a, d, r), point(n, d, r), 0.25, c, true)
          b.beam(point(a, d, r - 1.25), point(n, d, r - 1.25), 0.13, ivory, true)
          b.beam(point(a, d, r), point(n, d, r - 1.25), 0.16, ivory)
        }
        if (j % 2) continue
        b.beam([0, 0, 0], point(a, 0, r), 0.105, c, true)
        b.box(0, r * cos(a), r * sin(a), 2.7, 0.25, 0.25, steel, a)
        b.drum(0, r * cos(a), r * sin(a), 2.18, 2.6, 2.18, glass, 0, 0, PI / 2)
        for (const d of [-1, 1]) b.light(d * 1.31, r * cos(a), r * sin(a), 0.1, 1.31, 1.31, c, a)
      }
    },
    (o, t) => (o.rotation.x = t * 0.112),
  )
  for (let i = -4; i <= 4; i++) {
    k.box(14, 1, i * 5, 3, 3, 4, 0x384659)
    k.light(14, 2.4, i * 5, 3.12, 0.24, 4.1, i % 2 ? 0xff9659 : 0x76dcff)
  }
}

function spire(k) {
  const x = 26
  for (let j = 0; j < 6; j++) {
    const a = (j * tau) / 6
    k.beam([x + 8 * cos(a), -1, 8 * sin(a)], [x + 2 * cos(a), 43, 2 * sin(a)], 1.13, steel)
    k.beam([x + 8 * cos(a), 0, 8 * sin(a)], [x + 2.6 * cos(a), 43, 2.6 * sin(a)], 0.18, 0x5ae5ff, true)
  }
  k.drum(x, 21, 0, 4.1, 47, 4.1, 0x9f9391)
  k.drum(x, 44, 0, 16, 5, 16, glass)
  for (const h of [41.6, 46.4]) {
    k.drum(x, h, 0, 17.6, 0.68, 17.6, steel)
    for (let j = 0; j < 24; j++) {
      const a = (j * tau) / 24
      k.light(x + 8.8 * cos(a), h, 8.8 * sin(a), 0.24, 0.4, 2.26, 0xff9857, 0, -a)
      if (h < 44) k.box(x + 8 * cos(a), 44, 8 * sin(a), 0.19, 5, 0.19, 0x9195a0)
    }
  }
  k.roof(x, 50, 0, 17, 7.5, 17, 0x737488)
  k.drum(x, 61, 0, 0.71, 16, 0.71, ivory)
  k.light(x, 69, 0, 0.87, 0.87, 0.87, 0xff6445)
  market(k, false)
}

function market(k, station) {
  const n = station ? 2 : 3
  for (let j = -n; j <= n; j++) {
    const z = j * 5.1,
      c = station ? 0x58ddf7 : [0xffba42, 0xf7584c, 0x4bc6b1][(j + 3) % 3]
    k.box(17, 1.5, z, 1, 7, 5, glass)
    for (const x of [12, 16]) k.box(x, 2, z - 2.5, 0.15, 6, 0.15, steel)
    if (station) {
      k.box(15, 4.65, z, 9, 0.43, 5.1, steel)
      k.light(10.5, 4.51, z, 0.14, 0.33, 5.13, c)
      k.box(14.5, 0.77, z, 1, 1.26, 3.88, steel)
      k.light(14, 4.4, z, 3, 0.12, 4, ivory)
      for (let l = -1; l <= 1; l++) k.light(16.44, 2.87, z + l * 1.41, 0.1, 2.4, 1.25, l ? 0xffbf88 : c)
    } else {
      const drop = j % 2 ? 0.45 : 0
      k.roof(14.5, 5.62 - drop, z, 7, 2.74, 7, c)
      k.box(13.1, 0.48, z, 2, 1.48, 4.6, 0x674435)
      k.box(13.1, 1.26, z, 2.28, 0.16, 4.86, ivory)
      k.light(12.03, 0.93, z, 0.14, 0.11, 4.58, c)
      k.light(14, 4.22 - drop, z, 5.1, 0.22, 4.86, c)
      k.box(16.4, 2.32, z, 0.16, 2.8, 4.71, timber)
      for (let i = -1; i <= 1; i++) {
        const p = z + i * 1.47
        k.lantern(12.1, 3.58 - drop, p, 0.61, 0.86, 0.61, i ? 0xff6a27 : 0xffce72)
        k.box(12.1, 3.56 - drop, p, 0.18, 1.17, 0.18, steel)
        k.light(16.24, 2.36, p, 0.19, 1.21, 0.98, i ? 0xffdc98 : c)
        k.box(12.66, 1.47, p, 0.8, 0.26, 1.3, 0x9a5d22)
        for (let m = -1; m <= 1; m++)
          k.drum(12.64, 1.73, p + m * 0.34, 0.29, 0.32, 0.29, [0xdc4822, amber, 0x7eaa42][m + 1])
      }
    }
  }
}

function mill(k) {
  frame(k, 17, 0, 14, 2.1, steel)
  k.moving(
    17,
    14,
    1.5,
    (b) => {
      for (let i = 0; i < 16; i++) {
        const a = (tau * i) / 16
        b.box(3.7 * cos(a), 3.7 * sin(a), 0, 3.6, 0.94, 0.09, i % 4 ? 0xc4c1af : rust, 0.31, 0, a)
        b.beam([0, 0, 0], [3.5 * cos(a), 3.5 * sin(a), 0], 0.079, steel)
      }
      b.box(0, 0, 0, 1.2, 1.2, 0.61, rust)
    },
    (o, t) => (o.rotation.z = -t * 1.2),
  )
  fence(k, 11)
}

function silo(k, water) {
  for (const j of water ? [0] : [-1, 0, 1]) {
    const z = j * 8,
      y = water ? 15 : 6
    if (water) frame(k, 17, z, 11, 3, timber)
    else {
      for (const d of [-1, 1]) k.box(13.12, 8, z + d * 0.41, 0.1, 15, 0.1, steel)
      for (let i = 1; i <= 28; i++) k.box(13.09, 0.52 * i, z, 0.09, 0.09, 0.89, steel)
      k.drum(17, 12.4, z, 7.62, 0.54, 7.62, rust)
      k.box(17, 17.8, z, 1.6, 1.5, 1.6, steel)
    }
    k.drum(17, y, z, 7.55, water ? 8 : 18, 7.55, water ? 0x97623d : 0xbfb9a8)
    for (let i = -2; i <= 2; i++) k.drum(17, y + i * 1.68, z, 7.65, 0.14, 7.65, steel)
    k.roof(17, water ? 20.36 : 16.35, z, 8.3, 2.72, 8.3, water ? steel : rust)
  }
  if (!water) {
    k.box(17, 18.4, 0, 1.63, 0.56, 18, steel)
    for (let i = -8; i <= 8; i += 2) k.box(16.25, 19.21, i, 0.1, 1.12, 0.1, steel)
    k.box(16.25, 19.73, 0, 0.08, 0.1, 16, steel)
  }
  fence(k, 11)
}

function trestle(k) {
  // Embed both rail ends into the rock cut, with riveted tunnel portals.
  for (const d of [-1, 1]) {
    k.stone(23, 4, 30 * d, 17, 29, 19, 0xfdc798, 0.1, 0.16, 0)
    k.stone(21, 7, 29 * d, 13, 19, 13, 0xe6ae82)
    k.box(19, 10.3, 22 * d, 7.8, 12, 2, 0x746452)
    k.box(19, 12.1, 20.93 * d, 4.94, 6, 0.22, 0x232327)
    k.box(19, 16.36, 22 * d, 8.9, 0.52, 2.63, 0xb1a38d)
    for (let j = 0; j < 3; j++) k.box(17, 10.68 + j * 0.38, 19 * d, 0.3, 0.18, 3.3, amber)
  }
  for (let j = -3; j <= 3; j++) {
    const z = j * 6
    frame(k, 19, z, 8, 2.4, timber)
    k.box(19, 8.71, z, 5.6, 0.92, 6.1, steel)
    if (j % 2) {
      k.box(19, 12.25, z, 3.96, 4.44, 11.61, [0x386983, 0xb44529, 0xe3a139, 0x556647][(j + 3) / 2])
      for (let i = -5; i <= 5; i++) k.box(17, 12.3, z + i, 0.1, 4.3, 0.12, steel)
      for (const d of [-1, 1]) k.box(19, 9.63, z + d * 3.7, 3.64, 1.42, 2.64, 0x32332c)
    }
  }
}

function arch(k, rand) {
  for (let i = 0; i <= 14; i++) {
    const a = (i * PI) / 14
    k.stone(23, 3 + 19 * sin(a), 16 * cos(a), 15, 10 + rand() * 4, 11, 0xfaad84, 0.36 - a, rand() * 0.35, 0.1)
  }
  for (const d of [-1, 1]) k.stone(23, 3, d * 16, 21, 21, 17, 0xe8996e)
}

function festival(k) {
  for (let i = 0; i < 7; i++) {
    k.box(13 + i * 1.45, i * 0.6, 0, 1.48, i * 0.63 + 2.1, 33, timber)
    k.box(13 + i * 1.45, i * 0.92 + 1.15, 0, 1.49, 0.24, 33, ivory)
    for (let j = -13; j <= 13; j++) {
      if ((i + j) % 3) {
        const x = 13 + i * 1.45,
          y = i * 0.92 + 1.76,
          z = j * 1.18
        const c = [rust, glass, amber, ivory][(i * 11 + 3 * j + 44) % 4]
        k.box(x, y, z, 0.39, 0.73, 0.52, c, 0, 0, 0.12)
        k.drum(x - 0.08, y + 0.53, z, 0.32, 0.35, 0.33, 0xc38b64)
        k.box(x - 0.15, y + 0.72, z, 0.48, 0.14, 0.32, steel)
        k.beam([x, y + 0.23, z + 0.3], [x - 0.38, y + 0.6 + 0.31 * cos(j), z + 0.35], 0.14, c)
      }
    }
  }
  for (let i = -3; i <= 3; i++) {
    const z = i * 5
    k.box(22, 6, z, 0.21, 16, 0.21, steel)
    k.beam([22, 9, z], [13, 12, z], 0.16, steel)
    k.box(17.8, 12, z, 11, 0.32, 5.08, i % 2 ? 0xd22f22 : ivory, 0, 0, -0.12)
    k.box(22, 13.5, z + 1, 0.07, 1.08, 2, i % 2 ? amber : 0x058ab8)
  }
}

const builders = {
  beacon,
  port,
  regatta(k, rand) {
    for (let j = 0; j < 3; j++) boat(k, rand, 25 + 13 * j, 16 - j * 18, j)
  },
  breakwater(k, rand) {
    shore(k, rand, 39, 0)
    boat(k, rand, 22, -18, 3)
  },
  lookout(k) {
    frame(k, 18, 0, 16, 3.4, timber)
    cabin(k, 18, 16, 0, 7)
    fence(k, 11)
  },
  camp: (k) => camp(k, false),
  slalom: (k) => camp(k, true),
  logging,
  lodge: (k, rand, animate, track) => lodge(k, track.world === 'snow'),
  lift,
  falls,
  retaining: (k) => wall(k, false),
  viaduct: (k) => wall(k, true),
  solar,
  derrick,
  oasis,
  wheel,
  spire,
  market: (k) => market(k, false),
  station: (k) => market(k, true),
  mill,
  silo: (k) => silo(k, false),
  water: (k) => silo(k, true),
  corral(k) {
    fence(k, 11)
    cabin(k, 19, 2, 0, 9)
    k.box(19, 0, 0, 9, 4, 9, timber)
  },
  trestle,
  arch,
  festival,
}

export function landmarks(group, track, path, sites, scans) {
  const make = workshop(scans)
  const coast = track.world === 'coast'
  const sections = []
  for (const { s, side, name } of sites) {
    const p = path(s)
    const node = new T.Group()
    node.position.copy(p.pos)
    if (coast) node.position.y = -6
    node.rotation.y = -p.yaw
    node.scale.x = side
    node.name = name
    const animate = []
    const k = make(node, animate)
    builders[name](k, seeded(track.sun + s), animate, track)
    k.finish()
    group.add(node)
    sections.push({ node, animate })
  }
  const weather = group.userData.weather
  const range = coast ? 700 : track.world ? 380 : 510
  group.userData.weather = (t, eye, ...args) => {
    weather?.(t, eye, ...args)
    for (const { node, animate } of sections) {
      node.visible = eye.distanceToSquared(node.position) < range * range
      if (node.visible) for (const move of animate) move(t)
    }
  }
}
