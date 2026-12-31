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
    // Broad backlit gas, a grazing ionisation front and a nearer absorbing layer.
    // Each uses a different scale and drift to keep the clouds from sliding as one sheet.
    float ridge=d.y-.38*d.x-.43*d.z+.43+.49*(n-.5)+.21*(f-.5);
    float band=exp(-4.3*abs(ridge));
    float lit=smoothstep(.19,.84,n*.56+f*.44);
    float veil=smoothstep(.28,.88,f+.36*(dust-.5));
    float shadow=mix(mist(q*1.6-.24),mist(alt*1.6-.24),mixSky);
    float grain=mix(mist(q*14.5+.22),mist(alt*14.5+.22),mixSky);
    float cloud=shadow+.28*(dust-.5)+.105*(grain-.5);
    float ion=exp(-23.*abs(cloud-.59))*(.45+.9*grain);
    float knots=pow(clamp(veil*.74+grain*.26,0.,1.),4.);
    vec3 cold=mix(vec3(.046,.26,.53),vec3(.31,.23,.52),smoothstep(.23,.75,mist(uv*.6+.67)));
    vec3 glow=mix(cold,vec3(.04,.44,.58),smoothstep(-.18,.7,-d.x));
    float amber=smoothstep(.51,.96,mix(mist(q*.91+.31),mist(alt*.91+.31),mixSky));
    glow=mix(glow,vec3(.68,.34,.21),amber*.84);
    vec3 c=vec3(.005,.012,.027)+cold*(.022+.057*lit);
    c+=(glow*(.16+veil)+vec3(.36,.59,.76)*knots)*lit*(.16+1.26*band);
    c+=mix(vec3(.34,.61,.74),vec3(.94,.54,.31),amber)*ion*lit*band*.55;
    c*=exp(-2.35*smoothstep(.54,.92,cloud)*(.36+.64*band));
    c+=vec3(.95,.58,.31)*exp(-9.*abs(ridge+.12))*knots*.31;
    gl_FragColor=vec4(c/(1.+.88*c),1.);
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
    float fine=mist(u*12.4+.37);
    float foam=mist(u*26.+grain*.021);
    float density=(.12+pow(stream,1.85)*.88)*(.38+.62*lace);
    float band=smoothstep(.19,.89,cloud+.26*(w-.5));
    float dust=mist(u*2.7)+.26*(grain-.5)+.09*(fine-.5);
    float dark=smoothstep(.43,.89,dust);
    float fall=1.-smoothstep(12.,24.,r+3.*(w-.5));
    float filament=pow(clamp(.52*grain+.32*fine+.16*foam,0.,1.),3.);
    float knots=pow(max(.0,stream*lace*band),2.);
    vec3 blue=mix(vec3(.11,.44,.77),vec3(.46,.32,.68),smoothstep(.24,.8,w));
    vec3 hue=mix(vec3(1.,.54,.25),blue,smoothstep(1.7,8.8,r+3.*(w-.5)));
    vec3 c=hue*density*(.08+band*.89);
    c+=vec3(.68,.84,1.)*(density*filament*1.18+knots*.42);
    c+=vec3(.98,.22,.37)*knots*grain*1.24;
    // Old, red stars form a thicker bulge inside the fine, blue spiral arms.
    c+=vec3(1.,.5,.22)*(.42+.7*cloud)*exp(-.30*r);
    c+=vec3(1.,.73,.48)*.94*exp(-.82*r);
    c*=exp(-2.24*dark*(.55+.65*stream));
    c+=vec3(.82,.61,.40)*exp(-38.*abs(dust-.50))*density*filament;
    c+=vec3(.6,.82,1.)*knots*pow(foam,4.)*1.6;
    gl_FragColor=vec4(c/(1.+.72*c),fall*opacity);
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
      light=spectrum.rgb*twinkle*opacity*(.12+.65*power);
      size=(1.5+power*2.2+9.*pow(power,24.))*pixel;
    #else
      vec3 v=mat3(viewMatrix)*p;
      gl_Position=vec4(v.xy/lens+projectionMatrix[2].xy*v.z,-v.z*.99999,-v.z);
      light=spectrum.rgb*twinkle*(.32+power*1.18);
      size=(1.9+4.1*power+17.*pow(power,20.))*pixel;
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
    vec2 axis=abs(q);
    float spike=exp(-65.*min(axis.x,axis.y)-3.8*max(axis.x,axis.y))*smoothstep(7.,21.,size);
    gl_FragColor=vec4(light,core+.15*halo+.43*spike);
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
    const brightness = random() ** 5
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
  seed = disk ? 398531 : 739039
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
        ray=vec3((position.xy+projectionMatrix[2].xy)*lens,-1.)*mat3(viewMatrix);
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
    uniforms.opacity.value = T.MathUtils.clamp(1.14 - zoom * .24, .32, 1)
    if (!reduced.matches) uniforms.time.value += dt
  }
}
