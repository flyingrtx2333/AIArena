import * as T from '/three.module.min.js'
import { Model, vec, random, group, TAU } from './sculpt.js'
import { finish, garden, inlay, glow } from './surface.js'
import { smooth } from './spells.js'

const { sin, cos, PI } = Math
const lightning = 0xcbddff
const gilt = 0xffad35
const additive = () =>
  new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
  })

// Distinct from the strategic view. Camera and actors occupy the same wet,
// broken mountaintop, with the far horizon fixed at optical infinity.
function terrace(scene, rng) {
  const storm = new T.TextureLoader().load('/games/tiandao/tempest.webp')
  storm.colorSpace = T.SRGBColorSpace
  const sky = new T.Mesh(
    new T.SphereGeometry(90, 48, 28),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { panorama: { value: storm }, flash: { value: 0 }, crop: { value: 1 } },
      vertexShader: `varying vec3 view;
      void main() {
        view=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);
      }`,
      fragmentShader: `varying vec3 view;
      uniform sampler2D panorama;
      uniform float flash;
      uniform float crop;
      void main() {
        // Pan a finite section of the distant valley as the lens swings
        // upward. Avoid stretching the last row of cloud across the sky.
        vec3 d=mat3(viewMatrix)*view;
        vec2 look=-vec2(viewMatrix[0][2],viewMatrix[1][2]);
        vec2 uv=vec2(.54,.504)+clamp(look*.148,vec2(-.10,-.07),vec2(.06,.073))+crop*vec2(.472,1.11)*d.xy/(-d.z);
        vec3 c=texture2D(panorama,clamp(uv,.002,.998)).rgb;
        float bolt=exp(-length((uv-vec2(.677,.88))*vec2(8.,5.)));
        gl_FragColor=vec4(c*(.62+flash*.52)+bolt*flash*vec3(.57,.72,1.),1.);
        #include <colorspace_fragment>
      }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)
  const rock = new Model(),
    blocks = new Model(),
    bronze = new Model(),
    trees = garden(scene, rng)
  for (let i = 0; i < 75; i++) {
    const angle = i * 2.4,
      r = 5.2 + rng() * 4.5
    const x = 2.11 + r * cos(angle),
      z = -2.8 + r * sin(angle)
    if (Math.abs(x - 2) < 2.4 && z > 0) continue
    const size = 0.46 + rng() * 2.34
    const h = rng() * 0.69 - 1.69
    rock.rock(0xc2c7d2, x, h, z, size, 1.73, size * 0.96, [rng() * 0.24, angle, rng() * 0.26], 1)
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 11; j++) {
      const x = side * (10 + rng() * 8),
        z = -rng() * 17 - 2,
        h = rng() * 6 - 5
      rock.rock(0x8792a1, x, h - 6, z, 2, 7, 2.3, [0.12, j * 0.6, side * 0.12], 1)
      trees.tree(x, h - 0.21, z, 1.89 + rng() * 3.8)
    }
  }
  for (let i = 0; i < 14; i++) {
    const w = 1 + rng() * 0.7
    const a = (i * TAU) / 14
    blocks.box(0x939aaa, 2 + 4.19 * cos(a), -0.37, -3 + 4.19 * sin(a), w, 0.71, 1.97, [
      0.028 * rng(),
      -a,
      0.029 * rng(),
    ])
  }
  blocks.cone(0xdadce1, 2, -0.391, -3, 4.1, 4.2, 0.78, 48)
  for (let i = 0; i < 7; i++) {
    const y = -0.148 * i
    blocks.box(0xc2c5cc, 2, y - 0.264, 1.25 + i * 0.47, 4.37, 0.35, 0.66)
  }
  blocks.box(0xc3cacf, -0.4, -1.31, 5.94, 15, 0.58, 6)
  for (let i = 0; i < 41; i++) {
    const x = -6 + rng() * 15,
      z = 3.29 + rng() * 4.72,
      s = 0.077 + rng() * 0.39
    rock.rock(0x7c8288, x, -1.027, z, s, s * rng(), s, [0.3, i * 2.4, -0.12])
  }
  for (const r of [2.6, 2.66, 3.34, 3.49]) bronze.ring(0xc29c62, 2, 0.028, -3, r, 0.018, undefined, 96)
  for (let i = 0; i < 84; i++) {
    const a = (i * TAU) / 84,
      r = 3.06
    bronze.box(0xb39362, 2 + r * sin(a), 0.016, -3 + r * cos(a), 0.04, 0.03, i % 7 ? 0.12 : 0.54, [0, a, 0])
  }
  inlay(scene, 2, 0.013, -3, 2.61)
  finish(rock, scene, 0, 4.5)
  finish(blocks, scene, 1, 3.1, { specular: 0xabbfdc, shininess: 39 })
  bronze.mesh(scene)
  trees.build()
  return sky.material.uniforms
}

function rainCurtain(scene, rng) {
  const n = 2250
  const g = new T.BufferGeometry()
  const source = Array.from({ length: n }, () => [
    rng() * 32 - 16,
    rng() * 16,
    8 - rng() * 25,
    0.086 + rng() * 0.18,
  ])
  const a = new T.BufferAttribute(new Float32Array(n * 6), 3)
  g.setAttribute('position', a)
  const material = new T.LineBasicMaterial({
    color: 0xdce9ff,
    transparent: true,
    opacity: 0.27,
    depthWrite: false,
  })
  const rain = new T.LineSegments(g, material)
  rain.frustumCulled = false
  scene.add(rain)
  return (t, fade) => {
    material.opacity = 0.21 * fade
    for (let i = 0; i < n; i++) {
      const [x, y, z, len] = source[i]
      const h = 13 - ((y + t * 12) % 16)
      a.setXYZ(i * 2, x + 0.26 * h, h, z)
      a.setXYZ(i * 2 + 1, x + 0.26 * (h + len), h + len, z)
    }
    a.needsUpdate = true
  }
}

function ward(scene, rng) {
  const dial = new Model(),
    glyphs = new Model()
  for (const r of [1.37, 1.53, 1.67, 1.89, 1.91])
    dial.ring(gilt, 0, 0, 0, r, r === 1.53 ? 0.016 : 0.008, [0, 0, 0], 120)
  for (let i = 0; i < 128; i++) {
    const a = (i * TAU) / 128
    dial.box(gilt, 1.62 * cos(a), 1.62 * sin(a), 0, i % 4 ? 0.044 : 0.09, 0.009, 0.011, [0, 0, a])
    if (i % 8 === 0) {
      dial.box(0xffecb7, 1.534 * cos(a), 1.534 * sin(a), 0, 0.081, 0.081, 0.012, [0, 0, a + 0.785])
      for (let k = 0; k < 4; k++) {
        const v = a + 0.046 * k
        glyphs.box(gilt, 1.798 * cos(v), 1.798 * sin(v), 0, 0.084 + rng() * 0.071, 0.014, 0.012, [0, 0, v])
        glyphs.box(gilt, 1.71 * cos(v), 1.71 * sin(v), 0, 0.013, 0.057, 0.012, [0, 0, v])
      }
    }
  }
  const base = group(scene)
  const disk = dial.mesh(base, additive()),
    runes = glyphs.mesh(base, additive())
  disk.material.blending = runes.material.blending = T.NormalBlending
  const shell = new T.Mesh(
    new T.SphereGeometry(1.84, 56, 40),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: 0 } },
      vertexShader: `varying float edge;
    void main(){
      vec4 p=modelViewMatrix*vec4(position,1.);
      edge=1.-max(0.,dot(normalMatrix*normal,normalize(-p.xyz)));
      gl_Position=projectionMatrix*p;
    }`,
      fragmentShader: `varying float edge;
    uniform float strength;
    void main(){
      gl_FragColor=vec4(1.,.70,.22,strength*(.05+.84*edge*edge));
    }`,
    }),
  )
  base.add(shell)
  const cracks = new Model()
  for (let i = 0; i < 8; i++) {
    let last = [0, 0, 0]
    for (let j = 1; j < 10; j++) {
      const r = j * 0.21,
        a = i * 0.785 + rng() * 0.32
      const next = [cos(a) * r, sin(a) * r, -0.5 * r]
      cracks.bar(0xffe2a1, last, next, 0.016, 0.004, 4)
      last = next
    }
  }
  const veins = cracks.mesh(base, additive())
  veins.position.z = 1
  const shards = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshPhongMaterial({
      color: 0xffe9b4,
      emissive: 0x95500e,
      specular: 0xfffbea,
      side: T.DoubleSide,
      transparent: true,
    }),
    138,
  )
  shards.frustumCulled = false
  base.add(shards)
  const piece = new T.Object3D()
  const path = Array.from({ length: shards.count }, () => [
    rng() * TAU,
    rng() * 1.4 + 0.4,
    rng() * 4 + 1,
    rng() * 0.17 + 0.024,
    rng() - 0.24,
  ])
  return (position, u, breaks) => {
    base.position.copy(position)
    base.position.z -= 0.39
    const shatter = breaks ? smooth(u, 0.576, 0.936) : 0
    base.rotation.y = -0.195 + 0.13 * sin(4 * u)
    disk.rotation.z = 0.57 * u
    runes.rotation.z = -1.9 * u
    disk.material.opacity = runes.material.opacity = (0.88 + 0.11 * sin(u * 19)) * (1 - smooth(shatter, 0, 0.118))
    shell.material.uniforms.strength = disk.material.opacity
    veins.material.opacity = breaks ? smooth(u, 0.484, 0.574) * (1 - smooth(shatter, 0.01, 0.13)) : 0
    shards.visible = shatter > 0 && shatter < 1
    if (!shards.visible) return
    shards.material.opacity = 1 - shatter ** 2
    for (const [i, [a, r, v, w, dz]] of path.entries()) {
      const f = r + shatter * v
      piece.position.set(f * cos(a), f * sin(a) - shatter ** 2 * 4.7, shatter * v * dz)
      piece.rotation.set(a + shatter * v, v + shatter * 8, dz + shatter * 9)
      piece.scale.set(w, 0.027, w * 0.39)
      piece.updateMatrix()
      shards.setMatrixAt(i, piece.matrix)
    }
    shards.instanceMatrix.needsUpdate = true
  }
}

function strike(scene, rng) {
  const bolt = new Model()
  for (let n = -1; n <= 1; n++) {
    let a = [0, 0, 0]
    for (let i = 1; i <= 66; i++) {
      const y = i * 0.16
      const p = [n * y * 0.32 + sin(i * 0.72) * 0.09 + (rng() - 0.5) * 0.23, y, 0.11 * sin(i * 1.7)]
      bolt.bar(n === 0 ? 0xffffff : lightning, a, p, n ? 0.012 : 0.033, n ? 0.009 : 0.026, 5)
      if (i % 8 === 0) {
        let prev = p
        for (let j = 0; j < 8; j++) {
          const end = [prev[0] + rng() * 0.27 * (n || 1), prev[1] - 0.12, prev[2] + 0.22 * (rng() - 0.5)]
          bolt.bar(lightning, prev, end, 0.009, 0.004, 4)
          prev = end
        }
      }
      a = p
    }
  }
  const mesh = bolt.mesh(scene, additive())
  const bloom = glow(scene, 0, 0, 0, 4.8, lightning, 1.31)
  const spill = new T.PointLight(lightning, 0, 15)
  scene.add(spill)
  return (p, u, strength) => {
    mesh.position.copy(p)
    mesh.position.y += 1.22
    mesh.rotation.y = u * 36
    mesh.scale.x = 1 + 0.28 * sin(u * 67)
    mesh.material.opacity = strength
    mesh.visible = strength > 0.05
    bloom.position.copy(mesh.position)
    bloom.material.opacity = strength * 0.72
    spill.position.copy(mesh.position)
    spill.position.z += 1.19
    spill.intensity = strength * 6.5
  }
}

function stream(scene, color, count) {
  const n = 60
  const g = new T.BufferGeometry(),
    pos = new T.BufferAttribute(new Float32Array(n * count * 3), 3)
  g.setAttribute('position', pos)
  const indices = []
  for (let j = 0; j < count; j++) for (let i = 1; i < n; i++) indices.push(n * j + i - 1, n * j + i)
  g.setIndex(indices)
  const mat = new T.LineBasicMaterial({
    transparent: true,
    depthWrite: false,
    color,
    blending: T.AdditiveBlending,
  })
  const wire = new T.LineSegments(g, mat)
  wire.frustumCulled = false
  scene.add(wire)
  const halo = glow(scene, 0, 0, 0, 1.91, color, 1.13)
  return (a, b, t, angle) => {
    const show = a && t > 0.003 && t < 0.999
    halo.visible = wire.visible = !!show
    if (!show) return
    const head = Math.min(1, t * 1.86)
    const tail = Math.max(0, (t - 0.52) * 2.08)
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < n; i++) {
        const v = tail + ((head - tail) * i) / (n - 1),
          bend = sin(PI * v),
          r = 0.023 * j
        const x = a.x + (b.x - a.x) * v + bend * r * cos(v * 7 + j)
        const y = a.y + (b.y - a.y) * v + bend * (angle + r * sin(v * 7 + j))
        const z = a.z + (b.z - a.z) * v
        pos.setXYZ(j * n + i, x, y, z)
        if (!j && i === n - 1) halo.position.set(x, y, z)
      }
    }
    pos.needsUpdate = true
  }
}

function ash(scene, rng) {
  const paper = new Model()
  paper.box(0x9f2217, 0, -0.14, 0, 0.16, 0.35, 0.017)
  for (let j = 1; j < 6; j++) paper.box(gilt, 0, -j * 0.047, 0.01, 0.088, 0.009, 0.013, [0, 0, rng()])
  const silk = paper.mesh(scene)
  const fire = glow(scene, 0, 0, 0, 1, 0xff7616, 1.29)
  const p = new T.BufferAttribute(new Float32Array(480), 3)
  const motes = new T.Points(
    new T.BufferGeometry().setAttribute('position', p),
    new T.PointsMaterial({ color: 0xff841e, size: 0.027, transparent: true, blending: T.AdditiveBlending }),
  )
  motes.frustumCulled = false
  scene.add(motes)
  const seeds = Array.from({ length: p.count }, () => [rng(), rng(), rng()])
  return (hand, u) => {
    silk.visible = fire.visible = motes.visible = !!hand && u < 0.67
    if (!hand) return
    silk.position.copy(hand)
    silk.rotation.set(0.23, 1.29, -0.56)
    silk.scale.setScalar(1 - smooth(u, 0.21, 0.53))
    fire.position.copy(hand)
    fire.position.y -= 0.18
    fire.material.opacity = 1.72 * (1 - smooth(u, 0.41, 0.61))
    motes.material.opacity = 1 - smooth(u, 0.49, 0.67)
    for (const [i, [x, y, z]] of seeds.entries()) {
      const h = (u * 2 + x) % 1
      p.setXYZ(i, hand.x - h * y * 1.24, hand.y - 0.19 + h * (z - 0.28), hand.z + h * z)
    }
    p.needsUpdate = true
  }
}

export function summit() {
  const rng = random(2044),
    scene = new T.Scene()
  scene.fog = new T.FogExp2(0x95a8bd, 0.028)
  const sky = terrace(scene, rng)
  const rim = new T.DirectionalLight(0xffe1c2, 4.13)
  rim.position.set(-3, 6, -7)
  const key = new T.DirectionalLight(0xe6ecff, 1.04)
  key.position.set(2, 5, 3)
  scene.add(rim, key, new T.HemisphereLight(0xe9edff, 0x6e7294, 1.15))
  const rain = rainCurtain(scene, rng),
    disk = ward(scene, rng),
    bolt = strike(scene, rng),
    oath = ash(scene, rng)
  const rays = [stream(scene, 0xffbc4a, 11), stream(scene, 0x65ddff, 8), stream(scene, 0xbc81ff, 6)]
  const burst = glow(scene, 0, 0, 0, 7.8, 0xffd28b)
  const camera = new T.PerspectiveCamera(41, 1, 0.05, 136)
  const target = vec(),
    aim = vec()
  const arc = new T.Spherical()
  return (renderer, heroes, story, ratio, u, t, orbit) => {
    const { attackers, defender, breaks, winner, traitor } = story
    const drop = breaks ? smooth(u, 0.62, 0.93) : 0
    const rise = winner ? smooth(u, 0.56, 1) : 0
    const force = smooth(u, 0.29, 0.48) * (1 - smooth(u, 0.59, 0.74))
    const impact = smooth(u, 0.5, 0.59) * (1 - smooth(u, 0.59, 0.745))
    const center = heroes[defender]
    const held = []
    const pose = (h, role, x, y, z, yaw) => {
      const root = h.root
      held.push([root, root.parent, root.position.clone(), root.rotation.clone()])
      scene.add(root)
      root.position.set(x, y, z)
      root.rotation.set(0, yaw, 0)
      h.action(t, role, force, drop, rise, target)
      root.updateMatrixWorld(true)
    }
    pose(center, 'ward', 2, 1.46 + 0.15 * sin(4 * t) - drop * 1.42 + rise * 4.56, -3, -0.39)
    target.copy(center.root.position)
    target.y += 1.34
    disk(target, u, breaks)
    const leader = heroes[attackers[0]]
    if (leader) pose(leader, 'sword', -1.56 + 0.17 * force, -0.39 + 0.26 * force, 5.75 - 0.59 * force, 2.21)
    const left = heroes[attackers[1]],
      right = heroes[attackers[2]]
    if (left)
      pose(
        left,
        'flight',
        -4.12 + force * 1.96,
        3.82 - 0.64 * force + 0.18 * sin(t * 2),
        -2.9 + force * 0.87,
        1.78,
      )
    if (right)
      pose(
        right,
        'flank',
        5.65 - force * 0.86,
        3.62 - 0.59 * force + 0.13 * sin(t * 3),
        -2.87 + force * 1.29,
        -1.98,
      )
    ;[leader, left, right].forEach((h, i) => {
      const source = h?.tip()
      rays[i](source, target, smooth(u, 0.3 + i * 0.022, 0.74 - i * 0.02), [0.1, 0.7, -0.48][i])
    })
    oath(traitor && leader ? leader.hand() : null, u)
    const voltage =
      smooth(u, 0.12, 0.34) *
      (1 - smooth(u, 0.58, winner ? 0.97 : 0.7)) *
      (0.74 + 0.22 * sin(u * 76) + impact * 0.65)
    bolt(target, u, voltage)
    sky.flash.value = voltage * 0.32 + impact * 0.91
    sky.crop.value = Math.min(1, ratio / 1.78, 2.18 / ratio)
    burst.position.copy(target)
    burst.position.z += 0.88
    burst.material.opacity = impact * 0.67 + rise * 0.43
    rain(t, 1 - rise)
    // Pull past the oath-breaker's sword as the ward fails.
    const push = smooth(u, 0.56, 1)
    const lone = !leader
    camera.aspect = ratio
    camera.fov = (2 * Math.atan(Math.tan(0.356) * Math.max(1, 1.78 / ratio)) * 180) / PI
    camera.updateProjectionMatrix()
    camera.position.set(
      lone ? -2 + u * 4 : -0.68 + u * 0.95 + push * 2.31,
      1.34 + 0.14 * sin(u * 5) + push * 2.2,
      lone ? 7 - u * 4 : 8.37 + u * 0.83 - push * 6.8,
    )
    aim.set(lone ? 2 : -0.33 + 2.33 * push, 2.74 + 0.23 * force - push * 0.49 - drop * 0.55 + rise * 4.49, -3)
    camera.position.y += sin(105 * u) * 0.087 * impact
    if (orbit.yaw || orbit.pitch || orbit.zoom !== 1) {
      arc.setFromVector3(camera.position.sub(aim))
      arc.theta += orbit.yaw
      arc.phi -= orbit.pitch
      arc.radius /= orbit.zoom
      camera.position.setFromSpherical(arc.makeSafe()).add(aim)
      camera.position.y = Math.max(camera.position.y, 0.54)
    }
    camera.lookAt(aim)
    renderer.render(scene, camera)
    for (const [root, parent, p, r] of held) {
      parent.add(root)
      root.position.copy(p)
      root.rotation.copy(r)
    }
  }
}
