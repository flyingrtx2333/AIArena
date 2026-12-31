import * as T from '../../three.module.min.js'

// A hull is baked into one lit batch and one emissive batch. Instances of the
// same class share the geometry, including the light strips and engine bells.
const steel = 0x576576,
  plate = 0xa3afbd,
  carbon = 0x202938,
  brass = 0xd2995f
const blue = 0x91e3ff,
  ivory = 0xffdfa1,
  light = 0xedf7ff
const box = new T.BoxGeometry()
const tube = new T.CylinderGeometry(1, 1, 1, 12)
const rim = new T.CylinderGeometry(0.76, 1, 1, 12)
const tau = Math.PI * 2

// Project the plating in object space so seams and illuminated vents stay
// attached to the hull when the camera circles it. Fade detail below a pixel.
function armourShader(shader) {
  const varyings = 'varying vec3 hullPosition; varying vec3 hullNormal;\n'
  shader.vertexShader =
    varyings +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    hullPosition = position;
    hullNormal = normal;
  `,
    )
  shader.fragmentShader =
    varyings +
    shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
    #include <color_fragment>
    vec3 choosePlane=abs(hullNormal);
    vec2 xy=choosePlane.x > max(choosePlane.y,choosePlane.z) ? hullPosition.zy :
        choosePlane.y>choosePlane.z ? hullPosition.xz : hullPosition.xy;
    vec2 pitch=vec2(2.85,5.2);
    vec2 cell=xy*pitch;
    float footprint=length(fwidth(cell));
    cell.x+=floor(cell.y)*.41;
    vec2 local=fract(cell);
    vec2 edge=min(local,1.-local);
    float grain=fract(sin(dot(floor(xy*109.),vec2(11.943,13.643)))*18367.);
    grain=mix(grain,.5,smoothstep(.003,.011,length(fwidth(xy))));
    float panel=fract(sin(dot(floor(cell),vec2(17.789,56.341)))*36281.);
    float fade=1.-smoothstep(.064,.29,footprint);
    float fine=1.-smoothstep(.025,.13,footprint);
    float border=min(min(edge.x,edge.y),.71*(edge.x+edge.y-.088));
    float seam=smoothstep(-.35*footprint,.046+.36*footprint,border);
    float rivet=1.-smoothstep(.04,.09,length(edge-vec2(.11,.18)));
    float vent=step(.85,panel)*step(.21,local.y)*step(local.y,.76)*step(.18,edge.x)*step(.46,fract(local.x*7.));
    float brush=sin(xy.y*588.+grain*1.8)*(.5+.5*sin(xy.x*11.));
    brush*=1.-smoothstep(.001,.005,fwidth(xy.y));
    diffuseColor.rgb*=mix(.92,(.67+.36*panel+.12*grain+.08*brush)*(.49+.51*seam)*(1.-.78*vent*fine),fade);
    diffuseColor.rgb*=.54+.46*smoothstep(-.52,.14,hullPosition.y);
    diffuseColor.rgb+=fine*rivet*.11;
  `,
    ).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor+fade*(.25*(.5-panel)+.31*vent*fine-.08*(1.-seam)+.09*brush),.25,.86);
    `).replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      // Recess the panel gaps, then light their bevels in the same space as the hull.
      float relief=.0014*seam+fine*(.0009*rivet-.0012*vent+.00013*brush);
      vec3 px=dFdx(-vViewPosition), py=dFdy(-vViewPosition);
      vec3 tx=cross(py,normal), ty=cross(normal,px);
      float det=dot(px,tx);
      vec3 slope=tx*dFdx(relief)+ty*dFdy(relief);
      normal=normalize(normal-fade*sign(det)*slope/max(abs(det),1e-9));
    `).replace('#include <opaque_fragment>', `
      vec3 eye=normalize(vViewPosition);
      float edgeLight=pow(1.-clamp(dot(normal,eye),0.,1.),3.);
      vec3 reflected=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
      float horizon=exp(-abs(reflected.y+.12)*8.);
      outgoingLight+=edgeLight*vec3(.07,.16,.28);
      outgoingLight+=horizon*(1.-roughnessFactor)*vec3(.14,.2,.28);
      #include <opaque_fragment>
    `)
}

function forge() {
  const data = [[], []]
  const matrix = new T.Matrix4(),
    normal = new T.Matrix3()
  const v = new T.Vector3(),
    n = new T.Vector3(),
    c = new T.Color()
  function part(shape, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, lit = false) {
    matrix.makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ'))
    matrix.scale(v.set(w, h, d))
    matrix.setPosition(x, y, z)
    normal.getNormalMatrix(matrix)
    c.set(tint)
    const a = shape.attributes,
      index = shape.index
    const out = data[lit ? 1 : 0]
    for (let i = 0; i < (index?.count ?? a.position.count); i++) {
      const k = index ? index.getX(i) : i
      v.fromBufferAttribute(a.position, k).applyMatrix4(matrix)
      n.fromBufferAttribute(a.normal, k).applyNormalMatrix(normal)
      out.push(v.x, v.y, v.z, n.x, n.y, n.z, c.r, c.g, c.b)
    }
  }
  const block = (...args) => part(box, ...args)
  const lamp = (color, x, y, z, w, h, d, ry = 0) => part(box, color, x, y, z, w, h, d, 0, ry, 0, true)
  // Loft an eight-sided armoured cross-section along the keel (+X is forward).
  function shell(color, sections, y = 0, z = 0) {
    const contour = [
      [-0.62, 1],
      [0.62, 1],
      [1, 0.42],
      [1, -0.42],
      [0.62, -1],
      [-0.62, -1],
      [-1, -0.42],
      [-1, 0.42],
    ]
    const rings = sections.map(([x, h, w, dy = 0]) =>
      contour.map(([a, b]) => [x, y + b * h + dy, z + a * w]),
    )
    const points = []
    for (let i = 1; i < rings.length; i++) {
      const back = rings[i - 1],
        front = rings[i]
      for (let j = 0; j < 8; j++) {
        const next = (j + 1) % 8
        points.push(...back[j], ...back[next], ...front[j], ...front[j], ...back[next], ...front[next])
      }
    }
    for (let j = 1; j < 7; j++) {
      const back = rings[0],
        front = rings.at(-1)
      points.push(...back[0], ...back[j + 1], ...back[j], ...front[0], ...front[j], ...front[j + 1])
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
    g.computeVertexNormals()
    part(g, color, 0, 0, 0, 1, 1, 1)
    g.dispose()
  }
  function finish() {
    const result = new T.Group()
    data.forEach((array, i) => {
      if (!array.length) return
      const buffer = new T.InterleavedBuffer(new Float32Array(array), 9)
      const geo = new T.BufferGeometry()
      for (const [j, key] of ['position', 'normal', 'color'].entries())
        geo.setAttribute(key, new T.InterleavedBufferAttribute(buffer, 3, j * 3))
      const mat = i
        ? new T.MeshBasicMaterial({ vertexColors: true })
        : new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.36, roughness: 0.44 })
      if (!i) mat.onBeforeCompile = armourShader
      result.add(new T.Mesh(geo, mat))
    })
    return result
  }
  return { block, lamp, shell, part, finish }
}

// Four concentric ion streams share a draw call. Their local X axis follows
// the nozzles even while the craft rolls or turns into the camera.
function drives(width, color) {
  const xyz = [], uv = [], radial = [], indices = []
  for (const sign of [-1, 1]) for (const main of [false, true]) {
    const center = width * sign * (main ? 1 : .38)
    const radius = main ? .29 : .21
    for (const length of [1, 2.65]) {
      const start = xyz.length / 3
      for (let i = 0; i <= 12; i++) {
        const angle = Math.PI * i / 6
        for (const end of [0, 1]) {
          const r = radius * (end ? .055 : 1)
          xyz.push(-4.04 - length * end, r * Math.sin(angle), center + r * Math.cos(angle))
          uv.push(end, length)
          radial.push(Math.sin(angle), Math.cos(angle))
        }
        if (i) {
          const k = start + i * 2
          indices.push(k - 2, k, k + 1, k + 1, k - 1, k - 2)
        }
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('radial', new T.Float32BufferAttribute(radial, 2))
  geometry.setIndex(indices)
  return new T.Mesh(geometry, new T.ShaderMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    depthWrite: false,
    uniforms: { tint: { value: new T.Color(color).lerp(new T.Color(0x49caff), .65) } },
    vertexShader: `
      attribute vec2 radial;
      varying vec2 plume;
      varying float facing;
      void main(){
        plume=uv;
        vec3 v=normalize(-(modelViewMatrix*vec4(position,1.)).xyz);
        facing=dot(normalize(normalMatrix*vec3(0.,radial)),v);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 plume;
      uniform vec3 tint;
      varying float facing;
      void main(){
        float core=1.-step(1.1,plume.y);
        float axial=plume.x*plume.y;
        float cells=.5+.5*cos(15.*axial+1.4*abs(facing));
        float heat=exp(-axial*1.35)*(.68+.32*cells);
        float alpha=pow(max(0.,1.-plume.x),1.33)*(.29+core*.35);
        alpha*=smoothstep(0.,.88,abs(facing)+.06)*(.78+.42*cells);
        gl_FragColor=vec4(mix(tint,vec3(.79,.95,1.),min(1.,heat+core*.48)),alpha);
      }`,
  }))
}

export function warship(color, stats, detailed) {
  const { block, lamp, shell, part, finish } = forge()
  const [attack, armour, speed, reach, scan] = stats
  const width = 0.77 + armour * 0.047
  const team = new T.Color(color),
    enamel = team.clone().lerp(new T.Color(0xe6e8f6), 0.15)
  shell(carbon, [
    [-3.3, 0.46, 0.59],
    [-2.45, 0.68, 1.01],
    [0.18, 0.51, 0.82],
    [2.97, 0.34, 0.55],
    [3.96, 0.23, 0.33],
  ])
  shell(
    plate,
    [
      [-3.13, 0.26, 0.49],
      [-2.54, 0.38, 0.72],
      [-0.61, 0.31, 0.69],
      [0.28, 0.19, 0.48],
    ],
    0.36,
  )
  shell(
    steel,
    [
      [0.28, 0.29, 0.55],
      [2.69, 0.28, 0.48],
      [3.83, 0.18, 0.26],
    ],
    0.22,
  )
  shell(plate, [
    [2.28, 0.33, 0.6],
    [3.76, 0.25, 0.42],
    [4.39, 0.12, 0.26, 0.09],
  ])
  shell(
    carbon,
    [
      [-2.21, 0.26, 0.54],
      [-1.6, 0.41, 0.4],
      [-0.42, 0.2, 0.33],
    ],
    0.81,
  )
  block(steel, -1.52, 1.16, 0, 0.71, 0.27, 0.65)
  block(plate, -1.61, 1.34, 0, 0.65, 0.13, 1.06)
  lamp(blue, -1.54, 1.25, 0, 0.61, 0.065, 1.04)
  for (const side of [-1, 1]) {
    const z = side * width
    shell(
      steel,
      [
        [-3.66, 0.36, 0.37],
        [-2.51, 0.47, 0.48],
        [-1.16, 0.39, 0.38],
        [0.98, 0.16, 0.19, 0.08],
      ],
      0,
      z,
    )
    shell(
      enamel,
      [
        [-3.28, 0.13, 0.32],
        [-2.67, 0.18, 0.41],
        [-1.91, 0.14, 0.38],
        [-0.21, 0.059, 0.15],
      ],
      0.34,
      z,
    )
    shell(
      plate,
      [
        [-0.36, 0.28, 0.2],
        [1.61, 0.24, 0.18],
        [2.98, 0.13, 0.13],
      ],
      -0.02,
      0.62 * z,
    )
    block(carbon, -2.44, -0.06, 1.31 * z, 1.73, 0.23, 0.32)
    block(team, -2.14, 0.1, 1.4 * z, 1.1, 0.055, 0.12)
    block(carbon, 2.5, 0.02, 0.5 * side, 1.9, 0.1, 0.09)
    lamp(color, 2.53, 0.025, 0.56 * side, 1.4, 0.05, 0.037)
    for (const dz of [0, 0.62]) {
      const zz = z * (1 - dz)
      const r = dz ? 0.255 : 0.336
      for (let j = 0; j < 4; j++)
        part(
          tube,
          [steel, carbon, brass, steel][j],
          -3.53 - j * 0.13,
          0,
          zz,
          r * (1.18 - j * 0.08),
          0.16,
          r * (1.18 - j * 0.08),
          0,
          0,
          Math.PI / 2,
        )
      part(tube, blue, -4, 0, zz, r * 0.8, 0.06, r * 0.8, 0, 0, Math.PI / 2, true)
      part(tube, light, -4.036, 0, zz, r * 0.58, 0.04, r * 0.58, 0, 0, Math.PI / 2, true)
    }
    if (!detailed) continue
    // Recessed navigation lights and the paired livery bands on the foredeck.
    for (let k = 0; k < 3; k++) {
      const x = 3.47 + k * .127
      block(k === 2 ? brass : team, x, .268, .29 * side, .086, .053, .081, -.51 * side, 0, -.05)
    }
    block(team, .98, .268, .59 * side, 1.42, .071, .115, 0, .052 * side, -.034)
    lamp(side < 0 ? 0xff7963 : 0x64ffcb, 1.68, .282, .56 * side, .13, .057, .085)
    // Side hangars, armour ribs and cooling manifolds.
    const outrigger = 1.61 * side
    shell(
      steel,
      [
        [-3.26, 0.14, 0.17],
        [-2.86, 0.245, 0.26],
        [-1.55, 0.16, 0.21],
        [-0.81, 0.07, 0.13],
      ],
      -0.095,
      outrigger,
    )
    shell(
      carbon,
      [
        [-3.09, 0.13, 0.14],
        [-2.94, 0.16, 0.23],
        [-2.02, 0.07, 0.21],
      ],
      0.059,
      outrigger,
    )
    block(team, -2.62, 0.225, outrigger, 0.83, 0.039, 0.26, 0, 0, -0.07)
    block(steel, -2.51, -0.17, 1.31 * side, 1.53, 0.21, 0.71)
    for (let j = 0; j < 7; j++) {
      const x = -2.95 + j * 0.2
      block(j % 2 ? steel : plate, x, -0.11, 1.816 * side, 0.17, 0.26, 0.072, 0, 0.04 * side)
      lamp(j % 3 ? blue : ivory, x, 0.065, 1.836 * side, 0.113, 0.037, 0.039)
    }
    part(tube, brass, -3.22, -0.1, outrigger, 0.16, 0.31, 0.16, 0, 0, Math.PI / 2)
    part(tube, blue, -3.39, -0.1, outrigger, 0.135, 0.023, 0.135, 0, 0, Math.PI / 2, true)
    for (let j = 0; j < 5; j++) {
      const x = -2.87 + j * 0.47
      block(carbon, x, 0.34, 1.17 * z, 0.41, 0.115, 0.25, 0, 0, 0.14)
      block(j === 2 ? brass : steel, x, 0.42, 1.17 * z, 0.37, 0.073, 0.24, 0, 0, 0.14)
      lamp(j === 2 ? ivory : blue, x, 0.365, 1.305 * z, 0.23, 0.025, 0.04)
      block(steel, x, 0.73, 0.43 * side, 0.38, 0.09, 0.21, 0, 0, 0.05)
      block(carbon, x, 0.783, 0.43 * side, 0.27, 0.02, 0.103)
      for (let k = 0; k < 3; k++) lamp(ivory, x - 0.1 + k * 0.087, 0.81, 0.44 * side, 0.051, 0.019, 0.03)
    }
    block(carbon, -1.49, 1.432, 0.33 * side, 0.39, 0.12, 0.23)
    block(steel, -1.51, 1.522, 0.33 * side, 0.22, 0.064, 0.18)
    lamp(blue, -1.49, 1.45, 0.47 * side, 0.32, 0.035, 0.02)
    for (let j = 0; j < 18; j++) {
      const x = -3 + j * 0.137
      block(j % 3 ? steel : plate, x, -0.014, 1.44 * z, 0.076, 0.31, 0.088, 0, 0, 0.27)
      lamp(j % 5 ? ivory : blue, x, 0.23, 1.356 * z, 0.065, 0.04, 0.051)
      if (j < 14)
        lamp(j % 4 ? ivory : blue, 0.21 + 0.19 * j, -0.1, side * (0.861 - j * 0.014), 0.099, 0.038, 0.038)
    }
    for (let j = 0; j < 10; j++) {
      block(j % 2 ? steel : plate, 0.33 + j * 0.21, 0.525, 0.27 * side, 0.177, 0.05, 0.21, 0, 0.05 * side)
      block(j % 3 ? carbon : brass, -2.86 + j * 0.127, 0.515, z, 0.089, 0.06, 0.38)
    }
    block(steel, -3.04, 0.59, z, 0.23, 0.91, 0.092, 0, 0, 0.36)
    lamp(color, -3.21, 1.05, z, 0.09, 0.068, 0.075)
    for (let j = 0; j < 6; j++) {
      block(j % 3 ? plate : enamel, 0.15 + 0.38 * j, 0.17, 0.76 * z, 0.32, 0.19, 0.16)
      block(j % 3 ? steel : brass, -2.85 + j * 0.33, -0.34, 1.27 * z, 0.21, 0.12, 0.12)
    }
    for (const x of [-0.29, 0.76, 1.73, 2.94]) {
      const y = x < 0 ? 0.68 : x > 2 ? 0.37 : 0.58
      part(rim, carbon, x, y, 0.29 * side, 0.18, 0.15, 0.18)
      block(steel, x, y + 0.1, 0.29 * side, 0.3, 0.135, 0.225)
      for (const gun of [-1, 1])
        part(
          tube,
          plate,
          x + 0.29,
          y + 0.115,
          0.29 * side + gun * 0.065,
          0.036,
          0.48 + 0.05 * reach,
          0.036,
          0,
          0,
          Math.PI / 2,
        )
    }
  }
  if (detailed) {
    for (let i = 0; i < 3; i++) {
      const x = -1.9 + i * 0.26,
        h = 0.33 + scan * 0.1 + 0.4 * (i === 1)
      block(steel, x, 1.35 + h / 2, 0, 0.052, h, 0.056)
      lamp(i === 1 ? 0xff6241 : ivory, x, 1.35 + h, 0, 0.048, 0.058, 0.052)
      block(plate, x, 1.31 + h * 0.64, 0, 0.035, 0.03, 0.48)
    }
    block(brass, -0.02, 0.57, 0, 1.22, 0.057, 0.16)
    for (let i = 0; i < 4; i++) block(steel, 3.61 + i * 0.18, 0.285, 0, 0.128, 0.083, 0.35)
    for (const y of [-0.12, 0.12])
      part(tube, steel, 4.19, y, 0, 0.083, 0.71 + 0.105 * attack, 0.083, 0, 0, Math.PI / 2)
  }
  const hull = finish()
  if (detailed) hull.add(drives(width, color))
  hull.scale.x = 0.88 + 0.04 * speed
  if (!detailed) hull.scale.multiply(new T.Vector3(1.03, 0.8, 0.76))
  return hull
}

export function shipyard(color) {
  const { block, lamp, part, finish } = forge()
  part(tube, carbon, 0, 0, 0, 0.56, 4.3, 0.56)
  for (let i = 0; i < 15; i++) {
    const y = -1.9 + i * 0.27,
      r = 0.71 + 0.16 * Math.sin(2 * i)
    part(rim, i % 3 ? plate : steel, 0, y, 0, r, 0.18, r)
    part(tube, i % 2 ? blue : ivory, 0, y - 0.12, 0, 0.65, 0.035, 0.65, 0, 0, 0, true)
  }
  for (let i = 0; i < 64; i++) {
    const a = (tau * i) / 64,
      x = Math.sin(a),
      z = Math.cos(a)
    for (const y of [0, 0.52]) {
      block(i % 8 === 0 ? brass : steel, x * 3.2, y, z * 3.2, 0.327, 0.2, 0.32, 0, a)
      block(i % 4 === 0 ? color : plate, x * 3.19, y + 0.13, z * 3.19, 0.294, 0.084, 0.38, 0, a)
      lamp(i % 4 ? blue : ivory, x * 3.38, y, z * 3.38, 0.246, 0.053, 0.038, a)
    }
    if (i % 4 === 0) {
      block(carbon, x * 3.2, 0.21, z * 3.2, 0.24, 0.73, 0.39, 0, a)
      block(plate, x * 3.48, 0.17, z * 3.48, 0.36, 0.52, 0.19, 0, a)
    }
    if (i % 8 === 0) {
      block(steel, x * 1.92, 0.08, z * 1.92, 0.22, 0.17, 2.42, 0, a)
      block(plate, x * 1.92, 0.47, z * 1.92, 0.115, 0.075, 2.42, 0, a)
      block(carbon, x * 3.28, -0.61, z * 3.28, 0.14, 1.03, 0.14, 0, a)
      lamp(ivory, x * 3.28, -1.11, z * 3.28, 0.17, 0.064, 0.17)
      block(steel, x * 4.02, 0.1, z * 4.02, 0.24, 0.31, 1.63, 0, a)
      block(plate, x * 4.63, 0.1, z * 4.63, 0.54, 0.42, 0.59, 0, a)
      for (const sign of [-1, 1]) {
        const dx = sign * 0.24 * z,
          dz = -sign * 0.24 * x
        block(carbon, x * 4.65 + dx, 0.12, z * 4.65 + dz, 0.14, 0.51, 0.83, 0, a)
        block(steel, x * 4.68 + dx, 0.39, z * 4.68 + dz, 0.13, 0.062, 0.64, 0, a)
        lamp(ivory, x * 5.07 + dx, 0.13, z * 5.07 + dz, 0.088, 0.074, 0.03, a)
      }
      lamp(blue, x * 4.94, 0.05, z * 4.94, 0.37, 0.087, 0.053, a)
    }
  }
  block(steel, 0, 2.51, 0, 0.12, 0.99, 0.12)
  lamp(0xff673f, 0, 3, 0, 0.11, 0.11, 0.11)
  return finish()
}
