import * as T from '/three.module.min.js'
import { halo } from './textures.js'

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
    shader.fragmentShader =
      'uniform float night;\n' +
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
export function district(group, atlas, end, path, rand, batch, strip, asphalt, column, luminous) {
  const blocks = newBlock(atlas, true)
  const at = (s, x, y) => ({ ...path(s, x, y), slope: 0 })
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
    for (let s = -68; s < end; s += 21) {
      const kind = rand() < 0.48 ? 0 : 1
      const setback = 19 + rand() * 2.7
      const w = 13 + rand() * 2
      const slab = kind === 0 ? 25 : 20
      const n = 1 + Math.floor(rand() ** 1.65 * 4)
      const tint = rand() < 0.38 ? '#e6b48c' : rand() < 0.5 ? '#89bfe0' : '#d3d4da'
      // Facade sections are whole floors, so windows retain their proportions.
      const span = 18 + rand() * 2
      for (let j = 0; j < n; j++) {
        const x = side * (setback + 0.71 * j)
        const h = slab * (j + 0.5)
        blocks.add(kind, at(s, x, h), w, slab + 0.03, span, tint)
        column(s, x, h + slab * 0.5, w + 0.56, 0.44, span + 0.43, metal)
        if (kind === 1) {
          for (let k = -3; k <= 3; k++)
            column(s, x - side * w * 0.5, h + k * (slab / 7) - 1.2, 0.66, 0.17, span + 0.14, '#9497a2')
        } else {
          for (const z of [-0.45, -0.2, 0.2, 0.45])
            column(s + span * z, x - side * w * 0.5, h, 0.47, slab, 0.24, metal)
        }
      }
      column(s + 2, side * setback, n * slab + 1.2, 7, 2.5, 8, metal)
      if (rand() < 0.52) {
        column(s, side * setback, n * slab + 5, 0.14, 10, 0.14, metal)
        column(s, side * setback, n * slab + 10, 0.32, 0.37, 0.32, '#ff3723', luminous)
      }
      const behind = side * (44 + rand() * 9),
        height = 56 + rand() * 88
      for (let j = 0; j < 4; j++) {
        blocks.add(1 - kind, at(s, behind, ((j + 0.5) * height) / 4), 19, height / 4, 20, '#8d9fba')
      }
      if (rand() < 0.18) {
        // Open a loading bay into the alley between shops.
        column(s, side * 12, 0.23, 2, 0.2, 12, metal)
        column(s + 4, side * 11, 1.06, 1.4, 1.56, 2.1, '#475363')
        column(s + 4, side * 11, 1.9, 1.55, 0.21, 2.3, metal)
        continue
      }
      for (const j of [-1, 1]) {
        const k = s + j * 4.93,
          x = 11.55 + rand() * 1.2
        const type = rand() < 0.5 ? 2 : 3
        const h = 7.1 + 1.8 * rand()
        blocks.add(
          type,
          at(k, side * (x + 2.36), h * 0.5 - 0.1),
          4.72,
          h,
          9.7,
          rand() < 0.39 ? '#b9bac4' : '#ffffff',
        )
        column(k, side * (x + 1.75), h - 0.1, 6.5, 0.31, 9.88, metal)
        column(k + 4.72, side * x, h * 0.5, 0.42, h, 0.34, metal)
        column(k - 4.72, side * x, h * 0.5, 0.42, h, 0.34, metal)
        const glow = type === 2 ? '#ffb56d' : rand() < 0.65 ? '#a0ddff' : '#ef3261'
        column(k, side * (x - 0.55), h * 0.48, 1.44, 0.21, 9.38, type === 2 ? '#743e28' : metal)
        column(k, side * (x - 1.21), h * 0.48 - 0.06, 0.06, 0.044, 8.6, glow, luminous)
        if (rand() < 0.24) {
          column(k - 3, side * (x - 1.3), 5.06, 1.05, 2.46, 0.33, metal)
          for (let a = 0; a < 4; a++)
            column(k - 3.175, side * (x - 1.3), 4.2 + 0.54 * a, 0.7, 0.36, 0.045, glow, luminous)
        }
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
