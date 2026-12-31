import * as T from '/three.module.min.js'
import { V, pi } from './shapes.js'
import { lighting } from './light.js'
import { loadResidents } from './rig.js'
import { actor } from './actors.js'
import { buildHome, styleHome } from './home.js'
import { clamp } from './simulation.js'

export async function createScene(canvas, choose) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene()
  scene.background = new T.Color(0xa1d9df)
  scene.fog = new T.FogExp2(0xc9e7db, 0.013)
  const camera = new T.OrthographicCamera(-8, 8, 5, -5, 0.25, 68)
  const render = lighting(renderer, camera)
  const sky = new T.HemisphereLight(0xfffaf1, 0xc6a393, 1.77)
  const sun = new T.DirectionalLight(0xffebc6, 2.37)
  const fill = new T.DirectionalLight(0xfff4ee, 0.41)
  sun.position.set(-7, 10, -5)
  fill.position.set(3, 6, 7)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -10, right: 10, bottom: -9, top: 9, near: 0.5, far: 31 })
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.012
  sun.shadow.bias = -0.00022
  scene.add(sky, sun, fill)
  const residents = loadResidents().catch((error) => {
    throw new Error('人物模型加载失败，请刷新重试', { cause: error })
  })
  const home = buildHome(scene)
  const people = (await residents).map((model, id) => actor(scene, id, model))
  const world = V(0, 0, 0),
    target = V(0, 0, 0),
    ray = new T.Raycaster(),
    level = new T.Plane(V(0, 1, 0), 0)
  let yaw,
    tilt,
    zoom,
    follow = -1,
    width = 0,
    height = 0,
    scale,
    now = 0
  const dayColor = new T.Color(0xfffaff),
    nightColor = new T.Color(0x889cec)
  const morning = new T.Color(0xffae6c),
    noon = new T.Color(0xffefd2)
  function reset() {
    yaw = 0.413
    tilt = 0.602
    zoom = 1
    follow = -1
    target.set(0, 0.97, 0.07)
  }
  reset()
  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(3400000 / (width * height)), 2))
    renderer.setSize(width, height, false)
  }
  const screen = V()
  let previousView = ''
  let current = null,
    labels = []
  const aim = V()
  canvas.addEventListener('webglcontextrestored', () => {
    previousView = ''
  })
  function draw(s, dt, tags) {
    if (width !== canvas.clientWidth || height !== canvas.clientHeight) resize()
    current = s
    labels = tags
    const view = [
      width,
      height,
      yaw,
      tilt,
      zoom,
      follow,
      target.x,
      target.y,
      target.z,
      s.style,
      s.time,
      s.selected,
      ...s.people.map((p) => p.job?.key),
    ].join(',')
    if (!dt && view === previousView) return
    previousView = view
    now += dt
    const hour = (s.time / 60) % 24,
      alt = Math.sin(((hour - 6) * pi) / 12)
    const day = clamp(alt * 2.6 + 0.18, 0, 1)
    sky.color.copy(nightColor).lerp(dayColor, day)
    sky.intensity = 0.69 + 1.23 * day
    fill.intensity = 0.25 + 0.25 * day
    sun.color.copy(morning).lerp(noon, clamp(alt * 1.82, 0, 1))
    sun.intensity = day * 2.37
    sun.position.set(-7 * Math.cos(((hour - 7) * pi) / 11), 6 + Math.max(0, alt) * 7, -4.9)
    home.update(yaw, day, s.time, s.people, follow, tilt)
    styleHome(s.style)
    people.forEach((a, i) => a.pose(s.people[i], now, dt, !!labels[i]?.firstChild.textContent))
    const a = width / height,
      portrait = a < 0.78
    const visible = (portrait ? 9.66 : Math.max(15.81, 10.57 * a)) / zoom
    scale = width / visible
    aim.copy(target)
    if (follow >= 0) {
      const p = people[follow].headPoint
      const job = s.people[follow].job
      const close = clamp((zoom - 4.5) / 5, 0, 1)
      const seat = job && !job.route.length && ['nap', 'read', 'work'].includes(job.key)
      const pair = job?.key === 'chat' || job?.key === 'joke'
      const y = seat ? 0.865 : 0.93
      aim.set(p.x, y + (p.y - 0.305 - y) * close, p.z)
      if (pair && !job.route.length && !s.people[1 - follow].job?.route.length) {
        const partner = people[1 - follow].headPoint
        const weight = 0.5 * clamp((visible - 1.5) / (portrait ? 0.75 : 1.4), 0, 1)
        aim.x += (partner.x - p.x) * weight
        aim.z += (partner.z - p.z) * weight
      }
      // Allow for the depth difference between speakers on a tilted camera.
      const safe = Math.max(0.18 * height, 0.5 * height - (portrait ? 196 : 166))
      const margin = safe / scale
      for (const person of people) {
        const q = person.headPoint
        if (q !== p && (!pair || tilt > 0.63 || q.distanceTo(p) > 1.65)) continue
        const depth = (q.x - aim.x) * Math.sin(yaw) + (q.z - aim.z) * Math.cos(yaw)
        aim.y = Math.max(aim.y, q.y - (margin + Math.sin(tilt) * depth) / Math.cos(tilt))
      }
    }
    if (portrait && follow < 0) {
      aim.y -= 0.65
      aim.x -= 0.71
    }
    camera.position
      .copy(aim)
      .addScaledVector(V(Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)), 18)
    camera.lookAt(aim)
    Object.assign(camera, {
      left: -visible / 2,
      right: visible / 2,
      top: visible / (2 * a),
      bottom: -visible / (2 * a),
    })
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    for (let i = 0; i < labels.length; i++) {
      const v = screen.copy(people[i].headPoint).project(camera)
      let x = ((v.x + 1) * width) / 2
      if (x > 0 && x < width && labels[i].firstChild.textContent) {
        const gap = labels[i].firstChild.offsetWidth / 2 + 6
        x = clamp(x, gap, width - gap)
      }
      labels[i].style.left = x + 'px'
      labels[i].style.top = ((1 - v.y) * height) / 2 + 'px'
    }
    render(scene)
  }

  function pick(x, y) {
    ray.setFromCamera({ x: (x / width) * 2 - 1, y: 1 - (y / height) * 2 }, camera)
    const who = ray.intersectObjects(
      people.map((p) => p.pick),
      false,
    )[0]
    if (who) return { id: who.object.userData.id }
    const item = ray
      .intersectObjects(
        home.items.filter((item) => item.visible),
        true,
      )
      .find((hit) => !hit.object.material.transparent)
    if (item) {
      let obj = item.object
      while (!obj.userData.key) obj = obj.parent
      return { place: obj.userData.key }
    }
    const p = ray.ray.intersectPlane(level, world)
    if (p && Math.abs(p.x) < 5.62 && Math.abs(p.z) < 3.84) return { point: [p.x, p.z] }
    return {}
  }
  function magnify(factor) {
    zoom = clamp(zoom * factor, 0.66, 11.5)
  }
  function pan(dx, dz) {
    if (follow >= 0) {
      target.copy(aim)
      if (width / height < 0.78) {
        target.x += 0.71
        target.y += 0.65
      }
      follow = -1
    }
    target.x = clamp(target.x + (dx * Math.cos(yaw) + dz * Math.sin(yaw)) / scale, -5.31, 5.31)
    target.z = clamp(target.z + (-dx * Math.sin(yaw) + dz * Math.cos(yaw)) / scale, -3.5, 3.5)
  }
  const pointers = new Map()
  let moved = false,
    orbit = false
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    if (!pointers.size) {
      moved = false
      orbit = e.button !== 0 || e.shiftKey
    } else moved = true
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    const x = e.clientX,
      y = e.clientY,
      pt = pointers.get(e.pointerId)
    if (!pt) {
      if (e.pointerType === 'mouse') {
        const hit = pick(x, y)
        canvas.style.cursor = hit.place || hit.id != null ? 'pointer' : 'grab'
      }
      return
    }
    const dx = x - pt[0],
      dy = y - pt[1]
    if (!moved && Math.hypot(dx, dy) < 5) return
    moved = true
    if (pointers.size === 2) {
      const [u, v] = [...pointers.values()].find((p) => p !== pt)
      magnify(Math.hypot(x - u, y - v) / Math.max(1, Math.hypot(pt[0] - u, pt[1] - v)))
      yaw -= dx * 0.003
      tilt = clamp(tilt + dy * 0.003, 0.22, 1.36)
    } else if (orbit) {
      yaw -= dx * 0.008
      tilt = clamp(tilt + dy * 0.006, 0.22, 1.36)
    } else pan(-dx, -dy / Math.sin(tilt))
    pointers.set(e.pointerId, [x, y])
  }
  canvas.onpointerup = (e) => {
    if (!moved && pointers.has(e.pointerId) && !orbit && current) {
      // A camera button can be followed by a tap before the next animation frame.
      draw(current, 0, labels)
      choose(pick(e.clientX, e.clientY), e.clientX, e.clientY)
    }
    pointers.delete(e.pointerId)
  }
  canvas.onpointercancel = (e) => pointers.delete(e.pointerId)
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      magnify(Math.exp(-e.deltaY * 0.00153))
    },
    { passive: false },
  )
  return {
    draw,
    reset,
    magnify,
    rotate: (dir) => {
      yaw += (dir * pi) / 6
    },
    focus(id) {
      follow = id
      const job = current?.people[id].job
      const key = job?.key
      const views = {
        chat: [-0.36, 0.258],
        joke: [-0.36, 0.258],
        work: [-2.65, 0.42],
        read: [0.48, 0.305],
        nap: [-0.37, 0.32],
        cook: [2.11, 0.38],
        wash: [1.94, 0.43],
        water: [1.19, 0.34],
        paint: [-0.24, 0.34],
        sleep: [0.18, 0.82],
        snack: [2.6, 0.36],
      }
      const pair = key === 'chat' || key === 'joke'
      const portrait = width / height < 0.78
      zoom = portrait ? (pair ? 4.15 : 5.32) : Math.min(4.05, (6.49 * height) / width)
      ;[yaw, tilt] = views[key] || [yaw, 0.33]
    },
    get following() {
      return follow
    },
  }
}
