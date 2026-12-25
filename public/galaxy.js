import { createRoutes } from './routes.js'
import * as T from './three.module.min.js'
const original = { A: '#55e4ff', B: '#ffab62', C: '#63edbd', D: '#ce9aff' }
export const colors = { ...original }
export const spectra = {
  黄矮星: ['#ffd779', 0.216],
  红矮星: ['#ff7649', 0.136],
  蓝白超巨星: ['#92caff', 0.315],
  白矮星: ['#defaff', 0.104],
  红巨星: ['#ff813f', 0.288],
  中子星: ['#6bf3ff', 0.087],
  蓝白主序星: ['#b3d1ff', 0.196],
  红超巨星: ['#ff5d40', 0.355],
  黑洞: ['#ffad65', 0.485],
}
const V = (...a) => new T.Vector3(...a),
  clamp = T.MathUtils.clamp
const vertex =
  'varying vec2 v; varying vec3 pos; varying vec3 n; void main(){v=uv;pos=position;n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}'
const noise = [
  'float hash(vec3 p){p=fract(p*.1031); p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}',
  'float ns(vec3 p){vec3 j=floor(p),u=fract(p);u=u*u*(3.-2.*u);vec2 a=vec2(0.,1.);return mix(mix(mix(hash(j),hash(j+a.yxx),u.x),mix(hash(j+a.xyx),hash(j+a.yyx),u.x),u.y),mix(mix(hash(j+a.xxy),hash(j+a.yxy),u.x),mix(hash(j+a.xyy),hash(j+a.yyy),u.x),u.y),u.z);}',
  'float fb(vec3 p){return ns(p)*.54+ns(p*2.1)*.26+ns(p*4.5)*.13+ns(p*11.)*.07;}',
].join('\n')
const planetShader =
  noise +
  [
    'varying vec3 pos;varying vec3 n;uniform vec3 tint;uniform float seed;uniform float sun;',
    'void main(){vec3 p=normalize(pos);float surf=fb(p*4.+seed);float cloud=fb(p*8.+surf+seed);',
    'float edge=pow(1.-abs(n.z),2.1);vec3 col;',
    'if(sun>0.){float a=fb(p*12.+cloud*4.);col=tint*(.68+1.15*a)+mix(tint,vec3(1.),.65)*smoothstep(.28,.94,a)+edge*.34+vec3(.45)*pow(abs(n.z),3.);}',
    'else{float light=dot(n,normalize(vec3(.74,.42,.32)));float land=smoothstep(.45,.54,surf);',
    'col=mix(vec3(.022,.08,.20),tint*.49,land);col=mix(col,vec3(1.),smoothstep(.51,.78,cloud)*.74);',
    'if(sun<0.){float stripe=sun< -1.?fb(vec3(p.y*24.+surf,2.,seed)) : cloud;col=tint*(.5+stripe)+.12*stripe;}',
    'col*=.12+smoothstep(-.22,.8,light)*1.22; col+=vec3(.94,.52,.18)*smoothstep(.72,.93,ns(220.*p))*land*max(0.,-light);',
    'col+=vec3(.17,.48,.95)*(edge+.22*pow(edge,.47))*(1.+light);}',
    'gl_FragColor=vec4(col,1.);}',
  ].join('\n')
const territoryShader = (count) =>
  noise +
  [
    'varying vec2 v;uniform vec3 pts[' + count + '];uniform vec3 dyes[9];',
    'void main(){vec2 q=(v-.5)*vec2(38.,-38.);float w=fb(vec3(q*.65,1.1));q+=vec2(w-.5,fb(vec3(q*.65,7.1))-.5)*1.65;',
    'float a=100.,b=100.;vec3 col=vec3(0.),other=vec3(0.);',
    'for(int i=0;i<' +
      count +
      ';i++){float d=distance(q,pts[i].xy);if(d<a){b=a;other=col;a=d;col=dyes[int(pts[i].z)];}else if(d<b){b=d;other=dyes[int(pts[i].z)];}}',
    'if(length(col)<.01||a>4.55)discard;',
    'float diff=length(other-col)<.02?3.:.5*(b-a);float edge=min(diff,' + (count < 33 ? '4.4' : '3.12') + '-a);if(edge<-.1) discard;',
    'float line=1.-smoothstep(0.,clamp(fwidth(edge)*1.35,.04,.09),abs(edge));',
    'float m=(.068+w*.045+.108*exp(-edge*3.))*smoothstep(-.05,.05,edge)+.57*line;',
    'gl_FragColor=vec4(col,m);}',
  ].join('\n')
function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d'),
    g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [r, a] of [
    [0, 1],
    [0.09, 0.88],
    [0.18, 0.46],
    [0.33, 0.21],
    [0.56, 0.085],
    [1, 0],
  ])
    g.addColorStop(r, 'rgba(255,255,255,' + a + ')')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return new T.CanvasTexture(c)
}
const flare = glowTexture()
function halo(parent, tint, r, a) {
  const s = new T.Sprite(
    new T.SpriteMaterial({
      map: flare,
      color: tint,
      transparent: true,
      opacity: a,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  s.scale.set(r, r, 1)
  parent.add(s)
  return s
}
function mesh(parent, geo, mat) {
  const o = new T.Mesh(geo, mat)
  parent.add(o)
  return o
}
function group(parent) {
  const o = new T.Group()
  parent.add(o)
  return o
}
function line(parent, pts, c, opacity = 1) {
  const o = new T.Line(
    new T.BufferGeometry().setFromPoints(pts),
    new T.LineBasicMaterial({ color: c, opacity, transparent: true, depthWrite: false }),
  )
  parent.add(o)
  return o
}
function ring(parent, r, c, a, start = 0, end = 2 * Math.PI) {
  return line(
    parent,
    Array.from({ length: 97 }, (_, k) => {
      const v = start + ((end - start) * k) / 96
      return V(r * Math.cos(v), 0, r * Math.sin(v))
    }),
    c,
    a,
  )
}
function globe(parent, r, c, seed, sun = 0) {
  return mesh(
    parent,
    new T.SphereGeometry(r, 52, 36),
    new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: planetShader,
      uniforms: { tint: { value: new T.Color(c) }, seed: { value: seed }, sun: { value: sun } },
    }),
  )
}
function blackHole(parent, r) {
  const hole = mesh(
    parent,
    new T.SphereGeometry(r, 64, 42),
    new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: `
      varying vec3 n;
      void main(){
        float rim=1.-smoothstep(.02,.29,abs(normalize(n).z));
        gl_FragColor=vec4(vec3(.002,.003,.009)+rim*vec3(1.,.76,.44),1.);
      }`,
    }),
  )
  const disc = mesh(
    parent,
    new T.RingGeometry(1.08, 3.55, 140, 4),
    new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader:
        noise +
        `
      varying vec3 pos;
      uniform float t;
      void main(){
        float d=length(pos.xy);
        float a=atan(pos.y,pos.x)-t*.48/d+1.6*d;
        float streams=fb(vec3(cos(a)*2.,sin(a)*2.,d*13.));
        float bright=(.55+.48*pos.x/d)*(.36+1.5*streams);
        float power=(1.-smoothstep(1.09,3.55,d))*(bright+.94*exp(-6.*(d-1.08)));
        vec3 tint=mix(vec3(1.,.86,.57),vec3(1.,.21,.04),smoothstep(1.12,2.45,d));
        gl_FragColor=vec4(tint*power,min(power,1.));
      }`,
      uniforms: { t: { value: 0 } },
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  )
  disc.scale.setScalar(r)
  disc.rotation.x = -Math.PI / 2 - 0.19
  disc.rotation.y = 0.14
  hole.userData.disc = disc
  return hole
}
const solarPlanets = [
  [0.53, 0.045, '#c7b9aa'],
  [0.71, 0.071, '#edc685'],
  [0.94, 0.081, '#56b380'],
  [1.15, 0.059, '#fe7143'],
  [1.51, 0.161, '#d7965b'],
  [1.98, 0.138, '#ffe1b4'],
  [2.39, 0.094, '#a6eeee'],
  [2.72, 0.092, '#537af8'],
]
function populate(near, r, star) {
  if (star.kind === '黑洞') return []
  const solar = star.name === '太阳系',
    i = star.id
  const bodies = solar
    ? solarPlanets
    : [1, 2, 3].map((j) => [
        r + 0.5 + j * 0.5,
        j === 2 ? 0.26 : 0.115,
        ['#b37a66', '#91d198', '#d68a49'][(i + j) % 3],
      ])
  return bodies.map(([radius, size, tint], j) => {
    const pivot = group(near)
    const p = globe(pivot, size, tint, i + 5 * (j + 1), solar && j !== 2 ? (j >= 4 ? -2 : -1) : 0)
    p.position.x = radius
    ring(near, radius, '#bbd5f4', 0.23)
    if (solar ? j === 5 : j === 2) {
      const innerR = size * 1.28,
        outerR = size * 2.08
      const b = mesh(
        pivot,
        new T.RingGeometry(innerR, outerR, 96, 1),
        new T.ShaderMaterial({
          vertexShader:
            'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
          fragmentShader: `
            varying vec3 p;
            uniform float r0;
            uniform float r1;
            uniform vec3 col;
            void main(){
              float r = length(p.xy);
              float u = clamp((r - r0) / (r1 - r0), 0., 1.);
              float fade = smoothstep(0., 0.08, u) * (1. - smoothstep(0.86, 1., u));
              float cassini = 1. - 0.85 * exp(-pow((u - 0.57) * 26., 2.));
              float gap2 = 1. - 0.55 * exp(-pow((u - 0.81) * 34., 2.));
              float bands = 0.62 + 0.25 * sin(u * 62.) + 0.14 * sin(u * 145. + 1.3) + 0.08 * sin(u * 290.);
              float angle = atan(p.y, p.x);
              float lit = smoothstep(-0.35, 0.55, cos(angle - 0.65));
              float shadow = mix(0.28, 1.0, lit);
              vec3 c = mix(col * 0.72, vec3(0.96, 0.90, 0.78), bands * 0.65) * shadow;
              float alpha = clamp(fade * cassini * gap2 * bands * 0.78, 0., 0.88);
              if (alpha < 0.01) discard;
              gl_FragColor = vec4(c, alpha);
            }`,
          uniforms: {
            r0: { value: innerR },
            r1: { value: outerR },
            col: { value: new T.Color('#d8c09a') },
          },
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
        }),
      )
      b.position.x = radius
      b.rotation.x = -1.16
      b.rotation.y = 0.34
    }
    return pivot
  })
}
function ship(parent, c, stats = [3, 3, 2, 1, 1]) {
  const o = group(parent)
  const [atk, armor, speed, range, scan] = stats
  const armorW = 0.012 * armor
  const hullMat = new T.MeshStandardMaterial({
    color: 0x8ea4bc,
    metalness: 0.76,
    roughness: 0.32,
  })
  const darkMat = new T.MeshStandardMaterial({
    color: 0x263140,
    metalness: 0.7,
    roughness: 0.45,
  })
  const trimMat = new T.MeshStandardMaterial({
    color: c,
    emissive: c,
    emissiveIntensity: 0.55,
    metalness: 0.3,
    roughness: 0.35,
  })
  const glowMat = new T.MeshBasicMaterial({ color: c })
  const winMat = new T.MeshBasicMaterial({ color: 0xe6f6ff })

  // Sculpted bevelled main fuselage (extruded in XY, rotated so nose points +Z)
  const hullShape = new T.Shape()
  hullShape.moveTo(0, 0.46)
  hullShape.lineTo(0.055, 0.16)
  hullShape.lineTo(0.115 + armorW * 0.5, -0.06)
  hullShape.lineTo(0.105 + armorW * 0.4, -0.27)
  hullShape.lineTo(0.045, -0.31)
  hullShape.lineTo(-0.045, -0.31)
  hullShape.lineTo(-0.105 - armorW * 0.4, -0.27)
  hullShape.lineTo(-0.115 - armorW * 0.5, -0.06)
  hullShape.lineTo(-0.055, 0.16)
  hullShape.closePath()
  const hullGeo = new T.ExtrudeGeometry(hullShape, {
    depth: 0.058,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 2,
  })
  hullGeo.rotateX(Math.PI / 2)
  hullGeo.translate(0, 0.029, 0)
  mesh(o, hullGeo, hullMat)

  // Recessed dorsal deck spine
  const spineGeo = new T.ExtrudeGeometry(
    (() => {
      const s = new T.Shape()
      s.moveTo(0, 0.28)
      s.lineTo(0.042, 0.04)
      s.lineTo(0.056, -0.22)
      s.lineTo(-0.056, -0.22)
      s.lineTo(-0.042, 0.04)
      s.closePath()
      return s
    })(),
    { depth: 0.032, bevelEnabled: true, bevelThickness: 0.009, bevelSize: 0.008, bevelSegments: 2 },
  )
  spineGeo.rotateX(Math.PI / 2)
  spineGeo.translate(0, 0.068, 0)
  mesh(o, spineGeo, darkMat)

  // Sleek tapered command bridge + illuminated visor
  const bridge = mesh(o, new T.BoxGeometry(0.068, 0.032, 0.11), hullMat)
  bridge.position.set(0, 0.088, -0.075)
  const visor = mesh(o, new T.BoxGeometry(0.052, 0.008, 0.022), winMat)
  visor.position.set(0, 0.094, -0.018)
  const dorsalTrim = mesh(o, new T.BoxGeometry(0.012, 0.006, 0.34), trimMat)
  dorsalTrim.position.set(0, 0.074, 0.07)

  // Optional sensor mast for high-scan ships
  if (scan > 2) {
    const mast = mesh(o, new T.CylinderGeometry(0.003, 0.006, 0.105, 8), darkMat)
    mast.position.set(0, 0.145, -0.1)
    const tip = mesh(o, new T.SphereGeometry(0.008, 8, 8), glowMat)
    tip.position.set(0, 0.198, -0.1)
  }

  // Symmetrical swept wing-sponsons, engine nacelles, turrets & soft plasma plumes
  const wingShape = new T.Shape()
  wingShape.moveTo(0, 0.12)
  wingShape.lineTo(0.11 + armorW * 0.6, -0.09)
  wingShape.lineTo(0.105 + armorW * 0.6, -0.21)
  wingShape.lineTo(0, -0.18)
  wingShape.closePath()
  for (const side of [-1, 1]) {
    const wGeo = new T.ExtrudeGeometry(wingShape, {
      depth: 0.018,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.005,
      bevelSegments: 1,
    })
    if (side === -1) wGeo.scale(-1, 1, 1)
    wGeo.rotateX(Math.PI / 2)
    wGeo.translate(side * (0.095 + armorW * 0.35), 0.008, -0.02)
    mesh(o, wGeo, hullMat)

    // Thin faction accent stripe along wing edge
    const stripe = mesh(o, new T.BoxGeometry(0.01, 0.008, 0.11), trimMat)
    stripe.position.set(side * (0.195 + armorW * 0.8), 0.004, -0.16)

    // Sleek turret barrels scaled subtly by atk/range
    for (let k = 0; k < Math.min(2, Math.ceil(atk / 2)); k++) {
      const barrelLen = 0.095 + Math.min(range, 4) * 0.018
      const barrel = mesh(o, new T.CylinderGeometry(0.0045, 0.007, barrelLen, 8), darkMat)
      barrel.rotation.x = Math.PI / 2
      barrel.position.set(side * (0.056 + 0.024 * k), 0.056, 0.08 - 0.055 * k)
    }

    // Twin cylindrical engine nacelle + dark nozzle ring
    const nx = side * 0.095
    const nacelle = mesh(o, new T.CylinderGeometry(0.032, 0.038, 0.22, 12), darkMat)
    nacelle.rotation.x = Math.PI / 2
    nacelle.position.set(nx, 0.006, -0.22)
    const shroud = mesh(o, new T.CylinderGeometry(0.036, 0.04, 0.09, 12), hullMat)
    shroud.rotation.x = Math.PI / 2
    shroud.position.set(nx, 0.006, -0.18)

    // Volumetric soft plasma exhaust plume (GLSL gradient, no hard cone edges)
    const plumeLen = 0.22 + Math.min(speed, 5) * 0.045
    const plume = mesh(
      o,
      new T.ConeGeometry(0.028, plumeLen, 16, 1, true),
      new T.ShaderMaterial({
        vertexShader:
          'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: `
          varying vec2 vUv;
          uniform vec3 col;
          void main(){
            float along = vUv.y;
            float alpha = pow(along, 1.8) * (1. - smoothstep(0.92, 1., along)) * 0.78;
            vec3 c = mix(col, vec3(0.95, 0.98, 1.), smoothstep(0.62, 0.98, along) * 0.85);
            gl_FragColor = vec4(c, alpha);
          }`,
        uniforms: { col: { value: new T.Color(c) } },
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    plume.rotation.x = -Math.PI / 2
    plume.position.set(nx, 0.006, -0.33 - plumeLen * 0.5)

    const spark = halo(o, c, 0.22, 0.85)
    spark.position.set(nx, 0.006, -0.33)
  }
  return o
}
function station(parent, c) {
  const o = group(parent)
  const alloy = new T.MeshStandardMaterial({ color: '#a8c1d8', roughness: 0.35, metalness: 0.38 })
  const light = new T.MeshBasicMaterial({ color: c })
  mesh(o, new T.CylinderGeometry(0.105, 0.084, 0.46, 8), alloy)
  mesh(o, new T.TorusGeometry(0.32, 0.036, 6, 28), alloy).rotation.x = Math.PI / 2
  for (let i = 0; i < 6; i++) {
    const arm = group(o)
    arm.rotation.y = (Math.PI * i) / 3
    mesh(arm, new T.BoxGeometry(0.05, 0.04, 0.33), alloy).position.z = 0.16
    mesh(arm, new T.BoxGeometry(0.13, 0.12, 0.1), light).position.z = 0.32
  }
  return o
}
function dispose(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose()
    o.material?.dispose()
  })
  obj.removeFromParent()
}
export function createGalaxy(onSelect, onDrag) {
  const canvas = document.querySelector('#space'),
    labels = document.querySelector('#labels')
  const routes = createRoutes(document.getElementById('routes'))
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera(-20, 20, 10, -10, 0.1, 180)
  const sun = new T.DirectionalLight(0xffedcc, 3)
  sun.position.set(5, 7, 4)
  scene.add(sun, new T.HemisphereLight(0xabcaff, 0xa76ce2, 1.4))
  const params = {
    realms: true,
    names: true,
    borders: true,
    lanes: true,
    ships: true,
    diplomacy: false,
  }
  let nodes = [],
    labelOrder = [],
    realms = [],
    fleetGroups = [],
    effects = [],
    diploGroup = null,
    diploTags = [],
    diploWarMats = [],
    links,
    region,
    world,
    pick = null,
    moves = [],
    battles = [],
    clock = 0,
    rate = 1,
    age = 10
  const center = V(),
    goal = V()
  let rail = 0,
    inset = 0,
    zoom = 1,
    aim = 1,
    yaw = 0,
    rotated = false,
    pitch = 0.6,
    base = 0.6,
    depth = 10,
    W,
    H,
    half
  const rand = () => Math.random() - 0.5
  const dust = new T.BufferGeometry(),
    pts = []
  for (let i = 0; i < 3200; i++) pts.push(rand() * 96, rand() * 38 - 4, rand() * 90)
  dust.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
  const stars = new T.Points(
    dust,
    new T.PointsMaterial({
      size: 1.3,
      transparent: true,
      opacity: 0.66,
      color: '#bdd6ff',
      depthWrite: false,
    }),
  )
  scene.add(stars)
  // The arms share the galactic plane; keep the core aligned while orbiting.
  const spiralMap = new T.TextureLoader().load('/spiral.webp')
  spiralMap.colorSpace = T.SRGBColorSpace
  const disc = mesh(scene, new T.PlaneGeometry(46, 46), new T.MeshBasicMaterial({
    map: spiralMap, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  }))
  disc.geometry.translate(0.55, -0.55, 0)
  disc.rotation.x = -Math.PI / 2
  disc.position.y = -0.18
  disc.renderOrder = -5
  const orbitDust = group(scene),
    spiral = []
  for (let i = 0; i < 4900; i++) {
    const r = 0.78 + Math.random() ** 1.8 * 7,
      theta = ((i % 3) * Math.PI * 2) / 3 + r * 0.89 + rand() * (0.24 + r * 0.24)
    spiral.push(Math.cos(theta) * r, 0.1 * rand(), Math.sin(theta) * r)
  }
  const dustGeo = new T.BufferGeometry()
  dustGeo.setAttribute('position', new T.Float32BufferAttribute(spiral, 3))
  orbitDust.add(
    new T.Points(
      dustGeo,
      new T.PointsMaterial({
        color: '#ffe5b2',
        size: 1.14,
        opacity: 0.15,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
    ),
  )
  function resize() {
    W = innerWidth
    H = innerHeight
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8))
    renderer.setSize(W, H, false)
    routes.resize(W, H, renderer.getPixelRatio())
    half = Math.max((16.8 * H) / W, 9.1)
    base = Math.asin(clamp(half * 0.052, 0.49, 0.94))
    if (aim < 1.1) pitch = base
  }
  resize()
  window.addEventListener('resize', resize)
  function load(data, fog, animate = true) {
    if (world) dispose(world)
    labels.replaceChildren()
    world = group(scene)
    age = animate ? 0 : 10
    effects = []
    fleetGroups = []
    const s = data.state,
      known = fog ? s.nations[fog].known : null
    const info = (x) => (known ? known[x.id] || {} : x)
    const position = (i) => V(...s.stars[i].p)
    const players = Object.keys(s.nations)
    for (const k of Object.keys(colors)) delete colors[k]
    for (const c of players) colors[c] = s.nations[c].color || original[c]
    const dyes = Array.from({ length: 9 }, (_, i) => new T.Color(colors[players[i - 1]] || 0))
    const scale = Math.min(1, Math.sqrt(36 / s.stars.length))
    region = mesh(
      world,
      new T.PlaneGeometry(38, 38),
      new T.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: territoryShader(s.stars.length),
        uniforms: {
          pts: { value: s.stars.map((x) => V(x.p[0], x.p[2], players.indexOf(info(x).owner) + 1)) },
          dyes: { value: dyes },
        },
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
      }),
    )
    region.rotation.x = -Math.PI / 2
    region.position.y = -0.12
    region.renderOrder = -3
    links = group(world)
    for (const x of s.stars)
      for (const j of new Set(x.links))
        if (j > x.id) {
          const c = info(x).owner,
            same = c && info(s.stars[j]).owner === c
          line(links, [position(x.id), position(j)], same ? '#ced6ee' : '#aec7ed', same ? 0.53 : 0.31)
        }
    nodes = s.stars.map((x) => {
      const i = x.id,
        k = info(x),
        c = k.owner,
        o = group(world),
        core = i === 0
      const old = known && k.turn !== s.turn,
        home = c && s.nations[c].home === i && (!fog || fog == c)
      const color = old ? '#5b7193' : colors[c] || (core ? '#ffb35c' : '#a5c8ed')
      o.position.copy(position(i))
      const spectrum = spectra[x.kind],
        hole = x.kind === '黑洞'
      const light = old ? color : spectrum?.[0] || color
      const r = spectrum
        ? spectrum[1] * (core ? 1 : scale) * (home ? 1.23 : 1)
        : core
          ? 0.58
          : home
            ? 0.315
            : c
              ? 0.235
              : old
                ? 0.095
                : 0.164
      const body = group(o)
      const star = hole ? blackHole(body, r) : globe(body, r, light, i + 1, 1)
      const glow = halo(body, light, r * (hole ? 7 : 11), 0.8)
      if (hole) glow.scale.setScalar(6 * r)
      const ray = halo(body, light, 1, hole ? 0.13 : 0.53)
      ray.scale.set(r * 15, r * 0.62, 1)
      if (x.kind === '中子星') {
        for (const sign of [1, -1]) {
          const jetH = r * 7.8
          const jet = mesh(
            body,
            new T.ConeGeometry(r * 0.62, jetH, 24, 1, true),
            new T.ShaderMaterial({
              vertexShader:
                'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
              fragmentShader: `
                varying vec2 vUv;
                varying vec3 vN;
                varying vec3 vV;
                uniform vec3 col;
                void main(){
                  float edge = pow(abs(dot(vN, vV)), 1.6);
                  float tip = smoothstep(0., 0.14, vUv.y);
                  float base = 1. - smoothstep(0.68, 1., vUv.y);
                  float core = mix(0.6, 1.0, edge);
                  float alpha = edge * tip * base * 0.58;
                  vec3 c = mix(col, vec3(0.92, 0.99, 1.), edge * 0.55) * core;
                  gl_FragColor = vec4(c, alpha);
                }`,
              uniforms: { col: { value: new T.Color(light) } },
              transparent: true,
              blending: T.AdditiveBlending,
              depthWrite: false,
              side: T.DoubleSide,
            }),
          )
          jet.position.set(sign * r * 1.65, sign * r * 3.5, 0)
          jet.rotation.z = (sign === 1 ? 0 : Math.PI) - 0.44
        }
      }
      const radius = Math.max(r * 1.6, 0.34 * scale)
      const circle = ring(body, radius, color, old ? 0.15 : c ? 0.88 : 0.18)
      circle.visible = !hole || !!c
      if (s.core && i === 0) {
        for (let k = 0; k < 3; k++) {
          const angle = k * Math.PI * 2 / 3
          ring(body, radius * 1.42, '#ffd276', k < s.core.days ? 1 : 0.42, angle, angle + 1.94)
        }
      }
      const select = ring(o, Math.max(r * 2.3, 0.72), '#ffebb6', 0.93)
      if (home)
        for (let v = 0; v < 4; v++) ring(body, radius * 1.35, color, 0.93, v * 1.571, v * 1.571 + 0.97)
      const near = group(o)
      const count = old ? 0 : known ? k.works : x.works.length
      for (let j = 0; j < Math.min(6, count + (home ? 1 : 0)); j++) {
        const dock = station(near, color)
        dock.scale.setScalar(0.39)
        dock.position.set(0.8 * Math.cos(j * 2), 0.08, 0.8 * Math.sin(j * 2))
      }
      const tag = document.createElement('button')
      tag.className = 'tag' + (core ? ' nucleus' : '') + (home ? ' capital' : '') + (old ? ' shadow' : '')
      tag.style.setProperty('--c', color)
      tag.textContent = (s.core && i === 0 ? '◆ 银心 · ' : home ? '✦ ' : '') + x.name
      const qty = old
        ? 0
        : known
          ? Object.values(k.ships).reduce((a, b) => a + b, 0)
          : s.ships.filter((f) => f.at === i).length
      if (qty) {
        const b = document.createElement('b')
        b.textContent = '▴ ' + qty
        tag.append(b)
      }
      tag.onclick = () => onSelect(i)
      labels.append(tag)
      tag.title = x.name + (x.kind ? ' · ' + x.kind : '')
      return {
        i,
        o,
        tag,
        star,
        body,
        home,
        glow,
        select,
        near,
        planets: null,
        r,
        old,
        x,
        owner: c,
        priority: home ? 5 : core || ['太阳系', '天津四'].includes(x.name) ? 4 : c ? 3 : qty ? 2 : 1,
        halfWidth: core ? 78 : 12 + (x.name.length + (home ? 1 : 0)) * 8 + (qty ? 16 : 0),
      }
    })
    labelOrder = nodes.slice().sort((a, b) => b.priority - a.priority)
    realms = []
    for (const c of players) {
      const land = new Set(nodes.filter((n) => n.owner === c && !n.old).map((n) => n.i))
      while (land.size) {
        const group = [land.values().next().value]
        land.delete(group[0])
        for (const i of group) for (const j of nodes[i].x.links) if (land.delete(j)) group.push(j)
        const tag = document.createElement('button')
        const { prefix, nick, crest } = data.identities[c]
        tag.className = 'realm'
        tag.dataset.act = 'nation'
        tag.dataset.key = c
        tag.style.setProperty('--c', colors[c])
        tag.innerHTML = crest + '<span><strong></strong><small></small></span>'
        const clean = (() => {
          const last = (prefix || '').split('/').pop()
          const i = last.indexOf(':')
          if (i > 0) {
            const after = last.slice(i + 1)
            if (after && !/^\d/.test(after)) return after
          }
          return last
        })()
        tag.querySelector('strong').textContent = nick
        tag.querySelector('small').textContent =
          clean.length > 32 ? clean.slice(0, 20) + '…' + clean.slice(-11) : clean
        tag.title = nick + ' · ' + clean
        tag.setAttribute('aria-label', tag.title)
        labels.append(tag)
        realms.push({ group, tag })
      }
    }
    realms.sort((a, b) => b.group.length - a.group.length)
    const seen = new Set()
    realms = realms.filter(({ tag }) => {
      if (seen.has(tag.dataset.key)) {
        tag.remove()
        return false
      }
      seen.add(tag.dataset.key)
      return true
    })
    diploGroup = group(world)
    diploGroup.visible = params.diplomacy
    diploTags = []
    diploWarMats = []
    const seatPos = (c) => {
      const h = s.nations[c]?.home
      if (h != null && nodes[h]) return nodes[h].o.position.clone()
      const owned = nodes.filter((n) => n.owner === c)
      if (!owned.length) return null
      const avg = V()
      for (const n of owned) avg.add(n.o.position)
      return avg.divideScalar(owned.length)
    }
    const addArc = (pairKey, kind) => {
      if (!pairKey || pairKey.length < 2) return
      const [a, b] = [pairKey[0], pairKey[1]]
      if (!s.nations[a] || !s.nations[b] || s.nations[a].dead || s.nations[b].dead) return
      const p1 = seatPos(a),
        p2 = seatPos(b)
      if (!p1 || !p2) return
      const isWar = kind === 'war'
      const hex = isWar ? '#ff5a6b' : '#38d9a9'
      const mid = p1.clone().add(p2).multiplyScalar(0.5)
      mid.y += isWar ? 3.2 : 2.3 + Math.min(2.2, p1.distanceTo(p2) * 0.1)
      const curve = new T.QuadraticBezierCurve3(p1, mid, p2)
      const mat = new T.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: isWar ? 0.9 : 0.8,
        depthWrite: false,
      })
      if (isWar) diploWarMats.push(mat)
      mesh(diploGroup, new T.TubeGeometry(curve, 36, isWar ? 0.068 : 0.056, 8, false), mat)
      for (const x of s.stars)
        for (const j of new Set(x.links))
          if (j > x.id) {
            const oa = info(x).owner,
              ob = info(s.stars[j]).owner
            if ((oa === a && ob === b) || (oa === b && ob === a)) {
              const fm = new T.MeshBasicMaterial({
                color: hex,
                transparent: true,
                opacity: isWar ? 0.88 : 0.72,
                depthWrite: false,
              })
              if (isWar) diploWarMats.push(fm)
              const lc = new T.LineCurve3(position(x.id), position(j))
              mesh(diploGroup, new T.TubeGeometry(lc, 1, isWar ? 0.055 : 0.042, 6, false), fm)
            }
          }
      const btn = document.createElement('button')
      btn.className = 'diplo-tag ' + kind
      btn.dataset.open = isWar ? 'log' : 'mail'
      btn.textContent = isWar ? '交战' : '结盟'
      btn.title =
        (data.identities[a]?.nick || a) +
        (isWar ? ' ⚔ ' : ' — ') +
        (data.identities[b]?.nick || b)
      btn.hidden = !params.diplomacy
      labels.append(btn)
      diploTags.push({ pos: curve.getPoint(0.5), tag: btn })
    }
    for (const p of s.allies || []) addArc(p, 'ally')
    for (const p of s.wars || []) addArc(p, 'war')
    const events = data.visible || s.events
    moves = events.filter((e) => e.kind === 'move')
    battles = events.filter((e) => e.kind === 'battle')
    for (const x of s.stars) {
      const k = info(x)
      if (known && k.turn !== s.turn) continue
      for (const [index, c] of Object.keys(colors).entries()) {
        const units = known ? k.ships[c] || 0 : s.ships.filter((f) => f.of === c && f.at === x.id).length
        if (!units) continue
        const g = group(world),
          size = Math.min(4, 1 + Math.floor(units / 3))
        for (let l = 0; l < size; l++) {
          const design = s.ships.filter((f) => f.of === c && f.at === x.id)[l]
          const hull = ship(g, colors[c], design?.stats)
          hull.scale.setScalar(l ? 0.53 : 0.82)
          hull.position.set((l % 2 ? 1 : -1) * Math.ceil(l / 2) * 0.36, 0, -l * 0.25)
        }
        const at = position(x.id),
          a = Math.atan2(-at.x, -at.z) + 0.42 + index * 0.15
        const dst = at.clone().add(V(Math.sin(a) * 1.05, 0.26, Math.cos(a) * 1.05))
        g.position.copy(dst)
        g.rotation.y = a
        fleetGroups.push({ g, dst, a, at: x.id, c, units })
      }
    }
    for (const e of moves) {
      const a = position(e.src),
        b = position(e.at),
        obj = ship(world, colors[e.c])
      obj.scale.setScalar(0.88)
      const trail = line(world, [a, b], colors[e.c], 0.85)
      obj.position.copy(a)
      obj.lookAt(b)
      effects.push({ a, b, obj, trail, type: 'move' })
    }
    for (const e of battles) {
      const g = group(world)
      g.position.copy(position(e.at))
      g.position.y += 0.38
      const combatants = []
      for (let i = 0; i < e.participants.length; i++) {
        const a = ship(g, colors[e.participants[i]]),
          theta = (i * 2 * Math.PI) / e.participants.length
        a.position.set(-Math.cos(theta) * 1.31, 0.04, Math.sin(theta) * 1.31)
        a.lookAt(g.position)
        combatants.push(a)
        const impact = halo(a, colors[e.participants[i]], 0.96, 0)
        impact.position.z = 0.31
        a.userData.impact = impact
      }
      const beam = line(g, [V(-1.18, 0.04, 0), V(1.18, 0.04, 0)], '#ffedb8')
      const shot = halo(g, '#fff1be', 0.61, 1)
      const wave = ring(g, 1, '#ffb557', 0.92)
      const blast = halo(g, '#ffa647', 3, 1)
      effects.push({
        type: 'battle',
        g,
        beam,
        blast,
        shot,
        wave,
        combatants,
        e,
        lost: Object.values(e.lost).reduce((a, b) => a + b, 0),
      })
    }
  }
  function focus(i, level = 3.9) {
    if (!nodes[i]) return
    pick = i
    goal.copy(nodes[i].o.position)
    aim =
      level === 4.8 && nodes[i].x.name === '太阳系'
        ? clamp(
            ((W - (W > 800 ? document.getElementById('drawer').offsetWidth + 24 : 0)) * half) /
              (6.25 * H),
            2.6,
            4.6,
          )
        : level
  }
  function home() {
    goal.set(0, 0, 0)
    aim = 1
    pick = null
    yaw = 0
    rotated = false
    pitch = base
  }
  function scroll(f) {
    aim = clamp(aim * f, 0.78, 14)
    if (aim <= 1.02) goal.set(0, 0, 0)
  }
  function project(p) {
    const v = p.clone().project(cam)
    return [((1 + v.x) * W) / 2, ((1 - v.y) * H) / 2]
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      onDrag()
      if (e.deltaY < 0) {
        const v = V((e.clientX / W) * 2 - 1, 1 - (e.clientY / H) * 2, 0).unproject(cam)
        const ray = cam.getWorldDirection(V())
        v.addScaledVector(ray, -v.y / ray.y)
        goal.lerp(v, 0.15)
      }
      scroll(Math.exp(-clamp(e.deltaY, -90, 90) * 0.0035))
    },
    { passive: false },
  )
  const fingers = new Map()
  let drag
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId, [e.clientX, e.clientY])
    drag = { x: e.clientX, y: e.clientY, d: 0, rotate: e.button === 2 || e.shiftKey }
  }
  canvas.onpointermove = (e) => {
    if (!drag || !fingers.has(e.pointerId)) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    drag.d += Math.abs(dx) + Math.abs(dy)
    const dist = () => {
      const [a, b] = [...fingers.values()]
      return Math.hypot(a[0] - b[0], a[1] - b[1])
    }
    if (fingers.size === 2) {
      const before = dist()
      fingers.set(e.pointerId, [e.clientX, e.clientY])
      scroll(dist() / Math.max(before, 1))
    } else if (drag.rotate) {
      rotated = true
      yaw -= dx * 0.007
      pitch = clamp(pitch + dy * 0.005, 0.24, 1.5)
    } else {
      const t = (2 * half) / H / zoom,
        cs = Math.cos(yaw),
        sn = Math.sin(yaw),
        z = dy / Math.sin(pitch)
      goal.add(V(-dx * cs - z * sn, 0, dx * sn - z * cs).multiplyScalar(t))
      goal.x = clamp(goal.x, -16, 16)
      goal.z = clamp(goal.z, -16, 16)
    }
    if (drag.d > 4) onDrag()
    drag.x = e.clientX
    drag.y = e.clientY
  }
  canvas.onpointerup = (e) => {
    fingers.delete(e.pointerId)
    if (drag && drag.d < 5 && !drag.rotate) {
      const list = nodes
        .map(({ o }, i) => {
          const [x, y] = project(o.position)
          return [Math.hypot(e.clientX - x, e.clientY - y), i]
        })
        .sort((a, b) => a[0] - b[0])
      if (list.length && list[0][0] < Math.max(22, zoom * 9)) onSelect(list[0][1])
    }
    drag = null
  }
  canvas.onpointercancel = () => {
    drag = null
    fingers.clear()
  }
  let last = 0
  function frame(now) {
    requestAnimationFrame(frame)
    if (document.hidden || now - last < 22) return
    const dt = Math.min(0.09, (now - last) / 1000)
    last = now
    age += dt * rate
    clock += dt
    const smoothing = 1 - Math.exp(-dt * 7)
    zoom += (aim - zoom) * smoothing
    center.lerp(goal, smoothing)
    const open = document.body.classList.contains('open')
    const railWidth =
      W > 800 && !document.body.classList.contains('rail-collapsed')
        ? document.getElementById('rail').offsetWidth
        : 0
    rail += (railWidth - rail) * smoothing
    depth = half / zoom
    const aspect = W / H,
      offset = open && W > 800 ? document.getElementById('drawer').offsetWidth + 24 : 0
    inset += (offset - inset) * smoothing
    const available = Math.max(250, W - inset - rail)
    const fit = Math.max((17.45 * H) / available, 10)
    const far = clamp(2 - zoom, 0, 1)
    depth += ((fit - half) * far) / zoom
    if (pick !== null && W > 800) {
      // Leave room for the local system between the two open panels.
      depth = Math.max(depth, ((nodes[pick]?.x.name === '太阳系' ? 3.1 : 1.85) * H) / available)
    }
    if (!drag && aim <= 1.02 && !rotated) {
      base = Math.asin(clamp(fit * 0.051, 0.48, 0.94))
      pitch += (base - pitch) * smoothing
    }
    cam.left = -depth * aspect
    cam.right = depth * aspect
    cam.top = depth
    cam.bottom = -depth
    cam.setViewOffset(
      W,
      H,
      (inset - rail) / 2,
      open && W <= 800 && zoom > 1.8 ? H * 0.2 : -14 * far,
      W,
      H,
    )
    cam.position
      .copy(center)
      .addScaledVector(
        V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)),
        55,
      )
    cam.lookAt(center)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    if (world) {
      region.visible = params.borders && zoom < 3.3
      links.visible = params.lanes && zoom < 3.3
      if (diploGroup) diploGroup.visible = params.diplomacy
      if (params.diplomacy && diploWarMats.length) {
        const pulse = 0.65 + 0.3 * Math.sin(clock * 4.5)
        for (const m of diploWarMats) m.opacity = pulse
      }
      for (const { pos, tag } of diploTags) {
        if (!params.diplomacy) {
          tag.hidden = true
          continue
        }
        const [dx, dy] = project(pos)
        tag.hidden = dx < 0 || dx > W || dy < 0 || dy > H
        if (!tag.hidden)
          tag.style.transform =
            'translate(' + Math.round(dx) + 'px,' + Math.round(dy) + 'px) translate(-50%,-50%)'
      }
      disc.rotation.z = 0.18 + clock * 0.0014
      disc.material.opacity = 0.38 * clamp(2.75 - zoom, 0, 1)
      disc.visible = disc.material.opacity > 0
      orbitDust.rotation.y = clock * 0.012
      orbitDust.children[0].material.size = W <= 800 ? 0.68 : 1.14
      const used = []
      const order =
        pick != null && nodes[pick]
          ? [nodes[pick], ...labelOrder.filter((n) => n.i !== pick)]
          : labelOrder
      const positions = nodes.map((n) => {
        const farSize = n.i === 0 ? 0.68 : n.home ? 0.72 : 0.46
        n.body.scale.setScalar(1 - (1 - farSize) * far)
        return [...project(n.o.position), (n.r * n.body.scale.x * H * 0.5) / depth]
      })
      routes.draw(
        positions,
        moves,
        battles,
        fleetGroups,
        colors,
        clock,
        zoom,
        params.ships && !params.diplomacy,
        used,
      )
      const top = W <= 800 ? 106 : 90
      const overview = params.realms && zoom < 1.65
      const left = rail,
        right = W - inset
      for (const { group, tag } of realms) {
        if (!overview) {
          tag.hidden = true
          continue
        }
        const visible = group
          .map((i) => positions[i])
          .filter(([x, y]) => x > left && x < right && y > top && y < H)
        if (!visible.length) {
          tag.hidden = true
          continue
        }
        const cx = visible.reduce((a, p) => a + p[0], 0) / visible.length
        const cy = visible.reduce((a, p) => a + p[1], 0) / visible.length
        const w = W <= 800 ? 39 : 60,
          h = W <= 800 ? 18 : 33
        let best,
          score = Infinity
        for (const [x, y, r] of visible) {
          for (const dy of [-1, 1, -2, 2]) {
            const px = clamp(x, left + w + 4, right - w - 4),
              py = y + dy * (r + h + 5)
            if (py < top + h || py > H - h - 62) continue
            let cost =
              Math.hypot(px - cx, py - cy) * (W <= 800 ? 3 : 1) + Math.abs(dy) * 30 + (dy > 0 ? 5 : 0)
            if (used.some(([a, b, l]) => Math.abs(px - a) < w + l && Math.abs(py - b) < h * 2 + 3))
              cost += 5000
            if ((py < top + 78 && (px < 320 + w || px > W - 130 - w)) || (py > H - 150 && px < 260 + w))
              cost += 280
            for (const [a, b, l] of positions)
              if (Math.abs(px - a) < w + l && Math.abs(py - b) < h + l) cost += W <= 800 ? 32 : 140
            if (cost < score) {
              score = cost
              best = [px, py, w]
            }
          }
        }
        tag.hidden = !best || score >= 5000
        if (!tag.hidden) {
          used.push(best)
          tag.style.transform =
            'translate(' + Math.round(best[0]) + 'px,' + Math.round(best[1]) + 'px) translate(-50%,-50%)'
        }
      }
      for (const n of order) {
        const i = n.i
        const [x, y, radius] = positions[i]
        const w = n.halfWidth * (W <= 800 ? 0.81 : 1)
        const height = W <= 800 ? 21 : 25
        const contested = battles.some((e) => e.at === i)
        const shift = radius + (i === 0 || contested ? 16 : 6) + height / 2
        const fits = (py) =>
          py > top + height / 2 &&
          py < H - 58 &&
          !used.some(([xx, yy, ww]) => Math.abs(x - xx) < w + ww && Math.abs(py - yy) < height + 10) &&
          !positions.some(
            ([xx, yy, rr], j) =>
              j !== i && Math.abs(x - xx) < w + rr && Math.abs(py - yy) < height / 2 + rr,
          )
        const landmark = W > 800 && (n.home || n.priority === 4)
        const border = !n.owner && zoom >= 0.94 && (nodes.length < 42 || n.priority >= 2)
        const show = !overview || i === 0 || landmark || border || i === pick
        const anchors = [y - shift, y + shift]
        if (i === 0 && W > 800) anchors.push(y - shift - 34, y + shift + 34)
        const py = params.names && show && x > left + w && x < right - w ? anchors.find(fits) : undefined
        n.tag.hidden = py === undefined
        if (!n.tag.hidden) {
          used.push([x, py, w])
          n.tag.style.transform =
            'translate(' + Math.round(x) + 'px,' + Math.round(py) + 'px) translate(-50%,-50%)'
        }
        n.select.visible = i === pick
        n.star.rotation.y = clock * 0.07
        if (n.star.userData.disc) n.star.userData.disc.material.uniforms.t.value = clock
        n.glow.material.opacity = n.old ? 0.26 : 0.9 + 0.08 * Math.sin(clock * 1.8 + i)
        n.near.visible =
          zoom > 1.85 &&
          (pick === null ? Math.abs(x - W / 2) < W * 0.27 && Math.abs(y - H / 2) < H * 0.3 : i === pick)
        if (n.near.visible && !n.planets) n.planets = populate(n.near, n.r, n.x)
        if (n.near.visible)
          n.planets.forEach((p, j) => {
            p.rotation.y = i + j * 2 + (clock * 0.17) / (1 + j)
            p.children[0].rotation.y = clock * 0.17
          })
      }
      for (const { g, dst, a, at, c } of fleetGroups) {
        g.visible =
          params.ships &&
          zoom > 1.65 &&
          !(
            age < 5.35 &&
            effects.some((x) => x.type === 'battle' && x.e.at === at && x.e.participants.includes(c))
          )
        g.position.y = dst.y + 0.07 * Math.sin(clock * 1.6 + a)
        g.rotation.y = a + 0.09 * Math.sin(clock * 0.64 + a)
      }
      for (const e of effects) {
        if (e.type === 'move') {
          e.obj.visible = e.trail.visible = params.ships && zoom > 1.65 && age < 2.35
          e.obj.position.lerpVectors(e.a, e.b, clamp(age / 2.3, 0, 1))
          e.obj.position.y += 0.38
          e.trail.material.opacity = 0.7 * (1 - age / 2.35)
        } else {
          e.g.visible = params.ships && zoom > 1.65 && age > 1.65 && age < 5.35
          const step = clamp((age - 1.65) / 3.7, 0, 1),
            phase = (step * 9) % 1
          const hit = e.combatants.findIndex((a, k) => e.e.lost[e.e.participants[k]])
          e.beam.visible = phase < 0.46 && step < 0.78
          e.shot.visible = step < 0.78
          e.shot.position.x = (phase - 0.5) * 2.47 * (Math.floor(step * 9) % 2 ? 1 : -1)
          e.blast.position.copy(e.combatants[Math.max(0, hit)].position)
          e.blast.material.opacity = e.lost ? Math.max(0, 1 - Math.abs(step - 0.74) * 6) : 0
          e.wave.position.copy(e.blast.position)
          e.wave.visible = step > 0.66 && hit !== -1
          e.wave.scale.setScalar((step - 0.66) * 4)
          e.wave.material.opacity = 1 - (step - 0.66) * 3
          e.combatants.forEach((unit, k) => {
            const c = e.e.participants[k]
            unit.visible = !(step > 0.75 && e.e.lost[c] >= e.e.forces[c])
            unit.userData.impact.material.opacity = step < 0.75 ? 0.48 * Math.pow(1 - phase, 3) : 0
            unit.position.y = 0.07 * Math.sin(k + step * 17)
            unit.rotation.z = 0.12 * Math.sin(k + step * 8)
          })
        }
      }
    }
    renderer.render(scene, cam)
  }
  requestAnimationFrame(frame)
  return { load, focus, home, scroll, params, setRate: (v) => (rate = v) }
}
