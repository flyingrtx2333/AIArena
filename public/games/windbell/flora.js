import * as T from '/three.module.min.js'

// Each tile is a single botanical spray, not a photograph of a whole tree.
// Roots are at the top of the canvas. Bend the geometry along the midrib.
const palm = [0, 0, 512, 1024],
  citrus = [512, 0],
  needles = [1024, 0],
  cedar = [1536, 0]
const flowers = [512, 512],
  grass = [1024, 512],
  bark = [1536, 512]
const tau = Math.PI * 2,
  up = new T.Vector3(0, 1, 0)
const polar = (a, r, y) => new T.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
const tint = (c, amount = 1) => new T.Color(c).multiplyScalar(amount)

function atlas(rand) {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const grey = (b) => 'rgb(' + [b, b, b].join() + ')'
  const tile = ([x, y, w = 512, h = 512], draw) => {
    ctx.save()
    ctx.translate(x + 256, y)
    ctx.beginPath()
    ctx.rect(-w / 2 + 4, 4, w - 8, h - 8)
    ctx.clip()
    draw()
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
  // Folded leaves have a bright edge and a darker half on the opposite side of the vein.
  function blade(x, y, u, v, wide, bend, b) {
    const dx = u - x,
      dy = v - y,
      d = Math.hypot(dx, dy) || 1
    const a = (x + u) * 0.5,
      h = (y + v) * 0.5
    for (const s of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(a + ((bend + wide * s) * dy) / d, h - ((bend + wide * s) * dx) / d, u, v)
      ctx.quadraticCurveTo(a + (bend * dy) / d, h - (bend * dx) / d, x, y)
      ctx.fillStyle = grey(b * (s === 1 ? 1 : 0.77))
      ctx.fill()
    }
  }
  tile(palm, () => {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 72; i++) {
        const t = i / 72
        const y = 92 + t * 885 + rand() * 9
        const u = s * (18 + 220 * Math.sin(Math.PI * t ** 0.73) ** 0.64) * (0.69 + rand() * 0.32)
        const v = y + Math.min(1008 - y, (35 + 100 * t) * (rand() * 0.36 + 0.8))
        const b = rand() * 102 + 146
        blade(0, y, u, v, 10 + rand() * 9, -s * (8 + rand() * 34), b)
        if (i % 3) line(0, y, u * 0.42, y + (v - y) * 0.61, 1, grey(b + 24))
      }
      blade(0, 8, s * 5, 1016, 13, 0, 255)
    }
    line(0, 6, 0, 969, 4, '#fcdda3')
  })
  function branch(isPine, isCypress) {
    const shoot = (x, y, u, v, scale) => {
      line(x, y, u, v, 4 * scale, '#a39369')
      const count = isPine ? 42 : isCypress ? 27 : 8
      for (let i = 0; i < count; i++) {
        const t = i / count
        const a = x + (u - x) * t,
          b = y + (v - y) * t
        const angle = Math.atan2(v - y, u - x) + (i % 2 ? -1 : 1) * (0.3 + rand() * 1.05) * (1 - t * 0.4)
        const len = (isPine ? 70 : isCypress ? 64 : 76) * scale * (0.62 + rand() * 0.52)
        const w = (isPine ? 5 : isCypress ? 10 : 34) * scale * (0.65 + rand() * 0.5)
        blade(
          a,
          b,
          a + len * Math.cos(angle),
          b + len * Math.sin(angle),
          w,
          rand() * 16 - 8,
          128 + rand() * 92 + t * 41,
        )
      }
    }
    line(0, 0, 0, 415, 7, '#7b713d')
    const n = isPine ? 22 : isCypress ? 27 : 12
    for (let i = 0; i < n; i++) {
      const t = i / n
      const u = (i % 2 ? 1 : -1) * (70 + 104 * Math.sin(t * Math.PI) ** 0.7) * (0.7 + rand() * 0.4)
      shoot(0, 45 + 330 * t, u, 108 + 328 * t + rand() * 33, 1.04 - 0.26 * t)
    }
    shoot(0, 333, 0, 455, 0.7)
  }
  tile(citrus, () => branch(false, false))
  tile(needles, () => branch(true, false))
  tile(cedar, () => branch(false, true))
  tile(grass, () => {
    for (let i = 0; i < 104; i++) {
      const x = (rand() - 0.5) * 310
      const u = x + rand() * 160 - 80
      const v = (rand() * 0.75 + 0.25) * (494 - 0.6 * Math.abs(x))
      blade(x, 0, u, v, 3 + rand() * 12, (x - u) * 0.62, 120 + rand() * 130)
    }
  })
  tile(flowers, () => {
    for (let i = 0; i < 19; i++) {
      const x = (rand() - 0.5) * 240,
        u = x * 1.46 + (rand() - 0.5) * 81,
        v = 220 + rand() * 254
      line(x, 0, u, v, 3, '#556a30')
      for (let k = 1; k <= 8; k++) {
        const t = k * 0.108,
          a = x + t * (u - x),
          b = t * v
        ctx.beginPath()
        ctx.ellipse(a, b, 9, 35, k % 2 ? -0.62 : 0.62, 0, tau)
        ctx.fillStyle = k % 2 ? '#597539' : '#87a652'
        ctx.fill()
      }
      for (let j = 0; j < 9; j++) {
        const a = u + rand() * 38 - 19,
          b = v + rand() * 40 - 20
        for (let k = 0; k < 5; k++) {
          ctx.beginPath()
          ctx.ellipse(a + 6 * Math.cos(k * 1.26), b + 6 * Math.sin(k * 1.26), 6, 3.5, k * 1.26, 0, tau)
          ctx.fillStyle = grey(132 + rand() * 140)
          ctx.fill()
        }
        ctx.fillStyle = '#ffc42f'
        ctx.fillRect(a - 2, b - 2, 4, 4)
      }
    }
  })
  tile(bark, () => {
    ctx.fillStyle = '#8f8272'
    ctx.fillRect(-256, 0, 512, 512)
    for (let i = 0; i < 51; i++) {
      const y = i * 10 + rand() * 3
      for (let j = 0; j < 7; j++) {
        const x = -256 + 74 * j
        const u = x + 75
        const a = y + 2 * Math.sin(i + j),
          b = y + 2 * Math.sin(i + j + 1)
        line(x, a, u, b, 6, grey(107 + rand() * 41))
        line(x, a - 1, u, b, 2, grey(73 + rand() * 40))
        line(x, a - 3, u, b - 3, 1, grey(197 + rand() * 47))
      }
    }
    for (let i = 0; i < 18500; i++) {
      ctx.fillStyle = grey(45 + rand() * 210)
      ctx.globalAlpha = rand() * 0.65
      ctx.fillRect(rand() * 512 - 256, rand() * 512, rand() * 4, rand() * 6)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = '#fff'
    ctx.fillRect(-249, 6, 23, 23)
  })
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.flipY = false
  map.anisotropy = 4
  return map
}

// Share deformation with the shadow pass. Flex is zero at the branch collar.
export function foliageMaterial(map, wind, depth, shadows = false) {
  const options = { map, alphaTest: 0.32, side: T.DoubleSide }
  const m = shadows
    ? new T.MeshDepthMaterial({ ...options, depthPacking: T.RGBADepthPacking })
    : new T.MeshLambertMaterial({ ...options, vertexColors: true })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = wind
    shader.vertexShader =
      'uniform float windTime; attribute float flex;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      float wave=windTime*1.84 + position.x*.51 + position.z*.27;
      float gust=sin(wave)+.32*sin(2.8*wave+position.y*2.);
      transformed += vec3(gust,.26*sin(wave*1.43),.23*gust)*flex;
    `,
      )
    if (shadows) return
    shader.uniforms.focusDepth = depth
    // Mipmaps average transparent texels to black. Recover the covered colour.
    shader.fragmentShader =
      'uniform float focusDepth;\n' +
      shader.fragmentShader
        .replace(
          '#include <alphatest_fragment>',
          `
      #include <alphatest_fragment>
      diffuseColor.rgb /= max(.4, sampledDiffuseColor.a);
      if(focusDepth>0.0 && vViewPosition.z < focusDepth-.72) {
        float d=length(vViewPosition.xy)*focusDepth/max(.1,vViewPosition.z);
        if(fract(dot(floor(gl_FragCoord.xy),vec2(.382,.617))) > smoothstep(1.35,2.05,d)) discard;
      }
    `,
        )
        .replace(
          '#include <lights_lambert_pars_fragment>',
          T.ShaderChunk.lights_lambert_pars_fragment.replace(
            'vec3 irradiance = dotNL * directLight.color;',
            `float back=saturate(-dot(geometryNormal,directLight.direction));
         vec3 irradiance=(dotNL+back*vec3(.63,.53,.24))*directLight.color;`,
          ),
        )
  }
  return m
}

// Batch by district so streets outside the camera are culled as a unit.
export class Patch {
  p = []
  n = []
  c = []
  uv = []
  flex = []
  indices = []
  vertex(p, n, color, tile, u, v, bend = 0) {
    const [x, y, w = 512, h = 512] = tile
    this.p.push(p.x, p.y, p.z)
    this.n.push(n.x, n.y, n.z)
    this.c.push(color.r, color.g, color.b)
    this.uv.push((x + 8 + u * (w - 16)) / 2048, (y + 8 + v * (h - 16)) / 1024)
    this.flex.push(bend)
  }
  join(row) {
    const i = this.flex.length - 1
    this.indices.push(i - row - 1, i - 1, i, i - row - 1, i, i - row)
  }
  mesh(material, depth) {
    const g = new T.BufferGeometry()
    for (const [name, attr, size] of [
      ['position', this.p, 3],
      ['normal', this.n, 3],
      ['color', this.c, 3],
      ['uv', this.uv, 2],
      ['flex', this.flex, 1],
    ])
      g.setAttribute(name, new T.Float32BufferAttribute(attr, size))
    g.setIndex(this.indices)
    const mesh = new T.Mesh(g, material)
    mesh.castShadow = mesh.receiveShadow = true
    if (depth) mesh.customDepthMaterial = depth
    return mesh
  }
}

export function flora(scene, trees, beds, materials) {
  const cells = new Map()
  let leaves, wood
  function cell(x, z) {
    const key = Math.floor((x + 65) / 43) + ',' + Math.floor((z + 65) / 36)
    if (!cells.has(key)) cells.set(key, [new Patch(), new Patch()])
    ;[leaves, wood] = cells.get(key)
  }
  let seed = 7291
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const range = (a, b) => a + rand() * (b - a)
  const pick = (colors) => colors[Math.floor(rand() * colors.length)]
  const time = { value: 0 },
    depth = { value: 0 }
  const map = atlas(rand)
  const foliage = foliageMaterial(map, time, depth)
  const shadow = foliageMaterial(map, time, depth, true)
  const trunk = new T.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.96 })
  const fruit = new T.IcosahedronGeometry(1)
  const fruitNormals = fruit.attributes.position
  const orangeTint = tint(0xff8200, 1.36)
  function orange(p) {
    const radius = range(0.054, 0.086)
    for (let i = 0; i < fruitNormals.count; i++) {
      const n = new T.Vector3().fromBufferAttribute(fruitNormals, i)
      wood.indices.push(wood.flex.length)
      wood.vertex(p.clone().addScaledVector(n, radius), n, orangeTint, bark, 0.02, 0.02)
    }
  }
  function limb(points, radii, color, sides = 6, ringed = false) {
    const axis = points.at(-1).clone().sub(points[0]).normalize()
    const vx = new T.Vector3()
      .crossVectors(axis, Math.abs(axis.y) > 0.96 ? new T.Vector3(0, 0, 1) : up)
      .normalize()
    const vz = new T.Vector3().crossVectors(vx, axis)
    const facets = Array.from({ length: sides }, () => range(0.92, 1.06))
    for (const [i, p] of points.entries()) {
      for (let j = 0; j <= sides; j++) {
        const angle = (j * tau) / sides
        const n = vx.clone().multiplyScalar(Math.cos(angle)).addScaledVector(vz, Math.sin(angle))
        const v = p.clone().addScaledVector(n, radii[i] * facets[j % sides])
        const a = 0.06 + (0.87 * j) / sides,
          b = 0.06 + (0.87 * i) / (points.length - 1)
        wood.vertex(v, n, color, bark, ringed ? a : b, ringed ? b : a)
        if (j && i) wood.join(sides + 1)
      }
    }
  }

  // Splayed branch sprays have a common outward normal and a darker interior.
  function spray(tile, p, angle, width, rise, reach, color, bend = 0.035) {
    const side = polar(angle + Math.PI / 2, width * 0.5, 0)
    const tip = p.clone().add(polar(angle, reach, rise))
    const n = polar(angle, 0.6, 0.8)
    const dark = color.clone().multiplyScalar(0.49)
    for (const u of [0, 1]) leaves.vertex(p.clone().addScaledVector(side, u * 2 - 1), n, dark, tile, u, 0)
    for (const u of [0, 1])
      leaves.vertex(tip.clone().addScaledVector(side, u * 2 - 1), n, color, tile, u, 1, bend)
    leaves.join(2)
  }
  function datePalm(x, z, h) {
    const lean = range(0, tau),
      radius = Math.min(0.32, h * 0.032)
    const shaft = h * 0.74
    const spine = [],
      radii = []
    for (let i = 0; i <= 18; i++) {
      const u = i / 18
      const p = polar(lean, h * (0.065 * u + 0.035 * Math.sin(3.4 * u)), u * shaft - 0.025)
      spine.push(p.add(new T.Vector3(x, 0, z)))
      radii.push(radius * (0.83 + 0.25 * u ** 6 + 0.44 * Math.exp(-22 * u) + rand() * 0.065))
    }
    limb(spine, radii, tint(0xe0c5a7), 12, true)
    const crown = spine.at(-1)
    for (let i = 0; i < 44; i++) {
      const a = i * 2.399,
        offset = radius * (0.8 - i * 0.085)
      const base = crown.clone().add(polar(a, radius * 0.72, offset))
      const tip = crown.clone().add(polar(a, radius * (1.56 - i * 0.012), offset + radius * 0.61))
      limb([base, tip], [radius * 0.5, radius * 0.19], tint(0xb18452, range(0.68, 1.44)), 4)
    }
    for (let i = 0; i < 43; i++) {
      const a = i * 2.399 + lean + rand() * 0.22
      const u = i / 42,
        dry = i < 6
      const length = h * (dry ? range(0.115, 0.18) : range(0.339, 0.417)) * (1 - 0.3 * u ** 4)
      const start = -0.55 + 2.04 * u ** 0.52,
        sweep = 1.95 - 1.4 * u ** 3 + range(-0.16, 0.17)
      const swerve = range(-0.18, 0.18),
        roll = range(-0.4, 0.4)
      const color = dry
        ? tint(0xae7640)
        : tint(pick([0x789349, 0x648641, 0x508056, 0x97a94c, 0x77894b]), 0.6 + 0.65 * u)
      const root = crown.clone().add(polar(a, radius * 0.5, (u - 0.95) * radius * 2))
      const segments = dry ? 4 : 7
      for (let j = 0; j <= segments; j++) {
        const q = j / segments,
          pitch = start - sweep * q,
          angle = a + q * swerve
        const along = ((Math.sin(start) - Math.sin(pitch)) * length) / sweep
        const y = ((Math.cos(pitch) - Math.cos(start)) * length) / sweep
        const center = root.clone().add(polar(angle, along, y))
        const wide = length * 0.136 * (0.61 + 0.39 * Math.sin(q * 2.99 + 0.21))
        const shade = color.clone().multiplyScalar(0.53 + 0.72 * q)
        for (let k = -1; k <= 1; k++) {
          const edge = polar(angle + Math.PI / 2, k * wide, 0)
          const normal = polar(angle, -Math.sin(pitch), Math.cos(pitch)).normalize()
          const curl = (roll * k - Math.abs(k) * (0.2 + 0.42 * q)) * wide
          const p = center.clone().add(edge).addScaledVector(normal, curl)
          normal.add(polar(angle + Math.PI / 2, k * 0.5 - roll, 0)).normalize()
          leaves.vertex(p, normal, shade, palm, (k + 1) * 0.5, q, q * q * 0.097)
          if (j && k > -1) leaves.join(3)
        }
      }
    }
  }

  function cypress(x, z, h) {
    const base = new T.Vector3(x, 0, z),
      lean = polar(rand() * tau, h * 0.036, 0)
    const color = tint(pick([0x365d39, 0x405930, 0x3e6240]))
    limb([base, new T.Vector3(x, h * 0.8, z)], [h * 0.023, h * 0.006], tint(0xa67a54))
    for (let i = 0; i < 132; i++) {
      const a = i * 2.399,
        t = i / 132
      const p = base.clone().addScaledVector(lean, t * t)
      p.y = h * (0.048 + 0.81 * t)
      const w = h * (0.039 + 0.094 * (1 - t ** 2)) * range(0.66, 0.97)
      const root = p.add(polar(a, w * 0.26, 0))
      spray(
        cedar,
        root,
        a,
        w * 1.31,
        Math.min(h - p.y, h * range(0.16, 0.3)),
        w * (0.84 - 0.59 * t * t),
        color.clone().multiplyScalar(range(0.67, 1.3) + t * 0.36),
      )
    }
  }

  function branches(x, z, h, pine) {
    const origin = new T.Vector3(x, 0, z)
    const angle = rand() * tau
    const r = h * (pine ? 0.037 : 0.047),
      height = h * (pine ? 0.52 : 0.32)
    const fork = origin.clone().add(polar(angle, r * 0.62, height))
    const barkColor = tint(pine ? 0xbfa797 : 0xa79382, 1.35)
    limb(
      [origin, origin.clone().add(polar(angle + 0.45, r * 0.55, height * 0.46)), fork],
      [r * 1.25, r * 0.94, r * 0.76],
      barkColor,
      11,
    )
    const green = pine ? pick([0x516a3c, 0x396339, 0x537739]) : pick([0x55812c, 0x698c2a, 0x498036])
    const n = pine ? 10 : 8
    for (let i = 0; i < n; i++) {
      const a = i * 2.399 + angle,
        t = i / (n - 1)
      const spread = (pine ? 0.48 : 0.34) * (1 - t * t * 0.87) * h * range(0.86, 1.06)
      const end = origin.clone().add(polar(a, spread * 0.77, (pine ? 0.7 + t * 0.14 : 0.51 + t * 0.27) * h))
      const collar = fork.clone()
      collar.y -= r * range(0, 2.5)
      const elbow = collar
        .clone()
        .lerp(end, 0.51)
        .add(polar(a + 0.71, r * range(-1.8, 1.8), -r))
      const crook = elbow
        .clone()
        .lerp(end, 0.51)
        .add(polar(a - 0.51, r * range(-0.66, 0.66), range(-0.04, 0.11)))
      limb([collar, elbow, crook, end], [r * 0.52, r * 0.35, r * 0.23, r * 0.15], barkColor)
      for (let k = 0; k < 4; k++) {
        const d = a + (k * tau) / 4 + rand() * 0.48
        const spire = end.clone().add(polar(d, range(0.05, 0.155) * h, range(0.025, 0.102) * h))
        limb([end, spire], [r * 0.24, r * 0.09], barkColor, 4)
        const size = (pine ? 0.28 : 0.36) * h * range(0.78, 1.12)
        for (let j = 0; j < 10; j++) {
          const dir = d + j * 2.4
          const p = spire.clone().add(polar(dir, size * rand() * 0.16, -rand() * 0.28 * size))
          const col = tint(green, (0.75 + 0.3 * t) * range(0.67, 1.58))
          spray(
            pine ? needles : citrus,
            p,
            dir,
            size * range(0.75, 1.26),
            size * range(0.27, 0.82),
            size * range(0.3, 0.66),
            col,
          )
        }
        if (!pine) {
          const fruitPosition = spire.clone().add(polar(d, size * 0.43, -size * 0.16))
          const stem = fruitPosition.clone().addScaledVector(up, 0.16)
          limb([spire, stem, fruitPosition], [0.012, 0.009, 0.004], barkColor, 3)
          orange(fruitPosition)
          if (rand() < 0.53) {
            fruitPosition.add(polar(d + 1.3, 0.14, -0.066))
            limb([stem, fruitPosition], [0.007, 0.004], barkColor, 3)
            orange(fruitPosition)
          }
        }
      }
    }
  }

  for (const { x, z, h, kind } of trees) {
    cell(x, z)
    if (kind === 'palm') datePalm(x, z, h)
    else if (kind === 'cypress') cypress(x, z, h)
    else branches(x, z, h, kind === 'pine')
  }
  for (const { x, z, w, d } of beds) {
    cell(x, z)
    const hue = pick([0xff5486, 0xffb456, 0xd48cff, 0xffdce9, 0xff6451])
    const shrub = pick([0x66953f, 0x4e7529, 0x7e9a45, 0x5e8166])
    for (let i = 0; i < Math.ceil(w * d * 17); i++) {
      const p = new T.Vector3(x + range(-w / 2, w / 2), -0.017, z + range(-d / 2, d / 2))
      const a = rand() * tau,
        height = range(0.21, 0.47)
      const top = Math.sin(p.x * 1.9) + Math.cos(p.z * 1.85)
      const bloom = top > 0 && rand() < 0.35
      for (let j = 0; j < 3; j++) {
        const dir = a + j * 2.09
        spray(grass, p, dir, 0.51, height, 0.13, tint(shrub, range(0.81, 1.4)), 0.021)
        if (i % 2) spray(citrus, p, dir, 0.69, height * 1.37, 0.36, tint(shrub, range(0.76, 1.58)))
        if (bloom) spray(flowers, p, dir, 0.59, 0.66 + top * 0.14, 0.17, tint(hue, 1.51))
      }
    }
  }
  for (const [leaves, wood] of cells.values()) {
    if (wood.indices.length) scene.add(wood.mesh(trunk))
    if (leaves.indices.length) scene.add(leaves.mesh(foliage, shadow))
  }
  return (t, night, focusDepth = 0) => {
    time.value = t
    depth.value = focusDepth
  }
}

// Low-cost silhouettes for the hills beyond the playable area. Each instance
// uses four triangles, with the atlas variant selected from its world position.
export function forest(capacity) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  let seed = 727
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const grey = (b) => 'rgb(' + [b, b, b].join() + ')'
  for (let variant = 0; variant < 4; variant++) {
    ctx.save()
    ctx.translate(variant * 256 + 128, 0)
    ctx.beginPath()
    ctx.rect(-121, 3, 242, 251)
    ctx.clip()
    const slender = variant === 0,
      umbrella = variant === 1,
      fir = variant === 2
    const top = umbrella ? 112 : fir ? 206 : 178
    function limb(x, y, u, v, width) {
      ctx.strokeStyle = '#8f6562'
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.stroke()
    }
    limb(0, 254, 0, 33, umbrella ? 9 : 6)
    const count = umbrella ? 55 : 86
    for (let k = count - 1; k >= 0; k--) {
      const t = k / count
      const span = slender
        ? 45 * Math.sin(t * Math.PI) ** 0.51
        : umbrella
          ? 92 * Math.sin(t * Math.PI) ** 0.46
          : fir
            ? 83 * t ** 0.77
            : 86 * Math.sin(t * Math.PI) ** 0.57
      const x = span * (0.05 + rand() * 1.03) * (k % 2 ? -1 : 1),
        y = 24 + top * t + rand() * 11
      const rise = umbrella ? 84 : fir ? -8 : 31
      if (k % 5 === 1) {
        ctx.globalCompositeOperation = 'destination-over'
        limb(0, Math.min(187, y + rise), x * 0.6, y + rise * 0.3, umbrella ? 3 : 1.6)
        limb(x * 0.6, y + rise * 0.3, x, y, 1.4)
        ctx.globalCompositeOperation = 'source-over'
      }
      const size = slender ? 17 : 24
      const shade = 208 + rand() * 61 - t * 37
      for (let j = 0; j < 110; j++) {
        const a = rand() * tau,
          r = Math.sqrt(rand()) * size
        const dx = Math.cos(a) * r,
          dy = Math.sin(a) * r * 0.89
        const w = (0.51 + rand()) * (6.5 - r / 5)
        ctx.fillStyle = grey(shade - dy * 3.6 - rand() * 48)
        ctx.beginPath()
        ctx.ellipse(x + dx, y + dy, w * 0.79, w * 1.44, a, 0, tau)
        ctx.fill()
      }
    }
    ctx.restore()
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const geo = new T.BufferGeometry()
  const vertices = [],
    normals = [],
    uv = [],
    indices = []
  for (let i = 0; i < 2; i++) {
    const a = (i * Math.PI) / 2
    for (const y of [-1, 1])
      for (const x of [-1, 1]) {
        vertices.push(x * Math.cos(a), y, x * Math.sin(a))
        normals.push(...polar(a, x * 0.48, 1).normalize())
        uv.push((x + 1) / 2, (y + 1) / 2)
      }
    for (const j of [0, 1, 2, 2, 1, 3]) indices.push(i * 4 + j)
  }
  geo.setIndex(indices)
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const material = new T.MeshLambertMaterial({ map, alphaTest: 0.4, side: T.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `
       #include <uv_vertex>
       float kind=floor(fract(dot(instanceMatrix[3].xz,vec2(.431, .333)))*4.);
       vMapUv.x=(vMapUv.x+kind)*.25;
    `,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      `
       #include <normal_fragment_begin>
       normal*=faceDirection;
       diffuseColor.rgb /= max(.4, sampledDiffuseColor.a);
    `,
    )
  }
  return new T.InstancedMesh(geo, material, capacity)
}
