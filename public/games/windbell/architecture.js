import * as T from '/three.module.min.js'

const turn = Math.PI * 2
const ivory = 0xf6e4c2,
  limestone = 0xe3cfb0,
  bronze = 0x382f28,
  gold = 0xc4944c
const ochres = [0xf4ce9b, 0xffedcf, 0xe4a077, 0xe28c69, 0xf6ba71, 0xf2d6bc, 0xc6d2bf, 0xf5e2bd, 0xe7afa0]
const shutters = [0x34665e, 0x407780, 0x445c54, 0x4a6c68, 0x496977, 0x8e5b46, 0x53644e, 0x254f4f]
const shops = ['Caffè Luna', 'Casa Bianca', 'OSTERIA', 'VINI  E  OLIO', 'La Pergola', 'PANETTERIA', 'RIVIERA']
const trade = { inn: 'ALBERGO   CAMPANELLA', market: 'PESCHERIA', workshop: 'CANTIERE NAVALE' }
const names = [...Object.values(trade), ...shops]

// Fine details repeated around the district share a few texture sheets. Generate
// them once; even a close look at the ironwork needs only one quad per railing.
function decor(rand, materials) {
  function paint(width, height, draw, options = {}) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    draw(canvas.getContext('2d'))
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    return new T.MeshStandardMaterial({ map, roughness: 0.76, ...options })
  }
  const cutout = { side: T.DoubleSide, alphaTest: 0.4 }
  const louver = paint(128, 512, (c) => {
    c.fillStyle = '#e4e4e4'
    c.fillRect(0, 0, 128, 512)
    for (let y = 16; y < 487; y += 12) {
      const g = c.createLinearGradient(0, y, 0, y + 12)
      g.addColorStop(0, '#373737')
      g.addColorStop(0.85, '#dddddd')
      g.addColorStop(1, '#ffffff')
      c.fillStyle = g
      c.fillRect(13, y, 102, 12)
    }
    for (const y of [14, 246, 482]) {
      c.fillStyle = '#bcbcbc'
      c.fillRect(13, y, 102, 17)
      c.fillStyle = '#ffffff'
      c.fillRect(13, y, 102, 2)
    }
    for (const y of [34, 458]) {
      c.fillStyle = '#565656'
      c.fillRect(0, y, 30, 8)
      c.fillRect(98, y, 30, 8)
    }
    for (let i = 0; i < 1600; i++) {
      c.fillStyle = i % 3 ? '#00000013' : '#ffffff22'
      c.fillRect(rand() * 128, rand() * 512, 1, rand() * 11)
    }
  })
  const iron = paint(
    512,
    256,
    (c) => {
      c.strokeStyle = '#b2b0a9'
      c.fillStyle = '#d6d5c6'
      c.lineWidth = 5
      for (const y of [6, 42, 210, 244]) c.fillRect(0, y, 512, 6)
      for (let x = 0; x <= 512; x += 64) {
        c.fillRect(x - 3, 0, 6, 250)
        for (const y of [26, 230]) {
          c.beginPath()
          c.arc(x + 32, y, 15, 0, turn)
          c.stroke()
        }
        c.beginPath()
        c.ellipse(x + 32, 127, 30, 81, 0, 0, turn)
        c.stroke()
        c.fillRect(x + 29, 46, 6, 165)
        c.beginPath()
        c.arc(x + 32, 127, 11, 0, turn)
        c.fill()
      }
    },
    { ...cutout, roughness: 0.45, metalness: 0.55 },
  )
  const plants = paint(
    1024,
    512,
    (c) => {
      for (let i = 0; i < 105; i++) {
        const vine = i >= 48
        let x = vine ? 560 + rand() * 410 : 34 + rand() * 446
        const top = vine ? 24 + rand() * 124 + Math.abs(x - 750) * 0.41 : 165 + rand() * 84
        const length = vine ? 74 + 251 * rand() : 30 + 140 * rand()
        const tint = rand() > 0.35
        for (let dy = 0; dy < length; dy += 4) {
          x += (rand() - 0.5) * 14
          x = T.MathUtils.clamp(x, vine ? 544 : 34, vine ? 990 : 478)
          const flower = rand() < (tint ? 0.28 : 0.05)
          if (vine && dy + top > 490) break
          c.fillStyle = flower
            ? ['#e33973', '#96163e', '#ff95a9', '#de437d'][i % 4]
            : ['#9aaf49', '#708645', '#344923', '#41572d', '#688849'][Math.floor(rand() * 5)]
          c.beginPath()
          c.ellipse(x + 36 * (rand() - 0.5), top + dy, flower ? 7 : 11, 5 + rand() * 3, rand() * 3, 0, turn)
          c.fill()
        }
      }
    },
    cutout,
  )
  const clock = paint(
    512,
    512,
    (c) => {
      c.translate(256, 256)
      function stroke(r, w, color) {
        c.strokeStyle = color
        c.lineWidth = w
        c.beginPath()
        c.arc(0, 0, r, 0, turn)
        c.stroke()
      }
      c.fillStyle = '#f2ddad'
      c.beginPath()
      c.arc(0, 0, 254, 0, turn)
      c.fill()
      stroke(241, 24, '#514034')
      stroke(237, 4, '#cfaf6e')
      stroke(157, 4, '#907148')
      c.font = 'bold 44px serif'
      c.textAlign = 'center'
      c.fillStyle = '#312c24'
      for (let i = 0; i < 60; i++) {
        c.fillRect(-1.5, -227, 3, 9)
        if (!(i % 5))
          c.fillText(['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'][i / 5], 0, -172)
        c.rotate(turn / 60)
      }
      stroke(12, 15, '#453627')
    },
    cutout,
  )
  const crests = paint(
    768,
    256,
    (c) => {
      for (const [index, emblem] of ['✦', 'fish', '⚓'].entries()) {
        c.save()
        c.translate(128 + index * 256, 128)
        for (const [size, color] of [
          [126, '#211e1a'],
          [114, '#e6b969'],
          [108, ['#62252a', '#244e54', '#20434d'][index]],
        ]) {
          c.fillStyle = color
          c.beginPath()
          c.arc(0, 0, size, 0, turn)
          c.fill()
        }
        c.strokeStyle = '#b79160'
        c.lineWidth = 2
        c.beginPath()
        c.arc(0, 0, 99, 0, turn)
        c.stroke()
        c.fillStyle = '#ffe0a4'
        if (index === 1) {
          c.beginPath()
          c.ellipse(14, 0, 58, 36, -0.16, 0, turn)
          c.moveTo(-35, 5)
          c.lineTo(-73, 39)
          c.lineTo(-73, -33)
          c.closePath()
          c.fill()
          c.fillStyle = '#244e54'
          c.beginPath()
          c.arc(47, -14, 6, 0, turn)
          c.fill()
        } else {
          c.font = '120px sans-serif'
          c.textAlign = 'center'
          c.textBaseline = 'middle'
          c.fillText(emblem, 0, 5)
        }
        c.restore()
      }
    },
    cutout,
  )
  const signs = paint(1024, names.length * 128, (c) => {
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    for (const [i, label] of names.entries()) {
      c.fillStyle = ['#263635', '#254c52', '#56382b', '#4e2725'][i % 4]
      c.fillRect(0, 0, 1024, 128)
      c.strokeStyle = '#ca9d56'
      c.lineWidth = 3
      c.strokeRect(12, 10, 1000, 108)
      c.fillStyle = '#ffeabc'
      c.font = 'bold 81px Georgia, serif'
      c.fillText(label, 512, 70, 900)
      c.translate(0, 128)
    }
  })
  // Rooms have their own lighting masks. The lamps, shelves and drapes are
  // visible through the glazing during the day, then backlit after dusk.
  const room = paint(
    1536,
    512,
    (c) => {
      for (let n = 0; n < 6; n++) {
        c.save()
        c.translate(n * 256, 0)
        c.beginPath()
        c.rect(0, 0, 256, 512)
        c.clip()
        const color = ['#918976', '#b7a788', '#929f97', '#92826c', '#ab8c6d', '#857464'][n]
        c.fillStyle = '#35332e'
        c.fillRect(0, 0, 256, 512)
        c.fillStyle = color
        c.fillRect(26, 58, 204, 383)
        c.fillStyle = '#322a22'
        c.fillRect(37, 98, 58, 286)
        c.fillStyle = '#655b50'
        c.fillRect(41, 103, 50, 281)
        if (n <= 2) {
          // Picture rail, armchair, and lamp
          c.fillStyle = '#554537'
          c.fillRect(121, 123, 96, 88)
          c.fillStyle = '#d9d6bd'
          c.fillRect(126, 128, 86, 78)
          c.fillStyle = '#71898c'
          c.fillRect(133, 135, 72, 64)
          c.fillStyle = '#4f6562'
          c.fillRect(133, 168, 72, 31)
          c.fillStyle = '#743f2f'
          c.fillRect(74, 327, 143, 63)
          c.fillStyle = '#e6ce9d'
          c.fillRect(94, 335, 46, 40)
          c.fillRect(147, 335, 53, 40)
          c.fillStyle = '#473831'
          c.fillRect(63, 371, 166, 65)
          c.fillRect(8, 304, 64, 132)
          c.fillRect(44, 234, 8, 69)
          c.fillStyle = '#ffdfa8'
          c.fillRect(23, 218, 51, 40)
        } else if (n === 4) {
          // Concierge counter with numbered key cubbies
          c.fillStyle = '#634630'
          c.fillRect(98, 116, 125, 149)
          for (let x = 106; x < 215; x += 19)
            for (let y = 123; y < 262; y += 23) {
              c.fillStyle = '#312315'
              c.fillRect(x, y, 14, 18)
              c.fillStyle = '#d6c8a9'
              c.fillRect(x + 2, y + 9, 10, 5)
            }
          c.fillStyle = '#3f3028'
          c.fillRect(36, 271, 191, 180)
          c.fillStyle = '#b5874f'
          c.fillRect(30, 271, 204, 12)
          c.fillRect(129, 241, 6, 30)
          c.fillStyle = '#e8dfa4'
          c.fillRect(111, 219, 43, 29)
        } else if (n === 5) {
          // Bistro curtains
          for (let x = 0; x < 256; x += 8) {
            c.fillStyle = x % 16 ? '#c9bca6' : '#847865'
            c.fillRect(x, 29, 8, 388)
          }
          c.fillStyle = '#443421'
          c.fillRect(30, 290, 190, 128)
          c.fillStyle = '#ded6c1'
          c.fillRect(25, 290, 200, 31)
          c.fillStyle = '#335038'
          c.fillRect(114, 229, 18, 61)
          c.fillRect(121, 203, 5, 42)
        } else {
          // Back bar and bottles
          for (let y = 163; y <= 337; y += 69) {
            c.fillStyle = '#352c23'
            c.fillRect(26, y, 205, 7)
            for (let i = 0; i < 13; i++) {
              const x = 35 + i * 15
              const h = 16 + ((i * 17 + y) % 29)
              c.fillStyle = ['#895b36', '#4d574a', '#5b3225', '#716237'][(i + y) % 4]
              c.fillRect(x, y - h, 11, h)
              c.fillRect(x + 3.5, y - h - 11, 4, 12)
              c.fillStyle = '#d1b180'
              c.fillRect(x, y - h + 4, 11, 6)
            }
          }
          c.fillStyle = '#312b27'
          c.fillRect(16, 354, 212, 158)
          c.fillStyle = '#967d57'
          c.fillRect(16, 354, 212, 9)
        }
        c.fillStyle = '#252321'
        c.fillRect(127, 0, 3, 77)
        const falloff = c.createRadialGradient(128, 83, 8, 128, 83, 359)
        falloff.addColorStop(0, '#ffdb9299')
        falloff.addColorStop(0.71, '#26190766')
        falloff.addColorStop(1, '#080c17be')
        c.fillStyle = falloff
        c.fillRect(0, 0, 256, 512)
        c.fillStyle = '#fff2b6'
        c.beginPath()
        c.ellipse(128, 85, 23, 12, 0, 0, turn)
        c.fill()
        if (n <= 2)
          for (const side of [-1, 1]) {
            c.save()
            c.translate(side === 1 ? 256 : 0, 0)
            c.scale(-side, 1)
            const width = [37, 86, 55][n]
            const fabric = c.createLinearGradient(0, 0, 0, 512)
            fabric.addColorStop(0, '#51514c')
            fabric.addColorStop(0.54, '#d2c6ad')
            fabric.addColorStop(1, '#646659')
            c.fillStyle = fabric
            c.beginPath()
            c.moveTo(0, 0)
            c.lineTo(width, 0)
            c.quadraticCurveTo(width, 250, width * 0.61, 305)
            c.lineTo(width * 0.9, 512)
            c.lineTo(0, 512)
            c.fill()
            c.clip()
            for (let x = 3; x < width; x += 8) {
              c.fillStyle = '#1f181846'
              c.fillRect(x, 0, 3, 512)
            }
            c.restore()
          }
        c.restore()
      }
    },
    { roughness: 0.24, metalness: 0.19, envMapIntensity: 1.8 },
  )
  const illuminated = room.clone()
  illuminated.emissiveMap = room.map
  illuminated.emissive = new T.Color(0xffb67a)
  const lamp = materials.glass.clone()
  lamp.emissive = new T.Color(0xffaa49)
  clock.emissive = new T.Color(0xffce8e)
  clock.emissiveMap = clock.map
  signs.emissive = new T.Color(0xffe2bc)
  signs.emissiveMap = signs.map
  return { louver, iron, plants, clock, signs, lamp, room, illuminated, crests }
}

// Each face is authored with the street along +X, up along +Y and outward +Z.
// Bake its transform, ambient occlusion and metric UVs into per-material batches.
function mason(group, finishes) {
  const batches = new Map()
  let x0, y0, z0, c, s
  function frame(x, y, z, angle) {
    x0 = x
    y0 = y
    z0 = z
    c = Math.cos(angle)
    s = Math.sin(angle)
  }
  function quad(kind, tint, a, b, h, d, uv, shade = 1) {
    let batch = batches.get(kind)
    if (!batch) {
      batch = { positions: [], colors: [], uvs: [], indices: [] }
      batches.set(kind, batch)
    }
    const { positions, colors, uvs, indices } = batch
    const start = positions.length / 3
    const color = new T.Color(tint)
    for (const p of [a, b, h, d]) {
      positions.push(x0 + c * p[0] + s * p[2], y0 + p[1], z0 + c * p[2] - s * p[0])
      const k = p[3] ?? shade
      colors.push(color.r * k, color.g * k, color.b * k)
    }
    const [u, v, w, height] = uv || [
      0,
      0,
      Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2,
      Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]) / 2,
    ]
    if (uv?.length === 8) uvs.push(...uv)
    else uvs.push(u, v, u + w, v, u + w, v + height, u, v + height)
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
  }
  function panel(kind, tint, x, y, z, w, h, uv, shade) {
    const l = x - w / 2,
      r = x + w / 2
    quad(kind, tint, [l, y, z], [r, y, z], [r, y + h, z], [l, y + h, z], uv, shade)
  }
  function slab(kind, tint, x, y, z, w, h, depth) {
    const l = x - w / 2,
      r = x + w / 2,
      t = y + h,
      f = z + depth
    panel(kind, tint, x, y, f, w, h)
    quad(kind, tint, [l, t, f], [r, t, f], [r, t, z], [l, t, z])
    quad(kind, tint, [l, y, z], [r, y, z], [r, y, f], [l, y, f], null, 0.66)
    quad(kind, tint, [l, y, z], [l, y, f], [l, t, f], [l, t, z])
    quad(kind, tint, [r, y, f], [r, y, z], [r, t, z], [r, t, f])
  }
  function box(kind, tint, x, y, z, w, h, depth) {
    slab(kind, tint, x, y, z - depth / 2, w, h, depth)
    const l = x - w / 2,
      r = x + w / 2,
      b = z - depth / 2
    quad(kind, tint, [r, y, b], [l, y, b], [l, y + h, b], [r, y + h, b])
  }
  function drum(kind, tint, y, h, radius, endRadius = radius, sides = 24) {
    for (let i = 0; i < sides; i++) {
      const a = (turn * i) / sides,
        b = (turn * (i + 1)) / sides
      const point = (r, u, t) => [Math.sin(u) * r, t, Math.cos(u) * r]
      quad(
        kind,
        tint,
        point(radius, a, y),
        point(radius, b, y),
        point(endRadius, b, y + h),
        point(endRadius, a, y + h),
        [(i * Math.PI * radius) / sides, 0, (Math.PI * radius) / sides, h / 2],
      )
    }
  }
  function finish() {
    for (const [kind, { positions, colors, uvs, indices }] of batches) {
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
      g.setIndex(indices)
      g.computeVertexNormals()
      const mesh = new T.Mesh(g, finishes[kind])
      mesh.castShadow = mesh.receiveShadow = true
      mesh.name = 'windbell-buildings-' + kind
      group.add(mesh)
    }
    batches.clear()
  }
  return { frame, quad, panel, slab, box, drum, finish }
}

export function architecture(scene, buildings, materials) {
  let seed = 241
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pick = (palette) => palette[Math.floor(rand() * palette.length)]
  const finishes = {}
  for (const k of ['stucco', 'roof', 'stone', 'wood', 'metal', 'glass', 'plain']) finishes[k] = materials[k].clone()
  Object.assign(finishes, decor(rand, materials))
  const focusDepth = { value: 0 }
  for (const m of Object.values(finishes)) {
    m.vertexColors = true
    m.onBeforeCompile = (shader) => {
      shader.uniforms.focusDepth = focusDepth
      shader.fragmentShader =
        'uniform float focusDepth;\n' +
        shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
          #include <clipping_planes_fragment>
          if (focusDepth > 0.0 && vViewPosition.z < focusDepth - 0.72) {
            float d = length(vViewPosition.xy) * focusDepth / max(0.1, vViewPosition.z);
            float stipple = fract(52.982 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711, 0.00584))));
            if (stipple > smoothstep(1.35, 2.05, d)) discard;
          }`,
        )
      // Offset the recessed room, never the frame. Clamp to each atlas cell
      // so oblique views can't pick up the contents of a neighboring window.
      if (m === finishes.room || m === finishes.illuminated) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <uv_vertex>',
          `
            #include <uv_vertex>
            vec3 sight = normalize(cameraPosition - position);
            float angle = dot(sight, vec3(normal.z, 0.0, -normal.x));
            vec2 uvCell = vMapUv * vec2(6.0, 1.0);
            vec2 localUV = fract(uvCell) - vec2(angle * 0.18, sight.y * 0.14);
            localUV = clamp(localUV, vec2(0.009), vec2(0.991));
            vMapUv = (floor(uvCell) + localUV) / vec2(6.0, 1.0);
            #ifdef USE_EMISSIVEMAP
              vEmissiveMapUv = vMapUv;
            #endif`,
        )
      }
    }
    m.customProgramCacheKey = () => (m === finishes.room || m === finishes.illuminated ? 'town-room' : 'town-wall')
  }

  const { frame, quad, panel, slab, box, drum, finish } = mason(scene, finishes)
  for (const m of [finishes.roof, finishes.stucco, finishes.stone, finishes.louver]) m.shadowSide = T.DoubleSide
  const rotors = [],
    hands = []

  function facade(b, side) {
    const a = (b.rot || 0) + (side * Math.PI) / 2,
      depth = side % 2 ? b.w : b.d
    frame(b.x + (Math.sin(a) * depth) / 2, 0, b.z + (Math.cos(a) * depth) / 2, a)
    return side % 2 ? b.d : b.w
  }
  function arch(x, y, z, w, h, color, trim, glazing) {
    const r = w / 2,
      spring = y + h - r,
      thick = 0.18
    panel(glazing, color, x, y, z, w, spring - y)
    for (const dir of [-1, 1]) {
      const l = x + dir * (r + thick / 2)
      slab('plain', trim, l, y, 0, thick, spring - y, z + 0.14)
      slab('plain', ivory, l, spring - 0.084, 0, 0.31, 0.11, z + 0.19)
      slab('plain', limestone, l, y, 0, 0.29, 0.38, z + 0.19)
    }
    for (let i = 0; i < 13; i++) {
      const a = (Math.PI * i) / 13,
        b = (Math.PI * (i + 1)) / 13
      const point = (k, t, v) => [x + k * Math.cos(t), spring + k * Math.sin(t), v]
      const key = i === 6
      const v = z + (key ? 0.19 : 0.14),
        R = r + thick + (key ? 0.08 : 0)
      quad(glazing, color, [x, spring, z], point(r, a, z), point(r, b, z), [x, spring, z])
      quad('plain', trim, point(r, a, v), point(R, a, v), point(R, b, v), point(r, b, v), null, i % 2 ? 1 : 0.85)
      quad('plain', trim, point(r, b, z), point(r, a, z), point(r, a, v), point(r, b, v), null, 0.68)
      quad('plain', trim, point(R, b, v), point(R, a, v), point(R, a, 0), point(R, b, 0))
    }
  }

  function balcony(x, y, w, shade, flowers) {
    const z = 0.83,
      h = 0.94
    slab('plain', limestone, x, y - 0.14, 0.002, w + 0.18, 0.16, z + 0.07)
    slab('plain', ivory, x, y - 0.08, 0.001, w + 0.24, 0.068, z + 0.09)
    panel('iron', bronze, x, y + 0.018, z, w, h, [0, 0, 1, 1])
    slab('metal', bronze, x, y + h - 0.016, z - 0.04, w + 0.095, 0.048, 0.08)
    for (const u of [x - w / 2, x + w / 2]) {
      slab('plain', limestone, u + (u < x ? 0.11 : -0.11), y - 0.33, 0, 0.16, 0.19, 0.51)
      slab('plain', limestone, u + (u < x ? 0.11 : -0.11), y - 0.48, 0, 0.16, 0.16, 0.24)
      slab('metal', bronze, u, y, 0, 0.048, h + 0.032, 0.052)
      slab('metal', bronze, u, y, z - 0.028, 0.058, h + 0.032, 0.058)
      slab('metal', bronze, u, y + h - 0.016, 0, 0.064, 0.048, z)
      quad('iron', bronze, [u, y, 0.05], [u, y, z], [u, y + h, z], [u, y + h, 0.05], [0, 0, 0.5, 1])
    }
    if (flowers) {
      slab('plain', shade, x, y + 0.59, z - 0.11, w * 0.65, 0.24, 0.24)
      slab('plain', shade, x, y + 0.79, z - 0.12, w * 0.65 + 0.058, 0.06, 0.26)
      panel('plants', 0xffffff, x, y + 0.36, z + 0.16, w * 0.91, 0.96, [0, 0, 0.5, 1])
      quad(
        'plants',
        0xdee788,
        [x - w * 0.42, y + 0.39, z + 0.12],
        [x + w * 0.42, y + 0.39, z + 0.12],
        [x + w * 0.42, y + 1.26, z - 0.2],
        [x - w * 0.42, y + 1.26, z - 0.2],
        [0, 0, 0.5, 1],
      )
    }
  }
  function upper(x, y, w, h, shade, withBalcony) {
    const tint = pick([0x96a5b1, 0x81949e, 0x92a2a8, 0x819497])
    const lit = rand() > 0.46
    const paint = rand() > 0.64 ? shade : ivory
    const sill = y - 0.1
    // Recessed trim, inner reveal, casements and meeting rail
    slab('plain', limestone, x, sill, 0.001, w + 0.29, h + 0.22, 0.092)
    panel('plain', bronze, x, y - 0.024, 0.1, w + 0.09, h + 0.07)
    const pane = Math.floor(rand() * 3)
    panel(lit ? 'illuminated' : 'room', tint, x, y, 0.11, w, h, [(pane + 0.008) / 6, 0.006, 0.984 / 6, 0.988])
    slab('plain', paint, x, y, 0.115, 0.052, h, 0.036)
    panel('plain', paint, x, y + h * 0.66, 0.153, w, 0.048)
    for (const dir of [-1, 1]) {
      const narrow = rand() < 0.09
      const u = x + dir * (w * 0.5 + 0.075)
      const a = u + dir * (narrow ? 0.27 : w * 0.43)
      const l = Math.min(u, a),
        r = Math.max(u, a)
      const z = narrow ? 0.52 : 0.164
      const zl = dir < 0 ? z : 0.132,
        zr = dir > 0 ? z : 0.132
      quad('louver', shade, [l, y, zl], [r, y, zr], [r, y + h, zr], [l, y + h, zl], [0, 0, 1, 1])
      if (narrow) {
        const q = dir === 1 ? r : l
        quad(
          'plain',
          shade,
          [q, y, z],
          [q + dir * 0.04, y, z - 0.028],
          [q + dir * 0.04, y + h, z - 0.028],
          [q, y + h, z],
        )
      }
    }
    slab('plain', ivory, x, y + h + 0.081, 0.002, w + 0.39, 0.125, 0.204)
    if (!withBalcony) slab('plain', ivory, x, sill - 0.015, 0.003, w + 0.38, 0.115, 0.248)
    else balcony(x, y - 0.038, w + 0.96, 0x924735, rand() < 0.67)
  }
  function canopy(x, y, width, color) {
    const n = 2 * Math.floor(width / 0.53) + 1
    const w = width / n
    for (let i = 0; i < n; i++) {
      const l = x - width / 2 + i * w,
        r = l + w,
        cloth = i % 2 ? ivory : color
      quad('plain', cloth, [l, y - 0.46, 1.34], [r, y - 0.46, 1.34], [r, y, 0.03], [l, y, 0.03])
      quad('plain', cloth, [l, y - 0.46, 1.34], [l, y, 0.03], [r, y, 0.03], [r, y - 0.46, 1.34], null, 0.68)
      quad('plain', cloth, [l, y - 0.66, 1.34], [r, y - 0.66, 1.34], [r, y - 0.46, 1.34], [l, y - 0.46, 1.34])
      quad(
        'plain',
        cloth,
        [l, y - 0.66, 1.34],
        [l + 0.045, y - 0.7, 1.34],
        [r - 0.045, y - 0.7, 1.34],
        [r, y - 0.66, 1.34],
      )
    }
    for (let dir of [-1, 1]) slab('metal', bronze, x + dir * (width / 2 - 0.08), y - 0.55, 0, 0.034, 0.04, 1.34)
  }
  function shopfront(b, bayWidth) {
    const label = trade[b.kind] || pick(shops)
    const index = names.indexOf(label)
    const width = Math.min(b.w - 0.62, Math.max(3.45, label.length * 0.294))
    const y = 3.228,
      h = width / 8
    slab('wood', limestone, 0, y - h / 2, 0, width + 0.1, h + 0.096, 0.29)
    const n = names.length
    panel('signs', 0xffffff, 0, y - h / 2, 0.296, width, h, [0, 1 - (index + 0.98) / n, 1, 0.96 / n])
    if (trade[b.kind]) {
      // Street-facing heraldic sign on an iron bracket
      const x = b.w / 2 - 0.36
      slab('metal', bronze, x, 2.88, 0.04, 0.115, 0.39, 0.28)
      slab('metal', bronze, x, 3.15, 0.19, 0.079, 0.075, 1.47)
      slab('metal', bronze, x, 2.86, 1.11, 0.04, 0.31, 0.042)
      quad(
        'crests',
        0xffffff,
        [x, 2.14, 0.694],
        [x, 2.14, 1.546],
        [x, 2.992, 1.546],
        [x, 2.992, 0.694],
        [(index + 0.005) / 3, 0.005, 0.99 / 3, 0.99],
      )
    }
    if (b.kind === 'workshop') return
    const tone =
      b.kind === 'market'
        ? 0x408581
        : b.kind === 'inn'
          ? 0x9c4134
          : pick([0xcb6941, 0xa0342b, 0x336d6b, 0xbf8e35, 0x39586a])
    if (b.kind === 'inn') {
      for (const dir of [-1, 1]) canopy(dir * bayWidth * 1.5, 2.95, 2 * bayWidth - 0.26, tone)
    } else canopy(0, 2.94, b.w - (trade[b.kind] ? 1.32 : 0.45), tone)
  }
  function entrance(x, w, kind, paint, door) {
    const wood = kind === 'workshop'
    const lit = kind === 'inn' || rand() > 0.26
    const glass = wood ? 'wood' : lit ? 'lamp' : 'glass'
    const h = 2.84
    arch(x, 0.07, 0.033, w, h, wood ? 0xe2c597 : 0x243137, ivory, glass)
    if (!wood) {
      const pane = door ? 4 : 3 + (Math.round(Math.abs(x)) % 2) * 2
      panel(lit ? 'illuminated' : 'room', 0x9eaab7, x, 0.07, 0.039, w, h - w / 2, [
        (pane + 0.005) / 6,
        0.003,
        0.99 / 6,
        0.994,
      ])
    }
    slab('plain', paint, x, 0.055, 0.043, 0.07, h, 0.051)
    slab('plain', paint, x, 0.07 + h - w / 2 - 0.026, 0.042, w, 0.062, 0.058)
    for (const dir of [-1, 1]) {
      slab('plain', paint, x + dir * (w / 2 - 0.042), 0.04, 0.044, 0.072, h - w / 2 + 0.04, 0.055)
      const spring = 0.07 + h - w / 2,
        r = w / 2
      const spread = dir > 0 ? [0, 0.02, 0.73, 0.67] : [-0.02, 0, -0.67, -0.73]
      quad(
        'plain',
        paint,
        [x + spread[0], spring, 0.068],
        [x + spread[1], spring, 0.068],
        [x + spread[2] * r, spring + r * 0.704, 0.064],
        [x + spread[3] * r, spring + r * 0.704, 0.064],
      )
      if (door) slab('metal', gold, x + dir * 0.108, 0.86, 0.078, 0.033, 0.268, 0.056)
    }
    if (door) {
      slab('plain', paint, x, 0.054, 0.034, w, 0.54, 0.06)
      slab('stone', 0xffffff, x, 0.004, 0, w + 0.22, 0.092, 0.34)
      for (const dir of [-1, 1]) {
        const u = x + dir * (w / 2 + 0.153)
        // Lanterns above the stone jambs and raised door panels
        slab('metal', bronze, u, 1.78, 0.18, 0.14, 0.25, 0.2)
        slab('metal', bronze, u, 1.77, 0.27, 0.24, 0.054, 0.23)
        slab('lamp', 0xffe9b2, u, 1.824, 0.29, 0.146, 0.252, 0.178)
        slab('metal', bronze, u, 2.076, 0.262, 0.233, 0.04, 0.23)
        slab('metal', bronze, u, 2.116, 0.3, 0.114, 0.058, 0.146)
        slab('plain', paint, x + dir * w * 0.25, 0.161, 0.084, w * 0.44, 0.342, 0.033)
        panel('plain', paint, x + dir * w * 0.25, 0.2, 0.119, w * 0.394, 0.255, null, 0.7)
      }
    } else {
      slab('plain', paint, x, 0.002, 0.034, w, 0.72, 0.06)
      slab('plain', ivory, x, 0.7, 0.002, w + 0.12, 0.076, 0.22)
    }
  }

  function roof(b, height, rise) {
    const w = b.w + 0.66,
      d = b.d + 0.66,
      l = w / 2,
      r = d / 2
    const tint = pick([0xffbc9b, 0xffe1cc, 0xe4997c, 0xfac1a3, 0xe9c6a7])
    const hip = Math.min(d * 0.32, w * 0.4)
    const A = [-l, height, r],
      B = [l, height, r],
      C = [l, height, -r],
      D = [-l, height, -r]
    const ridge = height + rise
    const L = [-l + hip, ridge, 0],
      R = [l - hip, ridge, 0]
    // Project the actual pitch onto the tile pattern; a rectangular UV on
    // a trapezoid would stretch courses at the two hips.
    function pitch(a, b, c, d, span, cut, run) {
      const h = Math.hypot(run, rise) / 2
      quad('roof', tint, a, b, c, d, [0, 0, span / 2, 0, (span - cut) / 2, h, cut / 2, h])
    }
    pitch(A, B, R, L, w, hip, r)
    pitch(B, C, R, R, d, r, hip)
    pitch(C, D, L, R, w, hip, r)
    pitch(D, A, L, L, d, r, hip)
    box('plain', 0xa14e34, 0, ridge - 0.04, 0, w - 2 * hip + 0.12, 0.12, 0.19)
    for (const [p, q] of [
      [A, L],
      [B, R],
      [C, R],
      [D, L],
    ]) {
      const u = Math.sign(p[0]) * 0.065,
        v = -Math.sign(p[2]) * 0.065
      const shift = (p, t) => [p[0] + t * u, p[1] + 0.052, p[2] + t * v]
      const s = Math.sign(p[0] * p[2])
      quad('plain', 0xb06140, shift(p, -s), shift(p, s), shift(q, s), shift(q, -s))
    }
    for (let i = 0; i < (b.w >= 11 ? 2 : 1); i++) {
      const x = (i === 0 ? -1 : 1) * w * (0.13 + rand() * 0.16),
        z = (rand() - 0.5) * d * 0.4
      const y = ridge + 0.42 + rand() * 0.48
      box('stucco', ivory, x, height, z, 0.57, y - height, 0.67)
      box('plain', limestone, x, y, z, 0.74, 0.13, 0.8)
      box('plain', bronze, x, y + 0.13, z, 0.54, 0.21, 0.6)
      box('plain', 0xa34c32, x, y + 0.34, z, 0.8, 0.106, 0.85)
      for (const d of [-1, 1]) {
        box('plain', limestone, x + 0.229 * d, y + 0.126, z + 0.264, 0.087, 0.218, 0.073)
        box('plain', limestone, x + 0.229 * d, y + 0.126, z - 0.264, 0.087, 0.218, 0.073)
      }
    }
  }

  function residence(b) {
    const hotel = b.kind === 'inn',
      shop = !!trade[b.kind] || b.kind === 'shop'
    const paint = hotel
      ? 0xf5ad79
      : b.kind === 'market'
        ? 0xf6e2b8
        : b.kind === 'workshop'
          ? 0xc2c8bb
          : pick(ochres)
    const trim = hotel ? 0x355957 : b.kind === 'market' ? 0x296370 : pick(shutters)
    const floorHeight = hotel ? 3.55 : 2.95 + rand() * 0.36
    const ground = shop ? 3.82 : 3.24
    const h = ground + (b.floors - 1) * floorHeight
    const terrace = !hotel && rand() < 0.18
    const stone = rand() < 0.24 || b.kind === 'workshop'
    const balconyLevel = 1 + Math.floor(rand() * Math.max(1, b.floors - 1))
    const pilasters = rand() > 0.54 || hotel
    for (let side = 0; side < 4; side++) {
      const w = facade(b, side),
        front = side === 0,
        back = side === 2
      const n = hotel && front ? 5 : Math.max(2, Math.floor((w - 0.8) / 2.73))
      const span = (w - 0.75) / n
      const left = -w / 2,
        right = w / 2
      const sections = [
        [-0.06, 0.43],
        [0.42, 0.84],
        [ground - 0.15, 1],
        [h - 0.47, 0.97],
        [h, 0.46],
      ].sort((a, b) => a[0] - b[0])
      for (let i = 1; i < sections.length; i++) {
        const [y0, k0] = sections[i - 1],
          [y1, k1] = sections[i]
        const lower = stone && y1 <= ground
        quad(
          lower ? 'stone' : 'stucco',
          lower ? 0xffedd7 : paint,
          [left, y0, 0, k0],
          [right, y0, 0, k0],
          [right, y1, 0, k1],
          [left, y1, 0, k1],
          [0, y0 / 2, w / 2, (y1 - y0) / 2],
        )
      }
      slab('stone', 0xdbc9bc, 0, 0, 0, w + 0.08, 0.44, 0.07)
      if (pilasters) {
        for (const dir of [-1, 1]) {
          const x = dir * (right - 0.16)
          slab('plain', limestone, x, 0.06, 0, 0.36, h - 0.1, 0.1)
          for (let y = 0.1; y < ground - 0.3; y += 0.43) slab('plain', ivory, x, y, 0.01, 0.422, 0.401, 0.132)
        }
      }
      if (b.floors > 1) slab('plain', limestone, 0, ground - 0.165, 0, w + 0.22, 0.17, 0.154)
      slab('plain', limestone, 0, h - 0.28, 0.004, w + 0.28, 0.164, 0.164)
      slab('plain', ivory, 0, h - 0.118, 0.002, w + 0.51, 0.117, 0.3)
      if (front || back) {
        const x = right - (pilasters ? 0.444 : 0.205)
        slab('metal', 0x5d554d, x, 0.04, 0, 0.084, h - 0.04, 0.184)
        for (let y = 0.42; y < h; y += 2.4) slab('metal', bronze, x, y, 0.11, 0.12, 0.042, 0.096)
      }
      for (let j = 0; j < n; j++) {
        const x = span * (j - (n - 1) / 2)
        if (front && (shop || j === Math.floor(n / 2)))
          entrance(x, Math.min(2.36, span - 0.55), b.kind, trim, j === Math.floor(n / 2))
        else upper(x, 0.74, 1.14, 1.72, trim, false)
        for (let f = 1; f < b.floors; f++) {
          const y = ground + (f - 1) * floorHeight
          const hasBalcony = front
            ? hotel
              ? (j + f) % 2 === 1 || f === 1
              : f === balconyLevel || rand() < 0.16
            : !back && rand() < 0.11
          upper(x, y + (hasBalcony ? 0.04 : 0.67), hotel ? 1.43 : 1.19, hasBalcony ? 2.28 : 1.66, trim, hasBalcony)
        }
      }
      if (front && shop) shopfront(b, span)
      if ((!back && rand() < 0.38) || (front && hotel)) {
        const sign = rand() > 0.5 ? -1 : 1
        const base = sign * (right - 0.58)
        // Trailing bougainvillea over the corner pilaster
        for (let i = 0; i < 2; i++)
          slab('wood', limestone, base + i * 0.088, 0.09, 0.11, 0.052 + i * 0.026, ground + 0.14, 0.11)
        for (let j = 0; j < 4; j++) {
          const x = base + (rand() - 0.5) * 0.76
          const y = ground - 1.4 + j * 0.48
          const w = 1.29 + rand() * 0.7
          const z = 0.28 + j * 0.077
          quad(
            'plants',
            pick([0xffffff, 0xf6d9f7, 0xeebed2]),
            [x - w * 0.5, y, z],
            [x + w * 0.5, y, z],
            [x + w * 0.47, y + 2.18, z - 0.15],
            [x - w * 0.5, y + 1.71, z - 0.16],
            [0.5, 0, 0.5, 1],
          )
        }
      }
    }
    frame(b.x, 0, b.z, b.rot || 0)
    if (!terrace) roof(b, h, Math.min(b.w, b.d) * (0.17 + rand() * 0.1))
    else {
      box('stone', limestone, 0, h, 0, b.w + 0.48, 0.1, b.d + 0.48)
      for (const dir of [-1, 1]) {
        box('stucco', paint, (dir * (b.w - 0.15)) / 2, h + 0.1, 0, 0.21, 0.64, b.d)
        box('stucco', paint, 0, h + 0.1, (dir * (b.d - 0.15)) / 2, b.w - 0.34, 0.64, 0.21)
        box('plain', ivory, (dir * (b.w - 0.15)) / 2, h + 0.74, 0, 0.297, 0.1, b.d + 0.12)
        box('plain', ivory, 0, h + 0.74, (dir * (b.d - 0.15)) / 2, b.w - 0.42, 0.1, 0.297)
      }
      box('stucco', ivory, 0, h + 0.1, -1, b.w * 0.5, 1.42, b.d * 0.38)
      box('plain', limestone, 0, h + 1.52, -1, b.w * 0.5 + 0.34, 0.21, b.d * 0.38 + 0.34)
    }
  }

  const clockHand = new T.MeshStandardMaterial({ color: 0x332a23, roughness: 0.53 })
  clockHand.onBeforeCompile = finishes.plain.onBeforeCompile
  clockHand.customProgramCacheKey = finishes.plain.customProgramCacheKey
  function campanile(b) {
    frame(b.x, 0, b.z, b.rot || 0)
    const r = Math.min(b.w, b.d) * 0.5
    box('stone', 0xffecd5, 0, -0.05, 0, b.w, 11.65, b.d)
    box('stucco', 0xeeb782, 0, 11.6, 0, b.w, 8.04, b.d)
    for (const y of [0.37, 5.33, 10.7, 11.38, 15.12, 15.59, 19.53]) {
      box('plain', limestone, 0, y, 0, b.w + 0.34, 0.18, b.d + 0.34)
      box('plain', ivory, 0, y + 0.18, 0, b.w + 0.52, 0.09, b.d + 0.52)
    }
    for (let i = 0; i < 4; i++) {
      const w = facade(b, i)
      for (const dir of [-1, 1]) {
        const x = dir * (w / 2 - 0.48)
        for (const [y, h] of [
          [0.48, 10.24],
          [11.65, 3.47],
          [15.84, 3.68],
        ]) {
          slab('plain', limestone, x, y, 0, 0.55, h, 0.135)
          slab('plain', ivory, x, y + h - 0.15, 0.005, 0.71, 0.15, 0.19)
        }
        arch(dir * 0.93, 16, 0.05, 1.39, 3.24, 0x2d2220, ivory, 'plain')
        const angle = (b.rot || 0) + (i * turn) / 4
        const depth = (i % 2 ? b.w : b.d) * 0.5
        const baseX = b.x + Math.sin(angle) * (depth + 0.23) + Math.cos(angle) * dir * 0.93
        const baseZ = b.z + Math.cos(angle) * (depth + 0.23) - Math.sin(angle) * dir * 0.93
        frame(baseX, 0, baseZ, angle)
        drum('metal', gold, 17.12, 0.11, 0.415, 0.415, 12)
        drum('metal', gold, 17.23, 0.24, 0.39, 0.25, 12)
        drum('metal', gold, 17.47, 0.39, 0.25, 0.21, 12)
        drum('metal', gold, 17.86, 0.12, 0.21, 0.063, 12)
        drum('metal', bronze, 17.96, 0.76, 0.049, 0.043, 8)
        drum('metal', bronze, 16.94, 0.28, 0.064, 0.04, 8)
        drum('metal', bronze, 16.89, 0.11, 0.083, 0.068, 8)
        facade(b, i)
      }
      panel('clock', 0xffffff, 0, 11.82, 0.066, 3.18, 3.18, [0, 0, 1, 1])
      const holder = new T.Group()
      const a = (b.rot || 0) + (i * turn) / 4,
        distance = (i % 2 ? b.w : b.d) * 0.5 + 0.132
      holder.position.set(b.x + Math.sin(a) * distance, 13.41, b.z + Math.cos(a) * distance)
      holder.rotation.y = a
      scene.add(holder)
      const pair = [0.86, 1.17].map((length, index) => {
        const g = new T.BoxGeometry(index ? 0.048 : 0.084, length + 0.13, 0.04).translate(
          0,
          (length - 0.13) / 2,
          index * 0.041,
        )
        const m = new T.Mesh(g, clockHand)
        holder.add(m)
        return m
      })
      hands.push(pair)
      for (const y of [6.33, 8.57]) arch(0, y, 0.044, 0.71, 1.58, 0x2d373e, limestone, 'glass')
      if (i === 0) entrance(0, 2.28, 'workshop', bronze, true)
      else arch(0, 0.58, 0.04, 1.28, 3.2, 0x413731, limestone, 'glass')
    }
    frame(b.x, 0, b.z, b.rot || 0)
    box('plain', ivory, 0, 19.8, 0, b.w + 0.72, 0.26, b.d + 0.72)
    drum('plain', 0x627769, 19.99, 0.26, r * 0.95, r * 0.96, 8)
    drum('plain', 0x6c8a81, 20.25, 2.76, r * 0.96, 0.65, 8)
    drum('metal', 0x745e3d, 23.01, 0.18, 0.76, 0.73, 8)
    drum('metal', gold, 23.19, 1.52, 0.35, 0.022, 8)
    box('metal', gold, 0, 24.12, 0, 1.32, 0.064, 0.04)
    for (let i = 0; i < 4; i++) {
      frame(
        b.x + Math.sin((Math.PI / 2) * i + Math.PI / 4) * r * 1.21,
        0,
        b.z + Math.cos((Math.PI / 2) * i + Math.PI / 4) * r * 1.21,
        0,
      )
      drum('plain', ivory, 20, 0.27, 0.29)
      drum('plain', ivory, 20.27, 1.04, 0.23, 0.015, 8)
    }
  }

  function windmill(b) {
    frame(b.x, 0, b.z, b.rot || 0)
    const r = Math.min(b.w, b.d) * 0.5
    drum('stone', 0xe4d6bd, 0, 0.73, r, r - 0.066)
    drum('stucco', ivory, 0.73, 9.05, r - 0.066, r - 0.91)
    drum('wood', limestone, 9.78, 0.37, r - 0.82)
    drum('roof', 0xffb794, 10.15, 2.34, r - 0.46, 0.29)
    drum('metal', gold, 12.49, 0.5, 0.28, 0.02)
    for (let side = 0; side < 4; side++) {
      const a = (b.rot || 0) + (side * Math.PI) / 2
      const at = (d) => frame(b.x + Math.sin(a) * d, 0, b.z + Math.cos(a) * d, a)
      at(r - 0.04)
      if (!side) entrance(0, 1.54, 'workshop', bronze, true)
      else arch(0, 1.29, 0.04, 1, 1.2, 0x273536, ivory, 'glass')
      for (let j = 0; j < (side === 0 ? 1 : 2); j++) {
        at(r - 0.34 - j * 0.25)
        upper(0, 3.87 + j * 2.72, 0.74, 1.16, 0x31564c, false)
      }
    }
    const a = b.rot || 0
    const pivot = new T.Group()
    pivot.position.set(b.x + Math.sin(a) * (r + 0.2), 8.32, b.z + Math.cos(a) * (r + 0.2))
    pivot.rotation.y = a
    scene.add(pivot)
    const wheel = new T.Group()
    pivot.add(wheel)
    rotors.push(wheel)
    const blades = mason(wheel, finishes)
    for (let i = 0; i < 4; i++) {
      const angle = (i * turn) / 4
      const leaf = new T.Group()
      leaf.rotation.z = angle
      wheel.add(leaf)
      const sail = mason(leaf, finishes)
      sail.frame(0, 0, 0, 0)
      sail.box('wood', ivory, 0, 0, 0, 0.18, 6.42, 0.21)
      sail.box('wood', ivory, 1.3, 1.85, 0, 0.085, 4.57, 0.084)
      for (let j = 0; j <= 11; j++) sail.box('wood', ivory, 0.66, 1.87 + j * 0.41, 0.042, 1.59, 0.05, 0.068)
      for (let j = 0; j < 5; j++) {
        const y = 1.88 + j * 0.9
        const p = (x, h) => [x, h, -Math.sin((x / 1.3) * Math.PI) * 0.15 - 0.018]
        for (let k = 0; k < 4; k++) {
          const u = k * 0.312,
            v = u + 0.312
          const A = p(u, y),
            B = p(v, y),
            C = p(v, y + 0.89),
            D = p(u, y + 0.89)
          sail.quad('plain', ivory, A, B, C, D)
          sail.quad('plain', limestone, D, C, B, A)
        }
      }
      sail.finish()
    }
    blades.frame(0, 0, 0, 0)
    blades.box('wood', ivory, 0, -0.27, -0.43, 0.54, 0.54, 1.43)
    blades.box('metal', bronze, 0, -0.18, 0.32, 0.36, 0.36, 0.13)
    blades.finish()
  }

  for (const b of buildings) {
    if (b.kind === 'clock') campanile(b)
    else if (b.kind === 'mill') windmill(b)
    else residence(b)
  }
  finish()
  return (time, night = 0, hour = 7, depth = 0) => {
    focusDepth.value = depth
    for (const [h, m] of hands) {
      h.rotation.z = (-hour * turn) / 12
      m.rotation.z = -hour * turn
    }
    for (const rotor of rotors) rotor.rotation.z = time * 0.29 + 0.62
    finishes.lamp.emissiveIntensity = night * 0.21
    finishes.illuminated.emissiveIntensity = night * 3.2 + 0.053
    finishes.clock.emissiveIntensity = night * 0.84
    finishes.signs.emissiveIntensity = night * 0.52
  }
}
