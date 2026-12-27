import * as T from '/three.module.min.js'
import { Model, group, random, TAU } from './sculpt.js'
import { atlas } from './surface.js'
// The palette, silhouette and ornaments follow the eighteen existing portraits.
// Hair, robe, stone, silhouette and fringe highlight. Head faces +Z,
// pivot at the neck, boots on Y=0. All costumes share the action rig.
const designs = {
  deepseek: [0x293978, 0x223675, 0x63defb, 'fin', 0x5185dc],
  claude: [0xe87929, 0xb44418, 0xffac30, 'sun', 0xffba62],
  openai: [0xd9cff6, 0x9174cb, 0x94dafa, 'dragon', 0xfff9ff],
  gemini: [0x8265d2, 0x563080, 0x56e5cf, 'cat', 0xde98fd],
  hunyuan: [0x282535, 0x227458, 0x75eba8, 'bun', 0x57464b],
  zhipu: [0x80adf1, 0x34589a, 0x4bdaed, 'glasses', 0xb6e8ff],
  qwen: [0x8462e5, 0x543da7, 0xd9aeff, 'flower', 0xc398ff],
  grok: [0xeaa85a, 0x322640, 0xff4044, 'twin', 0xffe49a],
  doubao: [0x473328, 0xa12018, 0x722727, 'bob', 0x784637],
  kimi: [0x232846, 0x243471, 0xa18efa, 'moon', 0x4d5685],
  minimax: [0xdf407f, 0xb71d50, 0xfe68ba, 'pony', 0xff9fc2],
  nvidia: [0x202431, 0x49811c, 0xa7f924, 'pony', 0x9cd943],
  mistral: [0xa74926, 0x964026, 0xffad28, 'braid', 0xf48128],
  meta: [0xeddcc1, 0x4068be, 0x89cbff, 'cat', 0xfff2da],
  baichuan: [0x146273, 0x578cad, 0x84efef, 'flower', 0x39abc1],
  cohere: [0x33242c, 0x368275, 0xffac7b, 'curl', 0x835547],
  yi: [0xb45336, 0x352c44, 0xffae66, 'bob', 0xe38954],
  stepfun: [0xa38dc0, 0x563b99, 0xaa70fe, 'moon', 0xe2b9ff],
}

const gold = 0xe0af5b,
  ivory = 0xffebcc
const { sin, cos, PI } = Math
const faceMap = new T.TextureLoader().load('/games/tiandao/face.webp', () =>
  window.dispatchEvent(new Event('valley-loaded')),
)
faceMap.colorSpace = T.SRGBColorSpace
const silk = new T.MeshPhongMaterial({ side: T.DoubleSide, vertexColors: true, specular: 0x66533a, shininess: 26 })
const thread = new T.MeshPhongMaterial({
  side: T.DoubleSide,
  map: atlas,
  vertexColors: true,
  specular: 0xd6ac73,
  shininess: 42,
})
// Tint woven cloth independently of the metallic embroidery.
thread.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <map_fragment>',
    `
    vec3 weave=texture2D(map,vMapUv).rgb;
    float filigree=smoothstep(.06,.34,weave.r);
    diffuseColor.rgb=vec3(.26+1.35*weave.b);
    diffuseColor.rgb=mix(diffuseColor.rgb,weave*1.32/max(vColor.rgb,vec3(.04)),filigree);
  `,
  )
}
const porcelain = new T.MeshLambertMaterial({ side: T.DoubleSide, map: faceMap, vertexColors: true })
const strands = new T.MeshPhongMaterial({
  side: T.DoubleSide,
  vertexColors: true,
  specular: 0x18131b,
  shininess: 13,
})
strands.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'varying vec3 lock;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n lock=position;')
  shader.fragmentShader =
    'varying vec3 lock;\n' +
    shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
  #include <color_fragment>
  float u=lock.x*1024.+24.*sin(lock.y*4.+lock.z*7.);
  diffuseColor.rgb*=.72+.14*sin(u)+.08*cos(u*2.7)+.22*smoothstep(-1.45,-1.,lock.y);
  `,
    )
}

// The face is built from horizontal cranial sections with separate relief
// at the nose, eye sockets and lips. The rear of the skull is covered by hair.
function headMesh(parent, id, skin) {
  const data = new Model(),
    uv = []
  const rows = [
    [0.026, 0.064, 0.056],
    [0.061, 0.102, 0.032],
    [0.09, 0.091, 0.036],
    [0.111, 0.112, 0.012],
    [0.122, 0.128, 0.005],
    [0.126, 0.131, 0],
    [0.124, 0.136, 0],
    [0.126, 0.135, 0],
    [0.124, 0.126, 0],
    [0.114, 0.113, 0],
    [0.093, 0.094, 0],
  ]
  const n = 36
  for (let j = 0; j <= 30; j++) {
    const v = j / 30,
      k = Math.min(9, Math.floor(j / 3)),
      q = j / 3 - k
    const [w, d, offset] = rows[k].map((a, i) => a + (rows[k + 1][i] - a) * q)
    for (let i = 0; i <= n; i++) {
      const a = (i / n - 0.5) * PI * 1.17
      const x = w * sin(a)
      const gauss = (u, b, r, h) => Math.exp(-(((x - u) / r) ** 2 + ((v - b) / h) ** 2))
      const nose = 0.024 * gauss(0, 0.38, 0.023, 0.069) + 0.012 * gauss(0, 0.5, 0.018, 0.18)
      const lips = 0.009 * gauss(0, 0.21, 0.044, 0.044)
      const eye = 0.005 * gauss(Math.sign(x) * 0.052, 0.58, 0.037, 0.061)
      const width = id === 'claude' ? 1.035 : id === 'openai' ? 0.951 : 1
      const b = data.vertex(
        x * width,
        v * 0.304,
        offset + d * cos(a) + nose + lips - eye,
        id === 'cohere' ? 0xb58f82 : 0xfff7f2,
      )
      uv.push(0.5 + x * 3.43, 0.022 + 0.963 * v)
      if (i && j) data.indices.push(b - n - 2, b - n - 1, b, b - n - 2, b, b - 1)
    }
  }
  const mesh = data.mesh(parent, porcelain)
  mesh.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const neck = new Model()
  neck.loft(
    skin,
    [
      [0, -0.122, 0, 0.088, 0.083],
      [0, 0.015, 0.008, 0.059, 0.074],
      [0, 0.047, 0.012, 0.074, 0.084],
      [0, 0.103, -0.009, 0.095, 0.083],
    ],
    18,
  )
  neck.sphere(skin, 0, 0.057, 0.046, 0.076, 0.056, 0.069)
  for (const s of [-1, 1]) neck.sphere(skin, s * 0.124, 0.144, 0.004, 0.019, 0.048, 0.024, null, 7)
  neck.mesh(parent, silk)
}

// Each silk panel has a closed radial profile, lengthwise pleats and woven edges.
function gown(parent, rows, color, panels = 5, n = 56) {
  const m = new Model(),
    uv = []
  const tone = new T.Color(color)
  for (const [j, [y, w, d, z, fold]] of rows.entries()) {
    for (let i = 0; i <= n; i++) {
      const a = (TAU * i) / n,
        t = (i * panels) / n
      const trim = t % 1 < 0.15 || j < 2 || j === rows.length - 1
      const wave = 1 + fold * (0.67 * cos(a * 12) + 0.33 * cos(a * 8 + 0.9))
      const c = trim ? new T.Color(0xfde6bc) : tone
      const p = m.vertex(sin(a) * w * wave, y, z + cos(a) * d * wave, c)
      const u = 1 - Math.abs(1 - (t % 2))
      uv.push(0.506 + 0.486 * u, 0.006 + (0.484 * j) / (rows.length - 1))
      if (i && j) m.indices.push(p - n - 2, p - n - 1, p, p - n - 2, p, p - 1)
    }
  }
  const mesh = m.mesh(parent, thread)
  mesh.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  return mesh
}

function hairstyle(face, id, rng) {
  const [h, , gem, type, highlight] = designs[id]
  const hair = new T.Color(h).multiplyScalar(id === 'openai' ? 0.78 : 0.32)
  const sheen = new T.Color(highlight).multiplyScalar(0.52)
  const cap = new Model(),
    locks = new Model(),
    rear = group(face, 0, 0.244, -0.117)
  cap.sphere(hair, 0, 0.22, -0.037, 0.154, 0.169, 0.165, null, 22)
  cap.sphere(hair, 0, 0.144, -0.083, 0.133, 0.131, 0.112, null, 18)
  const high = type === 'pony' || type === 'dragon' || type === 'fin'
  const short = type === 'bob' || type === 'moon'
  if (high) {
    cap.sphere(hair, 0, 0.357, -0.089, 0.101, 0.103, 0.128)
    cap.ring(gold, 0, 0.36, -0.092, 0.111, 0.009)
    cap.bar(gold, [-0.237, 0.323, -0.089], [0.242, 0.418, -0.089], 0.007, 0.004)
  }
  // The reverse angle exposes the gathered hair and the clasp at the nape.
  for (let i = 0; i < 73; i++) {
    const a = (2 * PI * i) / 73
    cap.loft(
      i % 9 ? hair : sheen,
      Array.from({ length: 14 }, (_, j) => {
        const u = j / 13,
          r = 0.006 + 0.004 * sin(PI * u)
        const arc = 1.32 * u,
          b = a + 0.28 * sin(PI * u)
        return [
          0.152 * cos(b) * cos(arc),
          0.191 + 0.183 * sin(b) * cos(arc) + 0.078 * u,
          -0.063 - 0.164 * sin(arc),
          r,
          r,
        ]
      }),
      5,
    )
  }
  if (!short)
    for (let j = 0; j < 23; j++) {
      const x = 0.127 * cos(j * 2.4),
        d = 0.055 + 0.098 * (0.5 + 0.5 * sin(j * 1.71))
      cap.loft(
        j % 8 ? hair : sheen,
        Array.from({ length: 14 }, (_, k) => {
          const u = k / 13,
            r = (0.018 + 0.012 * sin(PI * u)) * (1 - u * u * u)
          return [
            x * (1 + u * 1.78) + u * u * 0.07,
            -0.49 * u + 0.234,
            -0.19 - d * u - 0.27 * u * u + 0.048 * sin(j + 0.33 * k),
            r + 0.001,
            r + 0.001,
          ]
        }),
        6,
      )
    }
  if (type === 'sun') {
    for (let i = 0; i < 12; i++) {
      const a = (i * PI) / 6
      cap.sphere(
        i % 2 ? 0xf56419 : 0xfca249,
        -0.093 + 0.06 * cos(a),
        0.292 + 0.06 * sin(a),
        -0.174,
        0.058,
        0.027,
        0.039,
        [0, 0.41, a],
      )
    }
    cap.sphere(gold, -0.093, 0.292, -0.216, 0.039, 0.039, 0.028)
    cap.bar(gold, [-0.192, 0.36, -0.218], [0.179, 0.233, -0.146], 0.008, 0.004)
  }
  for (let j = 0; j < 51; j++) {
    const a = j * 2.4,
      x = 0.122 * cos(a),
      w = 0.009 + 0.016 * rng(),
      l = (short ? 0.448 : 1.47) * (0.67 + 0.36 * rng())
    const base = type === 'twin' ? Math.sign(x) * 0.14 : 0
    const rows = []
    for (let k = 0; k <= 11; k++) {
      const t = k / 11,
        r = w * (1 - t ** 3)
      const f = type === 'curl' || type === 'sun' ? 0.031 : 0.016
      rows.push([
        x * (1 + t * 0.75) + base + 0.149 * t * t + f * sin(t * 13 + a),
        -l * t,
        -0.042 - 0.21 * t + 0.04 * sin(a) + 0.045 * cos(t * 5 + a),
        r + 0.001,
        r + 0.001,
        j % 7 ? hair : sheen,
      ])
    }
    locks.loft(hair, rows, 6)
  }
  for (const s of [-1, 1]) {
    for (let j = 0; j < 9; j++) {
      const x = s * (0.112 + 0.024 * rng())
      const l = 0.13 + 0.19 * rng()
      cap.loft(
        j % 7 ? hair : sheen,
        [
          [s * 0.05, 0.362, 0.018, 0.022, 0.027],
          [s * 0.085, 0.327, 0.093, 0.042, 0.033],
          [x, 0.251, 0.084, 0.032, 0.023],
          [x * 1.1, 0.17, 0.064, 0.022, 0.017],
          [x * 1.09, 0.067, 0.082, 0.012, 0.012],
          [x * 1.22, 0.04 - l, 0.117, 0.001, 0.001],
        ],
        7,
      )
    }
    if (type === 'fin') {
      for (let j = 0; j < 4; j++) {
        cap.loft(
          j % 2 ? sheen : hair,
          [
            [s * 0.119, 0.207, -0.016, 0.053, 0.071],
            [s * 0.218, 0.184 + j * 0.023, -0.079, 0.047, 0.074],
            [s * (0.29 + j * 0.022), 0.142 + j * 0.039, -0.118, 0.003, 0.011],
          ],
          8,
        )
        cap.bar(
          gold,
          [s * 0.161, 0.218, -0.009],
          [s * (0.29 + j * 0.022), 0.142 + j * 0.039, -0.119],
          0.005,
          0.001,
        )
      }
    } else if (type === 'dragon') {
      cap.loft(
        ivory,
        [
          [s * 0.101, 0.301, 0.03, 0.037, 0.04],
          [s * 0.172, 0.376, 0.032, 0.027, 0.026],
          [s * 0.191, 0.456, -0.039, 0.016, 0.017],
          [s * 0.163, 0.527, -0.099, 0.002, 0.001],
        ],
        10,
      )
    } else if (type === 'cat') {
      cap.loft(
        hair,
        [
          [s * 0.081, 0.293, 0, 0.083, 0.054],
          [s * 0.139, 0.38, 0, 0.047, 0.035],
          [s * 0.182, 0.458, -0.025, 0.002, 0.004],
        ],
        10,
      )
    } else if (['bun', 'twin', 'llama'].includes(type)) {
      cap.sphere(hair, s * 0.128, 0.307, -0.06, 0.09, 0.104, 0.104)
    } else if (type === 'glasses') cap.ring(gold, s * 0.052, 0.181, 0.132, 0.046, 0.0028, [0, 0, 0], 24)
    const flower = type === 'sun' || type === 'flower'
    for (let j = 0; j < 10; j++) {
      const a = (TAU * j) / 10
      cap.sphere(
        flower ? (j % 2 ? gold : 0xfb6625) : gold,
        s * (0.13 + 0.047 * cos(a)),
        0.267 + 0.038 * sin(a),
        0.067,
        0.013,
        flower ? 0.038 : 0.019,
        0.013,
        [0, 0, a],
        6,
      )
    }
    cap.sphere(gem, s * 0.131, 0.261, 0.082, 0.017)
    cap.bar(gold, [s * 0.141, 0.136, 0.027], [s * 0.166, -0.058, 0.04], 0.003)
    cap.rock(gem, s * 0.166, -0.062, 0.04, 0.014, 0.042, 0.014)
  }
  for (let j = 0; j < 33; j++) {
    const a = (j / 32 - 0.5) * 2.25
    cap.sphere(
      j % 4 ? gold : gem,
      0.152 * sin(a),
      0.288 + 0.082 * cos(a * 2),
      -0.156 * cos(a) - 0.049,
      j % 4 ? 0.007 : 0.017,
      0.014,
      0.011,
      null,
      6,
    )
    if (j % 8 === 0)
      cap.bar(
        gold,
        [0.152 * sin(a), 0.288 + 0.082 * cos(a * 2), -0.156 * cos(a) - 0.049],
        [0.19 * sin(a), 0.434, -0.237],
        0.008,
        0.002,
      )
  }
  cap.mesh(face, strands)
  locks.mesh(rear, strands)
  return rear
}

function sash(parent, s, tone) {
  const m = new Model(),
    uv = []
  for (let i = 0; i <= 23; i++) {
    const t = i / 23
    for (const j of [-1, 1]) {
      const v = m.vertex(
        s * (0.12 + 0.54 * t + 0.091 * sin(7 * t)) + 0.052 * j,
        -1.16 * t + 0.13 * sin(t * 6),
        -0.12 - 0.47 * t + 0.19 * t * cos(t * 8 + s),
        tone,
      )
      uv.push(j < 0 ? 0.505 : 0.583, 0.005 + 0.487 * t)
      if (j > 0 && i) m.indices.push(v - 3, v - 2, v, v - 3, v, v - 1)
    }
  }
  const mesh = m.mesh(parent, thread)
  mesh.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  return mesh
}
function sword(parent, gem) {
  const m = new Model()
  m.loft(
    0xc6dceb,
    [
      [0, -1.33, 0, 0.001, 0.001],
      [0, -1.094, 0, 0.041, 0.012],
      [0, 0.081, 0, 0.05, 0.018],
    ],
    4,
  )
  m.box(gold, 0, 0.105, 0, 0.29, 0.029, 0.044)
  m.cone(0x241915, 0, 0.29, 0, 0.024, 0.024, 0.369, 8)
  m.bar(gem, [0, -1.18, 0.012], [0, 0.117, 0.02], 0.006, 0.009)
  for (const s of [-1, 1]) m.bar(gold, [s * 0.064, 0.111, 0], [s * 0.184, 0.077, 0], 0.023, 0.006)
  m.rock(gem, 0, 0.492, 0, 0.044, 0.071, 0.044)
  return m.mesh(parent, silk)
}
export function immortal(scene, id) {
  const [, tone, gem] = designs[id]
  const cloth = { openai: 0xf0edff, claude: 0xf46c30, gemini: 0x9362ed, deepseek: 0x2772be }[id] || tone
  const rng = random(id.length * 923)
  const skin = id === 'cohere' ? 0x946048 : 0xe9b9a0
  const root = group(scene),
    body = group(root, 0, 1.41),
    neck = group(body, 0, 0.796)
  headMesh(neck, id, skin)
  const hair = hairstyle(neck, id, rng)
  const locks = hair.children[0].geometry.attributes.position,
    rest = locks.array.slice()
  const skirt = gown(
    root,
    [
      [0.052, 0.48, 0.431, -0.11, 0.124],
      [0.083, 0.48, 0.43, -0.11, 0.124],
      [0.166, 0.461, 0.423, -0.098, 0.12],
      [0.45, 0.369, 0.339, -0.06, 0.133],
      [0.951, 0.261, 0.24, -0.025, 0.104],
      [1.25, 0.239, 0.189, 0, 0.079],
      [1.49, 0.178, 0.138, 0, 0.063],
    ],
    cloth,
  )
  const coat = new Model(),
    arms = [],
    ribbons = []
  gown(
    body,
    [
      [-0.21, 0.27, 0.209, 0, 0.098],
      [-0.19, 0.265, 0.206, 0, 0.112],
      [-0.14, 0.249, 0.195, 0, 0.079],
      [0.064, 0.177, 0.145, 0, 0.05],
      [0.24, 0.191, 0.163, 0.013, 0.052],
      [0.39, 0.224, 0.186, 0.044, 0.042],
      [0.505, 0.226, 0.194, 0.036, 0.033],
      [0.583, 0.253, 0.161, 0.024, 0.048],
      [0.65, 0.285, 0.137, 0, 0.047],
      [0.698, 0.161, 0.115, 0, 0.036],
      [0.73, 0.081, 0.086, 0, 0],
    ],
    cloth,
    3,
    40,
  )
  coat.loft(
    0x513528,
    [
      [0, -0.027, 0, 0.216, 0.17],
      [0, 0.123, 0, 0.189, 0.151],
    ],
    32,
  )
  for (let i = 0; i < 3; i++)
    coat.sphere(i === 1 ? gem : gold, 0, 0.052, 0.177, 0.086 - i * 0.024, 0.068 - i * 0.019, 0.019 + i * 0.007)
  for (const s of [-1, 1]) {
    ribbons.push(sash(body, s, ivory))
    const lapel = [
      [s * 0.088, 0.734, 0.054],
      [s * 0.119, 0.627, 0.154],
      [s * 0.074, 0.512, 0.237],
      [-s * 0.057, 0.354, 0.245],
      [-s * 0.103, 0.243, 0.171],
      [-s * 0.108, 0.126, 0.143],
    ]
    for (let k = 1; k < lapel.length; k++) {
      const a = lapel[k - 1],
        b = lapel[k]
      const color = s < 0 ? ivory : gold
      coat.bar(color, a, b, 0.025, 0.025, 9)
      coat.sphere(color, ...b, 0.025, 0.025, 0.025, null, 6)
      coat.bar(gold, [a[0] + s * 0.039, a[1], a[2]], [b[0] + s * 0.039, b[1], b[2]], 0.006)
    }
    for (let j = 0; j < 13; j++) {
      const u = j / 12
      coat.sphere(
        j % 3 === 0 ? gem : gold,
        s * (0.09 + 0.119 * u),
        0.127 - 0.382 * u + 0.11 * u * u,
        0.147 + 0.067 * sin(u * 3),
        0.013,
        0.018,
        0.013,
        null,
        6,
      )
    }
    coat.sphere(gold, s * 0.236, 0.634, 0, 0.137, 0.044, 0.139, [0, 0, s * 0.092])
    coat.sphere(cloth, s * 0.237, 0.619, 0, 0.136, 0.053, 0.141)
    coat.sphere(gem, s * 0.255, 0.613, 0.141, 0.034, 0.034, 0.02)
    const arm = group(body, s * 0.251, 0.589)
    gown(
      arm,
      [
        [-0.797, 0.153, 0.261, -0.144, 0.117],
        [-0.755, 0.153, 0.257, -0.141, 0.126],
        [-0.636, 0.167, 0.255, -0.113, 0.11],
        [-0.39, 0.116, 0.146, -0.041, 0.09],
        [-0.03, 0.113, 0.114, 0, 0.044],
        [0.021, 0.095, 0.096, 0, 0.028],
      ],
      cloth,
      3,
      30,
    )
    const hand = new Model()
    hand.sphere(skin, 0, -0.799, 0.071, 0.042, 0.081, 0.061)
    hand.sphere(skin, -s * 0.029, -0.805, 0.114, 0.019, 0.058, 0.027, [0, 0, -s * 0.24])
    for (let i = 0; i < 4; i++) {
      const z = 0.028 + 0.028 * i
      const tip = i === 3 ? 0.914 : 0.931
      hand.bar(skin, [0, -0.842, z], [s > 0 ? 0.035 : 0.003, -0.882, z], 0.015, 0.013)
      hand.bar(
        skin,
        [s > 0 ? 0.035 : 0.003, -0.882, z],
        [s > 0 ? 0.014 : -0.008, s > 0 ? -0.897 : -tip, z],
        0.013,
        0.01,
      )
    }
    hand.mesh(arm, silk)
    arms.push(arm)
  }
  coat.mesh(body, silk)
  const blade = sword(arms[1], gem)
  blade.position.set(0.029, -0.927, -0.022)
  blade.rotation.set(1.38, 0.6, 0.14)
  const mount = sword(root, gem)
  mount.rotation.x = -PI / 2
  mount.position.set(0, -0.06, -0.44)
  mount.scale.set(2.24, 1.47, 1.95)
  return {
    root,
    mount,
    tip: () => blade.localToWorld(new T.Vector3(0, -1.26, 0)),
    hand: () => arms[1].localToWorld(new T.Vector3(0, -0.857, 0.083)),
    action(t, role, force, drop, rise, target) {
      const guard = role === 'ward'
      const fly = role === 'flight' || role === 'flank'
      this.pose(t, fly ? 0.92 : 0.24, 0, 0)
      mount.visible = role === 'flight'
      blade.visible = !guard
      const lead = role === 'sword'
      const arm = lead ? 0 : 1
      if (!guard) {
        arms[arm].add(blade)
        arms[arm].rotation.set(-0.83 - force * 0.79, lead ? 0.19 : 0, lead ? -0.14 : 0.04, 'YXZ')
        arms[1 - arm].rotation.set(0.35 + force * 0.38, 0, (lead ? 1 : -1) * (0.42 + 0.36 * force))
        blade.rotation.set(0.31, 0, 0)
        blade.position.set(0, -0.86, 0.068)
        body.rotation.y = (1 - force) * 0.46
        body.rotation.x = 0.076 + force * 0.19 + (fly ? 0.18 : 0)
        neck.rotation.x = -body.rotation.x - 0.07
        neck.rotation.y = -0.27 * (1 - force)
        hair.rotation.x = 0.69 + force * 0.38 + 0.13 * sin(t * 5)
        hair.rotation.z = -0.23 + 0.18 * sin(t * 3)
        for (const sash of ribbons) sash.rotation.x += 0.64
        // Aim in shoulder space, then align the blade from the grip. Target
        // positions change as the defender rises or falls during the shot.
        const down = new T.Vector3(0, -1, 0)
        const joint = arms[arm]
        const toward = body.worldToLocal(target.clone()).sub(joint.position).normalize()
        joint.quaternion.slerp(new T.Quaternion().setFromUnitVectors(down, toward), force)
        const thrust = joint.worldToLocal(target.clone()).sub(blade.position).normalize()
        blade.quaternion.slerp(new T.Quaternion().setFromUnitVectors(down, thrust), 0.45 + force * 0.55)
      } else {
        const spread = Math.max(drop, rise)
        body.rotation.y = 0.05 * sin(t)
        body.rotation.x = 0.47 * drop - 0.13 * rise
        body.position.y -= 0.28 * drop
        neck.rotation.x = 0.27 * drop - 0.32 * rise
        skirt.scale.y = 1 - 0.2 * drop
        for (let i = 0; i < 2; i++) {
          const s = i * 2 - 1
          arms[i].rotation.set(-1.72 + drop * 0.83 - rise * 0.25, -s * 0.27, s * (-0.05 + spread * 1.43), 'YXZ')
          ribbons[i].rotation.z = s * (0.46 + 0.29 * sin(t * 4))
        }
      }
    },
    pose(t, flight, cast, guard) {
      if (blade.parent !== arms[1]) arms[1].add(blade)
      blade.visible = true
      blade.position.set(0.029, -0.927, -0.022)
      blade.rotation.set(1.38, 0.6, 0.14)
      skirt.scale.y = 1
      body.position.y = 1.407 + 0.009 * sin(t * 2.1)
      body.rotation.x = flight * 0.24 - guard * 0.22 + 0.013 * sin(t * 2)
      body.rotation.y = 0.24 - cast * 0.74 + 0.052 * sin(t * 1.7)
      neck.rotation.x = 0.02 + guard * 0.29 + 0.028 * sin(t * 2.3)
      neck.rotation.y = -0.23 + 0.166 * sin(t * 1.13) + cast * 0.42
      for (let i = 0; i < locks.count; i++) {
        const y = rest[i * 3 + 1],
          x = rest[i * 3]
        locks.setX(i, x + y * y * (0.041 * sin(2.2 * t + 4 * y + x * 6) + 0.06 * flight))
      }
      locks.needsUpdate = true
      hair.rotation.x = 0.068 + flight * 0.67 + 0.047 * sin(t * 2)
      hair.rotation.z = 0.13 + 0.11 * sin(t * 1.4)
      for (let i = 0; i < 2; i++) {
        const s = 2 * i - 1
        arms[i].rotation.set(0, 0, 0, 'XYZ')
        arms[i].rotation.z =
          s * ((i ? 0.36 : 0.217) + flight * 0.69 + 0.033 * sin(t * 2 + i) + cast * (i ? 0.16 : 0.68))
        arms[i].rotation.x = flight * 0.43 - cast * (i ? 1.41 : 0.78) - guard * 1.09 + (i ? -0.73 : 0.154)
        ribbons[i].rotation.x = 0.068 + flight * 0.77 + sin(t * 2.91 + i) * 0.19
        ribbons[i].rotation.z = 0.09 * sin(t * 1.76 + i)
      }
      blade.rotation.x = 1.67 - 1.79 * cast
      skirt.rotation.x = 0.028 * sin(t * 2) + flight * 0.091
      mount.visible = flight > 0.05
    },
  }
}
