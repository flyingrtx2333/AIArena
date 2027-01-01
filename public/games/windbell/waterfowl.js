import * as T from '/three.module.min.js'

const tau = 2 * Math.PI
const water = -0.94
const swan = (white) => (white ? 0xfff7e6 : 0x302f36)

// Build a single indexed shell for each rigid part. Cross sections run from
// rump to breast (+Z), with a separate, continuously deforming neck.
function shell() {
  const positions = [],
    colors = [],
    indices = []
  function profile(rows, tone, sides = 16) {
    let start = positions.length / 3
    for (const [i, [x, y, z, w, h, tilt = 0]] of rows.entries()) {
      for (let j = 0; j < sides; j++) {
        const a = (j * tau) / sides
        const u = Math.sin(a),
          v = Math.cos(a)
        positions.push(x + w * u, y + h * v + tilt * u, z)
        const tint = typeof tone === 'function' ? tone(i, u, v) : tone
        const color = new T.Color(tint)
        color.multiplyScalar(0.85 + 0.15 * v).toArray(colors, colors.length)
        if (i) {
          const a = start + j,
            b = start + ((j + 1) % sides)
          indices.push(a - sides, a, b, b, b - sides, a - sides)
        }
      }
      start += sides
    }
  }
  function oval(tint, x, y, z, w, h, d, tilt = 0) {
    const rows = []
    for (let i = 0; i <= 8; i++) {
      const a = (Math.PI * i) / 8,
        r = Math.sin(a)
      rows.push([x, y, z - d * Math.cos(a), w * r, h * r, tilt * r])
    }
    profile(rows, tint, 12)
  }
  function geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setIndex(indices)
    g.computeVertexNormals()
    return g
  }
  return { profile, oval, geometry }
}
function plumage(white) {
  const { profile, geometry } = shell()
  const tint = swan(white)
  profile(
    [
      [-0.015, 0.237, -0.676, 0.003, 0.003],
      [0, 0.183, -0.575, 0.087, 0.061],
      [0, 0.126, -0.48, 0.158, 0.114],
      [0, 0.097, -0.346, 0.214, 0.169],
      [0, 0.091, -0.163, 0.252, 0.201],
      [0, 0.09, 0.03, 0.24, 0.212],
      [0, 0.096, 0.179, 0.204, 0.197],
      [0, 0.104, 0.29, 0.147, 0.156],
      [0, 0.131, 0.354, 0.081, 0.106],
      [0, 0.131, 0.377, 0.003, 0.012],
    ],
    tint,
    24,
  )
  const shades = white ? [0xe1d8c6, 0xeee6d7, 0xfff6df, 0xf9f5ec] : [0x1d1c25, 0x37333a, 0x434146, 0x2e2b31]
  for (const s of [-1, 1]) {
    profile(
      [
        [s * 0.09, 0.302, -0.53, 0.003, 0.003],
        [s * 0.127, 0.259, -0.427, 0.053, 0.07],
        [s * 0.124, 0.239, -0.29, 0.079, 0.081],
        [s * 0.124, 0.23, -0.165, 0.078, 0.082],
        [s * 0.13, 0.211, -0.025, 0.076, 0.066],
        [s * 0.16, 0.193, 0.119, 0.05, 0.063],
        [s * 0.17, 0.183, 0.166, 0.003, 0.003],
      ],
      shades[1],
    )
    // Overlap coverts in three rows, with curled black primaries.
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 8; i++) {
        const f = i / 7,
          x = 0.09 + 0.066 * row + 0.025 * Math.sin(f * Math.PI)
        const y = 0.314 - 0.068 * row - 0.061 * f
        const z = -0.238 + f * 0.445 + 0.011 * row + 0.012 * Math.sin(i * 4.9 + row)
        const length = 0.31 - 0.164 * f
        const lift = (1 - f) * (white ? 0.057 : 0.117) + 0.009 * row + 0.013 * Math.sin(i * 0.82 + row)
        const paint = shades[((i + row) % 3) + 1]
        const rows = []
        for (let k = 0; k <= 7; k++) {
          const u = 1 - k / 7,
            width = Math.pow(Math.sin((k * Math.PI) / 7), 0.39)
          rows.push([
            s * (x - 0.041 * u * u),
            y + u * (0.039 + lift * u),
            z - length * u,
            0.061 * width,
            0.018 * width,
            -s * 0.05 * width,
          ])
        }
        profile(rows, (k, u, v) => (v < -0.37 ? shades[0] : k === 1 ? shades[2] : paint), 9)
      }
    }
    for (let i = 0; i < 4; i++) {
      const u = 0.072 + i * 0.024
      profile(
        [
          [s * u, 0.235 - 0.014 * i, -0.606, 0.001, 0.003],
          [s * (u + 0.012), 0.19 - 0.009 * i, -0.5, 0.032, 0.022],
          [s * (u + 0.021), 0.18, -0.388, 0.052, 0.031],
          [s * u, 0.211, -0.31, 0.012, 0.004],
        ],
        white ? shades[1] : i === 3 ? 0xded8ca : shades[0],
        7,
      )
    }
  }
  return geometry()
}

function head(white) {
  const { profile, oval, geometry } = shell()
  const tint = swan(white)
  const bill = white ? 0xf08c38 : 0xd6392e
  profile(
    [
      [0, 0.006, -0.09, 0.002, 0.003],
      [0, 0.009, -0.067, 0.039, 0.041],
      [0, 0.009, -0.032, 0.055, 0.059],
      [0, 0.006, 0.006, 0.058, 0.064],
      [0, 0.004, 0.036, 0.053, 0.057],
      [0, -0.002, 0.067, 0.038, 0.039],
      [0, -0.014, 0.086, 0.021, 0.021],
      [0, -0.023, 0.096, 0.002, 0.003],
    ],
    tint,
    22,
  )
  profile(
    [
      [0, -0.015, 0.052, 0.032, 0.031],
      [0, -0.018, 0.084, 0.035, 0.034],
      [0, -0.031, 0.109, 0.031, 0.026],
      [0, -0.042, 0.146, 0.029, 0.019],
      [0, -0.047, 0.166, 0.029, 0.017],
      [0, -0.049, 0.178, 0.027, 0.016],
      [0, -0.052, 0.197, 0.022, 0.012],
      [0, -0.052, 0.204, 0.003, 0.004],
    ],
    (i, u, v) => {
      if ((white && i <= 1) || v < -0.7 || i === 7) return 0x17161a
      if (!white && (i === 4 || i === 5)) return 0xf8ece0
      return bill
    },
    18,
  )
  if (white) oval(0x1b191c, 0, 0.006, 0.078, 0.027, 0.032, 0.032)
  for (const s of [-1, 1]) {
    oval(0x18181d, s * 0.043, 0.003, 0.052, 0.012, 0.016, 0.032)
    oval(white ? 0x50342b : 0xa4472f, s * 0.054, 0.011, 0.036, 0.005, 0.009, 0.009)
    oval(0x101014, s * 0.057, 0.011, 0.036, 0.004, 0.006, 0.006)
    oval(0xffedd5, s * 0.061, 0.014, 0.037, 0.0014, 0.0014, 0.0014)
    oval(0x352020, s * 0.026, -0.023, 0.113, 0.003, 0.003, 0.01)
  }
  return geometry()
}

function neck(white) {
  // Interpolate vertebrae, not the mesh. A parallel cross section along the
  // spine preserves the round silhouette as the bill dips through the surface.
  const upright = [
    [0.196, 0.116],
    [0.288, 0.251],
    [0.337, 0.394],
    [0.321, 0.514],
    [0.264, 0.652],
    [0.262, 0.767],
    [0.315, 0.853],
    [0.408, 0.867],
  ]
  const drinking = [
    [0.196, 0.116],
    [0.321, 0.224],
    [0.446, 0.295],
    [0.554, 0.316],
    [0.683, 0.318],
    [0.795, 0.265],
    [0.871, 0.183],
    [0.905, 0.093],
  ]
  const spline = new T.CatmullRomCurve3(upright.map(() => new T.Vector3()))
  const segments = 30,
    sides = 14
  const pos = new T.BufferAttribute(new Float32Array((segments + 1) * sides * 3), 3).setUsage(T.DynamicDrawUsage)
  const colors = [],
    idx = []
  for (let i = 0; i <= segments; i++)
    for (let j = 0; j < sides; j++) {
      const s = i * sides + j,
        b = i * sides + ((j + 1) % sides)
      if (i) idx.push(s - sides, s, b, b, b - sides, s - sides)
      new T.Color(swan(white)).multiplyScalar(0.87 + (0.12 * i) / segments).toArray(colors, colors.length)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', pos)
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(idx)
  g.boundingSphere = new T.Sphere(new T.Vector3(0, 0.45, 0.52), 0.81)
  const sample = Array.from({ length: segments + 1 }, () => new T.Vector3())
  const sin = Array.from({ length: sides }, (_, i) => Math.sin((tau * i) / sides))
  const cos = Array.from({ length: sides }, (_, i) => Math.cos((tau * i) / sides))
  function pose(head, t, dip) {
    for (const [i, p] of spline.points.entries()) {
      const f = i / (upright.length - 1),
        bend = Math.sin(f * Math.PI) * dip * (1 - dip)
      const [z, y] = upright[i],
        [u, v] = drinking[i]
      p.set(f * f * 0.044 * Math.sin(t * 0.94), y + (v - y) * dip + 0.32 * bend, z + (u - z) * dip - 0.21 * bend)
    }
    head.position.copy(spline.points.at(-1))
    head.rotation.set(
      0.058 + 0.045 * Math.cos(t * 1.8) + dip * 0.98,
      0.268 * Math.sin(t * 0.94),
      0.034 * Math.sin(t * 2.1),
      'YXZ',
    )
    for (let i = 0; i <= segments; i++) spline.getPoint(i / segments, sample[i])
    for (let i = 0; i <= segments; i++) {
      const a = sample[Math.max(0, i - 1)],
        b = sample[Math.min(i + 1, segments)],
        p = sample[i]
      const dy = b.y - a.y,
        dz = b.z - a.z,
        d = Math.hypot(dy, dz)
      const f = i / segments,
        r = 0.044 + 0.083 * Math.pow(1 - f, 4) + 0.004 * Math.pow(f, 6)
      for (let j = 0; j < sides; j++) {
        const v = (cos[j] * r) / d
        pos.setXYZ(i * sides + j, p.x + sin[j] * r, p.y + dz * v, p.z - dy * v)
      }
    }
    pos.needsUpdate = true
    g.computeVertexNormals()
  }
  return { g, pose }
}

function ripples() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { clock: { value: 0 }, dip: { value: 0 } },
    vertexShader: `
      varying vec2 p;
      void main(){
        p=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform float clock,dip;
      void main(){
        float sway=.019*sin(p.y*12.+clock*2.)+.007*sin(p.x*32.-clock*1.37);
        vec2 q=vec2(abs(p.x+sway),p.y+.22);
        float radius=length(q*vec2(1.,.66));
        float shadow=1.-smoothstep(.155,.36,radius);
        float tail=1.-smoothstep(.37,1.89,q.y);
        float wake=length(vec2(q.x,min(q.y,0.)*.84))-.256-.43*max(q.y,0.);
        float ring=sin(wake*67.-clock*4.+sway*24.+.16*sin(p.x*49.+clock*.44));
        float wave=pow(.5+.5*ring,6.)*(1.-smoothstep(.01,.34,abs(wake)))*tail;
        float d=length(p-vec2(0.,-.997));
        float crest=pow(.5+.5*cos(d*52.-clock*6.),5.)*(1.-smoothstep(.1,.56,d))*dip;
        float fringe=(1.-smoothstep(1.21,1.43,abs(p.y)))*(1.-smoothstep(.91,1.18,abs(p.x)));
        vec3 c=mix(vec3(.008,.021,.014),vec3(.54,.68,.71),min(1.,wave*3.+crest*3.));
        gl_FragColor=vec4(c,(.56*shadow+.215*wave+.26*crest)*fringe);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

function circuit(cx, cz, bank, bridge) {
  // Validate an entire closed route once. Leave clearance for the bill,
  // the second bird, the reflection and the footbridges on both lakes.
  for (const k of [1, 0.84, 0.66, 0.54]) {
    let clear = true
    for (let i = 0; i < 64 && clear; i++) {
      const x = cx + 3.8 * k * Math.sin((i * tau) / 64),
        z = cz + 1.8 * k * Math.cos((i * tau) / 64)
      clear = bank(x, z) < -1.62 && !bridge(x, z - 1.55) && !bridge(x, z + 1.55)
    }
    if (clear) return { x: cx, z: cz, w: 3.8 * k, d: 1.8 * k }
  }
  return null
}

export function waterfowl(scene, bank, bridge) {
  const groups = []
  const shapes = [false, true].map((white) => ({ body: plumage(white), head: head(white) }))
  const featherMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.76 })
  const sheen = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.56 })
  const surface = new T.PlaneGeometry(2.4, 2.92)
  for (const [lake, loop] of [circuit(73, 8.3, bank, bridge), circuit(-83, 10.8, bank, bridge)].entries()) {
    if (!loop) continue
    for (let i = 0; i < 2; i++) {
      const white = (i + lake) % 2 === 1
      const shape = shapes[Number(white)]
      const spine = neck(white)
      const base = new T.Group(),
        bird = new T.Group()
      base.name = white ? '白天鹅' : '黑天鹅'
      scene.add(base)
      const wakes = new T.Mesh(surface, ripples())
      wakes.position.y = 0.007
      wakes.rotation.x = -Math.PI / 2
      base.add(bird, wakes)
      const crown = new T.Mesh(shape.head, sheen)
      for (const mesh of [crown, new T.Mesh(shape.body, featherMaterial), new T.Mesh(spine.g, featherMaterial)]) {
        mesh.castShadow = mesh.receiveShadow = true
        bird.add(mesh)
      }
      bird.scale.setScalar(i === 0 ? 1 : 0.956)
      const offset = lake * 7.97 + i * 9.17
      const phase = lake * Math.PI + (i - 0.5) * 0.61
      groups.push((t) => {
        const u = t + offset
        const a = phase + t * 0.094 + 0.056 * Math.sin(t * 0.41)
        const x = loop.x + loop.w * Math.sin(a),
          z = loop.z + loop.d * Math.cos(a)
        base.position.set(x, water, z)
        base.rotation.y = Math.atan2(loop.w * Math.cos(a), -loop.d * Math.sin(a))
        bird.position.y = 0.009 * Math.sin(u * 2.64)
        bird.rotation.z = 0.029 * Math.cos(u * 1.52)
        const dipping = T.MathUtils.smoothstep(Math.cos(u * 0.355 - 2.23), 0.73, 0.989)
        spine.pose(crown, u, dipping)
        wakes.material.uniforms.clock.value = u
        wakes.material.uniforms.dip.value = T.MathUtils.smoothstep(dipping, 0.81, 0.989)
      })
    }
  }
  return (t) => {
    for (const move of groups) move(t)
  }
}
