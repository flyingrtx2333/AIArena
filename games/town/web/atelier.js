import * as T from '/three.module.min.js'
import { Part, clamp, blend, sin, cos, PI, v } from '/games/tetris/actors/studio/mesh.js'

// Studio palettes and the painted face are in display space. Use the same world
// key as the street even when the observer turns the camera around the cast.
export function materials(scene) {
  const sun = scene.children.find((o) => o.isDirectionalLight)
  const light = { value: v(-0.47, 0.77, 0.47) }
  const tint = { value: v(1, 1, 1) }
  function update() {
    if (!sun) return
    light.value.copy(sun.position).normalize()
    const t = clamp(sun.intensity / 2.33)
    tint.value.set(0.67 + 0.33 * t, 0.72 + 0.28 * t, 0.86 + 0.14 * t)
  }
  function paint(kind, map = null) {
    return new T.ShaderMaterial({
      defines: { [kind]: 1 },
      side: T.DoubleSide,
      uniforms: { key: light, day: tint, albedo: { value: map }, counter: { value: new T.Matrix3() } },
      vertexShader: `
        attribute vec3 dye;
        varying vec2 tc; varying vec3 colorIn,n,local;
        uniform mat3 counter;
        void main(){
          vec3 p=position,dir=normal;
          #ifdef FALL
            float k=1.-smoothstep(-2.,-.18,p.y);
            vec3 pivot=vec3(0.,-.58,0.);
            p=mix(p,pivot+counter*(p-pivot),k);
            dir=mix(dir,counter*dir,k);
          #endif
          tc=uv;colorIn=dye;local=p;
          n=normalMatrix*dir;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `
        uniform vec3 key,day;
        uniform sampler2D albedo;
        varying vec2 tc; varying vec3 colorIn,n,local;
        void main(){
          vec3 N=normalize(n);
          if(N.z<0.) N=-N;
          vec3 L=mat3(viewMatrix)*key;
          float light=dot(N,L);
          float rim=1.-clamp(N.z,0.,1.);
          float lit=.64*smoothstep(-.33,.57,light)+.36*smoothstep(-.18,.035,light);
          float gloss=max(dot(N,normalize(L+vec3(0.,0.,1.))),0.);
          vec3 c=colorIn;
          #ifdef PORTRAIT
            c=texture2D(albedo,tc).rgb;
            float soft=smoothstep(-.65,.34,light);
            c*=mix(vec3(.872,.708,.762),vec3(1.015,1.,.998),soft);
            c+=vec3(.034,.017,.012)*smoothstep(.42,.9,gloss);
            c*=1.-.115*rim*rim;
          #elif defined(LOCKS) || defined(FALL)
            c*=mix(vec3(.61,.594,.719),vec3(1.055,1.02,1.),lit);
            float stripe=local.y-.16*sin(2.1*local.x+.3*local.z);
            float gleam=exp(-pow(abs(stripe-.68)*7.5,2.));
            c+=vec3(.98,.92,1.)*(.13*gleam*lit+.066*pow(gloss,8.));
            c+=vec3(.97,.88,.95)*pow(rim,2.5)*(.042+.205*max(0.,light));
          #else
            c*=mix(vec3(.64,.605,.702),vec3(1.04,1.015,1.),lit);
            float metallic=step(.83,colorIn.r)*step(.18,colorIn.g-colorIn.b)*step(.47,colorIn.g);
            c+=pow(gloss,14.)*.036+pow(gloss,32.)*metallic*.33;
            c+=vec3(1.,.84,.7)*pow(rim,3.)*.135*max(0.,light);
            c*=1.-.13*rim*rim;
          #endif
          gl_FragColor=sRGBTransferEOTF(vec4(c*day,1.));
          #include <colorspace_fragment>
        }`,
    })
  }
  return {
    update,
    cloth: paint('CLOTH'),
    crown: paint('LOCKS'),
    locks: paint('FALL'),
    face: (map) => paint('PORTRAIT', map),
  }
}

// Half width at the jaw, eye opening, lid tilt, arch, lip width and complexion.
const features = {
  deepseek: [1.048, 1.058, -0.011, 0.064, 0.173, '#ffdfcd'],
  claude: [1.009, 0.96, 0.015, 0.075, 0.184, '#ffdec4'],
  openai: [0.947, 0.74, -0.009, 0.045, 0.177, '#ffe4d9'],
  gemini: [1.005, 0.949, 0.056, 0.056, 0.182, '#ffdbc6'],
  hunyuan: [0.956, 0.79, 0.003, 0.054, 0.189, '#ffdcc6'],
  zhipu: [0.939, 0.811, 0.013, 0.048, 0.171, '#ffe0ce'],
  grok: [0.96, 0.872, 0.064, 0.055, 0.17, '#ffdec3'],
  cohere: [1.06, 0.895, 0.034, 0.067, 0.21, '#ba785b'],
  doubao: [1.135, 1.175, -0.029, 0.112, 0.218, '#ffd9c2'],
  inkling: [1.065, 1.11, -0.018, 0.098, 0.18, '#ffdbcc'],
  solar: [1.075, 1.118, -0.021, 0.102, 0.19, '#ffddcf'],
  mimo: [1.1, 1.16, -0.016, 0.11, 0.21, '#ffdac9'],
  qwen: [1.032, 1.086, -0.005, 0.085, 0.204, '#ffddcc'],
  kimi: [0.959, 0.91, 0.023, 0.037, 0.184, '#ffe4cd'],
  nvidia: [0.957, 0.782, 0.065, 0.05, 0.197, '#ffd1b0'],
  minimax: [0.947, 0.86, 0.048, 0.055, 0.202, '#ffdeca'],
  mistral: [0.988, 0.926, 0.052, 0.074, 0.209, '#f7bf96'],
  meta: [1.069, 1.024, 0.027, 0.096, 0.18, '#ffdfc8'],
  baichuan: [0.982, 0.777, -0.009, 0.071, 0.208, '#ffe2d1'],
  yi: [0.986, 0.99, 0.022, 0.047, 0.189, '#ffd6b8'],
  stepfun: [0.945, 0.825, 0.069, 0.098, 0.187, '#ffdddb'],
}
const css = (c) => '#' + c.toString(16).padStart(6, '0')
function oval(c, x, y, w, h, fill, r = 0) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, w, h, r, 0, PI * 2)
  c.fill()
}
function wash(c, x, y, w, h, color) {
  c.save()
  c.translate(x, y)
  c.scale(w, h)
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + '00')
  oval(c, 0, 0, 1, 1, g)
  c.restore()
}
function gradient(c, from, to, colors) {
  const g = c.createLinearGradient(0, from, 0, to)
  colors.forEach((fill, i) => g.addColorStop(i / (colors.length - 1), fill))
  return g
}
function curve(c, stroke, width, x, y, ...path) {
  c.beginPath()
  c.moveTo(x, y)
  for (let i = 0; i < path.length; i += 6) c.bezierCurveTo(...path.slice(i, i + 6))
  if (!width) {
    c.fillStyle = stroke
    c.fill()
  } else {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.stroke()
  }
}
function eye(c, d, s, f, blink, sad, gaze) {
  const iris = s === 1 ? d.rightEye : d.iris
  const k = 1.105 * f[1] * (1 - blink)
  const ink = d.id === 'claude' ? '#50202b' : '#332134'
  c.save()
  c.scale(s, 1)
  c.translate(0.447, 0.167)
  c.scale(d.id === 'doubao' ? 1.122 : 1.057, 1)
  c.rotate(-f[2] * 3)
  wash(c, 0, -0.088, 0.35, 0.192, '#ad475b5f')
  wash(c, 0.19, 0.032, 0.115, 0.084, '#b94d5975')
  const arch = -0.237 + (sad ? -0.047 : 0)
  const brow = css(d.hair)
  curve(
    c,
    ink + 'b3',
    0,
    -0.246,
    arch + 0.015,
    -0.05,
    arch - f[3],
    0.099,
    arch - 0.062,
    0.264,
    -0.249,
    0.073,
    arch - 0.031,
    0.019,
    arch - 0.041,
    -0.207,
    arch + 0.047,
  )
  curve(c, brow + '96', 0.012, -0.21, arch + 0.021, -0.015, arch - 0.036, 0.122, arch - 0.042, 0.228, -0.26)
  const base = blink * 0.027
  const lid = [-0.151, base - 0.16 * k, 0.061, base - 0.19 * k, 0.215, base - 0.071 * k]
  if (k > 0.03) {
    c.save()
    c.beginPath()
    c.moveTo(-0.209, base + 0.037 * k)
    c.bezierCurveTo(...lid)
    c.bezierCurveTo(0.189, base + 0.127 * k, -0.08, base + 0.162 * k, -0.209, base + 0.037 * k)
    c.clip()
    c.fillStyle = gradient(c, -0.13, 0.08, ['#806482', '#f0e3e1', '#fffaf5'])
    c.fillRect(-0.3, -0.3, 0.6, 0.6)
    const x = -0.012 + gaze * s
    const color = css(iris)
    oval(c, x, -0.024, 0.133, 0.167, ink)
    oval(c, x, -0.018, 0.126, 0.155, gradient(c, -0.132, 0.12, ['#20172b', '#242340', color, color, '#fff4da']))
    oval(c, x, -0.037, 0.068, 0.104, '#201833')
    for (let i = 0; i < 21; i++) {
      const t = (i - 10) * 0.133
      oval(
        c,
        x + 0.084 * sin(t),
        -0.008 + 0.099 * cos(t),
        0.004,
        0.01 + (i % 3) * 0.005,
        i % 2 ? '#fffad555' : '#26173e48',
        -t,
      )
    }
    oval(c, x + 0.015, 0.069, 0.043, 0.014, '#fff5cdb3', -0.072)
    oval(c, x - s * 0.052, -0.075, 0.028, 0.029, '#fffdf8')
    oval(c, x - s * 0.088, -0.043, 0.012, 0.009, '#fff8de')
    oval(c, x + s * 0.067, 0.035, 0.014, 0.019, '#f6f9ff')
    wash(c, 0, -0.164, 0.34, 0.13, '#3f193497')
    c.restore()
    curve(c, '#70383bba', 0.008, 0.216, -0.068 * k, 0.198, 0.061 * k, 0.09, 0.114 * k, 0.027, 0.11 * k)
    curve(c, '#f4bfac', 0.009, -0.192, 0.061 * k, -0.105, 0.13 * k, -0.065, 0.122 * k, -0.037, 0.122 * k)
    curve(c, '#7d384178', 0.008, -0.201, -0.088 * k, -0.131, -0.201 * k, 0.027, -0.215 * k, 0.128, -0.177 * k)
  }
  curve(
    c,
    ink,
    0,
    -0.213,
    base + 0.05 * k,
    ...lid,
    0.26,
    base - 0.074 * k,
    0.284,
    base - 0.11 * k,
    0.3,
    base - 0.132 * k - 0.014,
    0.259,
    base + 0.002,
    0.194,
    base + 0.016,
    0.177,
    base - 0.044 * k + 0.016,
    0.11,
    base - 0.135 * k,
    -0.097,
    base - 0.161 * k,
    -0.213,
    base + 0.05 * k + 0.012,
  )
  curve(c, ink, 0.013, -0.203, base + 0.033 * k, ...lid)
  for (let j = 0; j < 3; j++) {
    const x = 0.119 + j * 0.044,
      y = base - (0.092 - j * 0.026) * k
    curve(
      c,
      ink,
      0,
      x,
      y,
      x + 0.052,
      y - 0.014,
      x + 0.067,
      y - 0.041,
      x + 0.087,
      y - 0.078,
      x + 0.079,
      y - 0.011,
      x + 0.056,
      y + 0.009,
      x + 0.021,
      y + 0.01,
    )
  }
  c.restore()
}
function paintFace(c, d, f, blink, jaw, sad, gaze) {
  c.setTransform(400, 0, 0, 400, 512, 288)
  c.fillStyle = f[5]
  c.fillRect(-1.4, -0.75, 2.8, 2)
  c.lineCap = 'round'
  c.fillStyle = gradient(c, -0.21, 0.22, ['#7c34424a', '#c257531c', '#e4776c00'])
  c.fillRect(-1.3, -0.74, 2.6, 1.16)
  for (const s of [-1, 1]) {
    wash(c, s * 0.57, 0.358, 0.334, 0.177, '#f1606948')
    wash(c, s * 0.96, 0.454, 0.31, 0.585, '#cb57501f')
    wash(c, s * 0.478, 0.392, 0.108, 0.023, '#fff6e764')
    eye(c, d, s, f, blink, sad, gaze)
  }
  wash(c, -0.021, 0.448, 0.104, 0.079, '#d6706933')
  oval(c, 0.008, 0.446, 0.021, 0.012, '#fffbec')
  oval(c, -0.021, 0.509, 0.018, 0.008, '#9f504594', 0.34)
  const w = f[4],
    y = 0.683,
    h = 0.105 * jaw,
    l = sad ? -0.027 : 0.027 + (f[1] - 0.88) * 0.074
  wash(c, 0, y + h + 0.046, 0.161, 0.049, '#dc474866')
  wash(c, 0, y + 0.126 + h, 0.136, 0.043, '#bf72601a')
  curve(
    c,
    '#b74b53',
    0,
    -w,
    y - l,
    -0.068,
    y - 0.006,
    -0.021,
    y - 0.027,
    0,
    y - 0.009,
    0.032,
    y - 0.03,
    0.111,
    y + 0.005,
    w,
    y - l,
    0.07,
    y + 0.035 + h,
    -0.089,
    y + 0.031 + h,
    -w,
    y - l,
  )
  curve(c, '#862f42', 0.009, -w, y - l, -0.069, y + 0.017, 0.074, y + 0.026, w, y - l)
  if (jaw > 0.03) {
    curve(
      c,
      '#7d303b',
      0,
      -w * 0.84,
      y - l * 0.62,
      -0.093,
      y - 0.037 * jaw,
      0.101,
      y - 0.037 * jaw,
      w * 0.84,
      y - l * 0.62,
      0.053,
      y + 0.145 * jaw,
      -0.049,
      y + 0.145 * jaw,
      -w * 0.84,
      y - l * 0.62,
    )
    oval(c, 0, y + 0.054 * jaw, 0.064 * jaw, 0.022 * jaw, '#f27d80')
  }
  oval(c, 0.014, y + 0.042 + h, 0.039, 0.008, '#fff4daab')
}

export function portrait(head, d, m) {
  const f = features[d.id]
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 768
  const ctx = canvas.getContext('2d', { alpha: false })
  const tex = new T.CanvasTexture(canvas)
  tex.anisotropy = 4
  const skull = new Part()
  // Frontal points control the profile independently of width at the jaw.
  const rows = [
    [-1.063, 0.012, 0.018, 0.601],
    [-1.039, 0.119, 0.119, 0.536],
    [-0.98, 0.227, 0.212, 0.481],
    [-0.877, 0.399, 0.375, 0.37],
    [-0.73, 0.557, 0.545, 0.23],
    [-0.59, 0.686, 0.688, 0.107],
    [-0.46, 0.781, 0.778, 0.047],
    [-0.33, 0.829, 0.842, -0.004],
    [-0.158, 0.862, 0.871, -0.04],
    [0.05, 0.882, 0.917, -0.046],
    [0.32, 0.898, 0.918, -0.038],
    [0.566, 0.858, 0.852, -0.055],
    [0.826, 0.694, 0.72, -0.063],
    [1, 0.446, 0.483, -0.071],
    [1.106, 0.027, 0.036, -0.068],
  ]
  const sections = new T.CatmullRomCurve3(rows.map(([y, w, z]) => v(w, y, z)))
  const offsets = new T.CatmullRomCurve3(rows.map(([y, , , offset]) => v(offset, y, 0)))
  const profile = Array.from({ length: 90 }, (_, i) => {
    const p = sections.getPoint(i / 89)
    return [p.y, p.x, p.z, offsets.getPoint(i / 89).x]
  })
  skull.loft(d.skin, profile, 100, (p, a) => {
    const bump = (y, w, h) => Math.exp(-((p.x / w) ** 2) - ((p.y - y) / h) ** 2)
    p.x *= 1 + (f[0] - 1) * clamp(-1.7 * p.y)
    if (Math.abs(a) < 1.5) {
      p.z +=
        0.084 * bump(-0.445, 0.095, 0.08) +
        0.068 * bump(-0.34, 0.091, 0.188) +
        0.03 * bump(-0.649, 0.192, 0.076) +
        0.026 * bump(-0.731, 0.13, 0.051) -
        0.014 * bump(-0.8, 0.123, 0.043) -
        0.033 * Math.exp(-(((Math.abs(p.x) - 0.37) / 0.21) ** 2) - ((p.y + 0.147) / 0.154) ** 2)
      p.z += 0.023 * Math.exp(-(((Math.abs(p.x) - 0.36) / 0.22) ** 2) - ((p.y + 0.36) / 0.14) ** 2)
    }
    return [p, d.skin, clamp(0.5 + (a * 400) / 1024), clamp(1 - (288 - p.y * 400) / 768)]
  })
  skull.finish(head, m.face(tex), 'face')
  const ears = new Part()
  for (const s of [-1, 1]) {
    ears.ball(d.skin, s * 0.836, -0.256, -0.023, 0.15, 0.236, 0.088, -s * 0.28)
    ears.ball(blend(d.skin, 0xb85543, 0.45), s * 0.881, -0.253, 0.018, 0.074, 0.155, 0.056, -0.26 * s)
  }
  ears.finish(head, m.cloth, 'ears')
  let prev
  return (blink, jaw, sad, gaze = 0) => {
    const id = blink + ',' + jaw + ',' + sad + ',' + gaze
    if (id === prev) return
    prev = id
    paintFace(ctx, d, f, blink, jaw, sad, gaze)
    tex.needsUpdate = true
  }
}
