import * as T from '/three.module.min.js'
import { buildPath, buildRoad } from './road.js'
import { motorcycle } from './bike.js'
import { disposeGroup, halo } from './textures.js'

const { sin, cos } = Math
const { clamp, lerp } = T.MathUtils
const folder = '/games/moto/'
const mobile = () => innerWidth < 670
const v = (x, y, z) => new T.Vector3(x, y, z)

function backdrop(texture) {
  return new T.Mesh(
    new T.SphereGeometry(650, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { plate: { value: texture }, hue: { value: new T.Color(0xffffff) }, probe: { value: false } },
      vertexShader: `varying vec3 ray;
    void main() { ray = position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D plate;
    uniform vec3 hue;
    uniform bool probe;
    varying vec3 ray;
    void main(){
      vec3 dir=normalize(ray);
      float u=.5+atan(dir.x,-dir.z)/3.14159265;
      float h=.186+asin(dir.y)*.94;
      // The angle wraps by 2 at the rear. Avoid sampling a coarser mip at that seam.
      vec3 col=textureLod(plate,vec2(u,clamp(h,0.005,.997)),0.).rgb;
      col=mix(col,vec3(.45,.286,.156),1.-smoothstep(.0,.115,h));
      if(probe) {
        // The road and warm verges are below the horizon, not another sky.
        vec3 ground=mix(vec3(.037,.033,.034),vec3(.31,.146,.068),smoothstep(-.76,-.14,dir.y));
        col=mix(ground,col,smoothstep(-.16,.015,dir.y));
      }
      gl_FragColor=vec4(hue*col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  )
}

// Bake the visible panorama at its actual elevation and heading. Only the
// lighting preset changes between stages, so never rebuild this during a lap.
function reflections(renderer, sky) {
  const probe = new T.Scene()
  const dome = sky.clone()
  dome.scale.setScalar(0.1)
  probe.add(dome)
  const cache = []
  const generator = new T.PMREMGenerator(renderer)
  return (kind) => {
    if (!cache[kind]) {
      dome.material.uniforms.probe.value = true
      cache[kind] = generator.fromScene(probe, 0, 0.1, 100)
      dome.material.uniforms.probe.value = false
    }
    return cache[kind].texture
  }
}

function exhaust(scene) {
  const sprites = []
  const soft = halo()
  for (let i = 0; i < 56; i++) {
    const mat = new T.SpriteMaterial({ map: soft, transparent: true, depthWrite: false })
    const puff = new T.Sprite(mat)
    scene.add(puff)
    sprites.push(puff)
  }
  return (positions, t) => {
    for (const [i, o] of sprites.entries()) {
      const r = positions[i % positions.length]
      const spark = r[5] & 32
      o.visible = !!(spark || r[5] & 24)
      if (!o.visible) continue
      const age = (t * (spark ? 3 : 1.5) + i * 0.147) % 1
      const amount = spark ? 0.18 : 1.55
      o.position
        .copy(r.point.pos)
        .add(
          v(
            1.6 * age * cos(i * 7) - sin(r.point.yaw) * (age * 2.9 + 0.83),
            0.18 + age * (1 + sin(i * 71) * 0.6),
            1.6 * age * sin(i * 7) + cos(r.point.yaw) * (age * 2.9 + 0.83),
          ),
        )
      o.material.color.set(spark ? '#ffe550' : '#e6d3b8')
      o.material.opacity = (1 - age) * (spark ? 1 : 0.54)
      o.scale.setScalar((0.36 + age) * amount)
    }
  }
}

// The central rider stays sharp. Only the moving verge and near asphalt get
// a longer shutter at speed. The HUD is composited separately by the browser.
function shutter(renderer) {
  const depth = new T.DepthTexture(1, 1)
  const frame = new T.WebGLRenderTarget(1, 1, {
    samples: Math.min(2, renderer.capabilities.maxSamples),
    type: T.HalfFloatType,
    depthTexture: depth,
  })
  const screen = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const material = new T.ShaderMaterial({
    uniforms: {
      image: { value: frame.texture },
      strength: { value: 0 },
      depths: { value: depth },
      projection: { value: new T.Matrix4() },
    },
    depthWrite: false,
    depthTest: false,
    vertexShader: `varying vec2 coord;
      void main(){ coord=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `uniform sampler2D image;
      uniform float strength;
      uniform sampler2D depths;
      uniform mat4 projection;
      varying vec2 coord;
      vec3 viewPoint(vec2 p) {
        float d=texture2D(depths,p).r*2.-1.;
        float z=projection[3][2]/(d+projection[2][2]);
        return vec3((p*2.-1.)/vec2(projection[0][0],projection[1][1]),-1.)*z;
      }
      // Occlusion in a 22 cm neighbourhood. Reconstruct view-space distances
      // to avoid halos where a rider crosses the distant landscape.
      float contact(){
        vec3 center=viewPoint(coord);
        vec3 n=normalize(cross(dFdx(center),dFdy(center)));
        if(center.z< -16.) return 1.;
        vec2 scale=vec2(projection[0][0],projection[1][1])*.5/(-center.z);
        vec2 arm=vec2(1.,0.);
        float shade=0.;
        for(int i=0;i<12;i++){
          arm=mat2(-.737,.675,-.675,-.737)*arm;
          vec3 v=viewPoint(coord+scale*arm*(.014+float(i)*.013))-center;
          float dist=max(length(v),.001);
          shade+=max(0.,dot(n,v)/dist-.085)*(1.-smoothstep(.03,.22,dist));
        }
        return 1.-min(.55,shade*.155)*smoothstep(-16.,-8.,center.z);
      }
      void main(){
        vec2 d=coord-vec2(.5,.58);
        float sides=smoothstep(.10,.47,abs(d.x));
        float ground=1.-smoothstep(.02,.74,coord.y);
        vec2 delta=d*(sides+.25*ground)*ground*strength;
        vec3 col=texture2D(image,coord).rgb*2.;
        for(int i=1;i<=5;i++) col+=texture2D(image,coord-delta*float(i)).rgb;
        col*=contact()/7.;
        // Roll off hot reflections without crushing blacks or pushing
        // the blue channel towards saturation in the shadow of the rider.
        float peak=max(col.r,max(col.b,col.g));
        if(peak>.76){
          float mapped=1.-.0576/(peak-.52);
          col=mix(col*(mapped/peak),vec3(mapped),1.-1./(1.+.19*(peak-mapped)));
        }
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  screen.add(new T.Mesh(new T.PlaneGeometry(2, 2), material))
  return (scene, lens, speed) => {
    frame.setSize(renderer.domElement.width, renderer.domElement.height)
    material.uniforms.projection.value.copy(lens.projectionMatrix)
    material.uniforms.strength.value = clamp((speed - 18) / 60, 0, 1) * 0.008
    renderer.setRenderTarget(frame)
    renderer.render(scene, lens)
    renderer.setRenderTarget(null)
    renderer.render(screen, camera)
  }
}

export async function venue(canvas) {
  const lightweight = mobile() || matchMedia('(prefers-reduced-motion: reduce), (pointer: coarse)').matches
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: lightweight,
    powerPreference: 'high-performance',
  })
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  const shoot = lightweight || !hdr ? (scene, lens) => renderer.render(scene, lens) : shutter(renderer)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene()
  scene.fog = new T.FogExp2(0xffe2c3, 0.0036)
  const camera = new T.PerspectiveCamera(54, 1, 0.075, 900)
  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.85, Math.sqrt(2900000 / (innerWidth * innerHeight))))
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)
  const loader = new T.TextureLoader()
  const [plate, atlas] = await Promise.all(
    ['sierra', 'baja'].map(async (name) => {
      const tex = await loader.loadAsync(folder + name + '.webp')
      tex.colorSpace = T.SRGBColorSpace
      return tex
    }),
  )
  plate.wrapS = T.MirroredRepeatWrapping
  atlas.anisotropy = 4
  const sky = backdrop(plate)
  sky.renderOrder = -100
  scene.add(sky)
  const environment = hdr ? reflections(renderer, sky) : () => null
  scene.environmentIntensity = 0.77
  const sun = new T.DirectionalLight(0xffebce, 3.45)
  const bounce = new T.HemisphereLight(0xeef5ff, 0xf8dab9, hdr ? 0.83 : 1.52)
  sun.castShadow = true
  const size = mobile() ? 1024 : 2048
  sun.shadow.mapSize.set(size, size)
  Object.assign(sun.shadow.camera, { left: -13, right: 13, bottom: -12, top: 12, near: 1, far: 68 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = mobile() ? 0.013 : 0.006
  sun.shadow.bias = -0.000056
  scene.add(sun, sun.target, bounce)

  const bikes = [],
    puff = exhaust(scene)
  let path, road, frame, signature
  const pin = new T.Vector3()
  function load(data) {
    frame = data
    const key = JSON.stringify(frame.course)
    if (key !== signature) {
      if (road) disposeGroup(road)
      signature = key
      path = buildPath(data.course)
      road = buildRoad(scene, data.course, path, atlas.clone())
      const kind = data.course.kind
      sky.material.uniforms.hue.value.set([0xffffff, 0xdceeff, 0xffd5aa][kind])
      scene.environment = environment(kind)
      sun.color.set([0xffedd6, 0xfffaf0, 0xffc484][kind])
      scene.fog.color.set([0xffe4c3, 0xfff4e9, 0xffce99][kind])
    }
    while (bikes.length < frame.seats.length) bikes.push(motorcycle(scene, bikes.length))
    bikes.forEach((b, i) => {
      b.root.visible = i < frame.seats.length
    })
    return path
  }

  function draw(t, follow, mode) {
    const { samples, dt, course } = frame
    const tick = clamp(t / dt, 0, samples.length - 1)
    const step = Math.floor(tick),
      mix = tick - step
    const at = (i, n) => samples[clamp(i, 0, samples.length - 1)][n]
    const riders = samples[step].map((start, i) => {
      const next = at(step + 1, i)
      const r = start.map((value, j) => (j < 3 || j === 4 ? lerp(value, next[j], mix) : value))
      const [s, x] = r
      const end = frame.scores.at(-1)?.find((row) => row.seat === frame.seats[i])?.time
      if (end && end < t) {
        const dt = t - end
        r[0] = course.length + Math.min(88, dt * r[2] * 0.77)
        r[5] = 0
      }
      const direction = lerp(next[1] - at(step - 1, i)[1], at(step + 2, i)[1] - start[1], mix) * 0.38
      let kick = 0,
        fall = 0
      for (let a = -2; a <= 1; a++) {
        const p = at(step + a, i)
        if (p[6]) kick += p[6] * Math.max(0, 1 - Math.abs(mix - a - 0.15) * 0.73)
        if (p[5] & 16) fall = Math.max(fall, 1 - Math.abs(mix - a) * 0.5)
      }
      r.point = path(r[0], x)
      bikes[i].pose(r, r.point, t, direction, kick, fall)
      return r
    })
    const primary = riders[follow]
    const [s, x, speed, , , flags] = primary
    const narrow = camera.aspect < 0.93
    let eye, aim
    const input = at(Math.max(0, step - 1), follow)
    const lag = clamp(lerp(input[1], at(step, follow)[1], mix) - x, -0.6, 0.6)
    const race = primary.point
    let fov = narrow ? 67 : 52
    if (mode === 1) {
      eye = path(s - 9, x * 0.53, 5.16).pos
      aim = path(s + 8, x * 0.28, 0.35).pos
    } else if (mode === 2) {
      eye = path(s + 4.65, x - 0.61, 1.27).pos
      aim = path(s - 0.8, x, 0.89).pos
      fov += 3
    } else if (mode === 3) {
      eye = path(s - 16, x * 0.36, 22).pos
      aim = path(s + 6, x * 0.2, 0).pos
    } else {
      const dist = (narrow ? 4.34 : innerHeight < 500 ? 5.22 : 4.82) + clamp(speed / 70, 0, 1) * 0.26
      eye = path(s - dist, x * 0.94 + lag * 0.33, 2.02).pos
      aim = path(s + 9, x * 0.82, narrow ? 0.45 : 0.61).pos
      fov += Math.max(0, speed - 42) * 0.155
    }
    if (flags & 32) eye.y += sin(t * 85) * 0.038
    camera.fov = fov
    camera.updateProjectionMatrix()
    camera.position.copy(eye)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    if (!mode) camera.rotateZ(race.turn * 2.9)
    camera.updateMatrixWorld()
    road.userData.faceCamera(eye)
    sky.position.copy(eye)
    sun.target.position.copy(race.pos)
    sun.position.copy(race.pos).add(v(27, course.kind === 2 ? 14 : 23, -9))
    for (const [i, r] of riders.entries()) {
      // Avoid driving the lens through a trailing rider or hiding the selected bike.
      const offset = mode === 2 ? r[0] - s : s - r[0]
      const close = mode === 0 || mode === 2
      const hidden = close && offset > 0.65 && offset < 6 && Math.abs(r[1] - x) < 1.02
      bikes[i].root.visible = !hidden
      if (hidden) continue
      pin.copy(r.point.pos)
      pin.y += 1.98
      pin.project(camera)
      r.label = pin.z < 1 && pin.z > 0 ? [(1 + pin.x) * 0.5, (1 - pin.y) * 0.5] : null
    }
    puff(riders, t)
    shoot(scene, camera, mode === 3 ? 0 : speed)
    return riders
  }
  return { load, draw }
}
