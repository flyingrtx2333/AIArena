import { theatre } from './battle.js'
import * as T from './three.module.min.js'
import { planet, star, orbit, debris } from './orbits.js'
import { warship, shipyard } from './shipyard.js'

const V = (...args) => new T.Vector3(...args)
const $ = (id) => document.getElementById(id)
const clamp = T.MathUtils.clamp
const solar = [
  // Orbit, starting anomaly, display radius, surface map, local label.
  [4.15, 3.31, 0.27, 'mercury', '水星'],
  [6.5, -0.57, 0.54, 'venus_atmosphere', '金星'],
  [9.85, 2.4, 1.72, 'earth_daymap', '地球'],
  [11.9, 4.07, 0.44, 'mars', '火星'],
  [14.75, 0.085, 1.62, 'jupiter', '木星'],
  [17.6, -0.65, 1.36, 'saturn', '土星'],
  [20.2, 3.66, 0.86, 'uranus', '天王星'],
  [23.1, 4.78, 0.92, 'neptune', '海王星'],
]
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII']
export function modelPlanets(x) {
  if (x.name === '太阳系') return solar
  if (x.kind === '黑洞') return []
  const set = [1, 2, 3, 5, 6]
  if (x.id % 2) set.splice(3, 0, 4)
  const worlds = ['mars', 'venus_atmosphere', 'neptune', 'jupiter', 'uranus']
  return set.map((index, j) => {
    const [r, a, s] = solar[index]
    const name = index === 5 && x.id % 3 ? 'saturn' : worlds[(x.id + j * 3) % worlds.length]
    return [
      r,
      a + ((x.id % 5) - 2) * 0.047,
      s * (0.81 + ((x.id + j) % 4) * 0.078),
      name,
      x.name + ' ' + roman[j],
    ]
  })
}
function release(group) {
  const resources = new Set()
  group.traverse((o) => {
    if (o.isInstancedMesh) resources.add(o)
    if (o.geometry && !o.isSprite) resources.add(o.geometry)
    if (o.material) resources.add(o.material)
  })
  for (const r of resources) r.dispose()
  group.clear()
}

// Local space has its own perspective camera, object list, picking and time.
// No graph coordinates, neighbouring stars or map overlays enter this scene.
export function createSystem({ renderer, halo, blackHole, spectra, colors }) {
  const camera = new T.PerspectiveCamera(42, 1, 0.1, 500)
  const scene = new T.Scene(),
    stage = new T.Group()
  scene.add(stage)
  const key = new T.DirectionalLight(0xffeed4, 2.44)
  key.position.set(4, 8, 5)
  const back = new T.DirectionalLight(0xbad9ff, 3.1)
  back.position.set(-3, 2, -6)
  scene.add(key, back, new T.HemisphereLight(0xc0d9ff, 0x516799, 1.04))
  const center = V(),
    target = V()
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let data,
    fog,
    index = null,
    mode = 'orbit',
    sky,
    clock = 0,
    age = 0,
    battle,
    units,
    owner
  let yaw = 0,
    yawGoal = 0,
    pitch = 0.42,
    distance = 30,
    zoom = 1,
    zoomGoal = 1,
    pinned = null
  let markers = [],
    fight,
    framing = 54,
    paused = false,
    update = [],
    selected = null
  let frameWidth = 0,
    frameHeight = 0,
    manualReplay = false,
    fightFrame = null
  const tagLayer = $('local-labels')
  const reset = () => {
    yaw = yawGoal = mode === 'fleet' && fight ? fight.yaw : 0
    pitch = mode === 'orbit' ? 0.68 : 0.94
    zoom = zoomGoal = 1
    center.set(0, 0, mode === 'orbit' ? 3.3 : 0)
    target.copy(center)
    pinned = null
    selected = null
    syncSelection()
    $('local-reset').disabled = true
  }
  function mark(object, text, size, type, tint, extra = '') {
    const el = document.createElement('button')
    el.className = 'marker ' + type
    el.style.setProperty('--tone', tint)
    if (extra) el.innerHTML = extra
    const caption = document.createElement('span')
    caption.textContent = text
    el.append(caption)
    el.onclick = () => {
      if (selected === object) {
        reset()
        return
      }
      selected = object
      pinned = object
      syncSelection()
      // Show the sunlit hemisphere in three-quarter view on first approach.
      if (type === 'planet') {
        const light = Math.atan2(-object.position.x, -object.position.z)
        const angle = T.MathUtils.euclideanModulo(light - yaw + Math.PI, Math.PI * 2) - Math.PI
        yawGoal = yaw + Math.sign(angle) * Math.max(0, Math.abs(angle) - 1.02)
      }
      zoomGoal = mode === 'fleet' ? 2.42 : clamp(5.4 / Math.max(1.6, size), 1.65, 3.7)
      $('local-reset').disabled = false
    }
    tagLayer.append(el)
    markers.push({ object, el, size })
    return caption
  }
  function solarBody(name, r, p, sun) {
    const body = planet(
      stage,
      name,
      r,
      p,
      sun,
      data.state.stars[index].name === '太阳系' || name === 'moon' ? 0 : index + 1,
    )
    update.push(body.tick)
    return body.root
  }
  function systemStar(x, sun, tint, r) {
    if (x.kind === '黑洞') {
      const hole = blackHole(stage, r)
      const disc = hole.userData.disc
      hole.position.copy(sun)
      disc.position.copy(sun)
      const bloom = halo(stage, 0xffa160, r * 10, 0.33)
      bloom.position.copy(sun)
      update.push((t) => (disc.material.uniforms.t.value = t))
      return hole
    }
    const body = star(stage, r, tint, sun, halo)
    update.push(body.tick)
    return body.root
  }
  function buildOrbit(x, k) {
    const sun = V()
    const hole = x.kind === '黑洞'
    const tint = spectra[x.kind]?.[0] || '#ffda95'
    const r = hole ? 2.48 : x.kind?.includes('巨星') ? 2.56 : x.kind === '中子星' ? 1.15 : 1.98
    const primary = systemStar(x, sun, tint, r)
    const home = owner && data.state.nations[owner].home === x.id && (!fog || fog === owner)
    const docked = home || (k && (fog ? k.works : x.works.length))
    const planets = modelPlanets(x)
    if (docked && !battle?.action?.tracks.some((a) => !a.id)) {
      const dock = shipyard(colors[owner] || '#c2dafa')
      dock.position.set(-1.2, 0.61, 11.52)
      dock.scale.setScalar(0.364)
      dock.rotation.z = -0.16
      stage.add(dock)
      update.push((_, dt) => (dock.rotation.y += dt * 0.065))
      mark(
        dock,
        home ? '首都星港' : '轨道设施',
        1.2,
        'dock',
        colors[owner] || '#ffce8d',
        owner ? data.identities[owner].crest : '',
      )
    }
    for (const [radius, a, size, tex, label] of planets) {
      orbit(stage, radius, tex === 'earth_daymap' ? 0.35 : 0.19)
      const body = solarBody(tex, size, V(radius * Math.cos(a), 0, radius * Math.sin(a)), sun)
      body.name = 'planet-' + label
      mark(body, label, size, 'planet', tex === 'earth_daymap' ? '#90ccff' : '#c5d9e9')
      let phase = a
      update.push((_, dt) => {
        phase += (dt * 0.022) / Math.pow(radius, 1.5)
        body.position.set(radius * Math.cos(phase), 0, radius * Math.sin(phase))
      })
      if (tex === 'earth_daymap') {
        const moon = solarBody('moon', 0.34, body.position, sun)
        update.push((t) =>
          moon.position
            .copy(body.position)
            .add(V(-2.7 * Math.cos(0.7 + t * 0.068), 0.63, -2.7 * Math.sin(0.7 + t * 0.068))),
        )
      }
    }
    const belt = debris(stage, hole ? 13.4 : 13.35, 100 + x.id)
    update.push((_, dt) => (belt.rotation.y += dt * 0.009))
    if (!hole) mark(primary, x.name === '太阳系' ? '太阳' : x.name, r, 'primary-star', tint)
    if (battle || mode === 'fleet') {
      fight = theatre({ stage, halo, camera, data, x, battle, units, colors, fog })
      return
    }
    const bySeat = new Map()
    for (const f of units) {
      if (!bySeat.has(f.of)) bySeat.set(f.of, [])
      bySeat.get(f.of).push(f)
    }
    const berths = [
      [5.1, 0.26, 9.8],
      [-9, 0.9, -1.3],
      [7, 0.53, -7],
      [-2, 0.6, -12],
      [10, 1, 3],
      [-5, 1, 12],
      [13, 1, -3],
      [-13, 1, -3],
    ]
    let j = 0
    for (const [c, list] of bySeat) {
      const squad = new T.Group()
      squad.position.set(...berths[j++])
      stage.add(squad)
      const hull = warship(colors[c], list[0].stats, false)
      for (let n = 0; n < Math.min(7, list.length); n++) {
        const craft = n ? hull.clone() : hull
        craft.scale.setScalar(n ? 0.134 : 0.236)
        craft.position.set(Math.ceil(n / 2) * 1.16, (n % 3) * 0.09, (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 0.7)
        craft.rotation.y = 2.79
        squad.add(craft)
      }
      mark(
        squad,
        data.identities[c].nick + '  ·  ' + list.length + ' 艘',
        0.6,
        'flotilla',
        colors[c],
        data.identities[c].crest,
      )
      update.push((t) => (squad.rotation.y = 0.08 * Math.sin(t * 0.19)))
    }
  }

  function playback(playing) {
    paused = !playing
    $('salvo-toggle').textContent = paused ? '▶' : 'Ⅱ'
    $('salvo-toggle').title = paused ? '继续交战' : '暂停交战'
    $('salvo-toggle').setAttribute('aria-label', $('salvo-toggle').title)
  }
  function animate(dt, rate) {
    const delta = paused || (still.matches && !manualReplay) ? 0 : dt * rate
    clock += delta
    age += delta
    for (const fn of update) fn(clock, delta)
    if (!fight) return
    if (age >= fight.run && !paused) {
      age = fight.run
      playback(false)
    }
    const bounds = fight.show(age)
    if (mode !== 'fleet' || bounds.isEmpty() || pinned) return
    const ext = bounds.getSize(V())
    bounds.getCenter(target)
    const spread = Math.hypot(ext.x, ext.y, ext.z)
    const opening = 1 - T.MathUtils.smoothstep(age, 0.55, 5)
    const fit = clamp(12 + spread * 1.44, 23, 84)
    const tall = Math.hypot(ext.z * Math.cos(yaw), ext.x * Math.sin(yaw))
    const view = Math.max(54 * opening, fit, 4 + tall * 1.98)
    framing += (view - framing) * (1 - Math.exp(-dt * 2.2))
  }
  function clear() {
    release(stage)
    tagLayer.replaceChildren()
    markers = []
    fight = null
    $('combat-hud').replaceChildren()
    document.body.classList.remove('in-combat', 'tracking-fleet')
    update = []
    selected = pinned = null
  }
  function focus(i, view = 'orbit', keep = false) {
    const same = i === index && !!fight && fightFrame === data.state
    const prior = keep && pinned ? markers.find((m) => m.object === pinned)?.object.name : null
    clear()
    if (!sky) {
      sky = mapSky()
      scene.background = sky
    }
    index = i
    const s = data.state,
      x = s.stars[i]
    const k = fog ? s.nations[fog].known[i] : x
    const current = k && (!fog || k.turn === s.turn)
    owner = current ? k.owner : null
    units = current ? s.ships.filter((f) => f.at === i) : []
    battle = data.visible.find((e) => e.kind === 'battle' && e.at === i)
    const hasFleet = !!(units.length || battle)
    const next = view === 'fleet' && hasFleet ? 'fleet' : 'orbit'
    if (next !== mode) keep = false
    mode = next
    if (!same) {
      age = 0
      manualReplay = false
      playback(true)
    }
    fightFrame = data.state
    document.body.classList.add('in-system')
    $('local-name').textContent = x.name
    $('local-kind').textContent = 'S-' + String(i).padStart(2, '0') + '   /   ' + (x.kind || '恒星')
    $('local-fleet').hidden = !hasFleet
    $('local-orbit').setAttribute('aria-pressed', String(mode === 'orbit'))
    $('local-fleet').setAttribute('aria-pressed', String(mode === 'fleet'))
    $('local-fleet').querySelector('span').textContent = battle ? '战术跟拍' : '舰队跟拍'
    $('local-fleet').title = $('local-fleet').querySelector('span').textContent
    $('salvo').hidden = !battle
    $('local-tools').dataset.scene = mode
    buildOrbit(x, current ? k : null)
    document.body.classList.toggle('in-combat', !!battle)
    document.body.classList.toggle('tracking-fleet', mode === 'fleet')
    if (fight) {
      $('salvo-kind').textContent = fight.authentic ? '战术回放' : '旧档重建'
      if (still.matches && !manualReplay) age = fight.run
    }
    if (!keep) {
      framing = 54
      reset()
    }
    if (prior != null) {
      pinned = selected = prior ? markers.find((m) => m.object.name === prior)?.object : null
      if (!pinned) reset()
    }
  }
  function mapSky() {
    const tex = new T.TextureLoader().load('/planets/sky.webp')
    tex.colorSpace = T.SRGBColorSpace
    return tex
  }
  function leave() {
    if (index === null) return
    clear()
    document.body.classList.remove('in-system', 'system-sheet', 'no-markers')
    $('local-tags').setAttribute('aria-pressed', 'true')
    index = null
  }
  function load(frame, seat) {
    data = frame
    fog = seat
    if (index !== null) focus(index, mode, true)
  }
  function scroll(factor) {
    zoomGoal = clamp(zoomGoal * factor, 0.67, 4.3)
    $('local-reset').disabled = false
  }
  function turn(dx, dy) {
    yaw -= dx * 0.006
    yawGoal = yaw
    pitch = clamp(pitch + dy * 0.004, -0.09, 1.43)
    $('local-reset').disabled = false
  }
  function draw(dt, rate, W, H) {
    const mobile = W <= 800
    const hidden = document.body.classList.contains('immersive')
    const side = mobile ? 0 : Math.min(370, W * 0.28)
    const width = W - side
    const top = mobile && !hidden ? (H < 520 ? 58 : 111) : 0,
      bottom = mobile && !hidden ? (H < 520 ? 88 : 137) : 0
    const height = Math.max(195, H - top - bottom)
    if (frameWidth !== W || frameHeight !== H) {
      frameWidth = W
      frameHeight = H
      const ar = W / H,
        img = 1902 / 827
      sky.repeat.set(Math.min(1, ar / img), Math.min(1, img / ar))
    }
    sky.offset.set((1 - sky.repeat.x) * 0.5 + 0.035 * Math.sin(yaw), (1 - sky.repeat.y) * 0.5)
    camera.aspect = W / H
    camera.setViewOffset(W, H, side / 2, (bottom - top) / 2, W, H)
    const blend = still.matches ? 1 : 1 - Math.exp(-dt * 7)
    yaw += (yawGoal - yaw) * blend
    animate(dt, rate)
    if (pinned?.visible) target.copy(pinned.position)
    else if (pinned) reset()
    center.lerp(target, blend)
    zoom += (zoomGoal - zoom) * blend
    distance =
      ((mode === 'orbit' ? (battle ? 54 : 35) : framing) *
        Math.max(
          H / height,
          ((mode === 'orbit' ? (mobile ? 1.72 : 1.44) : mobile ? 1.22 : 1.29) * H) / width,
        )) /
      zoom
    const tilt = clamp(pitch + (mode === 'orbit' ? 0.58 : 0.13) * clamp(1.64 - width / H, 0, 1), -0.09, 1.48)
    camera.position
      .set(Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt))
      .multiplyScalar(distance)
      .add(center)
    camera.lookAt(center)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    renderer.render(scene, camera)
    if (fight) fight.drawBars(W, H, pinned)
    const placed = []
    for (const { object, el, size } of markers) {
      const p = object.position.clone().project(camera)
      const x = (p.x + 1) * 0.5 * W,
        y = (1 - p.y) * 0.5 * H
      const r = (size * H) / (0.768 * camera.position.distanceTo(object.position))
      const wide = el.classList.contains('planet')
        ? mobile || width < 680
          ? 29
          : 44
        : el.classList.contains('primary-star')
          ? 29
          : 63
      const fits = (v) =>
        v > (H < 520 ? 58 : mobile ? 121 : 94) &&
        v < H - (H < 520 ? 86 : mobile ? 157 : 110) &&
        !placed.some(([a, b, w]) => Math.abs(x - a) < w + wide && Math.abs(b - v) < 32)
      const py = [y + r + 20, y - r - 20].find(fits)
      el.hidden = !object.visible || p.z >= 1 || py === undefined || x < wide || x > width - wide || p.z <= -1
      if (el.hidden) continue
      placed.push([x, py, wide])
      el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(py) + 'px) translate(-50%,-50%)'
    }
  }
  const picker = new T.Raycaster()
  function pick(x, y) {
    picker.setFromCamera({ x: (x / frameWidth) * 2 - 1, y: 1 - (y / frameHeight) * 2 }, camera)
    const targets = markers.filter((m) => m.object.visible)
    if (fight) for (const object of fight.objects) if (object.visible) targets.push({ object })
    const hit = picker
      .intersectObjects(
        targets.map((m) => m.object),
        true,
      )
      .find((h) => !h.object.isSprite && h.object.material.depthWrite)
    for (let node = hit?.object; node; node = node.parent) {
      const marker = targets.find((m) => m.object === node)
      if (marker) {
        if (marker.el) marker.el.click()
        else trackShip(marker.object)
        return
      }
    }
  }
  $('local-orbit').onclick = () => focus(index, 'orbit')
  $('local-fleet').onclick = () => focus(index, 'fleet')
  $('local-reset').onclick = reset
  $('local-tags').onclick = () => {
    $('local-tags').setAttribute('aria-pressed', String(!document.body.classList.toggle('no-markers')))
  }
  $('local-replay').onclick = () => {
    age = 0
    manualReplay = true
    playback(true)
  }
  $('salvo-toggle').onclick = () => {
    if (age >= fight.run) age = 0
    manualReplay = true
    playback(paused)
  }
  function seek(time) {
    if (time == null) return
    age = time
    manualReplay = true
    playback(false)
  }
  $('salvo-prev').onclick = () => seek(fight.jump(age).before)
  $('salvo-next').onclick = () => seek(fight.jump(age).after)
  $('salvo-time').oninput = (e) => seek((Number(e.target.value) * fight.run) / 1000)
  $('local-sheet').onclick = () => document.body.classList.toggle('system-sheet')
  $('drawer').addEventListener('click', (event) => {
    const row = event.target.closest('[data-track]')
    if (!fight || !row) return
    const object = fight.ship(+row.dataset.track)
    trackShip(object)
  })
  function trackShip(object) {
    if (!object?.visible) return
    if (pinned === object) return reset()
    selected = pinned = object
    zoomGoal = mode === 'orbit' ? 3.6 : clamp(framing / 15, 1.25, 4)
    $('local-reset').disabled = false
    syncSelection()
  }
  function syncSelection() {
    document.querySelectorAll('#drawer [data-track]').forEach((button) => {
      button.setAttribute('aria-pressed', String(!!pinned && fight?.ship(+button.dataset.track) === pinned))
    })
    const bodies = markers.filter((m) => m.el.classList.contains('planet'))
    document.querySelectorAll('#drawer .body-grid button').forEach((button, j) => {
      button.setAttribute('aria-pressed', String(!!pinned && bodies[j]?.object === pinned))
    })
  }
  function pinBody(j) {
    if (mode !== 'orbit') focus(index, 'orbit')
    tagLayer.querySelectorAll('.planet')[j]?.click()
  }
  return {
    load,
    focus,
    leave,
    draw,
    scroll,
    turn,
    pinBody,
    syncSelection,
    pick,
    get held() {
      return paused && this.pending
    },
    get pending() {
      return !!(battle && fight && age < fight.run)
    },
    playback,
    get active() {
      return index !== null
    },
  }
}
