import * as T from '/three.module.min.js'
import { createPistol, MUZZLE_X } from './pistol.js'
import { createCarriage } from './carriage.js'
import { company, direct, FIRE, SHOT_MS } from './direction.js'
import { createLens } from './lens.js'

const { smoothstep } = T.MathUtils
const vector = (x, y, z) => new T.Vector3(x, y, z)
function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const item = new T.Mesh(geometry, material)
  item.position.set(x, y, z)
  item.castShadow = true
  parent.add(item)
  return item
}
const metal = (color, roughness = .24, metalness = .88) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })

// A cool window, the overhead strip, and tungsten lamps reflected in the blued steel.
function carriageLight(renderer) {
  const room = new T.Scene()
  room.background = new T.Color(0x402325)
  const panels = [
    [-3, 1, 0, 3, 4, 1.1, 2, 4],
    [3, 1, -1, 4, 4, 4, 2.2, 1.1],
    [0, 4, 0, 8, 2, 2.6, 1.9, 1.5],
    [0, 1, 3, 8, .35, 3, 2.7, 2.4],
    [0, 1, -4, 1, 5, 3, 1.8, 1.1],
    [0, 2.1, -3, 8, .13, 6, 4.2, 2.5],
    // Window mullions and lamp filament reflected as narrow ribbons.
    [-2.27, 1.85, -.92, .19, 2.12, 4, 8, 15],
    [-2.25, 1.85, -.52, .08, 2.12, 3, 5, 9],
    [1.96, 1.24, -.42, .22, .86, 17, 8, 2.4],
    [.26, 2.8, 1.94, 5.1, .095, 6, 5.4, 4.8],
  ]
  for (const [x, y, z, w, h, r, g, b] of panels) {
    const material = new T.MeshBasicMaterial({ color: new T.Color(r, g, b), side: T.DoubleSide })
    mesh(room, new T.PlaneGeometry(w, h), material, x, y, z).lookAt(0, 0, 0)
  }
  const generator = new T.PMREMGenerator(renderer)
  const environment = generator.fromScene(room)
  generator.dispose()
  for (const obj of room.children) {
    obj.geometry.dispose()
    obj.material.dispose()
  }
  return environment.texture
}

function deskBell(scene, brass) {
  const bell = new T.Group()
  scene.add(bell)
  const walnut = metal(0x341513, .3, .18)
  const lathe = (profile, material) => mesh(bell, new T.LatheGeometry(
    profile.map(([x, y]) => new T.Vector2(x, y)), 56), material)
  lathe([[0,0], [.125,0], [.128,.008], [.125,.015], [.116,.019], [.115,.03], [0,.03]], walnut)
  lathe([[.124,.007], [.129,.009], [.128,.012], [.123,.014]], brass)
  lathe([[0,.03], [.105,.03], [.11,.035], [.111,.04], [.104,.043],
    [.103,.053], [.105,.057], [.103,.062], [.099,.064], [.096,.076], [.09,.091], [.081,.105],
    [.067,.117], [.053,.125], [.035,.132], [.018,.135], [.018,.14], [0,.14]], metal(0xb07a3b, .19))
  for (const [radius, height] of [[.111,.037], [.104,.054], [.034,.132]]) {
    mesh(bell, new T.TorusGeometry(radius, .0016, 7, 64), brass, 0, height).rotation.x = Math.PI / 2
  }
  const cap = lathe([[0,.136], [.008,.136], [.008,.156], [.023,.157], [.025,.161], [.024,.166],
    [.017,.169], [0,.171]], brass)
  return { bell, cap }
}

function counter(scene, brass) {
  const tray = new T.Group()
  scene.add(tray)
  mesh(tray, new T.BoxGeometry(.36, .025, .13), metal(0x291612, .42, .28), 0, .013)
  mesh(tray, new T.BoxGeometry(.362, .004, .132), brass, 0, .008)
  const colors = [metal(0x961322, .43, .22), metal(0x98a1ad, .31, .64)]
  const crimp = metal(0x372625, .46, .7)
  const rim = new T.TorusGeometry(.0194, .0015, 6, 24)
  const rib = new T.CylinderGeometry(.0215, .0215, .002, 24)
  const socket = new T.CylinderGeometry(.027, .028, .008, 24)
  const cap = new T.CylinderGeometry(.0178, .018, .002, 24)
  const shells = Array.from({length: 6}, () => {
    const shell = new T.Group()
    tray.add(shell)
    mesh(shell, socket, crimp, 0, .027)
    mesh(shell, new T.CylinderGeometry(.022, .023, .03, 20), brass, 0, .04)
    mesh(shell, new T.CylinderGeometry(.025, .025, .006, 20), brass, 0, .033)
    const body = mesh(shell, new T.CylinderGeometry(.02, .022, .071, 20), colors[0], 0, .09)
    mesh(shell, rib, brass, 0, .11)
    mesh(shell, cap, crimp, 0, .125)
    mesh(shell, rim, brass, 0, .126).rotation.x = Math.PI / 2
    return {shell, body}
  })
  function load(live, blank) {
    shells.forEach(({shell, body}, i) => {
      shell.visible = i < live + blank
      body.material = colors[Number(i >= live)]
      shell.position.x = (i - (live + blank - 1) / 2) * .055
    })
  }
  return { tray, load }
}

function lighting(scene, gl) {
  scene.environment = carriageLight(gl)
  scene.environmentIntensity = .36
  const lamp = new T.PointLight(0xffc384,1.4)
  lamp.position.set(.95,.59,-.55)
  const moon = new T.PointLight(0x93c0ff,1.12)
  moon.position.set(-1.06,1.05,-.68)
  const rim = new T.DirectionalLight(0x83bdff,.62)
  rim.position.set(-2.05,.82,-2.18)
  const key = new T.DirectionalLight(0xffdfb9,1.08)
  key.position.set(1.82,2.6,.46)
  key.target.position.set(0,.49,-.45)
  key.castShadow = true
  key.shadow.mapSize.set(1536,1536)
  Object.assign(key.shadow.camera, {left:-1.74, right:1.74, bottom:-1.47, top:1.47, near:.25, far:5.1})
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.normalBias = .0028
  key.shadow.bias = -.00016
  key.shadow.radius = 3
  gl.shadowMap.enabled = true
  gl.shadowMap.type = T.PCFShadowMap
  const flash = new T.PointLight(0xffbf78,0,2.7)
  scene.add(lamp,moon,rim,key,key.target,flash,new T.HemisphereLight(0xc9ddff,0x905040,.24))
  return {lamp,moon,flash}
}

function halo() {
  const data = new Uint8Array(64*64*4)
  for (let i=0;i<64*64;i++) {
    const r2 = ((i%64-31.5)**2 + ((i>>6)-31.5)**2)/1024
    data.set([255,255,255,Math.round(255*Math.max(0,1-r2)**3)],4*i)
  }
  const tex = new T.DataTexture(data,64,64)
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return tex
}

// A short jet separates from the muzzle as the arm recoils. Its billows slow
// down along the bore axis and drift upward in carriage space.
function powder(scene) {
  const age = {value:0}
  const jet = {value:vector(0,0,0)}
  const material = new T.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms:{age,jet},
    vertexShader:`
      uniform float age;
      uniform vec3 jet;
      varying vec2 st;
      varying float density;
      void main(){
        float i = float(gl_InstanceID);
        float k = i/15.;
        float t = max(0.,age-.085*k);
        float a = i*2.4+t*3.;
        vec3 offset = jet*(.33-.28*k)*(1.-exp(-16.*t));
        offset += vec3(cos(a),sin(a),sin(i*1.7))*(.011+.155*t);
        offset.y += t*(.21+.22*k);
        vec4 center = modelViewMatrix*vec4(offset,1.);
        center.xy += position.xy*(.056+t*(.7+.18*cos(i)));
        gl_Position = projectionMatrix*center;
        st = mat2(cos(a),sin(a),-sin(a),cos(a))*(uv-.5);
        density = .097*smoothstep(0.,.04,t)*(1.-smoothstep(.085,.61,t));
      }`,
    fragmentShader:`
      varying vec2 st;
      varying float density;
      void main(){
        vec2 p = st+.057*sin(19.*st.yx+sin(41.*st));
        float strength = max(0.,1.-4.*dot(p,p));
        gl_FragColor = vec4(.43,.39,.36,density*strength*strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const cloud = new T.InstancedMesh(new T.PlaneGeometry(1,1),material,16)
  cloud.frustumCulled = false
  scene.add(cloud)
  return (event, t, gun, warmup) => {
    const dt = (t-FIRE)*SHOT_MS/1000
    cloud.visible = warmup || (event?.round === 'live' && dt >= 0 && dt < .7)
    if (!cloud.visible) return
    if (warmup || dt === 0) {
      gun.localToWorld(cloud.position.set(MUZZLE_X,0,0))
      jet.value.set(-1,0,0).applyQuaternion(gun.quaternion)
    }
    age.value = Math.max(0,dt)
  }
}

function lamplight(scene,map) {
  // Lint drifts through a small volume around the reading lamp. It catches
  // the light as it rises through the shade, then disappears into shadow.
  const count = 88
  const points = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array(count*3),3)
  const color = new T.BufferAttribute(new Float32Array(count*3),3)
  points.setAttribute('position',pos)
  points.setAttribute('color',color)
  const dust = new T.Points(points,new T.PointsMaterial({
    map, size:.009, vertexColors:true, transparent:true, depthWrite:false,
    blending:T.AdditiveBlending
  }))
  dust.frustumCulled = false
  scene.add(dust)
  return seconds => {
    for (let i=0;i<count;i++) {
      const a = 2.4*i+seconds*.18
      const radius = .21+.36*(i*.3247%1)
      const h = (i*.75488+seconds*(.045+.024*Math.cos(i)))%1
      const power = .46*Math.sin(h*Math.PI)**2*(1.2-radius)*(.58+.42*Math.sin(3*a+i))
      pos.setXYZ(i,.97+radius*Math.cos(a),.22+1.02*h,-.55+radius*Math.sin(a))
      color.setXYZ(i,power,power*.62,power*.25)
    }
    pos.needsUpdate = color.needsUpdate = true
  }
}

function details(scene,gun,flash,bell,tray,hands) {
  const map = halo()
  const dust = lamplight(scene,map)
  function shade(size, depth, opacity, parent) {
    const mat = new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,opacity,color:0x110308})
    const shadow = new T.Mesh(new T.PlaneGeometry(size,depth),mat)
    shadow.rotation.x = -Math.PI/2
    shadow.position.y = .002
    parent.add(shadow)
    return shadow
  }
  shade(.47,.45,.94,bell)
  shade(.685,.275,.94,tray)
  const gunShade = shade(1.48,.334,.81,scene)
  const shadows = hands.map(()=>shade(.62,.36,.7,scene))
  const pivot = vector(0,0,0), center = vector(0,0,0)
  const smoke = powder(scene)
  const sprite = new T.Sprite(new T.SpriteMaterial({
    map, color:0xffc46f, transparent:true, blending:T.AdditiveBlending, depthWrite:false,
  }))
  scene.add(sprite)
  // Prime both transparent shaders on the first frame at zero opacity.
  let warmup = true
  return (ev,t,seconds) => {
    dust(seconds)
    hands.forEach((hand,i)=>{
      const shadow = shadows[i]
      hand.getWorldPosition(pivot)
      hand.localToWorld(center.set(-.202,.02,-.01))
      shadow.position.set(center.x,.007,center.z)
      shadow.rotation.set(-Math.PI/2, Math.atan2(pivot.z-center.z,center.x-pivot.x),0,'YXZ')
      shadow.material.opacity = .78*(1-smoothstep(center.y,.088,.27))
    })
    smoke(ev,t,gun,warmup)
    const hot = ev?.round === 'live' && t >= FIRE ? Math.max(0,1-(t-FIRE)*19)**2 : 0
    sprite.visible = warmup || hot > 0
    flash.intensity = 4.4*hot
    if (sprite.visible) {
      flash.position.set(MUZZLE_X-.025,0,0)
      gun.localToWorld(flash.position)
      sprite.position.copy(flash.position)
      sprite.scale.setScalar(.22 + .42*hot)
      sprite.material.opacity = hot
    }
    warmup = false
    gunShade.position.set(gun.position.x,.007,gun.position.z)
    const dir = vector(1,0,0).applyQuaternion(gun.quaternion)
    gunShade.rotation.set(-Math.PI/2, Math.atan2(-dir.z,dir.x),0,'YXZ')
    gunShade.material.opacity = .85 * (1-smoothstep(gun.position.y,.053,.33))
  }
}

export function createTable(canvas) {
  const options = {antialias:true, alpha:false, powerPreference:'high-performance'}
  const context = canvas.getContext('webgl2',options)
  if (!context) return null
  const gl = new T.WebGLRenderer({canvas, context, ...options})
  gl.toneMapping = T.ACESFilmicToneMapping
  gl.toneMappingExposure = .94
  const scene = new T.Scene()
  scene.background = new T.Color(0x0b0507)
  const camera = new T.PerspectiveCamera(51,1,.045,14)
  const lens = createLens(gl,camera)
  const {lamp,moon,flash} = lighting(scene,gl)
  const cabin = createCarriage(scene)
  const gun = createPistol()
  scene.add(gun)
  const {pose,hands} = company(scene,gun,cabin.windowPane)
  const brass = metal(0xd59346,.23)
  const {bell,cap} = deskBell(scene,brass)
  const {tray,load} = counter(scene,brass)
  bell.position.set(.834,.002,.034)
  tray.position.set(-.876,.002,.022)
  tray.rotation.y = .14
  const accents = details(scene,gun,flash,bell,tray,hands)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pointer = new T.Vector2()
  const offset = new T.Vector2()
  const ray = new T.Raycaster()
  let holder = 0, width = 0, height = 0, compact = false
  const boot = performance.now()
  let action = null, previous = 0, frameId = 0, lost = false
  function draw(now) {
    if (lost || !width || !height) return
    const seconds = reduced.matches ? 0 : (now-boot)/1000
    const ev = reduced.matches ? null : action?.event
    const t = ev ? action.phase : 0
    const ring = ev?.action === 'ring' ? smoothstep(t,0,.40)*(1-smoothstep(t,.55,1)) : 0
    const press = ring ? smoothstep(t,.315,.417)*(1-smoothstep(t,.44,.58)) : 0
    cap.position.y = -.017*press
    bell.rotation.z = ring && t>.42 ? .034*Math.sin((t-.42)*62)*Math.exp(-6*(t-.42)) : 0
    const button = bell.position.clone()
    button.y += .189 + cap.position.y
    pointer.lerp(offset,1-Math.exp(-Math.min(100,now-previous)/90))
    previous = now
    const look = pointer.clone().multiplyScalar(ev ? 0 : 1)
    const optics = direct(camera,seconds,ev,t,look,compact)
    pose(seconds,ev,t,holder,button,ring,look.x,camera)
    lamp.intensity = 1.38 + .029*Math.sin(4.9*seconds)
    // A signal passes the window, sweeping a reflection along the barrel.
    const pass = (seconds+1.5)%8.6-4.3
    moon.position.z = -.68+.59*Math.tanh(2.6*pass)*Math.exp(-pass*pass)
    moon.intensity = 1.28+.12*Math.cos(1.4*seconds)+1.12*Math.exp(-7*pass*pass)
    cabin.update(seconds)
    accents(ev,t,seconds)
    if (lens) lens.draw(scene,seconds,optics.focus,optics.aperture)
    else gl.render(scene,camera)
  }

  // Each audible cue is scheduled on the same frame as its physical gesture.
  // Keep the impact frame even if the browser missed it while compiling shaders.
  function frame(now) {
    frameId = 0
    if (lost || document.hidden) return
    const a = action
    if (a) {
      const progress = Math.min(1,(now-a.start)/a.duration)
      a.phase = progress
      for (const cue of a.cues) {
        if (cue.played || progress < cue.at) continue
        cue.played = true
        cue.run()
        if (cue.at === FIRE && !reduced.matches) {
          a.phase = FIRE
          break
        }
      }
    }
    if (a || now-previous>=40 || pointer.distanceToSquared(offset)>.001) draw(now)
    if (a?.phase === 1) {
      action = null
      a.done()
    }
    if (!reduced.matches || action) schedule()
  }
  function schedule() {
    if (!frameId && !lost && !document.hidden) frameId = requestAnimationFrame(frame)
  }
  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height || lost) return
    camera.aspect = width/height
    compact = height < 570 && width > height
    const pixelBudget = matchMedia('(pointer: coarse)').matches ? 1320000 : 2350000
    const ratio = Math.min(devicePixelRatio,2,2000/width,1450/height,Math.sqrt(pixelBudget/(width*height)))
    gl.setSize(Math.round(width*ratio),Math.round(height*ratio),false)
    lens?.resize(canvas.width,canvas.height)
    draw(performance.now())
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  document.addEventListener('visibilitychange',schedule)
  reduced.addEventListener('change',schedule)
  canvas.addEventListener('webglcontextlost',()=>{
    lost = true
    cancelAnimationFrame(frameId)
    observer.disconnect()
    document.removeEventListener('visibilitychange',schedule)
    reduced.removeEventListener('change',schedule)
    if (action) {
      for (const cue of action.cues) if (!cue.played) cue.run()
      action.done()
      action = null
    }
  })
  let drag, dragged = false
  canvas.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0) return
    dragged = false
    if (action || reduced.matches) return
    drag = {x:e.clientX,y:e.clientY,id:e.pointerId}
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove',e=>{
    if (!drag || drag.id!==e.pointerId) return
    offset.set((drag.x-e.clientX)/width*5,(e.clientY-drag.y)/height*4).clampScalar(-1.7,1.7)
    if (offset.length()>.075) dragged = true
  })
  canvas.addEventListener('lostpointercapture',()=>{
    drag = null
    offset.set(0,0)
  })
  canvas.addEventListener('click',e=>{
    if (dragged) e.stopImmediatePropagation()
  })
  resize()
  schedule()
  return {
    update(view) {
      holder = view.winner ?? view.turn
      load(view.live,view.blank)
      if (!action) draw(performance.now())
    },
    play(event,duration,cues) {
      return new Promise(done=>{
        action = {start:performance.now(), event, duration, phase:0, cues, done}
        schedule()
      })
    },
    hit(x,y) {
      if (lost || action || !width || !height) return null
      ray.setFromCamera(new T.Vector2(x/width*2-1,1-y/height*2), camera)
      if (ray.intersectObject(bell).length) return 'ring'
      if (ray.intersectObject(cabin.windowPane).length) return 'peek'
      return null
    },
  }
}
