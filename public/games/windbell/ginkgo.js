import * as T from '/three.module.min.js'
import { Patch, foliageMaterial } from './flora.js'
import { buildings } from './campus-plan.js'

const tau = Math.PI * 2
const polar = (a, r, y) => new T.Vector3(r * Math.sin(a), y, r * Math.cos(a))
const fan = [0, 0],
  fan2 = [512, 0],
  streamer = [1024, 0],
  fir = [1536, 0]
const laurel = [0, 512],
  sprout = [512, 512],
  litter = [1024, 512],
  leaf = [1536, 512]
const tint = (color, scale = 1) => new T.Color(color).multiplyScalar(scale)
function random(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

// Paint each botanical spray once. The same fan-shaped, split leaf appears on
// the canopy, on the ground and in the air at three different scales.
function autumn(materials) {
  const rand = random(1752)
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const grey = (v) => 'rgb(' + [v, v, v].join() + ')'
  function tile([x, y], paint) {
    ctx.save()
    ctx.translate(x + 256, y)
    ctx.beginPath()
    ctx.rect(-250, 5, 500, 502)
    ctx.clip()
    paint()
    ctx.restore()
  }
  function line(x, y, u, v, width, color) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function biloba(x, y, angle, r, bright, gold = false) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(r, r * (0.58 + rand() * 0.44))
    const color = gold
      ? 'rgb(' + [bright, bright * (0.53 + rand() * 0.36), bright * 0.09].join() + ')'
      : grey(bright)
    line(0, -0.59, 0, 0.17, 0.047, color)
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(-0.1, 0.27, -0.71, 0.42, -0.93, 0.63)
    ctx.quadraticCurveTo(-0.67, 1, -0.1, 1)
    ctx.lineTo(0, 0.72)
    ctx.lineTo(0.09, 1)
    ctx.quadraticCurveTo(0.62, 1.04, 0.93, 0.59)
    ctx.bezierCurveTo(0.53, 0.38, 0.16, 0.23, 0, 0)
    ctx.fill()
    ctx.clip()
    ctx.globalAlpha = 0.24
    for (let k = -6; k <= 6; k++) {
      const a = k * 0.176
      line(0, 0, Math.sin(a) * 1.3, Math.cos(a) * 1.3, k === 0 ? 0.12 : 0.038, k % 2 ? '#fff' : '#643813')
    }
    ctx.restore()
  }
  function broad(variant) {
    // Ginkgo leaves emerge in short radial clusters along an irregular twig.
    // Keep small gaps all the way through the crown, including the tips.
    const points = []
    let x = 0,
      y = 7
    for (let j = 0; j < 6; j++) {
      const dx = (rand() - 0.5) * 44
      line(x, y, x + dx, y + 65, 6 - j * 0.78, '#715745')
      x += dx
      y += 65
      points.push([x, y])
    }
    for (let i = 0; i < 13; i++) {
      let [x, y] = points[Math.floor(i * 0.45)]
      const side = i % 2 ? -1 : 1
      const dx = side * (0.72 + rand() * 0.38) * (150 + 40 * Math.sin(i * 0.34))
      const dy = Math.min(456 - y, 57 + rand() * 92)
      const clusters = 5 + Math.floor(rand() * 4)
      for (let j = 0; j < clusters; j++) {
        const u = x + dx / clusters + (rand() - 0.5) * 19,
          v = y + dy / clusters + (rand() - 0.5) * 21
        line(x, y, u, v, 3.1 - j * 0.26, '#76603d')
        x = u
        y = v
        const shade = rand() * 66 + 157
        const count = 3 + Math.floor(rand() * 6)
        for (let k = 0; k < count; k++) {
          const a = k * 2.4 + rand() * 1.45
          const offset = 7 + rand() * 13
          const r = (9 + rand() * 11) * variant
          biloba(x + Math.sin(a) * offset, y + Math.cos(a) * offset, -a, r, shade + (rand() - 0.44) * 86)
        }
      }
    }
  }
  tile(fan, () => broad(0.94))
  tile(fan2, () => broad(1.12))

  // Distribute scanned shoots into different crowns. These cutouts carry their own
  // twig structure and alpha, shared by the light pass and the shadow pass.
  tile(laurel, () => {
    if (!materials.spray.image.width) return
    ctx.translate(0, 7)
    ctx.rotate(Math.PI)
    ctx.filter = 'grayscale(1) brightness(1.93)'
    for (let i = 0; i < 5; i++) {
      ctx.save()
      ctx.rotate((i - 2) * 0.29)
      const h = 390 + 83 * Math.cos(i * 2.8)
      ctx.drawImage(materials.spray.image, i % 2 ? 0 : 485, 12, 381, 970, -96, -h, 192, h)
      ctx.restore()
    }
  })
  tile(streamer, () => {
    for (let i = 0; i < 12; i++) {
      let x = 0,
        y = 0
      const offset = (i - 5.5) * 36,
        h = 290 + rand() * 179
      for (let j = 1; j <= 26; j++) {
        const t = j / 26
        const u = offset * (1 - Math.exp(-8 * t)) + 14 * Math.sin(t * 6 + i),
          v = h * t
        line(x, y, u, v, 2.2, '#928563')
        x = u
        y = v
        ctx.beginPath()
        ctx.ellipse(
          x + (j % 2 ? 7 : -7),
          y + 16,
          rand() * 4 + 3,
          20 + rand() * 17,
          j % 2 ? -0.39 : 0.39,
          0,
          tau
        )
        ctx.fillStyle = grey(rand() * 92 + 145)
        ctx.fill()
      }
    }
  })
  for (const [j, region] of [fir, sprout].entries()) {
    tile(region, () => {
      ctx.filter = 'grayscale(1) brightness(2.55)'
      for (let i = 0; i < 7; i++) {
        ctx.save()
        ctx.translate(0, 25)
        ctx.rotate(Math.PI + (i - 3) * 0.234)
        const h = 310 + 135 * (1 - Math.abs(i - 3) / 3)
        const [x, y, w, d] = i % 2 === j ? [191, 30, 251, 301] : [344, 411, 310, 389]
        ctx.drawImage(materials.needle.image, x, y, w, d, -112, -h, 225, h)
        ctx.restore()
      }
    })
  }
  tile(litter, () => {
    for (let i = 0; i < 1240; i++) {
      const a = rand() * tau,
        r = rand() ** 0.71 * 242
      biloba(Math.sin(a) * r, 250 + Math.cos(a) * r, rand() * tau, 2.5 + rand() * 6, 142 + rand() * 138, true)
    }
  })
  tile(leaf, () => biloba(0, 165, 0, 242, 255))
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.flipY = false
  map.anisotropy = 2
  return map
}

function specimen(kind, seed, low) {
  const patch = new Patch(),
    wood = new Patch(),
    edges = new Patch(),
    rand = random(seed)
  const conifer = kind === 'redwood',
    golden = kind === 'ginkgo',
    willow = kind === 'willow'
  const height = 11,
    r = conifer ? 0.174 : golden ? 0.197 : 0.29
  function branch(points, radii, sides) {
    const axis = points.at(-1).clone().sub(points[0]).normalize()
    const u = axis
      .clone()
      .cross(new T.Vector3(1, 0.12, 0.34))
      .normalize()
    const v = u.clone().cross(axis)
    let length = 0
    for (let j = 0; j < points.length; j++) {
      if (j) length += points[j].distanceTo(points[j - 1])

      const paint = tint(
        0xe6ded1,
        (0.77 + rand() * 0.25) * (0.55 + 0.45 * T.MathUtils.smoothstep(points[j].y, 0, 0.45))
      )
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * tau
        const n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a))
        const k =
          1 +
          0.068 * Math.cos(3 * a + 0.64 * j) +
          0.062 * Math.sin(7 * a + 0.21 * j) +
          0.025 * Math.cos(13 * a)
        const p = points[j].clone().addScaledVector(n, radii[j] * k)
        wood.vertex(p, n, paint, fan, 0, 0)
        const start = wood.uv.length - 2
        wood.uv[start] = (i / sides) * Math.max(0.24, Math.round((6.28 * radii[0]) / 1.48))
        wood.uv[start + 1] = length / 1.48
        if (i && j) wood.join(sides + 1)
      }
    }
  }
  const scatter = random(seed + 375)
  // A spray has a raised midrib and a curved tip. Outer ginkgo twigs also
  // carry individual tilted fan leaves at walking distance.
  function spray(tile, p, a, width, rise, reach, color, flex = 0.062) {
    const isLeaf = tile === fan || tile === fan2
    const bend = polar(a + Math.PI * 0.5, (rand() - 0.5) * width * 0.32, (rand() - 0.44) * width * 0.25)
    const side = polar(a + Math.PI * 0.5, width * 0.5, (rand() - 0.5) * width * 0.68)
    const delta = polar(a, reach, rise)
    const down = scatter() * 0.27 * width
    const point = (f, k) =>
      p
        .clone()
        .addScaledVector(delta, f)
        .addScaledVector(bend, Math.sin(Math.PI * f))
        .addScaledVector(side, k * (0.77 + f * 0.23))
    const rows = low ? 1 : 2
    for (let i = 0; i <= rows; i++) {
      const f = i / rows
      for (const k of [-1, 1]) {
        const q = point(f, k)
        q.y += down * (2 * f * (1 - f) - f * f * 0.67)
        const n = polar(a + k * 0.36, 0.73, 0.86 - f * 0.39 + scatter() * 0.28).normalize()
        patch.vertex(q, n, color.clone().multiplyScalar(0.43 + f * 0.6), tile, (k + 1) / 2, f, flex * f)
      }
      if (i) patch.join(2)
    }
    if (low || !isLeaf) return
    for (let i = 0; i < 24; i++) {
      const f = 0.3 + scatter() * 0.71,
        k = (i % 2 ? 1 : -1) * (0.33 + 0.6 * scatter()) * Math.sin(f * 2.65 + 0.36)
      const q = point(f, k)
      q.y += down * (2 * f * (1 - f) - f * f * 0.67)
      const angle = a + k * 1.5 + (scatter() - 0.5) * 1.34
      const size = 0.081 + scatter() * 0.091
      const vein = polar(angle, size * (0.26 + scatter() * 0.71), size * (scatter() - 0.75))
      const across = polar(angle + Math.PI * 0.5, size * 0.52, (scatter() - 0.5) * size * 0.69)
      const c = color.clone().multiplyScalar(0.58 + scatter() * 0.89)
      const n = polar(angle, 0.88, 0.25 + scatter()).normalize()
      for (const v of [0, 1])
        for (const u of [0, 1]) {
          const pos = q
            .clone()
            .addScaledVector(across, 2 * u - 1)
            .addScaledVector(vein, v)
          edges.vertex(pos, n, c, leaf, u, v, flex * f + v * 0.023)
        }
      edges.join(2)
    }
  }
  const lean = polar(tau * rand(), rand() * (conifer ? 0.24 : 0.83), 0)
  const stem = (t) =>
    lean
      .clone()
      .multiplyScalar(t * t)
      .add(new T.Vector3(0, t * height, 0))
  const tip = conifer ? 0.965 : willow ? 0.573 : 0.83
  branch(
    [
      stem(-0.009),
      stem(0.017),
      stem(0.047),
      stem(0.11),
      stem(0.17),
      stem(0.244),
      stem(0.37),
      stem(0.53),
      stem(tip),
    ],
    [r * 1.49, r * 1.18, r * 1.03, r * 0.97, r * 0.89, r * 0.87, r * 0.74, r * 0.6, r * 0.13],
    low ? 9 : 16
  )
  for (let i = 0; i < (low ? 3 : 6); i++) {
    const a = i * 2.4
    branch(
      [stem(0.032), polar(a, r * 0.87, 0.135), polar(a, r * 1.64, -0.045)],
      [r * 0.47, r * 0.42, r * 0.17],
      5
    )
  }
  if (conifer) {
    const count = low ? 45 : 73
    for (let i = 0; i < count; i++) {
      const t = i / count,
        a = i * 2.4 + rand() * 0.71,
        p = stem(0.102 + t * 0.85)
      const reach = (0.24 + 2.54 * (1 - t) ** 0.65) * (0.48 + rand() * 0.65)
      const rise = (t - 0.3) * 0.68 + rand() * 0.27
      const b = p.clone().add(polar(a, reach * 0.87, rise))
      const m = p
        .clone()
        .lerp(b, 0.42)
        .add(polar(a + 1.4, rand() * 0.19, -0.19))
      branch([p, m, b], [0.052, 0.034, 0.009], 4)
      const shade = tint(rand() < 0.27 ? 0xe29844 : 0xc05e29, 0.54 + rand() * 0.81 + t * 0.33)
      for (let j = 0; j < (low ? 4 : 7); j++) {
        const q = p.clone().lerp(b, j * 0.115)
        spray(
          j % 2 ? fir : sprout,
          q,
          a + 0.63 * (j % 2 ? 1 : -1) * rand(),
          0.46 + reach * 0.34,
          0.16 + rand() * 0.72,
          rise * 0.34 + reach * (0.79 - j * 0.05),
          shade
        )
      }
    }
  } else {
    const count = low ? 9 : golden || willow ? 14 : 12
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1),
        a = 2.399 * i + rand() * 0.64
      const base = willow ? 0.237 + t * 0.244 : 0.237 + t * 0.525 + rand() * 0.062
      const p = stem(base)
      const reach = (golden ? 2.98 : 3.56) * (1 - 0.73 * t * t) * (0.61 + rand() * 0.68)
      const rise = willow ? 2.9 + t : 0.93 + rand() * 1.97
      const end = p.clone().add(polar(a, reach * 0.93, rise))
      const elbow = p
        .clone()
        .add(polar(a + rand() * 0.63 - 0.29, reach * 0.46, rise * (0.24 + rand() * 0.29)))
      const crook = elbow
        .clone()
        .lerp(end, 0.52)
        .add(polar(a + Math.PI * 0.5, (rand() - 0.5) * 0.46, (rand() - 0.52) * 0.25))
      branch([p, elbow, crook, end], [r * 0.38, r * 0.29, r * 0.175, r * 0.055], 6)
      for (let k = 0; k < 4; k++) {
        const b = a + (k % 2 ? 1 : -1) * (0.33 + rand() * 1.09)
        const from = k === 0 ? elbow : k === 1 ? crook : end
        const spire = from.clone().add(polar(b, 0.46 + rand() * 0.64, 0.34 + rand() * 0.73))
        branch([from, spire], [r * 0.21, 0.014], 3)
        const bright = 1.01 + t * 0.31 + rand() * 0.23
        for (let j = 0; j < (low ? 4 : 6); j++) {
          const d = b + j * 2.4
          const origin = spire.clone().add(polar(d, rand() * 0.25, -rand() * 0.33))
          const size = (golden ? 1.07 : 1.3) + rand() * 0.82
          const shade = tint(
            golden ? (t > 0.45 ? 0xffe451 : 0xeab736) : willow ? 0x8eb439 : 0x629043,
            bright * (0.53 + rand() * 0.84)
          )
          spray(
            golden ? (j % 2 ? fan : fan2) : laurel,
            origin,
            d,
            size * (low ? 1.25 : 1),
            size * (j % 3 === 0 ? -0.47 + rand() * 0.36 : 0.03 + rand() * 0.61),
            size * (0.44 + rand() * 0.46),
            shade
          )
        }
        if (willow) {
          const q = spire.clone().add(polar(b, 0.86, 0.07))
          const curtain = tint(0xa5be43, 0.74 + rand() * 0.74)
          for (const s of [-1, 1])
            spray(
              streamer,
              q,
              b + s * 0.56,
              2.1,
              -Math.min(q.y - 1, 2.7 + rand() * 3.7),
              s * 0.59,
              curtain,
              0.21
            )
        }
      }
    }
  }
  return { patch, wood, edges }
}

function plants(scene, geometry, mat, locations, rand, shadow = null, clearance) {
  if (!locations.length) return
  const mesh = new T.InstancedMesh(geometry, mat, locations.length)
  const dummy = new T.Object3D()
  locations.forEach(({ x, y = 0, z, h, kind }, i) => {
    const verge = clearance ? clearance(x, z) / 8 : Infinity
    const radius = Math.max(0.02, Math.min((h / 11) * (0.9 + rand() * 0.25), verge))
    dummy.scale.set(radius, h / 11, radius)
    dummy.position.set(x, y, z)
    dummy.rotation.y = rand() * tau
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    const tone =
      kind === 'ginkgo'
        ? tint(0xffcca6).lerp(tint(0xeffacb), rand())
        : tint(0xffefe0).lerp(tint(0xcdf6ff), rand())
    mesh.setColorAt(i, tone.multiplyScalar(0.93 + rand() * 0.26))
  })
  mesh.receiveShadow = true
  if (shadow) {
    mesh.customDepthMaterial = shadow
    mesh.castShadow = true
  }
  scene.add(mesh)
  return mesh
}

function canopy(map, clock, depth, shadow, day) {
  const m = foliageMaterial(map, clock, depth, shadow)
  const base = m.onBeforeCompile
  m.customProgramCacheKey = () => (shadow ? 'autumn-shadows' : 'autumn-leaves')
  m.onBeforeCompile = (shader) => {
    base(shader)
    shader.vertexShader = shader.vertexShader.replace(
      'float gust=',
      `
        wave+=dot(instanceMatrix[3].xz,vec2(.27,.35));
        float gust=`
    )
    if (shadow) return
    shader.uniforms.day = day
    shader.fragmentShader =
      'uniform float day;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
      #include <emissivemap_fragment>
      // Warm transmission through the thinner yellow fan leaves.
      if (vMapUv.x < .5 && vMapUv.y < .5) {
        float through=.18;
        #if NUM_DIR_LIGHTS > 0
          through+=.49*pow(max(0.,dot(normalize(-vViewPosition),directionalLights[0].direction)),2.);
        #endif
        totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.93,.57)*day*through;
      }`
      )
  }
  return m
}

function groundCover(scene, map, locations, clock, low, day, bank) {
  // Restrict both wind drift and dry leaves to the verge. The library's
  // seven steps extend 2.38 m east. Main hall stairs are inside its portico.
  function clearance(x, z) {
    let radius = bank ? bank(x, z) - 1.2 : Infinity
    for (const b of buildings) {
      const dx = Math.abs(x - b.x) - (b.rot ? b.d : b.w) * 0.5
      const dz = Math.abs(z - b.z) - (b.rot ? b.w : b.d) * 0.5
      const steps = b.kind === 'library' && x > b.x ? 2.38 : 0
      radius = Math.min(radius, Math.hypot(Math.max(0, dx - steps), Math.max(0, dz)) - 0.35)
    }
    return radius
  }
  const rand = random(814)
  const up = new T.Vector3(0, 1, 0)
  const scatter = new Patch()
  for (let i = 0; i < (low ? 5 : 10); i++) {
    const r = Math.sqrt(rand()) * 4
    const p = polar(i * 2.399, r, 0.041 + rand() * 0.015)
    const angle = rand() * tau,
      size = (2.2 + rand() * 2.4) * (low ? 1.23 : 1)
    const c = tint(i % 3 === 1 ? 0xe0c490 : 0xfff9eb, 1.22 + 0.25 * Math.sin(7 * i))
    for (const v of [0, 1])
      for (const u of [0, 1]) {
        const point = p
          .clone()
          .add(polar(angle, size * (u - 0.5), 0))
          .add(polar(angle + Math.PI / 2, size * (v - 0.5), 0))
        scatter.vertex(point, up, c, litter, u, v)
      }
    scatter.join(2)
  }
  const layer = new T.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.37, side: T.DoubleSide })
  layer.onBeforeCompile = (shader) => {
    shader.uniforms.day = day
    shader.fragmentShader =
      'uniform float day;\n' +
      shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        `
      #include <alphatest_fragment>
      diffuseColor.rgb /= max(.4,sampledDiffuseColor.a);
      totalEmissiveRadiance+=day*diffuseColor.rgb*.116;
    `
      )
  }
  plants(scene, scatter.mesh(layer).geometry, layer, locations, rand, null, clearance)
  const floaters = new Patch()
  for (let i = 0; i < (low ? 7 : 17); i++) {
    const shade = tint(0xffbe0c, 1.47 + rand() * 0.66)
    const center = polar(rand() * tau, 0.74 + rand() * 3.3, rand() * 6.8)
    const size = 0.095 + rand() * 0.092
    for (const v of [0, 1])
      for (const u of [0, 1]) {
        const point = center.clone().add(new T.Vector3((u - 0.5) * size, 0, (v - 0.5) * size))
        floaters.vertex(point, up, shade, leaf, u, v, i * 1.943)
      }
    floaters.join(2)
  }
  const flying = layer.clone()
  flying.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = clock
    shader.vertexShader =
      'attribute float flex;uniform float windTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      float phase=flex+dot(instanceMatrix[3].xz,vec2(.32,.274));
      float fall=windTime*(.55+.17*sin(phase));
      float spin=phase+windTime*3.1;
      transformed.y=mod(position.y+phase-fall,7.4);
      transformed.x+=.62*sin(spin*.41)+.21*sin(spin)+1.1;
      transformed.z+=.74*sin(spin*.257);
      transformed.y+=(uv.x-.873)*.35*sin(spin*2.)+(uv.y-.75)*.21*cos(spin*1.43);
    `
      )
  }
  const g = floaters.mesh(flying).geometry
  g.boundingSphere = new T.Sphere(new T.Vector3(0, 3.6, 0), 9)
  plants(scene, g, flying, locations, rand, null, clearance)
}

export function ginkgo(scene, trees, materials, bank) {
  const low = matchMedia('(pointer: coarse)').matches
  const clock = { value: 0 },
    depth = { value: 0 },
    day = { value: 1 }
  const rand = random(1978)
  const map = autumn(materials)
  const nearby = []
  for (const wood of [materials.bark, materials.cedar]) {
    wood.vertexColors = true
    wood.onBeforeCompile = (shader) => {
      shader.uniforms.focusDepth = depth
      shader.fragmentShader =
        'uniform float focusDepth;\n' +
        shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
        #include <clipping_planes_fragment>
        if(focusDepth>0. && vViewPosition.z<focusDepth-.72 && length(vViewPosition.xy)*focusDepth/max(.1,vViewPosition.z)<1.68)discard;
      `
        )
    }
  }
  const live = canopy(map, clock, depth, false, day)
  const shadows = canopy(map, clock, depth, true, day)
  for (const kind of ['ginkgo', 'camphor', 'willow', 'redwood']) {
    const members = trees.filter((tree) => tree.kind === kind)
    const variants = kind === 'ginkgo' ? 5 : 3
    for (let j = 0; j < variants; j++) {
      const group = members.filter((tree, i) => i % variants === j)
      if (!group.length) continue
      const { patch, wood, edges } = specimen(kind, 23683 + j * 475, low)
      const woodMat = kind === 'redwood' ? materials.cedar : materials.bark
      const crown = plants(scene, patch.mesh(live).geometry, live, group, rand, shadows)
      const trunks = new T.InstancedMesh(wood.mesh(woodMat).geometry, woodMat, group.length)
      trunks.instanceMatrix = crown.instanceMatrix
      trunks.castShadow = trunks.receiveShadow = true
      scene.add(trunks)
      if (edges.indices.length) {
        const detail = new T.InstancedMesh(edges.mesh(live).geometry, live, group.length)
        detail.receiveShadow = true
        detail.frustumCulled = false
        scene.add(detail)
        nearby.push({ detail, crown, group })
      }
    }
    if (kind === 'ginkgo' && members.length) groundCover(scene, map, members, clock, low, day, bank)
  }
  const transform = new T.Matrix4(),
    colour = new T.Color()
  return (t, night, focusDepth = 0, camera) => {
    for (const { detail, crown, group } of nearby) {
      let count = 0
      for (let i = 0; i < group.length; i++) {
        const tree = group[i]
        if (
          !camera ||
          Math.hypot(
            camera.position.x - tree.x,
            camera.position.z - tree.z,
            camera.position.y - tree.h * 0.6
          ) > 13.5
        )
          continue
        crown.getMatrixAt(i, transform)
        crown.getColorAt(i, colour)
        detail.setMatrixAt(count, transform)
        detail.setColorAt(count++, colour)
      }
      detail.count = count
      detail.visible = count > 0
      if (count) {
        detail.instanceMatrix.needsUpdate = true
        detail.instanceColor.needsUpdate = true
      }
    }
    clock.value = t
    day.value = 1 - night
    depth.value = focusDepth
  }
}
