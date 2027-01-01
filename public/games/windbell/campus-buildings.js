import * as T from '/three.module.min.js'

// Qingshuihe campus. Distances and floor heights are compressed for the walking map.
// Facade references: news.uestc.edu.cn/info/1003/8799.htm and /info/1013/5994.htm
const tau = Math.PI * 2
const marble = 0xf0e9d9,
  chalk = 0xfffbef,
  buff = 0xdcceba,
  plinth = 0xaaa094
const pewter = 0xa6b0b5,
  slate = 0x606970,
  steel = 0x485760
const glaze = [0x86b8c9, 0x79a5be, 0x92b2b8, 0x71929e, 0x688491]

function texture(w, h, paint) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d'))
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

function finishes(rand, focus, materials, windows) {
  const interior = texture(256, 256, (c) => {
    // A subtle suspended fluorescent ceiling behind the aluminum mullions.
    const g = c.createLinearGradient(0, 0, 0, 256)
    g.addColorStop(0, '#677584')
    g.addColorStop(0.24, '#aeb2b0')
    g.addColorStop(0.67, '#879196')
    g.addColorStop(1, '#2c3840')
    c.fillStyle = g
    c.fillRect(0, 0, 256, 256)
    c.fillStyle = '#eaece4'
    c.fillRect(28, 43, 199, 5)
    c.fillStyle = '#a3abab'
    c.fillRect(55, 82, 146, 3)
    for (let i = 0; i < 4; i++) {
      c.fillStyle = '#42505868'
      c.fillRect(30 + i * 51, 120, 41, 74)
      c.fillStyle = '#c9d1ce86'
      c.fillRect(36 + i * 51, 125, 29, 54)
    }
    c.fillStyle = '#23323c99'
    c.fillRect(19, 190, 90, 38)
    c.fillRect(135, 190, 82, 44)
    c.fillStyle = '#17262edd'
    c.fillRect(0, 71, 256, 5)
    c.fillRect(125, 0, 6, 256)
    c.lineWidth = 11
    c.strokeStyle = '#243843'
    c.strokeRect(0, 0, 256, 256)
    c.lineWidth = 2
    c.strokeStyle = '#a8bdc6'
    c.strokeRect(3, 3, 250, 250)
  })
  const stone = materials.cladding,
    plaster = materials.render
  const glass = new T.MeshStandardMaterial({
    map: interior,
    roughness: 0.16,
    metalness: 0.44,
    envMapIntensity: 1.28,
  })
  const illuminated = glass.clone()
  illuminated.emissiveMap = interior
  illuminated.emissive = new T.Color(0xffdda3)
  const light = new T.MeshStandardMaterial({ emissive: 0xffbf6a })
  const reflective = new T.MeshStandardMaterial({ roughness: 0.14, metalness: 0.59, envMapIntensity: 1.17 })
  const mirrored = reflective.clone()
  mirrored.emissive = new T.Color(0xf7c587)
  const plain = new T.MeshStandardMaterial({ roughness: 0.72 })
  const metal = materials.metal.clone()
  const typefaces = new Map()
  function sign(label, large = false) {
    if (typefaces.has(label)) return typefaces.get(label)
    const map = texture(large ? 2048 : 1024, 256, (c) => {
      const width = c.canvas.width
      c.textBaseline = 'middle'
      c.textAlign = 'center'
      c.font = 'bold 204px "STKaiti", "KaiTi", "Kaiti SC", "Noto Serif CJK SC", serif'
      c.shadowBlur = 3
      c.shadowOffsetY = 6
      c.shadowColor = '#1c273a'
      c.fillStyle = '#ffffff'
      for (const [i, ch] of [...label].entries())
        c.fillText(ch, (width * (i + 0.5)) / label.length, 123, (width / label.length) * 0.98)
    })
    const m = new T.MeshStandardMaterial({
      map,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.61,
      metalness: 0.06,
    })
    cutaway(m)
    typefaces.set(label, m)
    return m
  }
  function cutaway(m) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.focusDepth = focus
      if (m === stone || m === plaster) {
        const tile = m === stone ? 'vec2(3.3,3.3)' : 'vec2(4.1)'
        const vary = 'varying vec3 campusPoint;varying vec2 stoneUv;\n'
        shader.vertexShader =
          vary +
          shader.vertexShader.replace(
            '#include <uv_vertex>',
            `
          #include <uv_vertex>
          campusPoint=(instanceMatrix*vec4(position,1.)).xyz;
          vec3 n=normalize(mat3(instanceMatrix)*normal);
          vec2 surface=abs(n.y)>.5?campusPoint.xz:vec2(dot(campusPoint.xz,vec2(n.z,-n.x)),campusPoint.y);
          stoneUv=surface/${tile};
          vMapUv=stoneUv;
          vNormalMapUv=stoneUv;
          vRoughnessMapUv=stoneUv;
          vAoMapUv=stoneUv;
        `
          )
        shader.fragmentShader =
          vary +
          shader.fragmentShader.replace(
            '#include <map_fragment>',
            `
          #include <map_fragment>
          vec2 block=stoneUv*vec2(3.,6.);
          vec2 d=abs(fract(block)-.5);
          vec2 w=fwidth(block);
          vec2 joints=smoothstep(.493-w*.5,.496+w*.5,d)/(1.+w*6.);
          float seams=max(joints.x,joints.y);
          float shade=fract(52.982*fract(dot(floor(block),vec2(.06711,.00584))));
          float runoff=texture2D(map,stoneUv*vec2(2.2,.15)).g;
          float stain=clamp((.22-runoff)*2.+.72,0.,1.)*(1.-smoothstep(.0,1.38,campusPoint.y));
          diffuseColor.rgb*=mix(vec3(1.),vec3(.62,.64,.54),stain);
          diffuseColor.rgb*=${m === stone ? 'vec3(.873,1.035,1.29)*(.86+.2*shade)*(1.-.45*seams)' : '1.'};
        `
          )
      }
      if (m === glass || m === illuminated || m === reflective || m === mirrored)
        windows.apply(shader, m === reflective || m === mirrored)
      shader.fragmentShader =
        'uniform float focusDepth;\n' +
        shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
        #include <clipping_planes_fragment>
        if(focusDepth>0.0 && vViewPosition.z < focusDepth-0.72){
          float d=length(vViewPosition.xy)*focusDepth/max(0.1,vViewPosition.z);
          float stipple=fract(52.982*fract(dot(floor(gl_FragCoord.xy),vec2(0.06711,0.00584))));
          if(stipple>smoothstep(1.35,2.05,d)) discard;
        }`
        )
    }
    m.customProgramCacheKey = () =>
      m === stone
        ? 'ashlar'
        : m === plaster
          ? 'plaster'
          : m === glass || m === illuminated
            ? 'window'
            : m === reflective || m === mirrored
              ? 'curtain'
              : 'campus-object'
  }
  for (const m of [stone, plaster, glass, illuminated, light, plain, metal, reflective, mirrored]) cutaway(m)
  return { stone, plaster, glass, illuminated, light, plain, metal, reflective, mirrored, sign }
}

export function campusBuildings(scene, buildings, materials, windows) {
  let seed = 1956
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const focus = { value: 0 }
  const { stone, plaster, glass, illuminated, light, plain, metal, reflective, mirrored, sign } = finishes(
    rand,
    focus,
    materials,
    windows
  )
  const cube = new T.BoxGeometry(),
    plane = new T.PlaneGeometry()
  const column = new T.CylinderGeometry(0.5, 0.5, 1, 20)
  const batches = new Map()
  const frame = new T.Object3D(),
    part = new T.Object3D()
  // All structures are laid out in metres in a right-handed local frame, +Z faces the street.
  function orient(b, x = 0, z = 0, yaw = 0) {
    const a = b.rot || 0,
      c = Math.cos(a),
      s = Math.sin(a)
    frame.position.set(b.x + x * c + z * s, 0, b.z + z * c - x * s)
    frame.rotation.y = a + yaw
    frame.updateMatrix()
  }
  function add(geo, mat, color, x, y, z, w, h, d, ry = 0, rx = 0, rz = 0) {
    const key = geo.id + ':' + mat.id
    if (!batches.has(key)) batches.set(key, { geo, mat, items: [] })
    part.position.set(x, y, z)
    part.rotation.set(rx, ry, rz, 'YXZ')
    part.scale.set(w, h, d)
    part.updateMatrix()
    batches.get(key).items.push([part.matrix.clone().premultiply(frame.matrix), new T.Color(color)])
  }
  const box = (mat, tint, x, y, z, w, h, d, ry = 0) => add(cube, mat, tint, x, y + h / 2, z, w, h, d, ry)
  const slab = (color, x, y, z, w, h, d) => box(stone, color, x, y, z, w, h, d)
  const top = (color, x, y, z, w, h, d) =>
    box(w > 1.8 && (d > 0.22 || h > 0.25) ? plaster : plain, color, x, y, z, w, h, d)
  const panel = (mat, tint, x, y, z, w, h) => add(plane, mat, tint, x, y + h * 0.5, z, w, h, 1)
  function name(text, x, y, z, w, h, c = 0xa22e26) {
    panel(sign(text, text.length >= 5), c, x, y, z, w, h)
  }
  function panes(x, y, z, w, h, cols, rows, reflect = false) {
    const cw = w / cols,
      ch = h / rows
    for (let i = 0; i < cols; i++) {
      const u = x - w / 2 + cw * (i + 0.5)
      for (let j = 0; j < rows; j++) {
        const tint = reflect ? pick([0x3e788c, 0x4b8c9c, 0x4e899d, 0x478694]) : pick(glaze)
        const view = reflect ? (rand() > 0.79 ? mirrored : reflective) : rand() > 0.57 ? illuminated : glass
        panel(view, tint, u, y + j * ch, z, cw, ch)
      }
    }
    for (let i = 0; i <= cols; i++)
      box(metal, reflect ? pewter : steel, x - w / 2 + i * cw, y, z + 0.022, 0.067, h, 0.079)
    for (let j = 0; j <= rows; j++) box(metal, steel, x, y + j * ch - 0.035, z + 0.03, w, 0.068, 0.096)
  }
  function doors(x, y, z, w) {
    const n = Math.max(2, Math.round(w / 2.18))
    panes(x, y, z, w, 3.38, n, 1, true)
    for (let j = 0; j < n; j++) {
      const u = x - w * 0.5 + (w * (j + 0.5)) / n
      for (const s of [-1, 1]) box(metal, pewter, u + s * 0.135, y + 0.8, z + 0.087, 0.038, 0.81, 0.065)
    }
    box(metal, pewter, x, y + 0.17, z + 0.045, w, 0.13, 0.046)
  }
  function side(b, index, x = 0, z = 0) {
    const a = (index * tau) / 4,
      depth = (index % 2 ? b.w : b.d) * 0.5
    orient(b, x + Math.sin(a) * depth, z + Math.cos(a) * depth, a)
    return index % 2 ? b.d : b.w
  }
  function stair(x, z, w, steps, run) {
    for (let i = 0; i < steps; i++)
      slab(buff, x, 0, z + run * (steps - i - 0.5), w, 0.146 * (i + 1), run + 0.002)
  }
  function grille(x, y, z, w, h, n) {
    top(slate, x, y, z, w, h, 0.051)
    for (let i = 0; i < n; i++) box(metal, pewter, x, y + (h * (i + 0.5)) / n, z + 0.048, w, 0.071, 0.098)
  }
  function equipment(w, d, h) {
    const x = w * 0.24,
      z = -d * 0.11
    slab(buff, x, h, z, 6.4, 1.61, 4.8)
    top(pewter, x, h + 1.61, z, 6.7, 0.16, 5.06)
    grille(x, h + 0.39, z + 2.42, 5.84, 0.85, 6)
    for (let j = 0; j < 3; j++) {
      const u = -w * 0.23 + 1.74 * j
      top(pewter, u, h + 0.02, z, 1.52, 0.88, 2.13)
      add(column, metal, steel, u, h + 0.947, z, 1.28, 0.12, 1.28)
    }
  }

  function punched(x, y, z, w, h, bays, floors, rhythm = false) {
    const pitch = w / bays,
      level = h / floors
    for (let i = 0; i < bays; i++) {
      const u = x - w / 2 + (i + 0.5) * pitch
      const wide = rhythm && i % 4 === Math.floor(bays / 2) % 4
      const width = pitch * (wide ? 0.84 : 0.59)
      if (wide) top(0x9a9285, u, y + 0.16, z + 0.033, width + 0.18, h - 0.32, 0.072)
      for (let j = 0; j < floors; j++) {
        const v = y + level * j + 0.51
        const height = level * 0.64
        panel(plain, steel, u, v - 0.046, z + 0.079, width + 0.14, height + 0.14)
        panel(
          rand() < 0.4 ? illuminated : glass,
          glaze[Math.floor(rand() * 5)],
          u,
          v,
          z + 0.104,
          width,
          height
        )
        top(chalk, u, v - 0.14, z + 0.13, width + 0.32, 0.137, 0.31)
        for (const edge of [-1, 1])
          box(metal, steel, u + edge * (width * 0.5 - 0.023), v, z + 0.128, 0.05, height, 0.074)
        box(metal, steel, u, v + height * 0.73, z + 0.137, width, 0.043, 0.079)
        box(metal, wide ? pewter : steel, u, v, z + 0.14, wide ? 0.082 : 0.049, height, 0.08)
      }
      if (rhythm && i < bays - 1) {
        const a = u + pitch / 2
        slab(chalk, a, y, z + 0.154, 0.324, h, 0.346)
        top(buff, a, y + 0.06, z + 0.188, 0.44, 0.32, 0.389)
        top(chalk, a, y + h - 0.21, z + 0.178, 0.46, 0.21, 0.44)
      }
    }
  }
  function lintel(x, y, z, w, d) {
    slab(buff, x, y - 0.29, z, w + 0.22, 0.33, d + 0.22)
    top(chalk, x, y, z, w + 0.78, 0.26, d + 0.78)
    box(light, buff, x, y + 0.26, z, w + 0.56, 0.11, d + 0.56)
    slab(marble, x, y + 0.37, z, w + 0.61, 0.31, d + 0.61)
    top(chalk, x, y + 0.68, z, w + 0.93, 0.12, d + 0.93)
  }

  function mainHall(b) {
    const breadth = b.w * 0.28,
      mid = breadth / 2,
      shoulder = b.w * 0.32,
      cap = 22.8,
      gap = 5
    const portal = 10.2,
      depth = b.d
    // The lower portico is inset behind the stone colonnade. No floor slab,
    // step, door or support crosses the walking passage on the central axis.
    orient(b)
    slab(marble, 0, portal, 0, breadth, cap - portal, depth)
    lintel(0, cap, 0, breadth, depth)
    for (let i = 0; i <= 17; i++) {
      const x = ((i - 8.5) * (breadth - 0.58)) / 17
      for (const s of [-1, 1]) slab(marble, x, cap + 0.71, s * (depth * 0.5 - 0.43), 0.39, 1.64, 0.6)
    }
    top(chalk, 0, cap + 2.34, 0, breadth + 0.87, 0.36, depth + 0.52)
    slab(buff, 0, cap + 2.7, 0, breadth + 0.56, 0.45, depth + 0.21)
    top(chalk, 0, cap + 3.15, 0, breadth + 1.05, 0.145, depth + 0.73)
    top(slate, 0, cap + 3.295, 0, breadth, 0.034, depth - 0.28)
    for (const s of [-1, 1]) {
      orient(b)
      const l = (mid - gap) * 0.5,
        u = s * (l + gap)
      slab(marble, u, 0, 0, 2 * l, portal, depth - 4.9)
      slab(marble, s * (mid - 2.36), 0, 0, 4.72, portal, depth)
      const spans = [
        [mid, shoulder, 18.84, 6, 1.12, 8],
        [shoulder, b.w / 2, 13.64, 4, 2.12, 9],
      ]
      for (const [a, end, H, count, recess, bays] of spans) {
        const w = end - a,
          x = s * (a + w / 2),
          d = depth - recess
        orient(b)
        slab(marble, x, 0, 0, w, H, d)
        lintel(x, H, 0, w, d)
        for (const sideIndex of [0, 2]) {
          side({ ...b, d }, sideIndex)
          const center = sideIndex === 0 ? x : -x
          slab(plinth, center, 0, 0.045, w, 0.54, 0.136)
          punched(center, 0.47, 0, w - 0.66, H - 0.95, bays, count, true)
          slab(chalk, center, 3.38, 0.24, w, 0.18, 0.44)
          slab(buff, center, H - 3.28, 0.22, w, 0.15, 0.47)
          for (const dir of [-1, 1])
            slab(chalk, center + dir * (w / 2 - 0.24), 0.24, 0.134, 0.46, H - 0.56, 0.31)
        }
      }
      side(b, s === 1 ? 1 : 3)
      punched(0, 0.46, 0, depth - 2.85, 12.99, 6, 4, true)
    }
    for (const index of [0, 2]) {
      side(b, index)
      const col = (x) => {
        slab(chalk, x, 0.42, -0.56, 0.96, portal - 0.56, 0.96)
        slab(buff, x, 0.14, -0.56, 1.24, 0.63, 1.24)
        slab(chalk, x, 0.69, -0.56, 1.13, 0.24, 1.14)
        slab(chalk, x, 9.38, -0.56, 1.42, 0.52, 1.42)
        top(0x60615b, x, 9.17, -0.56, 1.12, 0.1, 1.12)
      }
      for (const s of [-1, 1]) {
        const x = s * (mid - 2.34)
        punched(x, 0.33, 0, 4.32, 9.75, 2, 3)
        slab(chalk, x, 0.18, 0.03, 4.69, 0.32, 0.28)
        col(s * 5.78)
        col(s * 9.3)
        col(s * 12.67)
        doors(s * 9.08, 0.61, -2.407, 7.57)
        panes(s * 9.08, 4.04, -2.406, 7.57, 5.7, 5, 2)
        stair(s * 9.04, -2.45, 7.82, 4, 0.55)
      }
      slab(buff, 0, 9.9, -0.48, 27.9, 0.41, 2.26)
      box(light, chalk, 0, 10.201, 0.686, 27.72, 0.092, 0.087)
      top(chalk, 0, 10.31, -0.51, 28.9, 0.29, 2.69)
      top(0x8d8478, 0, 10.6, -0.51, 28.38, 0.08, 2.37)
      punched(0, 10.74, 0, breadth - 1.12, 11.2, 17, 4, true)
      slab(chalk, 0, 19.25, 0.197, breadth, 0.21, 0.47)
      slab(marble, 0, cap + 0.7, -0.224, 12.86, 1.69, 0.53)
      name('电子科技大学', 0, cap + 0.76, 0.101, 10.87, 1.51, 0x852924)
    }
    orient(b)
    for (let i = -2; i <= 2; i++) {
      top(buff, 0, 10.07, i * 3.65, 10, 0.145, 0.4)
      for (const x of [-3, 3]) box(light, chalk, x, 10.023, i * 3.65, 1.21, 0.042, 0.18)
    }
  }

  function library(b) {
    const w = b.w,
      d = b.d,
      cut = 7.6,
      height = 18.4
    orient(b)
    const footprint = new T.Shape()
    for (const [i, p] of [
      [-w / 2 + cut, -d / 2],
      [w / 2 - cut, -d / 2],
      [w / 2, -d / 2 + cut],
      [w / 2, d / 2 - cut],
      [w / 2 - cut, d / 2],
      [-w / 2 + cut, d / 2],
      [-w / 2, d / 2 - cut],
      [-w / 2, -d / 2 + cut],
    ].entries()) {
      if (!i) footprint.moveTo(...p)
      else footprint.lineTo(...p)
    }
    footprint.closePath()
    const body = new T.ExtrudeGeometry(footprint, { depth: height, bevelEnabled: false })
    body.rotateX(-Math.PI / 2)
    add(body, plain, marble, 0, 0, 0, 1, 1, 1)
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8
      const corner = i % 2
      const width = corner ? cut * Math.SQRT2 : (i % 4 === 0 ? w : d) - 2 * cut
      if (corner)
        orient(b, Math.sign(Math.sin(a)) * (w - cut) * 0.5, Math.sign(Math.cos(a)) * (d - cut) * 0.5, a)
      else side(b, i / 2)
      slab(marble, 0, 0.04, 0.019, width, height, 0.052)
      for (const [h, t, depth] of [
        [0, 0.56, 0.28],
        [1.24, 0.145, 0.29],
        [height - 1.36, 0.26, 0.36],
        [height, 0.62, 0.64],
        [height + 0.62, 0.14, 0.85],
      ]) {
        slab(h === 0 ? plinth : chalk, 0, h, 0.075, width + depth * 0.42, t, depth)
      }
      if (i === 0 || i === 4) {
        const opening = 13
        for (const dir of [-1, 1]) {
          const x = (opening + width) * 0.25 * dir
          const ww = (width - opening) * 0.5
          for (let j = 0; j < 5; j++) {
            const u = x + (j - 2) * ww * 0.178
            panes(u, 2.25, 0.107, 0.81, 12.92, 1, 5)
            slab(chalk, u + 0.52, 2.18, 0.27, 0.17, 13.1, 0.48)
          }
          slab(chalk, dir * (opening / 2 + 0.46), 0.1, 0.45, 0.92, height + 0.53, 0.94)
        }
        panes(0, 5.35, 0.133, opening, 11.72, 8, 5, true)
        doors(0, 1.025, 0.15, 11.65)
        slab(pewter, 0, 4.31, 0.88, opening + 0.32, 1.21, 1.65)
        name('图书馆', -1.45, 4.37, 1.73, 4.22, 1.07, 0xfbc968)
        name('LIBRARY', 2.29, 4.46, 1.73, 2.85, 0.6, 0xffce74)
        for (let k = -3; k <= 3; k++) slab(chalk, k * 2.09, 0.12, 1.21, 0.231, 4.19, 0.29)
        if (i === 0) stair(0, 0, 21, 7, 0.34)
      } else if (corner) {
        for (let k = 0; k < 6; k++) panes(0, 3.21 + k * 2.28, 0.1, width - 3.96, 0.45, 5, 1)
        for (const dir of [-1, 1]) slab(chalk, dir * (width * 0.5 - 0.73), 0, 0.067, 0.62, height, 0.34)
      } else {
        panes(0, 1.53, 0.091, width - 2.49, 14.69, 9, 5, true)
        for (let j = -4; j <= 4; j++) slab(chalk, j * 1.72, 1.41, 0.27, 0.38, 14.91, 0.58)
      }
    }
    orient(b)
    const membrane = new T.ShapeGeometry(footprint)
    membrane.rotateX(-Math.PI / 2)
    add(membrane, plain, slate, 0, height + 0.049, 0, 1, 1, 1)
    const dome = new T.CylinderGeometry(1.42, 10.32, 4.37, 32)
    add(dome, metal, 0x7a99a5, 0, height + 2.25, 0, 1, 1, 1)
    for (let i = 0; i < 32; i++) {
      const a = (i * tau) / 32
      add(
        cube,
        plain,
        pewter,
        5.87 * Math.sin(a),
        height + 2.29,
        5.87 * Math.cos(a),
        0.119,
        0.124,
        9.95,
        a,
        0.456
      )
    }
    add(column, metal, slate, 0, height + 4.58, 0, 3.19, 0.31, 3.19)
    for (const dir of [-1, 1]) {
      slab(marble, dir * 16.06, height, 0, 3.82, 1.41, 11.87)
      top(slate, dir * 16.06, height + 1.41, 0, 3.95, 0.11, 12.04)
    }
  }

  function wing(b) {
    orient(b)
    const h = b.floors * 3.2
    slab(marble, 0, 0, 0, b.w, h, b.d)
    lintel(0, h, 0, b.w, b.d)
    equipment(b.w, b.d, h + 0.79)
    for (let i = 0; i < 4; i++) {
      const width = side(b, i)
      punched(0, 0.53, 0, width - 0.68, h - 0.96, Math.floor(width / 2.94), b.floors, true)
      top(plinth, 0, 0, 0.076, width, 0.58, 0.17)
      slab(marble, 0, 3.46, 0.19, width, 0.211, 0.44)
    }
  }

  function academic(b) {
    const { w, d, floors, kind } = b
    const dining = kind === 'dining',
      dorm = kind === 'dorm',
      lab = kind === 'lab'
    const level = dorm ? 2.98 : dining ? 4.16 : 3.66,
      h = floors * level
    const paint = dorm ? pick([buff, 0xe1d8cc, 0xe4d9c5]) : lab ? 0xe3e4e0 : marble
    orient(b)
    slab(paint, 0, 0, 0, w, h, d)
    slab(chalk, 0, h, 0, w + 0.49, 0.41, d + 0.49)
    top(slate, 0, h + 0.41, 0, w - 0.37, 0.056, d - 0.37)
    for (const dir of [-1, 1]) {
      top(chalk, 0, h + 0.45, dir * (d / 2 - 0.06), w, 0.346, 0.153)
      top(chalk, dir * (w / 2 - 0.06), h + 0.45, 0, 0.153, 0.346, d)
    }
    equipment(w, d, h + 0.435)
    const signText = dorm
      ? '学生公寓'
      : dining
        ? b.x < -70
          ? '学生活动中心'
          : '学生食堂'
        : lab
          ? '实验楼'
          : '品学楼'
    for (let i = 0; i < 4; i++) {
      const width = side(b, i)
      const isEnd = i % 2
      const front = i === 0
      top(plinth, 0, 0, 0.035, width, 0.45, 0.1)
      if (isEnd) {
        if (!dorm) {
          const u = (i === 1 ? -1 : 1) * width * 0.158
          panes(u, 0.67, 0.092, width * 0.43, h - 1.35, 4, floors * 2, true)
          for (const s of [-1, 1]) slab(chalk, u + s * width * 0.221, 0, 0.2, 0.47, h + 0.35, 0.49)
        } else {
          for (let y = 0.9; y < h; y += level) grille(0, y, 0.044, 2.1, 0.81, 5)
        }
        continue
      }
      const gap = dorm ? 5.84 : 8.36
      const span = (width - gap) / 2 - 0.58
      if (front) {
        const topHeight = dorm ? 3.46 : 4.26
        doors(0, 0.06, 0.094, gap - 0.8)
        top(slate, 0, topHeight - 0.3, 0.66, gap + 0.37, 0.35, 1.34)
        slab(chalk, 0, topHeight, 0.66, gap + 0.68, 0.21, 1.49)
        slab(lab ? 0x405a70 : buff, 0, topHeight - 0.94, 1.31, gap + 0.37, 0.91, 0.19)
        name(signText, 0, topHeight - 0.913, 1.423, signText.length * 0.982, 0.83, lab ? 0xffebbd : 0x842d2a)
        panes(0, topHeight + 0.28, 0.11, gap - 0.92, h - topHeight - 0.58, 5, floors * 2 - 2, true)
      } else {
        punched(0, 0.21, 0.02, gap, h - 0.52, 3, floors)
      }
      for (const s of [-1, 1]) {
        const center = s * (gap + span) * 0.5
        const bays = Math.max(3, Math.round(span / (dorm ? 3.47 : 3.23)))
        const pitch = span / bays
        slab(chalk, s * gap * 0.5, 0, 0.21, 0.51, h + 0.25, 0.61)
        slab(chalk, s * (width / 2 - 0.36), 0, 0.16, 0.61, h + 0.26, 0.47)
        if (dorm) {
          for (let j = 0; j < floors; j++) {
            const y = level * j
            for (let k = 0; k < bays; k++) {
              const u = center + (k - bays * 0.5 + 0.5) * pitch
              panel(rand() > 0.54 ? illuminated : glass, pick(glaze), u, y + 0.53, 0.091, pitch - 0.64, 1.95)
              if (j && k > 0) slab(marble, u - pitch / 2, y, 0.33, 0.178, level, 0.705)
            }
            if (!j) continue
            slab(paint, center, y, 0.32, span, 0.381, 0.893)
            top(slate, center, y + 0.38, 0.67, span, 0.49, 0.11)
            for (const dy of [0.57, 0.84, 0.97]) box(metal, pewter, center, y + dy, 0.739, span, 0.059, 0.075)
          }
        } else {
          const cols = lab ? bays * 2 : bays * 2 + 1
          for (let j = 0; j < floors; j++) {
            const y = j * level
            for (let k = 0; k < cols; k++) {
              const u = center + ((k - cols * 0.5 + 0.5) * span) / cols
              const lit = rand() > (lab ? 0.62 : 0.46)
              panel(
                lit ? illuminated : glass,
                pick(glaze),
                u,
                y + 0.68,
                0.072,
                span / cols - 0.034,
                level - 0.96
              )
            }
            slab(chalk, center, y + 0.44, 0.189, span, 0.235, 0.44)
            top(pewter, center, y + level - 0.34, 0.12, span, 0.14, 0.274)
          }
          for (let j = 0; j <= bays; j++) {
            const u = center + (j - bays / 2) * pitch
            slab(chalk, u, 0.09, 0.242, lab ? 0.235 : 0.39, h - 0.09, lab ? 0.54 : 0.83)
          }
          if (!lab && front) {
            for (let j = 0; j <= bays; j++)
              slab(chalk, center + (j - bays / 2) * pitch, h + 0.4, 0, 0.39, 1.91, 0.51)
            top(chalk, center, h + 2.3, -0.37, span + 0.69, 0.265, 1.54)
          }
        }
      }
    }
  }
  function pick(palette) {
    return palette[Math.floor(rand() * palette.length)]
  }

  function southGate(b) {
    orient(b)
    for (const s of [-1, 1]) {
      const x = s * 11.64
      slab(plinth, x, 0, 0, 5.11, 1.08, 4.29)
      top(steel, x, 1.08, 0, 4.95, 2.45, 4.19)
      slab(marble, x, 3.53, 0, 5.97, 0.74, 5.02)
      top(chalk, x, 4.27, 0, 6.32, 0.245, 5.37)
      top(slate, x, 4.515, 0, 6.17, 0.094, 5.22)
      for (const k of [-1, 1]) {
        slab(chalk, x + 2.31 * k, 0, 0, 0.43, 3.53, 4.58)
        slab(marble, s * (b.w / 2 - 0.32), 0.0, k * 1.18, 0.66, 3.86, 0.87)
      }
      slab(plinth, s * 21.57, 0, 0, 14.85, 0.37, 2.68)
      slab(buff, s * 21.57, 0.37, 0, 14.85, 2.57, 1.83)
      top(marble, s * 21.57, 2.94, 0, 14.91, 0.21, 2.05)
    }
    for (const i of [0, 2]) {
      side(b, i)
      for (const s of [-1, 1]) panes(s * 11.64, 1.12, -0.392, 4.12, 2.37, 3, 1, true)
      name('电子科技大学', -21.55, 0.93, -1.511, 12.17, 1.77, 0x98291c)
      name('求实求真 大气大为', 21.55, 1.18, -1.511, 13.03, 1.32, 0x6b4136)
    }
  }
  for (const b of buildings) {
    if (b.kind === 'main') mainHall(b)
    else if (b.kind === 'wing') wing(b)
    else if (b.kind === 'library') library(b)
    else if (b.kind === 'gate') southGate(b)
    else academic(b)
  }
  for (const { geo, mat, items } of batches.values()) {
    const mesh = new T.InstancedMesh(geo, mat, items.length)
    mesh.name = 'qingshuihe-facade'
    mesh.castShadow = geo !== plane
    mesh.receiveShadow = true
    items.forEach(([matrix, color], i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, color)
    })
    scene.add(mesh)
  }
  return (t, night, hour, depth = 0) => {
    focus.value = depth
    illuminated.emissiveIntensity = night * 1.76
    mirrored.emissiveIntensity = night * 0.62
    light.emissiveIntensity = night * 1.31
  }
}
