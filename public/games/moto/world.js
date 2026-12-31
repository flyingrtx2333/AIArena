import * as T from '/three.module.min.js'
import { paint, seeded, sign } from './textures.js'

const { sin, cos, PI } = Math
const v = (...args) => new T.Vector3(...args)
const box = () => new T.BoxGeometry(1, 1, 1)
const material = (options) => new T.MeshStandardMaterial(options)

// One textured facade reused at different scales. Lit offices are clustered
// in floor bands with dark mullions and small changes of colour temperature.
function tower(rand) {
  const map = paint(512, 1024, (c) => {
    c.fillStyle = '#071322'
    c.fillRect(0, 0, 512, 1024)
    for (let y = 0; y < 1024; y += 24) {
      const vacancies = rand() * 0.69 + 0.14
      c.fillStyle = '#293142'
      c.fillRect(0, y, 512, 2)
      for (let x = 0; x < 512; x += 16) {
        c.fillStyle = rand() < vacancies ? '#101e30' : rand() < 0.23 ? '#ffcb8e' : '#9adcfc'
        c.fillRect(x + 1, y + 3, 14, 16)
        c.fillStyle = 'rgba(3,17,24,.55)'
        c.fillRect(x + 1, y + 3, 14, 2 + rand() * 8)
        c.fillRect(x + 8, y + 3, 1, 18)
      }
    }
    c.fillStyle = '#65d6ff'
    c.fillRect(0, 0, 3, 1024)
  })
  return material({
    color: 0x5d84ad,
    map,
    emissiveMap: map,
    emissive: 0xf2faff,
    emissiveIntensity: 0.68,
    metalness: 0.5,
    roughness: 0.3,
  })
}

// Backlit storefronts share three atlases. Awnings and mullions cast real shadows.
function shop(rand, kind) {
  const map = paint(1024, 512, (c) => {
    const glow = ['#6de6fa', '#ffc386', '#e680a8'][kind]
    const wall = ['#243448', '#3d3245', '#292838'][kind]
    c.fillStyle = wall
    c.fillRect(0, 0, 1024, 512)
    for (let i = 0; i < 26; i++) {
      c.fillStyle = i % 2 ? '#111324' : '#3b4955'
      c.fillRect(0, 2 + i * 5, 1024, 2)
    }
    c.fillStyle = '#0e1726'
    c.fillRect(0, 147, 1024, 318)
    c.font = 'bold 45px system-ui'
    c.fillStyle = glow
    c.shadowColor = glow
    c.shadowBlur = 12
    c.fillText(['A P E X    /    2 4 H', 'M O T O    W O R K S', 'K A I   •   C A F É'][kind], 65, 205)
    c.shadowBlur = 0
    for (let i = 0; i < 10; i++) {
      const x = i * 98 + 24
      const g = c.createLinearGradient(x, 240, x + 31, 457)
      g.addColorStop(0, '#486084')
      g.addColorStop(0.17, glow)
      g.addColorStop(0.48, '#5d627a')
      g.addColorStop(1, '#102239')
      c.fillStyle = g
      c.fillRect(x, 230, 93, 210)
      c.fillStyle = '#f6ffff'
      c.fillRect(x + 3, 254, 85, 5)
      for (let j = 0; j < 4; j++) {
        c.fillStyle = 'rgba(12,25,43,.64)'
        c.fillRect(x, 312 + j * 26, 93, 4)
        for (let k = 0; k < 6; k++) {
          c.fillStyle = rand() < 0.52 ? '#364052' : '#161e2f'
          c.fillRect(x + k * 15, 312 + j * 26, 5 + rand() * 8, -rand() * 20)
        }
      }
      c.fillStyle = 'rgba(194,233,255,.22)'
      c.beginPath()
      c.moveTo(x + 54, 230)
      c.lineTo(x + 92, 230)
      c.lineTo(x + 38, 440)
      c.lineTo(x, 440)
      c.fill()
      c.fillStyle = '#142032'
      c.fillRect(x, 275, 93, 7)
    }
  })
  return material({
    map,
    emissiveMap: map,
    emissive: 0xe4f7ff,
    emissiveIntensity: 0.62,
    metalness: 0.4,
    roughness: 0.38,
  })
}

// Alpha-tested needle clusters keep the silhouette ragged even in shadow maps.
function bough(rand, snow) {
  return paint(256, 256, (c) => {
    const stroke = (x, y, u, w, width, ink) => {
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(u, w)
      c.strokeStyle = ink
      c.lineWidth = width
      c.stroke()
    }
    c.lineCap = 'round'
    stroke(128, 252, 128, 10, 6, '#614f41')
    for (let i = 0; i < 48; i++) {
      const y = 246 - i * 4.72
      for (const d of [-1, 1]) {
        const len = (0.52 + 0.48 * rand()) * (19 + y * 0.39)
        const dx = d * len,
          dy = -len * (0.49 + rand() * 0.57)
        stroke(128, y, 128 + dx, y + dy, 4, '#172c21')
        for (let j = 0; j < 65; j++) {
          const k = rand(),
            x = 128 + dx * k,
            z = y + dy * k
          const r = 5 + rand() * 14
          const ink =
            snow && rand() > 0.21
              ? rand() < 0.5
                ? '#dce2f4'
                : '#ffffff'
              : rand() < 0.58
                ? '#5b884d'
                : '#234c36'
          stroke(x, z, x + r * d * (rand() - 0.14), z - r, 1 + rand() * (snow ? 5 : 2.3), ink)
        }
      }
    }
  })
}

// Irregular downward-sloping boughs, generated once in local coordinates.
// Each whorl is a set of folded sprays with a darker undersurface.
function spruce(rand, snow) {
  const xyz = [],
    colors = [],
    uv = []
  function spray(a, r, y, tilt) {
    const base = [0, y + 0.074, 0]
    const tip = [cos(a) * r, y - 0.28 * r, sin(a) * r]
    const left = [],
      right = []
    for (const d of [-1, 1]) {
      const w = d * r * 0.41
      const corner = (f) => [
        cos(a) * r * f - sin(a) * w,
        base[1] + (tip[1] - base[1]) * f + tilt * w,
        sin(a) * r * f + cos(a) * w,
      ]
      left.push(corner(0))
      right.push(corner(1))
    }
    xyz.push(...left[0], ...left[1], ...right[0], ...right[0], ...left[1], ...right[1])
    uv.push(0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1)
    const tone = snow ? 0.88 + rand() * 0.33 : 0.5 + rand() * 0.57
    for (let i = 0; i < 6; i++) colors.push(tone, tone, tone)
  }
  for (let j = 0; j < 14; j++) {
    const y = 0.16 + j * 0.059
    for (let i = 0; i < 8; i++) {
      const a = (i * PI) / 4 + j * 1.13 + rand() * 0.4
      const r = (1.09 - y) * (0.155 + 0.146 * rand())
      spray(a, r, y, 0.85 * rand() - 0.42)
      spray(a + 0.32, r * 0.88, y - 0.026, rand() - 0.55)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

function flakes(group, world, rand) {
  const snow = world === 'snow',
    wet = ['pass', 'city'].includes(world)
  if (!snow && !wet && world !== 'dunes') return () => {}
  const count = wet ? 1350 : 790
  const geometry = new T.BufferGeometry()
  const pts = new Float32Array(count * (wet ? 6 : 3))
  const origin = Array.from({ length: count }, () => [rand() * 42, rand() * 25, rand() * 42])
  geometry.setAttribute('position', new T.BufferAttribute(pts, 3).setUsage(T.DynamicDrawUsage))
  const mesh = wet
    ? new T.LineSegments(
        geometry,
        new T.LineBasicMaterial({ color: 0xadcced, transparent: true, depthWrite: false }),
      )
    : new T.Points(
        geometry,
        new T.PointsMaterial({
          color: snow ? 0xffffff : 0xebad67,
          size: snow ? 0.046 : 0.08,
          transparent: true,
          depthWrite: false,
        }),
      )
  mesh.frustumCulled = false
  group.add(mesh)
  const wrap = (x, n) => x - n * Math.floor(x / n)
  return (t, eye, strength) => {
    mesh.material.opacity = (wet ? 0.31 : snow ? 0.86 : 0.29) * strength
    for (let i = 0; i < count; i++) {
      const [a, b, c] = origin[i]
      const x = eye.x + wrap(a - eye.x + t * (wet ? 3 : snow ? 1 : 11), 42) - 21
      const y = eye.y + wrap(b - eye.y - t * (wet ? 22 : snow ? 2.4 : 0.18), 25) - 10
      const z = eye.z + wrap(c - eye.z + t * 1.5, 42) - 21
      const j = i * (wet ? 6 : 3)
      pts[j] = x
      pts[j + 1] = y
      pts[j + 2] = z
      if (wet) {
        pts[j + 3] = x - 0.056
        pts[j + 4] = y + 0.41
        pts[j + 5] = z - 0.03
      }
    }
    geometry.attributes.position.needsUpdate = true
  }
}

export function scenery(group, track, path, strip, batch, scans) {
  const { world, length, phase } = track
  const city = world === 'city',
    coast = world === 'coast',
    snow = world === 'snow'
  const rand = seeded(track.sun + 421)
  const end = length + 236
  const structural = [],
    luminous = [],
    towers = [],
    trunks = [],
    stands = [],
    turbines = []
  const upright = (s, x, h) => ({ ...path(s, x, h), slope: 0 })
  const column = (s, x, y, w, h, d, color, rows = structural) =>
    rows.push([upright(s, x, y), w, h, d, 0, color])
  let sea
  const cull = group.userData.cullPlants
  if (world !== 'dunes') {
    const soil = material({
      map: scans[2].clone(),
      color: city ? 0x39455b : snow ? 0xffffff : 0x65744e,
      roughness: 0.93,
    })
    if (snow) {
      soil.emissive.set(0x849cb3)
      soil.emissiveIntensity = 0.67
    }
    for (const d of [-1, 1]) {
      const verge = coast
        ? [
            [7.32, -0.07],
            [8.55, -0.11],
            [8.55, -1.19],
            [7.2, -1.3],
          ]
        : [
            [7.32, -0.07],
            [9, -0.15],
            [13, 0.04],
            [24, city ? 0 : 1.1],
            [48, city ? 0 : 5],
            [98, city ? -8 : 14],
          ]
      const lanes = verge.map(([x, y]) => [x * d, y])
      if (d < 0) lanes.reverse()
      strip(group, path, -80, end, lanes, soil, 9, 4)
    }
    if (coast) {
      const centre = path(length / 2).pos
      sea = new T.Mesh(
        new T.PlaneGeometry(length * 2 + 1700, length * 2 + 1700),
        new T.ShaderMaterial({
          uniforms: { clock: { value: 0 } },
          vertexShader: `varying vec3 wp; void main(){vec4 p=modelMatrix*vec4(position,1.);wp=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
          fragmentShader: `varying vec3 wp;uniform float clock;
        void main(){
          vec2 p=wp.xz;vec3 e=normalize(cameraPosition-wp);
          vec2 slope=vec2(0.);
          for(int i=0;i<6;i++){
            float k=float(i);
            float wave=dot(p,vec2(.81,.42))+clock*(.64+.51*k);
            slope+=vec2(cos(wave),sin(1.36*wave+cos(p.x)))*(.079-.008*k);
            p=mat2(1.48,1.14,-1.14,1.48)*p+.31*slope;
          }
          vec3 normal=normalize(vec3(slope.x,1.,slope.y));
          float f=pow(1.-clamp(dot(e,normal),0.,1.),4.);
          float glint=pow(max(dot(reflect(-e,normal),normalize(vec3(.42,.27,-.88))),0.),110.);
          vec3 c=mix(vec3(.009,.118,.152),vec3(.26,.49,.62),f)+glint*vec3(2.8,1.96,1.23);
          gl_FragColor=vec4(mix(c,vec3(.62,.71,.79),smoothstep(80.,540.,length(wp-cameraPosition))),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
        }),
      )
      sea.position.set(centre.x, -6, centre.z)
      sea.rotation.x = -PI / 2
      group.add(sea)
      const cables = []
      for (let s = 95; s < end; s += 250) {
        for (const d of [-1, 1]) {
          column(s, d * 8.15, 14, 1.55, 50, 2.8, '#c6ccd0')
          column(s, d * 8.15, 38.5, 1.72, 1.36, 2.9, '#ff4223', luminous)
          for (let gap = 10; gap <= 60; gap += 7) {
            for (const sign of [-1, 1]) {
              const anchor = path(s + gap * sign, d * 8.12, 1.1).pos
              const top = path(s, d * 8.12, 21 + gap * 0.27).pos
              cables.push(...top.toArray(), ...anchor.toArray())
            }
          }
        }
        for (const h of [13, 33]) column(s, 0, h, 16, 1.5, 2.65, '#bcc8cb')
      }
      const wires = new T.BufferGeometry()
      wires.setAttribute('position', new T.Float32BufferAttribute(cables, 3))
      group.add(new T.LineSegments(wires, new T.LineBasicMaterial({ color: 0xd1d2d7 })))
      for (let s = -60; s < end; s += 16)
        for (const d of [-1, 1]) {
          column(s, d * 8, 0.58, 0.14, 1.25, 0.14, '#ccd2d6')
          column(s, d * 8, 1.23, 0.14, 0.08, 0.16, '#ffd081', luminous)
        }
    } else if (city) {
      const shops = [[], [], []]
      for (let s = -64; s < end; s += 16)
        for (const d of [-1, 1]) {
          const h = 22 + rand() * 71
          towers.push([
            upright(s, d * (28 + rand() * 9), h * 0.5 - 2),
            16,
            h + 6,
            13,
            0,
            rand() < 0.5 ? '#81bed1' : '#d6c0a5',
          ])
          const kind = Math.floor(rand() * 3)
          shops[kind].push([upright(s, d * 14.5, 2.9), 5, 7.2, 14, 0, '#ffffff'])
          const tint = ['#09e9ff', '#ffbf7c', '#ff3269'][kind]
          column(s, d * 11.92, 5.48, 0.18, 0.19, 14, tint, luminous)
          column(s, d * 11.55, 3.47, 1.04, 0.18, 13.5, '#152337')
          column(s, d * 11.05, 3.43, 0.085, 0.075, 13.4, tint, luminous)
          column(s, d * 10, 0.04, 4.3, 0.27, 16, '#454356')
          column(s, d * 7.75, 3.52, 0.16, 7, 0.16, '#637895')
          column(s, d * 6.89, 6.98, 1.94, 0.11, 0.26, '#d8f5ff', luminous)
        }
      for (let s = 142; s < end; s += 348) {
        for (let j = 0; j < 34; j += 4) {
          column(s + j, 0, 7.8, 17, 1, 4.16, '#244164')
          column(s + j, 0, 7.25, 15, 0.13, 0.32, '#43c6fe', luminous)
        }
      }
      batch(group, box(), tower(rand), towers, true)
      shops.forEach((rows, i) => batch(group, box(), shop(rand, i), rows, true))
    } else {
      const needles = spruce(rand, snow)
      const map = bough(rand, snow)
      const mat = material({ map, alphaTest: 0.32, vertexColors: true, side: T.DoubleSide, roughness: 0.94 })
      for (let start = -80; start < end; start += 144) {
        const trees = []
        for (let i = 0; i < 90; i++) {
          const s = start + rand() * 144,
            d = rand() < 0.5 ? -1 : 1
          const x = 10 + Math.pow(rand(), 1.4) * 35,
            h = 6 + rand() * 16
          const ground = Math.max(0, (x - 14) * 0.126)
          trees.push([upright(s, d * x, ground - 0.1), h * 0.84, h, h * 0.84, rand() * PI, '#ffffff'])
          trunks.push([upright(s, d * x, ground + h * 0.21), 0.37, h * 0.55, 0.37, 0, '#4b4039'])
        }
        stands.push([batch(group, needles, mat, trees, true), path(start + 72).pos])
      }
    }
  } else {
    for (let s = 118; s < end; s += 173) {
      const o = new T.Group(),
        base = path(s, (rand() < 0.5 ? -1 : 1) * (56 + rand() * 30), 30)
      const mast = new T.Mesh(new T.CylinderGeometry(0.71, 1.32, 40, 12), material({ color: 0xe1ddd4 }))
      mast.position.copy(base.pos)
      mast.position.y -= 20
      group.add(mast)
      o.position.copy(base.pos)
      o.rotation.y = -base.yaw
      for (let i = 0; i < 3; i++) {
        const blade = new T.Mesh(new T.CylinderGeometry(0.11, 0.86, 15, 6), mast.material)
        const a = (i * PI * 2) / 3
        blade.position.set(-sin(a) * 7.5, cos(a) * 7.5, 1.54)
        blade.rotation.z = a
        o.add(blade)
      }
      turbines.push(o)
      group.add(o)
    }
  }
  for (const s of track.pits || []) {
    for (const j of [0, 100]) for (const d of [-1, 1]) column(s + j, d * 7.83, 2.95, 0.35, 6, 0.35, '#ffd324')
    column(s, 0, 5.88, 16, 0.21, 0.28, '#ffca27', luminous)
    column(s + 52, 9, 3.8, 4.5, 0.3, 18, '#ef3623')
    const board = new T.Mesh(
      new T.PlaneGeometry(6, 1.24),
      new T.MeshBasicMaterial({ map: sign('PIT   →', '#ffb621') }),
    )
    board.position.copy(path(s, 0, 5.85).pos)
    board.rotation.y = -path(s).yaw
    group.add(board)
    strip(
      group,
      path,
      s,
      s + 100,
      [
        [3.5, 0.024],
        [3.62, 0.024],
      ],
      new T.MeshBasicMaterial({ color: 0xffc827 }),
      1,
    )
  }
  batch(group, box(), material({ roughness: 0.57, metalness: 0.24 }), structural, true)
  batch(group, box(), new T.MeshBasicMaterial({ color: 0xffffff }), luminous)
  batch(group, new T.CylinderGeometry(0.3, 0.6, 1, 6), material({ roughness: 0.98 }), trunks, true)
  const emit = flakes(group, world, rand)
  group.userData.cullPlants = (eye) => {
    cull?.(eye)
    for (const [object, p] of stands) object.visible = eye.distanceToSquared(p) < 360 ** 2
  }
  group.userData.weather = (t, eye, scene, light) => {
    const u = phase + t * 0.108
    const intensity = 0.55 + 0.35 * sin(u) + 0.1 * cos(2 * u)
    emit(t, eye, intensity)
    if (sea) sea.material.uniforms.clock.value = t
    for (const o of turbines) o.rotation.z = t * 0.56 + o.position.x
    scene.fog.density =
      (coast ? 0.0027 : city ? 0.0056 : 0.004) +
      intensity * ({ snow: 0.004, pass: 0.006, forest: 0.007, dunes: 0.004, city: 0.002 }[world] || 0.0004)
    if (world === 'pass') light.sun.intensity = 1.61 + Math.max(0, sin(t * 0.89 + phase)) ** 150 * 3.7
  }
}
