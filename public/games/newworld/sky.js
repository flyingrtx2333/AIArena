// The two adjacent mesh states are interpolated in comoving coordinates.
import { N, COUNT, Samples, random } from './cosmos.js'

const screen = `#version 300 es
void main(){
  vec2 uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`
const uniforms = `
precision highp float;
precision highp sampler3D;
uniform sampler3D clouds;
uniform sampler3D fieldA;
uniform sampler3D fieldB;
uniform vec2 size;
uniform mat3 basis;
uniform vec3 center;
uniform float progress,span,tween,phase,contrast,amplitude;
uniform float viewMode;
`
const volume =
  '#version 300 es\n' +
  uniforms +
  `
out vec4 result;
float rnd(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
float n(vec3 p){return texture(clouds,p/64.).r;}
float fbm(vec3 p){
  float v=0.;
  const mat3 twist=mat3(.0,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
  float a=.5;
  for(int i=0;i<7;i++){v+=a*n(p);p=twist*p*2.12+1.27;a*=.54;}
  return v;
}
vec3 plasma(vec3 p,vec2 uv){
  // Turbulent radiation false colour. The gradient represents a patch, not an edge of space.
  vec3 q=(p-.5)*(4.3+4.5*exp(-progress*33.))+2.15;
  q.z+=phase*.11;
  float low=fbm(q+.37);
  vec3 w=q+vec3(low,fbm(q+1.7),fbm(q-2.7))*1.8;
  float v=fbm(w*1.2);
  float streak=fbm(w*2.5+vec3(1.,-1.,.2)*v*2.1);
  float folds=abs(streak-.56);
  float ember=smoothstep(.21,.8,.24*v+.35*streak+.41*low);
  float vein=pow(1.-min(1.,folds*2.9),7.);
  float ridge=texture(fieldA,p+.015625).g;
  float power=(.035+pow(ember,3.)*6.)*(.32+.89*vein+streak)*(.6+ridge);
  float brush=fbm(q*11.+low*8.);
  power*=.27+brush*.81;
  power=max(.001,mix(.62,power,min(1.,amplitude*1.5)));
  float cloud=pow(1.-min(1.,abs(v-.545)*2.6),5.);
  vec3 dust=mix(vec3(.13,.027,.025),vec3(.98,.25,.042),smoothstep(.23,.76,power));
  vec3 glow=dust*power*power+vec3(.42,.065,.008)*power+vec3(.36,.25,.11)*pow(power,3.)*.18;
  glow+=vec3(.055,.047,.115)*cloud*amplitude;
  glow+=vec3(.01,.034,.105)*amplitude*pow(1.-ember,2.)*2.;
  return glow;
}
void main(){
  vec2 uv=(gl_FragCoord.xy-size*.5)/size.y;
  float dither=rnd(gl_FragCoord.xy);
  vec3 dir=basis[2], plane=center+basis*vec3(uv*span,0.);
  vec3 color=vec3(.0015,.0022,.006);
  float late=smoothstep(.29,.435,progress);
  if(late<1. && viewMode<.5){
    vec3 rad=plasma(plane,uv);
    rad*=mix(1.15,.33,smoothstep(.01,.3,progress));
    color+=rad*(1.-late);
  }
  if(late>0. || viewMode>.5){
    vec3 gas=vec3(.003,.005,.014);
    float strength=smoothstep(.02,.8,contrast);
    float path=min(.91,span*1.45);
    float peak=0.;
    for(int i=0;i<36;i++){
      float along=(float(i)+dither)/36.-.5;
      vec3 pos=plane+dir*along*path;
      float noise=n(pos*81.+phase*.016);
      float detail=n(pos*265.+noise*2.);
      vec3 at=pos+.015625;
      vec2 field=mix(texture(fieldA,at).rg,texture(fieldB,at).rg,tween);
      float dens=field.r;
      float delta=(dens-1.)/max(.02,min(1.,contrast));
      float grain=.67*noise+.36*detail;
      float gasMass=max(0.,delta+grain-.78)*smoothstep(0.,.01,contrast);
      float falloff=1.-smoothstep(.19,.51,abs(along));
      float cloudy=pow(min(gasMass,6.),1.35)*(.12+noise*detail*2.65)*falloff;
      cloudy*=mix(1.,.43+.68*grain*grain,strength);
      float temp=smoothstep(1.8,10.,dens);
      vec3 light=mix(vec3(.27,.125,.65),vec3(.1,.61,.95),noise*noise);
      light=mix(light,vec3(.99,.51,.19),temp);
      gas+=light*cloudy*(.012+strength*.005);
      peak=max(peak,dens*falloff);
    }
    if(viewMode>.5){
      float v=log2(1.+peak);
      vec3 m=mix(vec3(.002,.017,.036),vec3(.045,.3,.48),clamp((v-.92)*1.2,0.,1.));
      m=mix(m,vec3(1.,.41,.09),smoothstep(1.7,4.,v));
      color=m+vec3(.95,.95,.62)*smoothstep(4.,8.,v)+gas*.34;
    }else{
      float wake=smoothstep(.02,.6,contrast);
      color+=gas*late*mix(vec3(.54,.48,.74),vec3(.91,1.,1.08),wake);
    }
  }
  color=1.-exp(-color);
  color=pow(max(color,vec3(0.)),vec3(.52));
  color*=1.-.32*smoothstep(.22,1.22,length(uv));
  result=vec4(color+(dither-.5)*.017,1.);
}`
const tracer =
  '#version 300 es\n' +
  uniforms +
  `
layout(location=0) in vec4 prev;
layout(location=1) in vec4 next;
out vec4 tint;
out float halo;
float hash(float x){return fract(sin(x*153.731)*4537.51);}
void main(){
  float id=float(gl_VertexID);
  float rand=hash(id+1.8);
  vec3 d=next.xyz-prev.xyz;
  d-=round(d);
  vec3 p=prev.xyz+d*tween-center;
  p-=round(p);
  float density=mix(prev.w,next.w,tween);
  float stars=smoothstep(1.62,3.9,density)*smoothstep(.08,.38,contrast);
  float late=smoothstep(.29,.435,progress);
  float layer=float(gl_InstanceID);
  float spark=pow(hash(id+14.),12.);
  // Sub-particle points are visual tracers, never extra mass in the solver.
  vec3 scatter=vec3(hash(id+21.+layer*18.),hash(id+8.1+layer*20.),hash(id+12.9+layer*37.))-.5;
  p+=scatter*.037/(1.+sqrt(density)*.16);
  vec3 rot=transpose(basis)*p;
  float z=rot.z;
  float edge=1.-smoothstep(.32,.51,abs(z)/min(.91,span*1.45));
  vec2 xy=rot.xy*2./span;
  gl_Position=vec4(xy.x*size.y/size.x,xy.y,0.,1.);
  vec3 blue=mix(vec3(.32,.53,1.),vec3(.9,.96,1.),rand);
  vec3 star=mix(blue,vec3(1.,.52,.23),smoothstep(4.,22.,density)*(.3+.7*rand));
  vec3 hot=mix(vec3(1.,.33,.085),vec3(1.,.94,.73),rand);
  float sparkle=pow(rand,9.);
  float scale=clamp(size.y/850.,.64,1.6)*clamp(.64/span,.65,3.);
  float shine=(.073+sparkle*.81)*smoothstep(0.,.005,contrast);
  float dotSize=(1.28+sparkle*2.26+stars*1.23)*scale;
  vec3 c=mix(hot*(.56+.5*spark),blue*.57+star*stars*1.34,late);
  halo=0.;
  if(gl_InstanceID==3){
    dotSize=(8.+25.*spark)*scale;
    shine=(1.-late)*spark*.24*smoothstep(0.,.005,contrast)+stars*(.041+spark*.44);
    halo=1.;
  }
  gl_PointSize=max(1.08,dotSize);
  tint=vec4(c,shine*edge*(1.-viewMode*.94));
}`
const sprite = `#version 300 es
precision highp float;
in vec4 tint;
in float halo;
out vec4 result;
void main(){
  vec2 xy=gl_PointCoord*2.-1.;
  float r=dot(xy,xy);
  if(r>1.)discard;
  float w=exp(-3.4*r);
  if(halo>.5){
    w=exp(-5.*r)*.29+.65*exp(-42.*r);
    w+=.28*exp(-7.*sqrt(abs(xy.x*xy.y))*6.-3.*r);
  }
  result=vec4(tint.rgb*w*tint.a,1.);
}`

function program(gl, vert, frag) {
  const program = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(program, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  const loc = {}
  for (const k of [
    'size',
    'basis',
    'center',
    'span',
    'progress',
    'phase',
    'contrast',
    'amplitude',
    'tween',
    'viewMode',
    'clouds',
    'fieldA',
    'fieldB',
  ])
    loc[k] = gl.getUniformLocation(program, k)
  return { program, loc }
}
export class Sky {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw Error('需要 WebGL 2')
    this.gl = gl
    this.canvas = canvas
    this.gas = program(gl, screen, volume)
    this.light = program(gl, tracer, sprite)
    this.buffers = [0, 1].map((i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG16F, N, N, N, 0, gl.RG, gl.FLOAT, null)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0)
      return buf
    })
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    this.cloud = new Uint8Array(64 ** 3)
    this.positions = new Float32Array(COUNT * 4)
    this.field = new Float32Array(COUNT * 2)
    this.reset()
  }
  reset() {
    this.spin = 0.15
    this.tilt = -0.14
    this.zoom = 1
    this.center = [0.5, 0.5, 0.5]
  }
  bind(u) {
    const gl = this.gl
    this.frames = new Samples(u)
    const r = random(u.settings.seed + 73)
    for (let i = 0; i < this.cloud.length; i++) this.cloud[i] = r() * 256
    gl.activeTexture(gl.TEXTURE2)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, this.cloud)
  }
  upload(slot) {
    const { gl, positions, field } = this,
      { u } = this.frames
    for (let i = 0; i < COUNT; i++) {
      field[i * 2] = u.rho[i]
      field[i * 2 + 1] = 0.5 + u.primordial[i] * 0.5
      for (let d = 0; d < 3; d++) positions[4 * i + d] = u.pos[3 * i + d] / N
      positions[4 * i + 3] = u.local(u.pos[i * 3], u.pos[i * 3 + 1], u.pos[i * 3 + 2])
    }
    gl.activeTexture(gl.TEXTURE0 + slot)
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, N, N, N, gl.RG, gl.FLOAT, field)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[slot])
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW)
  }
  render(clock, p, mode) {
    const { gl, canvas, frames } = this
    if (!frames.sample(clock.tick, (slot) => this.upload(slot))) return false
    const { tween: t, u } = frames
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    const ratio = Math.min(devicePixelRatio, 1.65, Math.sqrt(1750000 / (w * h)))
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
      canvas.width = Math.floor(w * ratio)
      canvas.height = Math.floor(h * ratio)
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    const a = this.spin + p * 0.66,
      b = this.tilt + 0.11 * Math.sin(4 * p)
    const c = Math.cos(a),
      s = Math.sin(a),
      v = Math.cos(b),
      m = Math.sin(b)
    this.axes = [c, 0, -s, -s * m, v, -c * m, s * v, m, c * v]
    this.span = (0.74 - 0.22 * Math.min(p / 0.4, 1) + 0.06 * p) / this.zoom
    const setup = ({ program, loc }) => {
      gl.useProgram(program)
      gl.uniform2f(loc.size, canvas.width, canvas.height)
      gl.uniformMatrix3fv(loc.basis, false, this.axes)
      gl.uniform3fv(loc.center, this.center)
      gl.uniform1f(loc.progress, p)
      gl.uniform1f(loc.contrast, frames.contrast)
      gl.uniform1f(loc.amplitude, u.settings.amplitude)
      gl.uniform1f(loc.span, this.span)
      gl.uniform1f(loc.phase, p * 19)
      gl.uniform1f(loc.tween, t)
      gl.uniform1f(loc.viewMode, Number(mode))
      gl.uniform1i(loc.fieldA, 0)
      gl.uniform1i(loc.fieldB, 1)
      gl.uniform1i(loc.clouds, 2)
    }
    gl.disable(gl.BLEND)
    setup(this.gas)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    setup(this.light)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.drawArraysInstanced(gl.POINTS, 0, COUNT, 4)
    return true
  }
  pick(x, y) {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight,
      axes = this.axes
    const right = ((x - w * 0.5) * this.span) / h,
      up = (0.5 - y / h) * this.span
    let best,
      peak = -1
    for (let j = -12; j <= 12; j++) {
      const p = this.center.map(
        (v, i) => N * (v + right * axes[i] + up * axes[3 + i] + (j / 32) * axes[6 + i]),
      )
      const score = this.frames.value(p) - 0.0001 * Math.abs(j)
      if (score > peak) {
        best = p
        peak = score
      }
    }
    return best
  }
  project(p) {
    const d = p.map((x, i) => x / N - this.center[i])
    const component = (j) => d.reduce((v, x, i) => v + this.axes[j + i] * x, 0)
    return [
      this.canvas.clientWidth / 2 + (component(0) * this.canvas.clientHeight) / this.span,
      this.canvas.clientHeight * (0.5 - component(3) / this.span),
    ]
  }
}
