import * as T from '../../three.module.min.js'

// A tileable turbulence field shared by the interstellar gas and the galactic
// dust. Generate it once. Mipmaps keep the filaments stable at grazing angles.
function turbulence(random) {
  const size = 1024
  const field = new Float32Array(size * size)
  for (let n = 4, gain = 0.48; n <= size; n *= 2, gain *= 0.74) {
    const grid = Float32Array.from({ length: n * n }, () => random() - 0.5)
    const stride = size / n
    for (let y = 0; y < size; y++) {
      const top = Math.floor(y / stride) * n
      const bottom = (top + n) % grid.length
      const fy = (y % stride) / stride
      const v = fy * fy * (3 - 2 * fy)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const a = grid[top + i] * (1 - v) + grid[bottom + i] * v
        const b = grid[top + j] * (1 - v) + grid[bottom + j] * v
        for (let k = 0; k < stride; k++) {
          const u = k / stride
          field[y * size + i * stride + k] += gain * (a + (b - a) * u * u * (3 - 2 * u))
        }
      }
    }
  }
  const bytes = Uint8Array.from(field, f => T.MathUtils.clamp(128 + f * 231, 0, 255))
  const texture = new T.DataTexture(bytes, size, size, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

const gas = `
  uniform sampler2D field;
  uniform float time;
  float mist(vec2 p) { return texture2D(field, p).r; }
  vec2 curl(vec2 p) { return vec2(mist(p), mist(p.yx+.37))-.5; }
  mat2 spin(float a) { float s=sin(a), c=cos(a); return mat2(c,s,-s,c); }
`

// The sky follows the viewing direction, including off-centre projections.
// Project on two oblique planes rather than wrapping a panorama at the poles.
const nebula = gas + `
  varying vec3 ray;
  uniform float sector;
  void main() {
    vec3 d=normalize(ray);
    d.xz=spin(sector)*d.xz;
    vec2 uv=vec2(d.x+.38*d.z,d.y-.57*d.z)*.58;
    vec2 drift=vec2(.0012,-.00064)*time;
    vec2 q=uv+.12*curl(uv*.92+drift)+.028*curl(uv*2.9-drift);
    // Crossfade to the other plane at grazing angles to avoid radial streaks.
    float incidence=abs(dot(d,normalize(vec3(-.38,.57,1.))));
    float mixSky=1.-smoothstep(.15,.47,incidence);
    vec2 alt=vec2(d.z-.25*d.x,d.y+.15*d.x)*.58;
    alt+=.11*curl(alt*.92-drift)+.022*curl(alt*2.9+drift);
    float n=mix(mist(q-drift*.31),mist(alt+drift*.31),mixSky);
    float f=mix(mist(1.86*q+vec2(.72,.49)+drift*.32),mist(1.86*alt+.67),mixSky);
    float dust=mix(mist(q*5.7+.38),mist(alt*5.7+.38),mixSky);
    float ridge=d.y-.4*d.x-.42*d.z+.42+.43*(n-.5)+.18*(f-.5);
    float band=exp(-3.6*abs(ridge));
    float lit=smoothstep(.21,.86,n*.56+f*.44);
    float veil=smoothstep(.30,.85,f+.32*(dust-.5));
    vec3 cold=mix(vec3(.075,.29,.56),vec3(.42,.19,.52),smoothstep(.16,.88,mist(uv*.6+.67)));
    vec3 glow=mix(cold,vec3(.06,.48,.64),smoothstep(-.2,.72,-d.x));
    vec3 c=vec3(.006,.011,.027)+cold*(.027+.085*lit);
    c+=glow*(.08+.72*band)*lit*(.25+veil);
    c+=vec3(.44,.66,.88)*pow(veil,4.)*band*(.12+.24*dust);
    float shadow=mix(mist(q*1.6-.24),mist(alt*1.6-.24),mixSky);
    c*=1.-.76*smoothstep(.54,.94,shadow+.23*(dust-.5))*band;
    gl_FragColor=vec4(c,1.);
  }`

// Density waves move more slowly than the individual stars. Sample the
// turbulent dust in rotated world space so there is no seam at the polar cut.
const arms = gas + `
  varying vec2 xy;
  uniform float opacity;
  void main(){
    float r=length(xy);
    if(r>26.) discard;
    vec2 p=spin(-time*.008)*xy;
    float theta=atan(p.y,p.x+1e-6);
    float curve=2.9*log(1.+r*.56)-1.15;
    vec2 q=spin(-curve*.69)*p*.041;
    float w=mist(q*1.1+.21);
    vec2 u=q+.055*curl(q*2.+time*.001)+.015*curl(q*6.-time*.0013);
    float grain=mist(u*5.14);
    float cloud=mist(u*1.88+.49)*.72+grain*.28;
    float a=3.*(theta-curve)+2.7*(w-.5)+1.8*(cloud-.5);
    float stream=.5+.5*cos(a+.51*sin(2.*theta+r*.15));
    float lace=.5+.5*cos(a*2.+5.4*w+4.*grain);
    float density=(.17+pow(stream,2.1)*.83)*(.28+.72*lace);
    float band=smoothstep(.25,.87,cloud+.32*(w-.5));
    float dust=smoothstep(.3,.81,mist(u*2.7)+.24*(grain-.5));
    float fall=1.-smoothstep(11.,24.,r+3.*(w-.5));
    vec3 blue=mix(vec3(.14,.42,.79),vec3(.41,.29,.72),smoothstep(.2,.82,w));
    vec3 hue=mix(vec3(1.,.55,.26),blue,smoothstep(1.3,8.4,r+3.*(w-.5)));
    vec3 c=hue*density*(.07+band*.77);
    c+=vec3(.62,.84,1.)*density*pow(band,3.)*.43;
    c+=vec3(.86,.18,.28)*pow(density*grain,3.)*.74;
    c+=vec3(1.,.59,.32)*(.28+.5*cloud)*exp(-.38*r);
    c*=1.-.77*dust;
    c+=vec3(1.,.81,.59)*.38*exp(-.68*r);
    c+=vec3(.22,.38,.57)*density*pow(grain,4.)*.61;
    gl_FragColor=vec4(c,fall*opacity);
  }`

const pointsVertex = `
  attribute vec4 spectrum;
  varying vec3 light;
  varying float size;
  uniform float time, pixel, opacity;
  uniform vec2 lens;
  void main(){
    vec3 p=position;
    float power=spectrum.w;
    float phase=p.x*121.+p.z*213.;
    float twinkle=.87+.13*sin(time*(1.3+power)+phase);
    #ifdef DISK
      float r=length(p.xz);
      float angle=time*(.008+.045/(1.+r*.35));
      float c=cos(angle),s=sin(angle);
      p.xz=mat2(c,s,-s,c)*p.xz;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      light=spectrum.rgb*twinkle*opacity*(.08+.38*power);
      size=(1.35+power*2.3)*pixel;
    #else
      vec3 v=mat3(viewMatrix)*p;
      gl_Position=vec4(v.xy/lens,-v.z*.999,-v.z);
      light=spectrum.rgb*twinkle*(.22+power*.95);
      size=(1.6+3.6*power+7.*pow(power,10.))*pixel;
    #endif
    gl_PointSize=size;
  }`
const pointsFragment = `
  varying vec3 light;
  varying float size;
  void main(){
    vec2 q=gl_PointCoord*2.-1.;
    float d=dot(q,q);
    float halo=exp(-d*4.8);
    float core=exp(-d*max(5.,size*2.));
    gl_FragColor=vec4(light,core+.13*halo);
  }`

function stars(scene, uniforms, random, disk) {
  const positions = [], spectra = []
  const count = disk ? 54000 : 34000
  const tau = 2 * Math.PI
  for (let i = 0; i < count; i++) {
    let r
    if (disk) {
      r = 0.4 + random() ** 0.85 * (14 + random() * 8)
      const theta = (i % 3) * tau / 3 + 2.9 * Math.log(1 + r * 0.56) - 1.15 +
        (random() + random() - 1) * (i % 5 ? 0.69 : 3.4)
      positions.push(r * Math.cos(theta), (random() + random() - 1) * (0.32 + r * 0.026), r * Math.sin(theta))
    } else {
      const y = 2 * random() - 1, a = random() * tau
      const radius = Math.sqrt(1 - y * y)
      positions.push(radius * Math.cos(a), y, radius * Math.sin(a))
    }
    const warm = random() < (disk && r < 5 ? 0.83 : 0.17)
    const b = random()
    const brightness = random() ** 6
    spectra.push(warm ? 1 : .42 + .38 * b, .58 + .31 * b, warm ? .49 : 1, brightness)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('spectrum', new T.Float32BufferAttribute(spectra, 4))
  const layer = new T.Points(geometry, new T.ShaderMaterial({
    uniforms,
    defines: disk ? { DISK: 1 } : {},
    vertexShader: pointsVertex,
    fragmentShader: pointsFragment,
    blending: T.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  }))
  layer.frustumCulled = false
  layer.renderOrder = disk ? -6 : -9
  scene.add(layer)
}

let field
export function cosmos(scene, disk = false) {
  let seed = 739039
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  field ??= turbulence(random)
  const uniforms = {
    field: { value: field },
    lens: { value: new T.Vector2() },
    sector: { value: 0 },
    pixel: { value: 1 },
    opacity: { value: 1 },
    time: { value: 0 },
  }
  const sky = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform vec2 lens;
      varying vec3 ray;
      void main(){
        ray=vec3(position.xy*lens,-1.)*mat3(viewMatrix);
        gl_Position=vec4(position.xy,1.,1.);
      }`,
    fragmentShader: nebula,
    depthTest: false, depthWrite: false,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)
  stars(scene, uniforms, random, false)
  if (disk) {
    const disc = new T.Mesh(new T.PlaneGeometry(52, 52), new T.ShaderMaterial({
      uniforms,
      vertexShader: `
        varying vec2 xy;
        void main(){
          xy=vec2(position.x,-position.y);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: arms,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    }))
    disc.rotation.x = -Math.PI / 2
    disc.position.y = -0.2
    disc.renderOrder = -8
    scene.add(disc)
    stars(scene, uniforms, random, true)
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  return (dt, aspect, pixel, zoom = 1, sector = 0) => {
    const height = disk ? .55 / zoom ** .21 : Math.tan(21 * Math.PI / 180)
    uniforms.lens.value.set(height * aspect, height)
    uniforms.sector.value = sector * 2.4
    uniforms.pixel.value = pixel
    uniforms.opacity.value = T.MathUtils.clamp(1.13 - zoom * .23, .35, 1)
    if (!reduced.matches) uniforms.time.value += dt
  }
}
