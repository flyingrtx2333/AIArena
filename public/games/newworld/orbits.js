import * as T from '../../three.module.min.js'
import { random, clamp } from './cosmos.js'
import { sites } from './inhabitants.js'

const tau = 2 * Math.PI
export function disposeScene(scene) {
  const assets = new Set()
  scene.traverse((obj) => {
    if (obj.geometry) assets.add(obj.geometry)
    if (obj.shadow) obj.shadow.dispose()
    if (obj.material) {
      assets.add(obj.material)
      if (obj.material.map) assets.add(obj.material.map)
      for (const v of Object.values(obj.material.uniforms || {})) if (v.value?.isTexture) assets.add(v.value)
    }
  })
  for (const asset of assets) asset.dispose()
  scene.clear()
}
function points(scene, positions, material, extra) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  if (extra) g.setAttribute('info', new T.Float32BufferAttribute(extra, 4))
  const mesh = new T.Points(g, material)
  mesh.frustumCulled = false
  scene.add(mesh)
  return mesh
}
function stars(scene, r) {
  scene.background = new T.Color(0x030612)
  for (let i = 0; i < 3; i++) {
    const pos = []
    for (let j = 0; j < 5000 / (i + 1); j++) {
      const t = r() * tau,
        y = r() * 2 - 1,
        q = Math.sqrt(1 - y * y)
      pos.push(70 * q * Math.cos(t), 70 * y, 70 * q * Math.sin(t))
    }
    points(
      scene,
      pos,
      new T.PointsMaterial({
        color: [0x838ec7, 0xacc3ef, 0xffe0bc][i],
        transparent: true,
        opacity: [0.45, 0.76, 0.9][i],
        size: [0.038, 0.068, 0.12][i],
        depthWrite: false,
      }),
    )
  }
}
function halo(parent, radius, color, opacity) {
  const m = new T.SpriteMaterial({
    transparent: true,
    depthWrite: false,
    opacity,
    color,
    blending: T.AdditiveBlending,
  })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d'),
    g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [x, a] of [
    [0, 1],
    [0.16, 0.5],
    [0.38, 0.14],
    [0.7, 0.028],
    [1, 0],
  ])
    g.addColorStop(x, 'rgba(255,255,255,' + a + ')')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  m.map = new T.CanvasTexture(canvas)
  const sprite = new T.Sprite(m)
  sprite.scale.setScalar(radius)
  parent.add(sprite)
  return sprite
}

export function spiral(host) {
  const scene = new T.Scene(),
    r = random(host.seed)
  stars(scene, r)
  const pos = [],
    extra = [],
    arms = 2 + Math.floor(3 * r()),
    twist = 2.9 + r() * 1.4,
    offset = r() * tau
  const normal = () => r() + r() + r() - 1.5
  for (let i = 0; i < 96000; i++) {
    const bulge = r() < 0.18,
      dust = r() < 0.17
    const radius = bulge ? Math.pow(r(), 1.9) * 1.24 : 0.22 + Math.pow(r(), 1.3) * 5.2
    const angle = bulge
      ? r() * tau
      : Math.log(1 + radius) * twist +
        offset +
        (Math.floor(r() * arms) * tau) / arms +
        normal() * (0.18 + 0.36 / radius) +
        (r() < 0.2 ? tau * r() : 0)
    const h = normal() * (bulge ? 0.65 : 0.094 + 0.061 * radius)
    pos.push(radius, angle, h)
    extra.push(r(), r(), dust ? 1 : 0, bulge ? 1 : 0)
  }
  const uniforms = { time: { value: 0 }, disc: { value: 0 }, shine: { value: 0 }, pixel: { value: 1 } }
  const cloud = points(
    scene,
    pos,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms,
      vertexShader: `
      attribute vec4 info;
      uniform float time,disc,shine,pixel;
      varying vec3 tint;
      varying float haze;
      void main(){
        float d=position.x,theta=position.y;
        float early=1.-disc;
        float a=theta+time*(.17+.18/(d+.55))+early*(info.x-.5)*6.+.055*sin(5.*theta+3.5*d);
        float radius=d*(1.+early*.42);
        vec3 p=vec3(cos(a)*radius,position.z+early*(info.y-.5)*6.,sin(a)*radius);
        vec4 eye=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*eye;
        float big=pow(info.y,14.);
        haze=info.z;
        float sz=mix(1.15+big*3.9,16.+info.x*36.,haze);
        gl_PointSize=clamp(pixel*sz*12./max(1.,-eye.z),1.,90.);
        vec3 cold=mix(vec3(.15,.36,.88),vec3(.59,.9,1.),info.x);
        vec3 warm=mix(vec3(1.,.27,.09),vec3(1.,.83,.56),info.x);
        vec3 col=mix(cold,warm,clamp(1.16-.45*d+info.w*.49,0.,1.));
        if(info.x>.88 && info.z>.5)col=vec3(1.,.1,.32);
        float lum=mix(.14+big*1.32,.024+.029*big,haze);
        float visible=mix(.14+.86*shine,.46+.54*disc,haze);
        tint=col*lum*visible*(1.-smoothstep(3.,5.5,d)*.93);
      }`,
      fragmentShader: `
      varying vec3 tint;
      varying float haze;
      void main(){
        vec2 q=gl_PointCoord*2.-1.;
        float rr=dot(q,q);
        if(rr>1.)discard;
        float glow=mix(exp(-3.8*rr),exp(-5.5*rr),haze);
        gl_FragColor=vec4(tint*glow,1.);
      }`,
    }),
    extra,
  )
  const glow = halo(scene, 8.8, 0xff9752, 0.5)
  const sun = new T.Object3D()
  cloud.add(sun)
  halo(sun, 0.6, 0xffffae, 0.98)
  return {
    scene,
    focus: sun,
    angle: 0.74,
    distance: 12.75,
    fit: 1.11,
    draw(t, frame, pixel) {
      uniforms.time.value = t
      uniforms.disc.value = frame.settled
      uniforms.pixel.value = pixel
      uniforms.shine.value = Math.sqrt(frame.stars / (frame.gas + frame.stars))
      glow.material.opacity = 0.55 * frame.settled
      const a = Math.log(4.28) * twist + offset + t * (0.17 + 0.18 / 3.83)
      sun.position.set(Math.cos(a) * 3.28, 0.035, Math.sin(a) * 3.28)
      sun.visible = host.solar >= 0 && frame.age >= host.frames[host.solar].age
      cloud.rotation.z = -0.24
    },
  }
}

// The existing licensed texture set is served by Arena under /planets/.
function map(name) {
  const texture = new T.TextureLoader().load('/planets/' + name + '.webp')
  texture.colorSpace = T.SRGBColorSpace
  return texture
}
function sphere(parent, size, material) {
  const mesh = new T.Mesh(new T.SphereGeometry(size, 80, 56), material)
  parent.add(mesh)
  return mesh
}
export function solar(seed) {
  const scene = new T.Scene(),
    r = random(seed)
  stars(scene, r)
  const sun = sphere(scene, 0.73, new T.MeshBasicMaterial({ map: map('sun'), color: 0xffdd9a }))
  halo(sun, 6.5, 0xff8824, 1)
  halo(sun, 2.1, 0xffedb7, 1)
  scene.add(new T.AmbientLight(0xe2edff, 0.78), new T.PointLight(0xfff2dc, 2.35, 0, 0))
  const bodies = []
  for (const [i, [name, radius, year]] of [
    ['mercury', 0.085, 0.241],
    ['venus_atmosphere', 0.138, 0.615],
    ['earth_daymap', 0.193, 1],
    ['mars', 0.123, 1.88],
    ['jupiter', 0.38, 11.86],
    ['saturn', 0.32, 29.45],
    ['uranus', 0.21, 84],
    ['neptune', 0.202, 164.8],
  ].entries()) {
    const orbit = [1.18, 1.8, 2.52, 3.28, 4.44, 5.75, 6.8, 7.72][i]
    const path = []
    for (let j = 0; j < 200; j++)
      path.push(new T.Vector3(orbit * Math.cos((j * tau) / 200), 0, orbit * Math.sin((j * tau) / 200)))
    scene.add(
      new T.LineLoop(
        new T.BufferGeometry().setFromPoints(path),
        new T.LineBasicMaterial({
          color: i === 2 ? 0x81d3fb : 0xa8bde1,
          transparent: true,
          opacity: i === 2 ? 0.55 : 0.21,
        }),
      ),
    )
    const body = sphere(scene, radius, new T.MeshStandardMaterial({ map: map(name), roughness: 1 }))
    if (i === 5) {
      const ring = new T.Mesh(
        new T.RingGeometry(0.39, 0.65, 96),
        new T.MeshBasicMaterial({ color: 0xffda9b, side: T.DoubleSide, transparent: true, opacity: 0.65 }),
      )
      ring.rotation.x = 1.28
      body.add(ring)
    }
    if (i === 2) halo(body, 0.95, 0x519dff, 0.6)
    bodies.push({ body, orbit, year, phase: i === 2 ? 0.1 : r() * tau })
  }
  const debris = []
  for (let j = 0; j < 2600; j++) {
    const a = r() * tau,
      d = 3.52 + r() * 0.37
    debris.push(Math.cos(a) * d, (r() - 0.5) * 0.14, Math.sin(a) * d)
  }
  const belt = points(
    scene,
    debris,
    new T.PointsMaterial({ size: 0.021, color: 0xd2b699, transparent: true, opacity: 0.64 }),
  )
  return {
    scene,
    focus: bodies[2].body,
    angle: 0.78,
    distance: 17.5,
    fit: 1.35,
    draw(t) {
      sun.rotation.y = t * 0.04
      belt.rotation.y = t * 0.04
      for (const { body, orbit, year, phase } of bodies) {
        const a = phase - (0.235 * t) / year
        body.position.set(Math.cos(a) * orbit, 0, Math.sin(a) * orbit)
        body.rotation.y = t * 0.23
      }
    },
  }
}
export function globe(seed) {
  const scene = new T.Scene()
  stars(scene, random(seed))
  const globe = new T.Group(),
    spin = new T.Group()
  scene.add(spin)
  spin.add(globe)
  sphere(globe, 2.05, new T.MeshStandardMaterial({ map: map('hd_earth_daymap'), roughness: 0.79 }))
  const clouds = sphere(
    globe,
    2.07,
    new T.MeshPhongMaterial({
      map: map('earth_clouds'),
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      opacity: 0.7,
    }),
  )
  sphere(
    spin,
    2.18,
    new T.ShaderMaterial({
      side: T.BackSide,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `varying float rim;
    void main(){
      vec4 eye=modelViewMatrix*vec4(position,1.);
      rim=max(0.,dot(normalize(normalMatrix*normal),normalize(eye.xyz)));
      gl_Position=projectionMatrix*eye;
    }`,
      fragmentShader: `varying float rim;
    void main(){float t=smoothstep(.025,.34,rim)*(1.-smoothstep(.32,.84,rim));
    gl_FragColor=vec4(.10,.45,1.,t*.52);}`,
    }),
  )
  const moon = sphere(scene, 0.36, new T.MeshStandardMaterial({ map: map('moon') }))
  const sun = new T.DirectionalLight(0xfff4de, 3.8)
  sun.position.set(-4, 1.8, 3.7)
  scene.add(sun, new T.AmbientLight(0x92bfff, 0.41))
  const pin = sphere(globe, 0.024, new T.MeshBasicMaterial({ color: 0xfff8d7 }))
  halo(pin, 0.38, 0xffc662, 1)
  let target = 0,
    lat = 0
  return {
    scene,
    focus: pin,
    angle: 0,
    distance: 7.6,
    fit: 0.94,
    select(zone, initial = false) {
      const site = sites[zone],
        lon = (site.lon * Math.PI) / 180
      lat = (site.lat * Math.PI) / 180
      pin.position.set(
        2.09 * Math.cos(lat) * Math.cos(lon),
        2.09 * Math.sin(lat),
        -2.09 * Math.cos(lat) * Math.sin(lon),
      )
      target = -Math.PI / 2 - lon - 0.28
      if (initial) globe.rotation.y = target
    },
    draw(t, frame, pixel, dt) {
      globe.rotation.y += (target - globe.rotation.y) * (1 - Math.exp(-dt * 4))
      spin.rotation.x += (lat * 0.76 - spin.rotation.x) * (1 - Math.exp(-dt * 4))
      clouds.rotation.y = t * 0.007
      moon.position.set(3.11 * Math.cos(t * 0.026 + 0.1), 1.4, -2 + Math.sin(t * 0.026) * 2)
    },
  }
}
