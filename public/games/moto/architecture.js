import { reserved } from './sites.js'
import * as T from '/three.module.min.js'
import { halo } from './textures.js'
import { avenueTrees } from './forest.js'
import { cityMaterials, shopSigns } from './shopfronts.js'

// Each elevation occupies one quadrant. Inset by several texels so oblique
// views into the mip chain don't leak a bright window onto the next building.
function elevation(type) {
  const geo = new T.BoxGeometry()
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) {
    const top = i >= 8 && i < 16
    const u = top ? 0.025 : uv.getX(i)
    const v = top ? 0.98 : uv.getY(i)
    uv.setXY(i, (type % 2) * 0.5 + 0.007 + 0.486 * u, (type < 2 ? 0.5 : 0) + 0.009 + 0.482 * v)
  }
  return geo
}

function facade(atlas, night) {
  const m = new T.MeshStandardMaterial({ map: atlas.clone(), roughness: 0.84 })
  m.customProgramCacheKey = () => (night ? 'district' : 'village')
  m.onBeforeCompile = (shader) => {
    shader.uniforms.night = { value: night ? 1 : 0 }
    // Give every section its own lit rooms, fixed to that instance so the
    // windows stay put in the road reflection and while seeking.
    shader.vertexShader =
      'varying float section;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      section = fract(dot(instanceMatrix[3].xyz, vec3(.0827, .3721, .0429)));`,
      )
    shader.fragmentShader =
      'uniform float night; varying float section;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      vec3 face=texture2D(map,vMapUv).rgb;
      float lightness=dot(face,vec3(.2126,.7152,.0722));
      float windowPane=1.-smoothstep(.013,.086,lightness);
      vec2 local=fract(vMapUv*2.);
      float lip=1.-.48*smoothstep(.76,1.,local.y)-.34*(1.-smoothstep(0.,.21,local.y));
      diffuseColor.rgb*=face*lip*mix(1.08,.59,night);
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      float roughnessFactor=mix(.83,.24,windowPane);
    `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
      float warm=smoothstep(.0,.19,face.r-face.b);
      float light=smoothstep(.016,.33,lightness);
      vec3 inside=face*(.44+light*(1.43+.84*warm));
      #ifdef USE_INSTANCING_COLOR
        inside*=vColor.rgb;
      #endif
      if(night>.5 && vMapUv.y>.5) {
        vec2 grid = local * (vMapUv.x<.5 ? vec2(12.,8.) : vec2(6.,5.));
        float room = fract(52.982*fract(dot(floor(grid),vec2(.06711,.00583))+section));
        float shade = smoothstep(.24,.48,room);
        float fade = smoothstep(.18,.95,length(fwidth(grid)));
        inside *= mix(mix(.13,1.15,shade),.82,fade);
        inside *= mix(vec3(1.26,.98,.74),vec3(.76,1.1,1.27),section);
      }
      totalEmissiveRadiance+=inside*night;
    `,
        )
  }
  return m
}

export function newBlock(atlas, night) {
  const shells = [[], [], [], []]
  return {
    add(type, point, w, h, d, tint) {
      shells[type].push([point, w, h, d, 0, tint])
    },
    build(group, batch) {
      const mat = facade(atlas, night)
      shells.forEach((rows, i) => {
        if (rows.length) batch(group, elevation(i), mat, rows, true)
      })
    },
  }
}

// Recessed windows, canopies, split-level rooftops, terraces and utilities
// retain depth from the reverse and aerial cameras.
export function district(group, art, end, path, rand, batch, strip, asphalt, structural, luminous, sites) {
  const columnAt = (place, w, h, d, tint, lit) =>
    (lit ? luminous : structural).push([place, w, h, d, 0, tint])
  const column = (s, x, y, w, h, d, tint, rows) =>
    columnAt({ ...path(s, x, y), slope: 0 }, w, h, d, tint, rows === luminous)
  const blocks = newBlock(art.district, true)
  const sheet = cityMaterials()
  const modern = newBlock(sheet, true)
  const signs = shopSigns(group)
  const trees = [],
    rotundas = []
  const pick = (a) => a[Math.floor(rand() * a.length)]
  const concrete = asphalt.clone()
  concrete.repeat.set(2, 1)
  const walk = new T.MeshStandardMaterial({ map: concrete, color: 0xb1b7c8, roughness: 0.46 })
  // Slabs run in road coordinates so joints follow bends. Remove narrow
  // grooves as soon as the projected spacing drops below a pixel.
  walk.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
       #include <map_fragment>
       vec2 slab=vMapUv*vec2(6.,2.);
       vec2 pixel=max(fwidth(slab),vec2(.002));
       vec2 gap=abs(fract(slab+.5)-.5);
       vec2 joint=(1.-smoothstep(vec2(.006),.009+pixel,gap))*min(vec2(1.),.024/pixel);
       vec2 id=floor(slab);
       float tone=fract(52.982*fract(dot(id,vec2(.06711,.00583))));
       float grout=max(joint.x,joint.y);
       diffuseColor.rgb*=mix(.74,1.02,tone)*(1.-.79*grout);
     `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
       float roughnessFactor=.27+.23*tone+.32*grout;
     `,
      )
  }
  const kerb = new T.MeshStandardMaterial({ map: concrete, color: 0xd3dae4, roughness: 0.7 })
  const metal = '#343f50'
  const lights = []
  const signSites = new Map()
  const left = []
  for (const side of [-1, 1]) {
    for (const [mat, section] of [
      [
        kerb,
        [
          [7.37, -0.08],
          [7.39, 0.12],
          [7.62, 0.12],
        ],
      ],
      [
        walk,
        [
          [7.62, 0.11],
          [12.92, 0.08],
          [18, 0.08],
        ],
      ],
    ]) {
      const points = section.map(([x, y]) => [side * x, y])
      strip(group, path, -80, end, side < 0 ? points.reverse() : points, mat, 2.5)
    }
    // Each street has its own lot boundaries. Vary the building line over
    // several blocks, with breaks for side streets and planted forecourts.
    let previous,
      lastSign = -100
    const offset = rand() * 107
    for (let start = -76 + rand() * 16; start < end;) {
      const zone = Math.floor((start + offset + 82) / 176) % 4
      const choices = [
        ['glass', 'hotel', 'round', 'arcade'],
        ['loft', 'market', 'arcade', 'workshop'],
        ['garden', 'loft', 'hotel', 'market'],
        ['workshop', 'glass', 'round', 'garden'],
      ][zone]
      const opposite = side > 0 && left.find((lot) => Math.abs(start + 10 - lot.s) < 20)
      const style = pick(choices.filter((name) => name !== previous && name !== opposite?.style))
      previous = style
      const width = 14 + rand() * (style === 'market' ? 7 : 15)
      const s = start + width / 2
      if (side < 0) left.push({ s, style })
      start += width + 3 + rand() * 5 + (rand() < 0.21 ? 11 : 0)

      if (reserved(sites, s, side, width * 0.6)) {
        // Leave the foreground open but continue the skyline behind the plaza.
        const floors = 1 + Math.floor(rand() * 3)
        for (let j = 0; j < floors; j++) {
          const rear = { ...path(s, side * 51, 8 + 22 * j), slope: 0 }
          blocks.add(2, rear, 17, 22.02, width, '#7387a6')
        }
        continue
      }
      // Tangent-space construction keeps awnings and balconies attached
      // to their own facade even on the inside of a tight hairpin.
      const base = path(s)
      const c = Math.cos(base.yaw),
        sn = Math.sin(base.yaw)
      function place(x, h, z = 0) {
        const pos = base.pos.clone()
        pos.x += side * x * c + z * sn
        pos.y += h
        pos.z += side * x * sn - z * c
        return { pos, yaw: base.yaw, slope: 0 }
      }
      const box = (x, y, z, w, h, d, tint, lit = false) => columnAt(place(x, y, z), w, h, d, tint, lit)
      const skin = (type, x, y, z, w, h, d, tint) =>
        (type >= 4 ? modern : blocks).add(type % 4, place(x, y, z), w, h, d, tint)
      const accent = pick(['#ffd38c', '#8eddeb', '#ef6751', '#fedcb7', '#90b9ff'])
      const stone = pick(['#ada69e', '#62687b', '#c1bcab', '#8a8381'])
      const tint = pick(['#97bdd3', '#dbccc0', '#b5c1cb', '#e1ab91', '#94a2bf'])
      const open = style === 'garden'
      const round = style === 'round'
      const front = (open ? 24 : style === 'hotel' ? 17 : 11.8) + rand() * 3.6
      const depth = 11 + rand() * 6
      const bays = style === 'market' || style === 'workshop' ? 2 : Math.ceil(width / 11)
      const span = width / bays
      const h = style === 'market' ? 5.5 : style === 'hotel' ? 8.8 : 6.3 + rand() * 1.4
      const industrial = style === 'workshop'
      const retail = style === 'market' || style === 'loft'
      for (let j = 0; j < bays; j++) {
        const z = (j - (bays - 1) / 2) * span
        const shop = industrial
          ? j
            ? 6
            : 3
          : retail
            ? pick([2, 2, 3, 6])
            : style === 'arcade'
              ? 3
              : j === 0 && (open || round)
                ? 2
                : 7
        skin(
          shop,
          front + depth / 2,
          h / 2 - 0.31,
          z,
          depth,
          h + 0.62,
          span - 0.04,
          pick(['#fff6e2', tint, '#dee2ef']),
        )
        box(front, h / 2 - 0.26, z - span / 2, 0.62, h + 0.52, 0.47, industrial ? metal : stone)
        if (retail || style === 'arcade') {
          const canopy = retail ? pick(['#7c392e', '#205353', '#9b683e']) : metal
          box(front - 0.78, 3.4, z, 1.82, 0.24, span - 0.21, canopy)
          box(front - 1.65, 3.29, z, 0.11, 0.064, span - 0.46, accent, true)
        }
      }
      box(front, h / 2 - 0.26, width / 2, 0.62, h + 0.52, 0.47, stone)
      box(front + depth / 2, h, 0, depth + 0.6, 0.41, width + 0.35, metal)
      if (style === 'hotel' || open) {
        // Lit porte-cochère and a pair of supports behind the pavement.
        box(front - 2.48, 4.75, 0, 5.6, 0.54, width * 0.66, stone)
        box(front - 5.28, 4.64, 0, 0.08, 0.086, width * 0.65, accent, true)
        for (const dir of [-1, 1]) {
          box(front - 4.66, 2.25, dir * width * 0.28, 0.46, 4.58, 0.46, metal)
          box(front - 3.15, 4.46, dir * width * 0.24, 3.67, 0.052, 0.14, '#ffe6bb', true)
        }
      }
      if (!open && front < 17 && s - lastSign > 48 && rand() < 0.61) {
        const pool = industrial ? [6, 7, 11] : retail ? [0, 4, 5, 8, 10] : [1, 2, 3, 7, 9]
        const options = pool.filter((id) => !signSites.get(id)?.some((z) => Math.abs(z - s) < 118))
        const id = pick(options.length ? options : pool)
        if (!signSites.has(id)) signSites.set(id, [])
        signSites.get(id).push(s)
        const z = width * 0.37
        const height = industrial ? 3.6 : 4.2 + rand() * 1.7
        const w = height * 0.25
        box(front - 0.87, 6.9, z, w + 0.11, height + 0.15, 0.24, metal)
        for (const dy of [-1, 1]) box(front - 0.24, 6.9 + dy * height * 0.36, z, 0.68, 0.12, 0.16, metal)
        signs.add(place, front - 0.87, 6.9, z, w, height, id)
        lastSign = s
      }

      const floors = industrial || style === 'market' ? 0 : retail ? 1 : 1 + Math.floor(rand() ** 1.4 * 4)
      const slab = retail ? 15.3 : round ? 14 : 18.8 + rand() * 5
      const type = retail ? 5 : style === 'glass' ? 4 : style === 'hotel' ? 0 : 1
      let roof = h,
        center = front + depth * 0.5
      for (let j = 0; j < floors; j++) {
        const step = style === 'arcade' ? j * 1.32 : j >= 2 && style === 'glass' ? 1.85 : 0
        const d = width - step * 1.3
        const y = roof + slab / 2
        if (round) {
          rotundas.push([place(center, y), depth, slab, d, 0, tint])
          rotundas.push([place(center, roof + slab), depth + 0.48, 0.42, d + 0.48, 0, accent])
        } else {
          skin(type, center + step * 0.5, y, 0, depth - step, slab, d, tint)
          if (style === 'hotel' || style === 'glass') {
            for (const z of [-0.47, -0.18, 0.18, 0.47])
              box(front + step, y, z * d, 0.57, slab, 0.35, style === 'hotel' ? stone : metal)
          } else if (!retail) {
            for (let k = 1; k <= 6; k++) {
              box(front + step - 0.36, roof + (k * slab) / 7, 0, 1.18, 0.22, d + 0.14, stone)
            }
          }
          box(center + step * 0.5, roof + slab, 0, depth - step + 0.45, 0.34, d + 0.24, metal)
        }
        roof += slab
      }
      // Recess roof plant, leave visible parapets and office crown lights.
      box(center, roof + 0.12, 0, depth * 0.63, 0.37, width * 0.64, metal)
      box(center, roof + 1.12, 0, 5.8, 2.21, width * 0.32, metal)
      if (floors > 1 && !round) {
        box(front + depth / 2, roof + 2.41, 0, 6.12, 0.16, width * 0.33, accent, true)
        if (rand() < 0.5) {
          box(center, roof + 5, 0, 0.14, 10, 0.14, metal)
          box(center, roof + 10, 0, 0.25, 0.34, 0.25, '#fe3923', true)
        }
      }
      if (open || (front > 13.6 && rand() < 0.47)) {
        for (const z of open ? [-0.38, 0, 0.38] : [0.34]) {
          const tall = 5.6 + rand() * 3.5
          const x = open ? 12.9 : 10.3
          box(x, 0.24, z * width, 1.84, 0.52, 2.24, stone)
          box(x, 0.52, z * width, 1.68, 0.1, 2.1, '#18262a')
          box(x, tall * 0.28, z * width, 0.22, tall * 0.56, 0.22, '#483c37')
          trees.push([
            place(x, tall * 0.4 + 0.36, z * width),
            tall * 1.22,
            tall,
            tall,
            rand() * Math.PI,
            '#80ab95',
          ])
        }
      }
      if (rand() < (open ? 0.22 : 0.8)) {
        const behind = 53 + rand() * 19
        const n = 1 + Math.floor(rand() ** 0.79 * 5)
        const kind = pick([0, 1, 4, 5])
        for (let j = 0; j < n; j++) skin(kind, behind, 22 * j + 8, 0, 22, 22.02, 17 + width * 0.22, '#93a5c0')
      }
    }
    // Service covers and drainage channels follow the sidewalk.
    for (let s = -44; s < end; s += 19) {
      column(s, side * 7.82, 0.121, 0.35, 0.025, 0.75, '#222938')
      for (let j = 0; j < 5; j++)
        column(s - 0.29 + 0.145 * j, side * 7.82, 0.145, 0.34, 0.018, 0.028, '#637084')
    }
    for (let s = -48 + (side > 0 ? 12 : 0); s < end; s += 24) {
      column(s, side * 8.1, 3.86, 0.143, 7.7, 0.143, '#646874')
      column(s, side * 8.1, 0.63, 0.34, 1.19, 0.34, '#334256')
      column(s, side * 6.83, 7.65, 2.54, 0.117, 0.15, metal)
      column(s, side * 5.82, 7.61, 1.48, 0.21, 0.55, metal)
      column(s, side * 5.82, 7.49, 1.35, 0.07, 0.43, '#fff4d9', luminous)
      lights.push({ s, p: path(s, side * 5.82, 7.455).pos, side })
    }
  }
  blocks.build(group, batch)
  modern.build(group, batch)
  if (rotundas.length) {
    const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 32)
    const uv = cylinder.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      if (i >= 66) uv.setXY(i, 0.01, 0.51)
      else uv.setXY(i, 0.01 + 0.48 * uv.getX(i), 0.51 + 0.48 * uv.getY(i))
    }
    batch(group, cylinder, facade(sheet, true), rotundas, true)
  }
  signs.build()
  avenueTrees(group, batch, art.treeline, trees)
  // Only the lamps within reach of the current bike require dynamic lights.
  const lampPool = Array.from({ length: 4 }, () => new T.PointLight(0xffffff, 0, 20, 2))
  group.add(...lampPool)
  const flares = new T.BufferGeometry()
  flares.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      lights.flatMap((l) => l.p.toArray()),
      3,
    ),
  )
  const glow = new T.Points(
    flares,
    new T.PointsMaterial({
      map: halo(),
      size: 2.75,
      color: 0xffe2b6,
      opacity: 0.28,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  group.add(glow)
  return (s) => {
    let i = 0
    for (const entry of lights) {
      if (Math.abs(entry.s - s) >= 24) continue
      const lamp = lampPool[i++]
      lamp.color.set(entry.side === 1 ? 0xffdfb9 : 0xc1e1ff)
      lamp.position.copy(entry.p)
      lamp.intensity = 178 * (1 - T.MathUtils.smoothstep(Math.abs(entry.s - s), 13, 24))
    }
    while (i < lampPool.length) lampPool[i++].intensity = 0
  }
}
