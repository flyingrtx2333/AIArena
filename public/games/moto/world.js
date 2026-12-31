import * as T from '/three.module.min.js'
import { woodlands } from './forest.js'
import { seeded, sign } from './textures.js'
import { district } from './architecture.js'

const { sin, cos, PI } = Math
const box = () => new T.BoxGeometry(1, 1, 1)
const material = (options) => new T.MeshStandardMaterial(options)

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

export function scenery(group, track, path, strip, batch, scans, art, sites) {
  const { world, length, phase } = track
  const city = world === 'city',
    coast = world === 'coast'
  const rand = seeded(track.sun + 421)
  const end = length + 236
  const structural = [],
    luminous = [],
    stands = [],
    turbines = []
  const upright = (s, x, h) => ({ ...path(s, x, h), slope: 0 })
  const column = (s, x, y, w, h, d, color, rows = structural) =>
    rows.push([upright(s, x, y), w, h, d, 0, color])
  let sea, updateLamps
  const cull = group.userData.cullPlants
  if (world !== 'dunes') {
    if (city || coast) {
      const soil = material({
        map: scans[2].clone(),
        color: city ? 0x39455b : 0x858d99,
        roughness: 0.93,
      })
      for (const d of [-1, 1]) {
        const verge = coast
          ? [
              [7.32, -0.07],
              [9.6, -0.11],
              [9.6, -1.19],
              [7.2, -1.3],
            ]
          : [
              [7.32, -0.07],
              [9, -0.15],
              [13, 0.04],
              [24, 0],
              [48, 0],
              [98, -8],
            ]
        const lanes = verge.map(([x, y]) => [x * d, y])
        if (d < 0) lanes.reverse()
        strip(group, path, -80, end, lanes, soil, 9, 4)
      }
    }
    if (coast) {
      const rail = new T.MeshStandardMaterial({ color: 0xc6cacc, metalness: 0.6, roughness: 0.36 })
      const base = new T.MeshStandardMaterial({ map: scans[2].clone(), color: 0xa7b0b8, roughness: 0.83 })
      for (const d of [-1, 1]) {
        for (const [mat, section] of [
          [
            base,
            [
              [8.97, -0.12],
              [9.09, 0.49],
              [9.39, 0.49],
              [9.46, -0.12],
            ],
          ],
          [
            rail,
            [
              [9.14, 1.11],
              [9.14, 1.26],
              [9.34, 1.26],
              [9.34, 1.11],
            ],
          ],
          [
            rail,
            [
              [9.21, 0.72],
              [9.21, 0.79],
              [9.28, 0.79],
              [9.28, 0.72],
            ],
          ],
        ]) {
          const pts = section.map(([x, y]) => [x * d, y])
          strip(group, path, -80, end, d < 0 ? pts.reverse() : pts, mat, 2)
        }
        for (let s = -70; s < end; s += 3.7) column(s, 9.24 * d, 0.82, 0.15, 0.73, 0.09, '#9da9bd')
      }
      const centre = path(length / 2).pos
      sea = new T.Mesh(
        new T.PlaneGeometry(length * 2 + 1700, length * 2 + 1700),
        new T.ShaderMaterial({
          uniforms: { clock: { value: 0 } },
          vertexShader: `varying vec3 wp; void main(){vec4 p=modelMatrix*vec4(position,1.);wp=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
          fragmentShader: `varying vec3 wp;uniform float clock;
        void main(){
          vec2 p=wp.xz;vec3 e=normalize(cameraPosition-wp);
          // Irregular wind waves with a separate crossing swell. Fade
          // subpixel ripples into the background rather than a moire grid.
          vec2 slope=vec2(0.);
          float footprint=length(fwidth(p));
          vec2 dir=normalize(vec2(.88,.47));
          float freq=.65;
          for(int i=0;i<7;i++){
            float k=float(i);
            vec2 u=vec2(-dir.y,dir.x);
            float shift=sin(dot(p,u)*.26*freq+.85*k-clock*.86);
            float wave=dot(p,dir)*freq+clock*sqrt(freq*9.81)+1.8*shift;
            float fade=1.-smoothstep(.32,2.5,footprint*freq);
            slope+=dir*(.072-.006*k)*cos(wave)*fade;
            dir=mat2(.331,.9436,-.9436,.331)*dir;
            freq*=1.79;
          }
          vec3 normal=normalize(vec3(slope.x,1.,slope.y));
          float f=pow(1.-clamp(dot(e,normal),0.,1.),4.);
          float glint=pow(max(dot(reflect(-e,normal),normalize(vec3(.72,.79,.14))),0.),110.);
          vec3 c=mix(vec3(.005,.096,.11),vec3(.09,.32,.41),f)+glint*vec3(2.8,1.96,1.23);
          gl_FragColor=vec4(mix(c,vec3(.46,.64,.79),smoothstep(100.,570.,length(wp-cameraPosition))),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
        }),
      )
      sea.position.set(centre.x, -6, centre.z)
      sea.rotation.x = -PI / 2
      group.add(sea)
      const cables = []
      for (let s = 95; s < end; s += 750) {
        for (const d of [-1, 1]) {
          column(s, d * 9.25, 14, 1.55, 50, 2.8, '#c6ccd0')
          column(s, d * 9.25, 38.5, 1.72, 1.36, 2.9, '#ff4223', luminous)
          for (let gap = 10; gap <= 60; gap += 7) {
            for (const sign of [-1, 1]) {
              const anchor = path(s + gap * sign, d * 9.22, 1.2).pos
              const top = path(s, d * 9.22, 21 + gap * 0.27).pos
              cables.push(...top.toArray(), ...anchor.toArray())
            }
          }
        }
        for (const h of [13, 33]) column(s, 0, h, 18.6, 1.5, 2.65, '#bcc8cb')
      }
      // Deck piers and alternating tied arches follow the bend. Hangers
      // stay outside both barriers, even at the narrowest turn radius.
      for (let s = -62; s < end; s += 41) {
        column(s, 0, -2.1, 17.9, 1.7, 3.6, '#a0a4a5')
        for (const d of [-1, 1]) column(s, d * 5.8, -5.2, 2.3, 5.8, 3.5, '#747979')
      }
      for (let s = 345; s < end - 54; s += 750) {
        for (const d of [-1, 1]) {
          const x = d * 9.54
          const point = (i) => path(s + i, x, 0.2 + 17 * (1 - (i / 54) ** 2)).pos
          for (let i = -54; i < 54; i += 3) {
            const a = point(i),
              b = point(i + 3)
            const line = b.clone().sub(a)
            const pos = a.lerp(b, 0.5)
            const yaw = Math.atan2(line.x, -line.z)
            const slope = Math.asin(line.y / line.length())
            structural.push([{ pos, yaw, slope }, 0.69, 0.92, line.length() + 0.13, 0, '#b93b22'])
            if (i % 6 === 0 && i !== -54) {
              const h = point(i).y - path(s + i).pos.y
              column(s + i, x, h * 0.5, 0.14, h, 0.14, '#e3c3ac')
            }
          }
        }
      }
      const wires = new T.BufferGeometry()
      wires.setAttribute('position', new T.Float32BufferAttribute(cables, 3))
      group.add(new T.LineSegments(wires, new T.LineBasicMaterial({ color: 0xd1d2d7 })))
      for (let s = -60; s < end; s += 16)
        for (const d of [-1, 1]) {
          column(s, d * 9.15, 0.58, 0.14, 1.25, 0.14, '#ccd2d6')
          column(s, d * 9.15, 1.31, 0.14, 0.08, 0.16, '#ffd081', luminous)
        }
    } else if (city) {
      updateLamps = district(group, art, end, path, rand, batch, strip, scans[2], structural, luminous, sites)
    } else {
      woodlands(group, track, path, strip, batch, scans, art, rand, stands, sites)
    }
  } else {
    // Cluster the turbines on alternating ridges. The mast continues below
    // the valley floor, even in the overhead replay camera.
    const enamel = material({ color: 0xede9db, roughness: 0.5 })
    const blade = new T.CylinderGeometry(0.1, 0.82, 15, 7)
    const pole = new T.CylinderGeometry(0.68, 1.56, 72, 12)
    const nacelle = new T.CylinderGeometry(1.08, 1.21, 4, 12).rotateX(PI / 2)
    for (let s = 118; s < end; s += 123) {
      const o = new T.Group(),
        base = path(s, (Math.floor(s / 490) % 2 ? -1 : 1) * (43 + rand() * 14), 28 + rand() * 9)
      const mast = new T.Mesh(pole, enamel)
      mast.position.copy(base.pos)
      mast.position.y -= 36
      stands.push([mast, base.pos, 420], [o, base.pos, 420])
      group.add(mast)
      o.position.copy(base.pos)
      o.rotation.y = -base.yaw
      o.add(new T.Mesh(nacelle, enamel))
      for (let i = 0; i < 3; i++) {
        const fin = new T.Mesh(blade, enamel)
        const a = (i * PI * 2) / 3
        fin.position.set(-sin(a) * 7.5, cos(a) * 7.5, 1.65)
        fin.rotation.z = a
        o.add(fin)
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
  const emit = flakes(group, world, rand)
  group.userData.cullPlants = (eye) => {
    cull?.(eye)
    for (const [object, p, range] of stands) object.visible = eye.distanceToSquared(p) < range ** 2
  }
  group.userData.weather = (t, eye, scene, light, s, gentle) => {
    const u = phase + t * 0.108
    const intensity = 0.55 + 0.35 * sin(u) + 0.1 * cos(2 * u)
    updateLamps?.(s)
    const { rain, weather } = group.userData.asphalt.userData
    if (rain) weather.set(0.53 + 0.28 * intensity, 0, t)
    emit(t, eye, intensity)
    if (sea) sea.material.uniforms.clock.value = t
    for (const o of turbines) o.rotation.z = t * 0.56 + o.position.x
    scene.fog.density =
      (coast ? 0.0027 : city ? 0.0056 : 0.004) +
      intensity * ({ snow: 0.004, pass: 0.006, forest: 0.0041, dunes: 0.004, city: 0.002 }[world] || 0.0004)
    const flash = world === 'pass' && !gentle ? Math.max(0, sin(t * 0.89 + phase)) ** 150 * 2.4 : 0
    light.atmosphere(intensity, flash)
  }
}
