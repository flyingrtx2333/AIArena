import { warship } from './shipyard.js'
import { cosmos } from './cosmos.js'
import { battleSite } from './director.js'
import { createSystem } from './system.js'
import { createRoutes } from './routes.js'
import * as T from '../../three.module.min.js'
import { realmColors } from './realm-colors.js'
export const colors = {}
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
const starShader = noise + `
  varying vec3 pos, n;
  uniform vec3 tint;
  uniform float seed;
  void main() {
    vec3 p=normalize(pos);
    float a=fb(p*8.+seed);
    float cells=fb(p*21.+3.1*a);
    float center=pow(abs(n.z),.55);
    vec3 light=mix(tint*tint,tint,.38+cells*.61);
    float granules=smoothstep(.24,.72,cells+.38*(a-.5));
    vec3 color=light*(.54+.64*granules+.47*center)+vec3(.36*center+.18*granules);
    gl_FragColor=vec4(color,1.);
  }`
const territoryShader = (count) =>
  noise +
  [
    'varying vec2 v;uniform vec3 pts[' + count + '];uniform vec3 dyes[9];uniform vec3 change[' + count + '];',
    'void main(){vec2 q=(v-.5)*vec2(38.,-38.);float w=fb(vec3(q*.65,1.1));q+=vec2(w-.5,fb(vec3(q*.65,7.1))-.5)*1.65;',
    'float a=100.,b=100.;vec3 col=vec3(0.),other=vec3(0.);int nearId=0;',
    'for(int i=0;i<' +
      count +
      ';i++){float d=distance(q,pts[i].xy);if(d<a){b=a;other=col;nearId=i;a=d;col=dyes[int(pts[i].z)];}else if(d<b){b=d;other=dyes[int(pts[i].z)];}}',
    'vec3 status=change[nearId];float wave=clamp(status.y*6.4-.6, -.6,5.8)-a;',
    'float f=smoothstep(-.48,.48,wave);float pulse=1.-smoothstep(.0,.28,abs(wave));',
    'col=mix(dyes[int(status.x)],col,f);col*=mix(1.,status.z,f);',
    'if(length(col)<.01||a>4.55)discard;',
    'float diff=length(other-col)<.02?3.:.5*(b-a);float edge=min(diff,' +
      (count < 33 ? '4.4' : '3.12') +
      '-a);if(edge<-.1) discard;',
    'float line=1.-smoothstep(0.,clamp(fwidth(edge)*1.35,.04,.09),abs(edge));',
    'float m=(.13+w*.06+.14*exp(-edge*3.))*smoothstep(-.05,.05,edge)+.88*line;',
    'gl_FragColor=vec4(col,m+pulse*.42);}',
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
function globe(parent, r, c, seed) {
  return mesh(
    parent,
    new T.SphereGeometry(r, 52, 36),
    new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: starShader,
      uniforms: { tint: { value: new T.Color(c) }, seed: { value: seed } },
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
  // Project the spin axis into the camera plane. Two bent images of the
  // far side wrap the opaque shadow, even when viewed nearly edge-on.
  const disc = mesh(parent, new T.PlaneGeometry(9, 9), new T.ShaderMaterial({
    vertexShader: `
      varying vec2 point;
      varying float tilt;
      void main() {
        vec3 axis=mat3(viewMatrix)*normalize(vec3(.17,.87,-.46));
        tilt=clamp(abs(axis.z),.105,.99);
        vec2 y=normalize(axis.xy+vec2(1e-5));
        point=vec2(dot(position.xy,vec2(y.y,-y.x)),dot(position.xy,y));
        vec4 center=modelViewMatrix[3];
        // Draw the near stream in front of the shadow, preserving its angular size.
        float radius=length(modelViewMatrix[0].xyz);
        float scale=radius*inversesqrt(max(.25,1.-pow(radius/max(.01,-center.z),2.)));
        gl_Position=projectionMatrix*(center+vec4(position.xy*scale,0.,0.));
        vec4 front=projectionMatrix*(center+vec4(0.,0.,radius*1.01,0.));
        gl_Position.z=front.z/max(front.w,.01)*gl_Position.w;
      }`,
    fragmentShader: noise + `
      varying vec2 point;
      varying float tilt;
      uniform float t;
      void main() {
        float r=length(point);
        float x=point.x, y=point.y;
        float aa=max(fwidth(r),.002);
        float bend=1.-smoothstep(.17,.95,tilt);
        float side=clamp(x/max(r,.01),-1.,1.);
        // Direct disc, lensed counter-image and narrow photon ring.
        float d=length(vec2(x,y/tilt));
        float rad=abs(r-1.035);
        float ring=exp(-rad/(.013+.55*aa));
        float lensWidth=y>0.?.28:.084;
        float lensR=1.065+lensWidth*(1.-side*side);
        float lens=exp(-abs(r-lensR)/(lensWidth+.012))*bend;
        float a=atan(y/tilt,x+1e-6);
        float u=mix(d,1.+rad*4.,smoothstep(1.6,3.,d)*bend);
        float phase=a+u*1.15-t*.85/(u+.25);
        float flow=fb(vec3(cos(phase)*1.7,sin(phase)*1.7,u*9.));
        float threads=ns(vec3(cos(phase),sin(phase),u*56.+flow*3.));
        float streams=.35+.98*flow+.41*(threads-.5)*(1.-smoothstep(.016,.09,aa));
        float film=exp(-.89*max(0.,d-1.1))*(1.-smoothstep(2.84,4.46,d));
        float shoulder=exp(-abs(y)/.095-abs(x)*.56)*bend;
        float brightness=(film*.75+lens*.87+shoulder*.53)*streams*(1.+side*.52*bend);
        // The foreground of the disc crosses the shadow at low inclinations.
        float h=y+tilt*(1.79-.18*x*x);
        float strip=abs(h)/(.022+.22*tilt+aa);
        float front=exp(-strip)*bend*(1.-smoothstep(1.,3.65,abs(x)));
        float knots=ns(vec3(x-t*.35,h*39.,t*.1));
        front*=.48+knots*1.22+.53*exp(-strip*3.);
        vec3 hue=mix(vec3(1.,.28,.072),vec3(1.,.83,.51),exp(-.82*rad));
        vec3 col=hue*brightness+vec3(1.,.92,.8)*(ring*1.95+.22*brightness*brightness);
        col*=smoothstep(.989,1.011,r);
        col+=front*vec3(1.86,1.17,.64)*(.95+.21*x);
        float mask=max(exp(-max(0.,r-1.18)*2.4),smoothstep(.0,.42,brightness));
        gl_FragColor=vec4(1.-exp(-col*vec3(2.28,1.85,1.42)),max(mask,min(1.,front*4.)));
      }`,
    uniforms: { t: { value: 0 } },
    transparent: true, depthWrite: false,
  }))
  disc.scale.setScalar(r)
  hole.userData.disc = disc
  return hole
}
function dispose(obj) {
  obj.traverse((o) => {
    if (o.isInstancedMesh) o.dispose()
    if (!o.isSprite) o.geometry?.dispose()
    o.material?.dispose()
  })
  obj.removeFromParent()
}
// A contested route has two legs. Only surviving ships fly the second leg.
function convoy(world, move, from, to, hullFor, phase = '') {
  const color = colors[move.c]
  const axis = to.clone().sub(from)
  const normal = V(-axis.z, 0, axis.x).normalize()
  const high = from
    .clone()
    .lerp(to, 0.5)
    .addScaledVector(normal, Math.min(1.9, axis.length() * 0.4))
  if (phase) high.copy(from).lerp(to, 0.5)
  else high.y += 1.18
  const arc = new T.QuadraticBezierCurve3(from, high, to)
  const root = group(world)
  const craft = []
  for (let i = 0; i < Math.min(move.num, 7); i++) {
    const wing = group(root)
    wing.add(hullFor(move.c, move.ship_ids?.[i]))
    const engine = halo(wing, color, 0.58, 1)
    engine.position.x = -0.32
    halo(wing, color, 0.74, 0.33)
    craft.push(wing)
  }
  const wake = line(root, arc.getPoints(40), color, 0.94)
  return (time, enabled) => {
    const u = phase === 'out' ? (time - 3.65) / 1.65 : time / (phase ? 1.5 : 3.05)
    root.visible = enabled && u >= 0 && u < 1
    if (!root.visible) return
    const p = 0.08 + 0.86 * T.MathUtils.smootherstep(u, 0, 1)
    const head = Math.round(40 * p)
    wake.geometry.setDrawRange(Math.max(0, head - 11), Math.min(12, head + 1))
    for (const [i, wing] of craft.entries()) {
      const row = Math.ceil(i / 2)
      const t = clamp(p - (row * 0.48) / Math.max(axis.length(), 2), 0, 1)
      const direction = arc.getTangent(t)
      wing.position.copy(arc.getPoint(t)).addScaledVector(normal, (i % 2 ? 1 : -1) * row * 0.31)
      wing.rotation.y = Math.atan2(-direction.z, direction.x)
      wing.rotation.z = Math.asin(direction.y)
      if (i) wing.scale.setScalar(0.74)
    }
    return craft[0].position
  }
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
  const local = createSystem({ renderer, halo, blackHole, spectra, colors })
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
    diploGroup = null,
    diploTags = [],
    diploWarMats = [],
    links,
    region,
    world,
    preview = null,
    moves = [],
    battles = [],
    clock = 0,
    elapsed = 0,
    rate = 1,
    stopped = false,
    arrive = null,
    centers = new Map(),
    convoys = [],
    captures = [],
    badges = [],
    notices = [],
    broadcast = null,
    span = 5.5
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const center = V(),
    goal = V()
  let zoom = 1,
    aim = 1,
    yaw = 0,
    rotated = false,
    pitch = 0.6,
    base = 0.6,
    depth = 10,
    W,
    H,
    half
  const backdrop = cosmos(scene, true)
  // Recalculate the screen space occupied by floating controls only when their layout changes.
  const controls = document.querySelectorAll(
    'header, #nav, #views, #zoom, #immersive, #diplo-legend, #command, #result, #drawer, #broadcast, #encounter, footer',
  )
  let mobileEncounter = false,
    occluded = []
  function measureUI() {
    mobileEncounter = !!document.getElementById('encounter').offsetWidth
    occluded = Array.from(controls, (el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)
  }
  const observer = new ResizeObserver(measureUI)
  for (const el of controls) observer.observe(el)
  // Short panels leave space for names and fleet markers below their last row.
  const blocked = (x, y, w, h) =>
    x - w < 4 || x + w > W - 4 || y - h < 6 || y + h > H - 6 ||
    occluded.some(
      (r) => x + w > r.left - 6 && x - w < r.right + 6 && y + h > r.top - 6 && y - h < r.bottom + 6,
    )

  function resize() {
    W = innerWidth
    H = innerHeight
    measureUI()
    // Keep 2× displays sharp without allocating an unbounded MSAA buffer on ultrawide screens.
    renderer.setPixelRatio(Math.min(Math.max(1.25, devicePixelRatio), 2.5, Math.sqrt(6800000 / (W * H))))
    renderer.setSize(W, H, false)
    routes.resize(W, H, renderer.getPixelRatio())
    half = Math.max((16.8 * H) / W, 9.1)
    base = Math.asin(clamp(half * 0.052, 0.49, 0.94))
    if (aim < 1.1) pitch = base
  }
  resize()
  window.addEventListener('resize', resize)
  function load(data, fog) {
    preview = null
    elapsed = 0
    stopped = false
    arrive = null
    if (world) dispose(world)
    labels.replaceChildren()
    world = group(scene)
    fleetGroups = []
    const s = data.state,
      known = fog ? s.nations[fog].known : null
    broadcast = data.shot
    span = data.span || 5.5
    const info = (x) => (known ? known[x.id] || {} : x)
    const outdated = x => known && info(x).turn !== s.turn
    const position = (i) => V(...s.stars[i].p)
    const players = Object.keys(s.nations)
    const sovereign = c => data.identities[c]?.bloc?.[0] || c
    const regionId = c => players.indexOf(sovereign(c)) + 1
    for (const k of Object.keys(colors)) delete colors[k]
    Object.assign(colors, realmColors(s))
    local.load(data, fog)
    const dyes = Array.from({ length: 9 }, (_, i) => new T.Color(colors[players[i - 1]] || 0))
    const scale = Math.min(1, Math.sqrt(36 / s.stars.length))
    region = mesh(
      world,
      new T.PlaneGeometry(38, 38),
      new T.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: territoryShader(s.stars.length),
        uniforms: {
          pts: { value: s.stars.map((x) => V(x.p[0], x.p[2], regionId(info(x).owner))) },
          dyes: { value: dyes },
          change: {
            value: s.stars.map((x) =>
              V(regionId(info(x).owner), 1, outdated(x) ? 0.16 : broadcast?.isolated.includes(x.id) ? 0.34 : 1),
            ),
          },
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
            same = c && sovereign(info(s.stars[j]).owner) === sovereign(c)
          const dim = outdated(x) || outdated(s.stars[j])
          line(links, [position(x.id), position(j)], same ? '#ced6ee' : '#aec7ed', dim ? 0.15 : same ? 0.69 : 0.53)
        }
    nodes = s.stars.map((x) => {
      const i = x.id,
        k = info(x),
        c = k.owner,
        o = group(world),
        core = i === 0
      const old = outdated(x),
        unknown = old && k.turn == null,
        home = c && s.nations[c].home === i && (!fog || fog == c)
      const color = old ? '#5b7193' : colors[c] || (core ? '#ffb35c' : '#a5c8ed')
      o.position.copy(position(i))
      const spectrum = spectra[x.kind],
        hole = x.kind === '黑洞'
      const light = old ? color : spectrum?.[0] || color
      const r = old && !hole ? (unknown ? 0.072 : 0.12) : spectrum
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
      const star = hole ? blackHole(body, r) : globe(body, r, light, i + 1)
      const glow = halo(body, light, r * (hole ? 7 : 11), old ? 0.2 : 0.8)
      if (hole) glow.scale.setScalar(6 * r)
      const ray = halo(body, light, 1, old ? 0 : hole ? 0.13 : 0.53)
      ray.scale.set(r * (home ? 25 : 19), r * .52, 1)
      if (!old && x.kind === '中子星') {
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
      if (!old && home) {
        const spike = halo(body, light, 1, .53)
        spike.scale.set(r * .49, r * 12, 1)
      }
      const radius = Math.max(r * 1.6, 0.34 * scale)
      const circle = ring(body, radius, color, old ? 0.15 : c ? 0.88 : 0.18)
      circle.visible = !hole || !!c
      if (home)
        for (let v = 0; v < 4; v++) ring(body, radius * 1.35, color, 0.93, v * 1.571, v * 1.571 + 0.97)
      const tag = document.createElement('button')
      tag.className = 'tag' + (core ? ' nucleus' : '') + (home ? ' capital' : '') + (old ? ' shadow' : '')
      tag.style.setProperty('--c', color)
      const label = core && s.ruleset >= 21 ? '银心' : x.name
      tag.textContent = unknown ? '?' : (home ? '✦ ' : old ? '◷ ' : '') + label
      tag.classList.toggle('unexplored', !!unknown)
      if(!old && x.zone){
        const z=document.createElement('span')
        z.textContent=({'虫洞':'◎','星门':'⊡','失落遗迹':'△','富矿带':'◇','脉冲星':'✺','危险禁区':'⚠','星云':'≋'}[x.zone]||'')+' '
        z.style.color=x.zone==='危险禁区'?'#ff966d':'#82dce3'
        tag.prepend(z)
      }
      if (!unknown && x.vein && (s.deadline || s.age)) {
        const resource = document.createElement('span')
        const offline = !old && k.offline >= s.turn
        resource.textContent = '◆ '
        resource.className = offline ? 'resource-off' : 'resource-on'
        tag.prepend(resource)
      }
      const port = s.ruleset >= 6 && !old && (known ? k.port >= 3 : x.focus === '贸易' && x.population >= 3)
      if (port) {
        const marker = document.createElement('span')
        marker.className = 'port-marker'
        marker.textContent = '港 '
        tag.prepend(marker)
      }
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
      tag.title = unknown ? '尚未侦察' :
        (old ? '第 ' + k.turn + ' 日情报 · ' : '') + x.name + (!old && x.zone ? ' · '+x.zone : '') +
        (x.kind ? ' · ' + x.kind : '') +
        (x.vein && (s.deadline || s.age) ? ' · 稀有晶脉' : '') +
        (port ? ' · 商港' : '')
      return {
        i,
        o,
        tag,
        star,
        body,
        home,
        glow,
        r,
        old,
        x,
        owner: c,
        priority: home
          ? 5
          : x.vein || port || core || ['太阳系', '天津四'].includes(x.name)
            ? 4
            : c
              ? 3
              : qty
                ? 2
                : 1,
        halfWidth: unknown ? 12 : core && !(s.ruleset >= 21)
          ? 78
          : 12 + (label.length + (home ? 1 : 0) + (x.vein ? 2 : 0) + (port ? 2 : 0)) * 8 + (qty ? 16 : 0),
      }
    })
    labelOrder = nodes.slice().sort((a, b) => b.priority - a.priority)
    realms = []
    for (const c of players) {
      if (sovereign(c) !== c) continue
      const members = data.identities[c].bloc || c
      const land = new Set(nodes.filter((n) => sovereign(n.owner) === c && !n.old).map((n) => n.i))
      while (land.size) {
        const group = [land.values().next().value]
        land.delete(group[0])
        for (const i of group) for (const j of nodes[i].x.links) if (land.delete(j)) group.push(j)
        const united = members.length > 1
        const tag = document.createElement(united ? 'div' : 'button')
        tag.className = united ? 'realm federation' : 'realm'
        tag.dataset.key = c
        tag.style.setProperty('--c', colors[c])
        if (united) {
          const title = document.createElement('strong')
          title.textContent = data.identities[c].country
          tag.append(title)
          tag.title = title.textContent
          for (const d of members) {
            const { crest, prefix, nick } = data.identities[d]
            const member = document.createElement('button')
            member.dataset.act = 'nation'
            member.dataset.key = d
            member.style.setProperty('--c', colors[d])
            member.innerHTML = crest + '<small></small>'
            member.querySelector('small').textContent = prefix
            member.title = nick + ' · ' + prefix
            member.setAttribute('aria-label', member.title)
            tag.append(member)
          }
        } else {
          const { nick, crest, prefix = '' } = data.identities[c]
          tag.dataset.act = 'nation'
          tag.innerHTML = crest + '<span><strong></strong><small></small></span>'
          tag.querySelector('strong').textContent = nick
          tag.querySelector('small').textContent =
            prefix.length > 32 ? prefix.slice(0, 20) + '…' + prefix.slice(-11) : prefix
          tag.title = nick + ' · ' + prefix
        }
        tag.setAttribute('aria-label', tag.title)
        labels.append(tag)
        realms.push({ group, tag, home: group.find((i) => nodes[i].home) })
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
      if ((!fog || fog === c) && h != null && nodes[h]) return nodes[h].o.position.clone()
      const owned = nodes.filter((n) => n.owner === c && !n.old)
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
            if (!outdated(x) && !outdated(s.stars[j]) && ((oa === a && ob === b) || (oa === b && ob === a))) {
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
      btn.title = (data.identities[a]?.nick || a) + (isWar ? ' ⚔ ' : ' — ') + (data.identities[b]?.nick || b)
      btn.hidden = !params.diplomacy
      labels.append(btn)
      diploTags.push({ pos: curve.getPoint(0.5), tag: btn })
    }
    for (const bloc of s.ruleset >= 17 ? [] : s.allies || [])
      for (let i = 0; i < bloc.length; i++)
        for (const peer of bloc.slice(i + 1)) addArc(bloc[i] + peer, 'ally')
    for (const p of s.wars || []) addArc(p, 'war')
    const events = data.visible || s.events
    notices = (broadcast?.incidents || []).map(e => {
      const el = document.createElement('button')
      const urgent = ['meteor', 'revolt', 'flare'].includes(e.topic)
      el.className = 'map-notice ' + (urgent ? 'incident' : 'discovery')
      el.textContent = e.title
      const progress = document.createElement('small')
      progress.textContent = e.topic === 'front' ? '明日' : e.phase ? (e.phase === 'closed' ? '中止' : '结果') : (e.due - s.turn) + '天'
      el.append(progress)
      el.title = s.stars[e.at].name + ' · ' + (e.detail || e.story)
      el.onclick = () => onSelect(e.at, 'incident')
      labels.append(el)
      return { e, el, w: 29 + 6 * e.title.length }
    })
    moves = events.filter((e) => e.kind === 'move').sort((a, b) => b.num - a.num)
    battles = events.filter((e) => e.kind === 'battle')
    centers = new Map(battles.filter(e => e.lane).map(({at, lane: [a, b]}) =>
      [at, position(a).lerp(position(b), 0.5)]))
    // Use only the visible movement and fight records. Casualties are no
    // longer present in the final fleet, but their launch tracks survive.
    const ships = new Map(s.ships.map(f => [f.id, f]))
    for (const battle of battles) for (const track of battle.action?.tracks || []) {
      if (track.id && !ships.has(track.id)) ships.set(track.id, track)
    }
    const hulls = new Map()
    function hullFor(c, id) {
      const f = !fog || c === fog ? ships.get(id) : null
      const name = f?.name || f?.ship
      const stats = f?.stats || [3, 3, 2, 1, 1]
      const key = [c, name, ...stats].join('/')
      if (!hulls.has(key)) {
        const hull = warship(colors[c], stats, false, name)
        hull.scale.multiplyScalar(.077)
        hulls.set(key, hull)
      }
      return hulls.get(key).clone()
    }
    convoys = moves.map(e => {
      const from = position(e.src), to = position(e.at), point = centers.get(e.encounter)
      if (!point) return convoy(world, e, from, to, hullFor)
      const inbound = convoy(world, e, from, point, hullFor, 'in')
      const tracks = battles.find(b => b.at === e.encounter).action.tracks
        .filter(t => e.ship_ids.includes(t.id) && !t.death)
      function outgoing(returned, destination) {
        const ids = tracks.filter(t => !!t.returned === returned).map(t => t.id)
        return ids.length && convoy(world, { ...e, num: ids.length, ship_ids: ids }, point, destination, hullFor, 'out')
      }
      const onward = outgoing(false, to)
      const back = outgoing(true, from)
      return (time, enabled) => {
        const head = inbound(time, enabled)
        if (onward) onward(time, enabled)
        if (back) back(time, enabled)
        return head
      }
    })
    captures = events
      .filter((e) => e.kind === 'claim')
      .map((e) => {
        const node = nodes[e.at]
        const spot = region.material.uniforms.change.value[e.at]
        spot.x = regionId(e.old)
        const duration = battles.some((b) => b.at === e.at) ? 5 : 3.25
        return (u) => {
          const changed = u >= duration
          spot.y = clamp((u - duration + 1.1) / 1.35, 0, 1)
          node.tag.style.setProperty('--c', colors[changed ? e.c : e.old] || '#a5c8ed')
          node.body.scale.multiplyScalar(1 + (changed ? 0.7 * Math.exp(-3 * (u - duration)) : 0))
        }
      })
    badges = battles.map((e) => {
      const el = document.createElement('button')
      el.className = 'map-engagement'
      el.onclick = () => onSelect(e.at, 'fleet')
      el.innerHTML = '<strong></strong><span class="balance"></span><small></small>'
      const balance = el.querySelector('.balance')
      for (const [seat, count] of Object.entries(e.forces)) {
        const value = document.createElement('b')
        value.style.setProperty('--c', colors[seat])
        value.textContent = count
        balance.append(value)
      }
      el.querySelector('strong').textContent = e.lane ? '航道遭遇' : s.stars[e.at].name
      const names = Object.keys(e.forces).map((c) => data.identities[c].nick + ' ' + e.forces[c])
      el.title = battleSite(s, e.at).name + ' · ' + names.join(' 对 ')
      el.setAttribute('aria-label', el.title)
      labels.append(el)
      return { e, el, phase: el.querySelector('small') }
    })
    for (const x of s.stars) {
      const k = info(x)
      if (known && k.turn !== s.turn) continue
      for (const c of Object.keys(colors)) {
        const units = known ? k.ships[c] || 0 : s.ships.filter((f) => f.of === c && f.at === x.id).length
        if (!units) continue
        fleetGroups.push({ at: x.id, c, units })
      }
    }
  }
  function focus(i, mode) {
    if (nodes[i] || centers.has(i)) local.focus(i, mode)
  }
  function home() {
    arrive = null
    goal.set(0, 0, 0)
    aim = 1
    local.leave()
    yaw = 0
    rotated = false
    pitch = base
  }
  function scroll(f) {
    if (local.active) return local.scroll(f)
    aim = clamp(aim * f, 0.78, 3.2)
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
      if (!local.active && e.deltaY < 0) {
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
    } else if (local.active) {
      local.turn(dx, dy)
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
      if (local.active) {
        drag = null
        local.pick(e.clientX, e.clientY)
        return
      }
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
    if (document.hidden || document.body.classList.contains('research-open') || now - last < 22) return
    const dt = Math.min(0.15, (now - last) / 1000)
    last = now
    if (!stopped) elapsed += dt * rate
    if (local.active) return local.draw(dt, rate, W, H)
    if (arrive && elapsed >= 3.85) {
      const enter = arrive
      arrive = null
      enter()
      if (local.active) return
    }
    if (!stopped && !reduced.matches) clock += dt * rate
    const smoothing = 1 - Math.exp(-dt * 7)
    zoom += (aim - zoom) * smoothing
    center.lerp(goal, smoothing)
    // Panels only occlude labels. Keep the projection stable even when a panel hides the rail.
    const gutter = clamp((W - 800) * 0.41, 0, 305)
    const offset = W > 1250 ? 0 : clamp((W - 800) * 0.12, 0, 44)
    depth = half / zoom
    const aspect = W / H
    const available = Math.max(250, W - 2 * gutter)
    const fit = Math.max((18.4 * H) / available, 10.6)
    const far = clamp(2 - zoom, 0, 1)
    depth += ((fit - half) * far) / zoom
    if (!drag && aim <= 1.02 && !rotated) {
      base = Math.asin(clamp(fit * (W <= 800 ? 0.051 : 0.046), 0.46, 0.94))
      pitch += (base - pitch) * smoothing
    }
    cam.left = -depth * aspect
    cam.right = depth * aspect
    cam.top = depth
    cam.bottom = -depth
    cam.setViewOffset(W, H, -offset, (W <= 800 ? 12 : 8) * far, W, H)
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
      const used = []
      const positions = nodes.map((n) => {
        const farSize = n.i === 0 ? 0.91 : n.home ? 0.89 : 0.64
        n.body.scale.setScalar(1 - (1 - farSize) * far)
        return [...project(n.o.position), (n.r * n.body.scale.x * H * 0.5) / depth]
      })
      const time = reduced.matches ? 6 : elapsed * (5.5 / Math.min(5.5, span))
      for (const [at, center] of centers) positions[at] = [...project(center), 5]
      const enabled = params.ships && !params.diplomacy
      const leaders = convoys.map((advance) => {
        const head = advance(time, enabled)
        return head && project(head)
      })
      for (const update of captures) update(time)
      const mobileFocus = broadcast?.main?.fight || broadcast?.second?.fight || battles[0]
      const overview = params.realms && zoom < 1.65
      for (const { e, el, phase } of badges) {
        if (W < 700 && (e !== mobileFocus || mobileEncounter)) {
          el.hidden = true
          continue
        }
        const [x, y, r] = positions[e.at]
        const focus = e === mobileFocus || !overview
        const w = (focus ? (W < 700 ? 59 : 81) : 36) + Math.max(0, e.participants.length - 2) * 16
        const h = focus ? 24 : 14
        const shift = r + h + (focus ? 20 : 14)
        el.classList.toggle('satellite', !focus)
        const py = [y + shift, y - shift].find(
          (v) =>
            !blocked(x, v, w, h) &&
            !positions.some(([a, b, rr], j) => j !== e.at && Math.abs(a - x) < w + rr && Math.abs(b - v) < h + rr + 5) &&
            !used.some(([u, vv, l]) => Math.abs(u - x) < l + w && Math.abs(vv - v) < 55),
        )
        el.hidden = !enabled || !py
        if (el.hidden) continue
        const lost = Object.values(e.lost).reduce((a, b) => a + b, 0)
        const info =
          (e.lane ? time < 1.5 : time < 2.35 && moves.some((m) => m.at === e.at))
            ? '接近中'
            : time < (e.lane ? 3.65 : 5.15)
              ? '接战'
              : '损失 ' + lost + ' 艘'
        if (phase.textContent !== info) phase.textContent = info
        el.classList.toggle('above', py < y)
        el.style.transform =
          'translate(' + Math.round(x) + 'px,' + Math.round(py) + 'px) translate(-50%,-50%)'
        used.push([x, py, w, h])
      }
      for (const {e, el, w} of notices) {
        const [x, y, r] = positions[e.at]
        const px = clamp(x, w + 6, W - w - 6)
        const gap = r + 27
        const py = [y - gap, y + gap].find(v =>
          !blocked(px, v, w, 14) &&
          !positions.some(([a,b,rr], j) => j !== e.at && Math.abs(a-px) < w+rr && Math.abs(b-v) < 17+rr) &&
          !used.some(([a,b,ww,hh]) => Math.abs(a-px) < w+ww && Math.abs(b-v) < 19+hh))
        el.hidden = params.diplomacy || !py || Math.abs(px - x) > w - 12
        if (el.hidden) continue
        el.classList.toggle('above', py < y)
        el.style.setProperty('--pointer', Math.round(x-px) + 'px')
        el.style.transform = 'translate(' + Math.round(px) + 'px,' + Math.round(py) + 'px) translate(-50%,-50%)'
        used.push([px, py, w, 14])
      }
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
        blocked,
        preview,
        leaders,
        broadcast,
        time,
        (site, p) => project((centers.get(site) || nodes[site].o.position).clone().addScaledVector(V(...p), 0.052)),
      )
      for (const { group, tag, home } of realms) {
        if (!overview) {
          tag.hidden = true
          continue
        }
        const visible = group
          .map((i) => positions[i])
          .filter(([x, y]) => !blocked(x, y, 0, 0))
        if (!visible.length) {
          tag.hidden = true
          continue
        }
        const cx = visible.reduce((a, p) => a + p[0], 0) / visible.length
        const cy = visible.reduce((a, p) => a + p[1], 0) / visible.length
        const capital = positions[home]
        const united = tag.classList.contains('federation')
        const w = united ? (W <= 800 ? 65 : 87) : (W <= 800 ? 42 : 78),
          h = united ? (W <= 800 ? 26 : 33) : (W <= 800 ? 14 : 22)
        let best,
          score = Infinity
        for (const anchor of visible) {
          const [x, y, r] = anchor
          for (const dy of [-1, 1, -2, 2]) {
            const px = clamp(x, w + 4, W - w - 4),
              py = y + dy * (r + h + 5)
            if (blocked(px, py, w, h)) continue
            if (used.some(([a, b, l, hh = 12]) => Math.abs(px - a) < w + l && Math.abs(py - b) < h + hh + 3))
              continue
            let cost =
              Math.hypot(px - cx, py - cy) * (W <= 800 ? 3 : 1) + Math.abs(dy) * 30 + (dy > 0 ? 5 : 0)
            if (anchor === capital) cost -= 48
            for (const [a, b, l] of positions)
              if (Math.abs(px - a) < w + l && Math.abs(py - b) < h + l) cost += W <= 800 ? 32 : 140
            if (cost < score) {
              score = cost
              best = [px, py, w]
            }
          }
        }
        tag.hidden = !best
        if (!tag.hidden) {
          used.push([...best, h])
          tag.style.transform =
            'translate(' + Math.round(best[0]) + 'px,' + Math.round(best[1]) + 'px) translate(-50%,-50%)'
        }
      }
      for (const n of labelOrder) {
        const i = n.i
        const [x, y, radius] = positions[i]
        const w = n.halfWidth * (W <= 800 ? 0.81 : 1)
        const height = W <= 800 ? 21 : 25
        const contested = battles.some((e) => e.at === i)
        const shift = radius + (i === 0 || contested ? 16 : 6) + height / 2
        const fits = (py) =>
          !blocked(x, py, w, height / 2) &&
          !used.some(([xx, yy, ww, hh = 12]) => Math.abs(x - xx) < w + ww && Math.abs(py - yy) < hh + height / 2 + 6) &&
          !positions.some(
            ([xx, yy, rr], j) => j !== i && Math.abs(x - xx) < w + rr && Math.abs(py - yy) < height / 2 + rr,
          )
        const landmark = (W > 800 && (n.home || n.priority === 4)) || notices.some(({e,el}) => e.at === i && !el.hidden)
        const border = !n.owner && zoom >= 0.94 && (nodes.length < 42 || n.priority >= 2)
        const show =
          !overview ||
          i === 0 ||
          landmark ||
          border ||
          broadcast?.critical.includes(i) ||
          broadcast?.main?.at === i
        const anchors = [y - shift, y + shift]
        if (i === 0 && W > 800) anchors.push(y - shift - 34, y + shift + 34)
        const named = badges.some(({e,el}) => e.at === i && !el.hidden && !el.classList.contains('satellite'))
        const py = !named && params.names && show ? anchors.find(fits) : undefined
        n.tag.hidden = py === undefined
        if (!n.tag.hidden) {
          used.push([x, py, w])
          n.tag.style.transform =
            'translate(' + Math.round(x) + 'px,' + Math.round(py) + 'px) translate(-50%,-50%)'
        }
        n.star.rotation.y = clock * 0.07
        if (n.star.userData.disc) n.star.userData.disc.material.uniforms.t.value = clock
        n.glow.material.opacity = n.old ? 0.26 : n.star.userData.disc ? .32 : .94 + .08 * Math.sin(clock * 1.8 + i)
      }
    }
    backdrop(dt, aspect, renderer.getPixelRatio(), zoom)
    renderer.render(scene, cam)
  }
  requestAnimationFrame(frame)
  return {
    load,
    focus,
    home,
    leave: local.leave,
    pinBody: local.pinBody,
    syncSelection: local.syncSelection,
    scroll,
    params,
    setRate: (v) => (rate = v),
    get elapsed() {
      return elapsed
    },
    get pending() {
      return !!arrive || local.pending
    },
    get held() {
      return local.held
    },
    playback(playing) {
      stopped = !playing
      if (local.pending) local.playback(playing)
    },
    stopFollow() {
      arrive = null
    },
    follow(e, enter) {
      const point = centers.get(e.at) || nodes[e.at].o.position
      const inbound = moves.find((m) => m.at === e.at)
      goal.copy(point)
      if (inbound) goal.lerp(nodes[inbound.src].o.position, 0.21)
      aim = W <= 800 ? 1.35 : enter ? 1.95 : 1.48
      if (!reduced.matches && enter) arrive = enter
    },
    previewRoute: (value) => {
      preview = value || null
    },
  }
}
