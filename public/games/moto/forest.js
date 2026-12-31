import { reserved } from './sites.js'
import * as T from '/three.module.min.js'
import { frontage } from './highway.js'
import { paint, seeded } from './textures.js'

const { sin, cos, PI } = Math
const verge = [7.32, 9.2, 12.5, 16, 20, 24, 29, 35, 42, 52, 65, 82, 107]
const rise = (s, x, d) => {
  const hill = Math.max(0, x - 8)
  const ridge =
    0.09 + 0.13 * sin(0.037 * s + 2 * d) + 0.09 * cos(0.057 * s) + 0.055 * sin(0.89 * x + 0.18 * s)
  return (
    -0.084 +
    (0.034 * hill +
      Math.pow(hill, 1.32) * 0.032 +
      ridge * Math.min(hill, 33) +
      0.14 * Math.sin(0.41 * s - 0.58 * x) * Math.min(1, hill * 0.45)) *
      (1 - frontage(s, d))
  )
}

// Sprays have a ridge along the midrib and drooping outer tips. Shading normals
// follow the canopy rather than the two sides of individual texture cards.
function crown(rand, snow, species) {
  const xyz = [],
    uv = [],
    rgb = [],
    index = [],
    normal = []
  function blade(a, h, r, pitch, twist) {
    const dir = cos(a),
      side = sin(a),
      w = r * (0.36 + rand() * 0.25)
    const root = xyz.length / 3
    for (let j = 0; j < 3; j++) {
      const f = j * 0.5
      const shade = (0.46 + 0.54 * f) * (0.81 + 0.22 * rand())
      for (let k = -1; k <= 1; k++) {
        const t = w * k
        xyz.push(
          dir * r * f - side * t,
          h + r * (pitch * f + 0.066 * sin(f * PI)) - 0.29 * Math.abs(t) + twist * t,
          side * r * f + dir * t,
        )
        uv.push((snow ? 0.5 : 0) + 0.25 + 0.242 * k, 0.505 + 0.489 * f)
        normal.push(dir * 0.72 - side * k * 0.36, 0.58 + 0.38 * f, side * 0.72 + dir * k * 0.36)
        rgb.push(shade * 0.91, shade, shade * 0.97)
        if (k > -1 && j) {
          const i = root + j * 3 + k + 1
          index.push(i - 4, i - 1, i, i - 4, i, i - 3)
        }
      }
    }
  }
  const bare = [0.115, 0.345, 0.19][species],
    rings = [17, 14, 12][species]
  const drift = rand() * 6
  for (let i = 0; i < rings; i++) {
    const y = i / rings
    const r = [0.21, 0.224, 0.245][species] * Math.pow(1 - y, species === 1 ? 0.61 : 0.87)
    const count = 6 + Math.floor(rand() * 4)
    for (let j = 0; j < count; j++) {
      if (rand() < (species === 1 ? 0.12 : 0.03)) continue
      const a = (2 * PI * j) / count + drift + i * 2.399 + rand() * 0.42
      const h = bare + y * (1 - bare) + rand() * 0.041
      const spread = r * (0.63 + 0.5 * rand()) * (1 + 0.09 * sin(h * 26))
      blade(a, h, spread, -0.54 + rand() * 0.59 + 0.42 * y ** 3, rand() - 0.46)
      if (i % 3 === 1) blade(a + 0.47, h + 0.016, spread * 0.71, 0.12 + rand() * 0.56, 0.35)
    }
  }
  for (let i = 0; i < 6; i++) blade((i * PI) / 3, 0.88, 0.037, 2.52 + rand(), 0.13)
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  geo.setIndex(index)
  return geo
}

function cluster(grass, region = null) {
  const pos = [],
    uv = [],
    index = [],
    color = [],
    normals = []
  const n = region ? 2 : grass ? 3 : 5
  for (let i = 0; i < n; i++) {
    const a = (i * PI) / n,
      rotation = i * 2.4
    for (let j = 0; j < 2; j++)
      for (const d of [-1, 1]) {
        const w = d * (grass ? 0.52 : 0.45)
        const offset = (j - 0.4) * 0.24 * sin(rotation)
        pos.push(w * cos(a) - offset * sin(a), j * (0.8 + 0.2 * cos(rotation)), w * sin(a) + offset * cos(a))
        if (region) {
          const [x, y, w, h] = region
          uv.push(x + (d + 1) * w * 0.5, y + j * h)
        } else uv.push((grass ? 0.75 : 0.25) + d * 0.234, 0.037 + j * 0.447)
        normals.push(d * cos(a) * 0.63, 0.74, d * sin(a) * 0.63)
        const c = 0.39 + j * 0.68
        color.push(c, c, c)
      }
    const k = i * 4
    index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3)
  }
  const geo = new T.BufferGeometry()
  for (const [name, arr, dim] of [
    ['position', pos, 3],
    ['uv', uv, 2],
    ['color', color, 3],
    ['normal', normals, 3],
  ])
    geo.setAttribute(name, new T.Float32BufferAttribute(arr, dim))
  geo.setIndex(index)
  return geo
}

function foliage(map) {
  const leaf = new T.MeshStandardMaterial({
    map,
    vertexColors: true,
    side: T.DoubleSide,
    alphaTest: 0.47,
    roughness: 0.91,
  })
  leaf.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
    // Normals already point outwards. Thin needles transmit sun on the back.
    normal*=faceDirection;
    vec3 lightDir=directionalLights[0].direction;
    float back=pow(max(0.,dot(-normalize(vViewPosition),lightDir)),3.);
    totalEmissiveRadiance+=diffuseColor.rgb*(.12+.55*back)*vec3(1.,1.12,.73);
   `,
    )
  }
  return leaf
}

function floorMaterial(art, shadow, snow) {
  const map = art.soil.clone(),
    normalMap = art.soilNormal.clone()
  map.repeat.set(10, 1)
  normalMap.repeat.copy(map.repeat)
  const soil = new T.MeshStandardMaterial({
    map,
    normalMap,
    roughness: 0.95,
    aoMap: shadow,
    aoMapIntensity: 0.9,
  })
  soil.normalScale.setScalar(snow ? 0.34 : 0.92)
  soil.addEventListener('dispose', () => {
    normalMap.dispose()
    shadow.dispose()
  })
  soil.customProgramCacheKey = () => (snow ? 'snow-soil' : 'forest-soil')
  soil.onBeforeCompile = (shader) => {
    shader.uniforms.snowCover = { value: snow ? 1 : 0 }
    shader.fragmentShader =
      'uniform float snowCover;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec3 earth=texture2D(map,vMapUv).rgb;
        float mixMask=texture2D(map,vMapUv*.226+.41).r;
        float moss=smoothstep(.05,.2,mixMask);
        vec3 ground=earth*mix(vec3(.68,.66,.48),vec3(.42,.86,.47),moss);
        vec3 drift=vec3(.66,.73,.82)*(.71+.39*moss+.45*earth.r);
        diffuseColor.rgb=mix(ground,drift,snowCover);
      `,
      )
  }
  return soil
}

export function avenueTrees(group, batch, map, trees) {
  if (!trees.length) return
  const leaves = foliage(map.clone())
  const grove = cluster(true, [0.008, 0.019, 0.399, 0.465])
  batch(group, grove, leaves, trees, true)
}

export function woodlands(group, track, path, strip, batch, scans, art, rand, stands, sites) {
  const snow = track.world === 'snow',
    end = track.length + 236
  const leaves = foliage(art.canopy.clone())
  const distant = foliage(art.treeline.clone())
  const grove = cluster(true, [snow ? 0.505 : 0.005, 0.507, 0.489, 0.486])
  const aspen = cluster(true, [0.008, 0.019, 0.399, 0.465])
  const hillside = seeded(track.sun + 2723)
  const types = [0, 1, 2].map((i) => crown(rand, snow, i))
  const grass = cluster(true),
    shrub = cluster(false)
  const stone = new T.IcosahedronGeometry(0.74, 2)
  const verts = stone.attributes.position
  for (let i = 0; i < verts.count; i++) {
    const x = verts.getX(i),
      y = verts.getY(i),
      z = verts.getZ(i)
    const r = 1 + 0.093 * sin(7 * x - 5 * y + z) + 0.072 * cos(17 * z + 5 * y)
    verts.setXYZ(i, x * r, Math.min(0.47 + 0.113 * x, y * r), z * r)
  }
  stone.computeVertexNormals()
  const mineral = new T.MeshStandardMaterial({ map: scans[0].clone(), roughness: 0.93 })
  const bark = art.soil.clone()
  bark.repeat.set(1, 4)
  const barkMat = new T.MeshStandardMaterial({ map: bark, color: '#70594a', roughness: 1 })
  const trunk = new T.CylinderGeometry(0.049, 0.65, 1.14, 8).translate(0, 0.424, 0)
  const roots = [[], []]
  for (let start = -80; start < end; start += 112) {
    const trees = [[], [], []],
      understory = [],
      thicket = [],
      rocks = [],
      trunks = [],
      groves = [],
      gold = []
    const center = path(start + 56).pos
    const place = (s, x, d, h = 0) => ({ ...path(s, x * d, rise(s, x, d) + h), slope: 0 })
    const render = (geo, mat, rows, shadow, reach) => {
      if (!rows.length) return
      const mesh = batch(group, geo, mat, rows, shadow)
      stands.push([mesh, center, reach])
    }
    for (const d of [-1, 1]) {
      // Overlap stands above the individual trees. Bury their lower edge in the slope.
      for (let i = 0; i < 24; i++) {
        const s = start + hillside() * 112,
          x = 42 + hillside() * 46,
          h = 16 + hillside() * 16
        const w = h * (0.79 + hillside() * 0.61)
        groves.push([place(s, x, d, -3.6), w, h, w, hillside() * PI, snow ? '#e3edff' : '#9ba996'])
      }
      if (!snow)
        for (let i = 0; i < 5; i++) {
          const s = start + hillside() * 112,
            x = 14 + hillside() * 22,
            h = 6 + hillside() * 6
          if (frontage(s, d) > 0.07) continue
          const yaw = hillside() * PI
          if (reserved(sites, s, d, 6)) continue
          gold.push([place(s, x, d, -0.38), 0.73 * h, h, 0.73 * h, yaw, '#c8b486'])
        }
      for (let i = 0; i < 49; i++) {
        const s = start + rand() * 112,
          x = 11.7 + rand() ** 1.2 * 45
        if (frontage(s, d) > 0.07 && x < 32) continue
        const type = Math.floor(rand() * 3)
        const h = type === 2 ? 4 + rand() * 6 : 9 + rand() * 13
        const w = h * (0.82 + rand() * 0.64)
        const loc = place(s, x, d, -0.18)
        const tint = new T.Color(snow ? 0xf8fbff : rand() < 0.48 ? 0x95c3a3 : 0xb7c58f)
        tint.multiplyScalar(0.69 + rand() * 0.67)
        const yaw = rand() * 6.28,
          tilt = (rand() - 0.5) * 0.079
        const depth = w * (0.75 + 0.39 * rand())
        const diameter = h * (0.017 + rand() * 0.016)
        if (x < 39 && reserved(sites, s, d, 8)) continue
        trees[type].push([loc, w, h, depth, yaw, tint, tilt])
        trunks.push([loc, diameter, h, diameter, yaw, '#e0d2bd', tilt])
        roots[d === 1 ? 1 : 0].push([s, x, h])
      }
      for (let i = 0; i < 238; i++) {
        const s = start + rand() * 112,
          x = 7.6 + rand() ** 1.75 * (i < 183 ? 8.8 : 23)
        if (frontage(s, d) > 0.13 || Math.sin(0.51 * s + x) > 0.8) continue
        const seed = rand()
        if (seed < 0.21) {
          const w = 0.09 + rand() ** 3 * (x > 10 ? 2.9 : 0.59)
          rocks.push([
            place(s, x, d, -0.055),
            w,
            w * (0.48 + 0.6 * rand()),
            w * (1 + rand()),
            rand() * PI,
            snow ? '#d3dce4' : '#a6aeac',
            rand() * 0.3,
          ])
        } else if (seed < 0.41 && x > 9 && !snow) {
          const w = 0.85 + 2.7 * rand()
          thicket.push([place(s, x, d, -0.09), w, w * (0.57 + 0.26 * rand()), w, rand() * PI, '#7c9258'])
        } else if (!snow || rand() < 0.25) {
          const w = 0.43 + rand() ** 2 * (x > 9 ? 1.58 : 0.6)
          understory.push([
            place(s, x, d, -0.08),
            w,
            w * (snow ? 0.46 : 0.74),
            w,
            rand() * PI,
            snow ? '#d6d2bd' : rand() < 0.4 ? '#9e953b' : '#7c933d',
          ])
        }
      }
    }
    for (let i = 0; i < types.length; i++) render(types[i], leaves, trees[i], true, 293)
    render(grove, distant, groves, false, 422)
    render(aspen, distant, gold, true, 274)
    render(trunk, barkMat, trunks, true, 293)
    render(stone, mineral, rocks, true, 202)
    render(shrub, leaves, thicket, true, 211)
    render(grass, leaves, understory, false, 147)
  }
  for (const d of [-1, 1]) {
    const shade = paint(256, Math.min(4096, end), (c, w, h) => {
      c.fillStyle = 'white'
      c.fillRect(0, 0, w, h)
      for (const [s, x, size] of roots[d === 1 ? 1 : 0]) {
        let i = 1
        while (verge[i] < x) i++
        const t = (i - 1 + (x - verge[i - 1]) / (verge[i] - verge[i - 1])) / (verge.length - 1)
        c.save()
        c.translate(w * (d === 1 ? t : 1 - t), (h * (end - s)) / (end + 80))
        c.scale((size * 0.32 * w) / 54, (size * 0.32 * h) / (end + 80))
        const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
        g.addColorStop(0, 'rgba(0,0,0,.86)')
        g.addColorStop(0.4, 'rgba(0,0,0,.4)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        c.fillStyle = g
        c.fillRect(-1, -1, 2, 2)
        c.restore()
      }
    })
    shade.colorSpace = T.NoColorSpace
    shade.channel = 1
    shade.wrapS = shade.wrapT = T.ClampToEdgeWrapping
    const lanes = verge.map((x) => [x * d, (s) => rise(s, x, d)])
    const mesh = strip(
      group,
      path,
      -80,
      end,
      d === 1 ? lanes : lanes.reverse(),
      floorMaterial(art, shade, snow),
      6,
      2,
    )
    const uv = mesh.geometry.attributes.uv.clone()
    for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) * 6 + 80) / (end + 80))
    mesh.geometry.setAttribute('uv1', uv)
  }
}
