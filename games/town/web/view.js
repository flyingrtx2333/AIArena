import * as T from '/three.module.min.js'
import { buildWorld } from './world.js'
import { actor } from './actors.js'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const { sin, cos, PI } = Math
// Orthographic depth is linear. Keep nearby conversation partners in focus,
// sampling coarser levels of the colour texture only for distant scenery.
function portraitLens(renderer, scene, camera) {
  const frame = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    samples: 4,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    colorSpace: T.SRGBColorSpace,
  })
  const pass = new T.Scene()
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2)
  const uniforms = {
    shot: { value: frame.texture },
    depth: { value: frame.depthTexture },
    focal: { value: 0 },
    strength: { value: 0 },
    range: { value: camera.far - camera.near },
  }
  pass.add(
    new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: `varying vec2 pos;
      void main(){pos=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `varying vec2 pos;
      uniform sampler2D shot,depth;
      uniform float focal,strength,range;
      void main(){
        float dist=(texture2D(depth,pos).r-focal)*range;
        float blur=strength*smoothstep(1.51,6.96,abs(dist));
        vec3 col=textureLod(shot,pos,2.94*sqrt(blur)).rgb;
        col=mix(col,vec3(.81,.866,.94),.061*blur);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
      }),
    ),
  )
  const point = new T.Vector3()
  return (follow, scale) => {
    if (!follow || scale < 1.46) return renderer.render(scene, camera)
    frame.setSize(renderer.domElement.width, renderer.domElement.height)
    point.copy(follow)
    point.y = 1.22
    uniforms.focal.value = point.project(camera).z * 0.5 + 0.5
    uniforms.strength.value = clamp((scale - 1.46) * 0.345, 0, 1)
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.render(pass, screen)
  }
}

export function view(town, choose) {
  const canvas = document.querySelector('#scene'),
    layer = document.querySelector('#labels')
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-15, 15, 9, -9, 0.2, 135)
  const light = buildWorld(scene)
  const draw = portraitLens(renderer, scene, camera)
  let lastShadow = -1
  const pin = new T.Vector3()
  const cast = town.residents.map((a) => {
    const btn = document.createElement('button')
    btn.className = 'name'
    btn.dataset.i = a.i
    btn.innerHTML = '<span class="speech"></span><b></b>'
    btn.lastChild.textContent = a.name
    btn.onclick = () => choose(a.i)
    layer.append(btn)
    return { ...actor(scene, a), a, btn, bubble: btn.firstChild }
  })
  let w,
    h,
    span,
    zoom = 1,
    scale = 1,
    selected = -1,
    x = 0,
    z = 0,
    azimuth = 0.32,
    angle = 0.32,
    pitch = 0.6
  let lookX = 0,
    lookZ = 0
  let followZoom, phoneOffset
  const resize = () => {
    w = canvas.clientWidth
    h = canvas.clientHeight
    span = Math.min(39, Math.max(22, Math.min(30, (17.8 * w) / h), (15.4 * w) / h))
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7, 2150 / w))
    renderer.setSize(w, h, false)
    // In portrait orientation frame the figure between the clock and profile.
    const mobile = w < 730 && h > 550
    const top = document.querySelector('#tempo').getBoundingClientRect().bottom
    const safe = parseFloat(getComputedStyle(document.querySelector('#panel')).bottom) || 101
    const bottom = h - safe - Math.min(h * 0.38, 320)
    phoneOffset = h / 2 - (top + bottom) / 2 - 4
    followZoom = mobile
      ? clamp(((bottom - top - 42) * span) / (w * 2.425), 1.4, 7.25)
      : Math.min(4.45, (h * (h <= 550 ? 0.181 : 0.247) * span) / w)
    if (selected >= 0) zoom = followZoom
  }
  resize()
  window.addEventListener('resize', resize)
  const home = () => {
    x = z = 0
    zoom = 1
    azimuth = angle + Math.atan2(sin(0.32 - angle), cos(0.32 - angle))
  }
  const focus = (i) => {
    selected = i
    if (i < 0) home()
    else {
      const resident = town.residents[i]
      const bearing = Math.atan2(sin(resident.angle), cos(resident.angle))
      const target = bearing - Math.sign(bearing) * (Math.abs(bearing) > 0.75 ? 0.753 : 0.47)
      azimuth = angle + Math.atan2(sin(target - angle), cos(target - angle))
      zoom = followZoom
    }
  }
  const multiply = (factor) => {
    zoom = clamp(zoom * factor, 0.85, 7.25)
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      multiply(Math.exp(-e.deltaY * 0.0014))
    },
    { passive: false },
  )
  const pointers = new Map()
  let pressed,
    travel = 0
  const gap = () => {
    const [a, b] = [...pointers.values()]
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pressed = e.button
    travel = pointers.size > 1 ? 40 : 0
  }
  canvas.onpointermove = (e) => {
    const from = pointers.get(e.pointerId)
    if (!from) return
    const dx = e.clientX - from.x,
      dy = e.clientY - from.y
    travel += Math.abs(dx) + Math.abs(dy)
    const dist = pointers.size === 2 ? gap() : 0
    from.x = e.clientX
    from.y = e.clientY
    if (dist) multiply(gap() / dist)
    else if (pressed === 2 || e.shiftKey || selected >= 0) azimuth -= dx * 0.008
    else {
      const k = span / w / scale
      x = clamp(x - k * (dx * cos(angle) + (dy * sin(angle)) / sin(pitch)), -10, 11)
      z = clamp(z + k * (dx * sin(angle) - (dy * cos(angle)) / sin(pitch)), -8, 8)
    }
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointercancel = (e) => pointers.delete(e.pointerId)
  canvas.onpointerup = (e) => {
    pointers.delete(e.pointerId)
    if (pointers.size || travel > 10 || pressed !== 0) return
    const nearest = cast.find(({ btn }) => {
      const b = btn.getBoundingClientRect()
      return (
        !btn.hidden &&
        Math.abs(e.clientX - b.x - b.width / 2) < Math.max(22, spanPixels() * 0.44) &&
        e.clientY >= b.bottom &&
        e.clientY - b.bottom < 2.41 * spanPixels()
      )
    })
    if (nearest) choose(nearest.a.i)
    else if (selected >= 0) choose(-1)
  }
  const spanPixels = () => (w * scale) / span
  function render(t, dt, delta, thinking) {
    for (const item of cast) item.update(t, dt, town.time, selected === item.a.i)
    const k = 1 - Math.exp(-delta * 5)
    scale += (zoom - scale) * k
    angle += (azimuth - angle) * k
    const short = selected >= 0
    const mobile = w < 730 && h > 550
    const tilt = short ? 0.198 : 0.606
    pitch += (tilt - pitch) * k
    const width = span / scale,
      height = (width * h) / w
    const follow = cast[selected]?.anchor.position
    const changed = light(t, town.time, town.event?.type === 'rain', follow, angle, pitch)
    if (changed || t - lastShadow > 1 / 15) {
      renderer.shadowMap.needsUpdate = true
      lastShadow = t
    }
    const dx = short && !mobile ? (Math.min(195, w * 0.186) / w) * width : 0
    const dz = short && mobile ? (phoneOffset * width) / w / sin(pitch) : 0
    lookX += ((follow?.x ?? x) + dx * cos(angle) + dz * sin(angle) - lookX) * k
    lookZ += ((follow?.z ?? z) - dx * sin(angle) + dz * cos(angle) - lookZ) * k
    const y = short ? 1.224 + (mobile ? 0 : clamp((scale - 4.45) * 0.14, 0, 0.45)) : 1.375
    camera.position.set(
      lookX + 48 * sin(angle) * cos(pitch),
      y + 48 * sin(pitch),
      lookZ + 48 * cos(angle) * cos(pitch),
    )
    camera.lookAt(lookX, y, lookZ)
    Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 })
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    draw(follow, scale)
    const used = []
    const speaker = town.residents
      .filter((a) => a.line && town.time - a.lineTime < 17)
      .sort((a, b) => b.lineTime - a.lineTime)[0]
    const order = [...cast].sort(
      (a, b) =>
        Number(b.a.i === selected) - Number(a.a.i === selected) ||
        Number(b.a === speaker) - Number(a.a === speaker),
    )
    for (const { a, btn, bubble, anchor } of order) {
      pin.copy(anchor.position)
      pin.y = 2.317
      pin.project(camera)
      const u = ((pin.x + 1) * w) / 2,
        v = ((1 - pin.y) * h) / 2
      const speaking = speaker === a && u > 99 && w - u > 99 && v > (mobile ? 221 : 165)
      let top = v
      const bw = Math.max(51, a.name.length * 7.5 + 21)
      for (const { x, y, half } of used)
        if (Math.abs(u - x) < bw * 0.5 + half + 4 && Math.abs(top - y) < 28) top = y - 29
      btn.hidden =
        u < bw / 2 ||
        u > w - bw / 2 ||
        top < 60 ||
        top > h - 58 ||
        (short && mobile && a.i !== selected) ||
        (short && !mobile && u > w - 344) ||
        top < v - 61
      if (btn.hidden) continue
      used.push({ x: u, y: top, half: bw / 2 })
      const content = speaking ? a.line : ''
      if (bubble.textContent !== content) bubble.textContent = content
      btn.style.transform = 'translate(' + Math.round(u) + 'px,' + Math.round(top) + 'px) translate(-50%,-100%)'
      btn.classList.toggle('hot', a.i === selected)
      btn.classList.toggle('thinking', thinking === a.i)
      btn.style.zIndex = speaking ? 3 : a.i === selected ? 2 : 1
    }
  }
  return { focus, multiply, render }
}
