import { cosmos } from './cosmos.js'
import { battleSite } from './director.js'
import { theatre } from './battle.js'
import { soundSpace } from './audio.js'
import * as T from '../../three.module.min.js'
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
  const key = new T.DirectionalLight(0xffffff, 3.35)
  const back = new T.DirectionalLight()
  scene.add(key, back, new T.HemisphereLight(0xc0d9ff, 0x516799, 1.2))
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
  let viewed = null, releaseDetail
  function inspect(object) {
    if (viewed === object) return
    releaseDetail?.()
    viewed = object
    releaseDetail = object?.userData.inspect?.()
  }
  let frameWidth = 0,
    frameHeight = 0,
    manualReplay = false,
    fightFrame = null
  const tagLayer = $('local-labels')
  const reset = () => {
    yaw = yawGoal = mode === 'fleet' && fight ? fight.yaw : 0
    pitch = mode === 'orbit' ? 0.68 : 0.94
    zoom = zoomGoal = 1
    center.set(0, 0, mode === 'orbit' ? 1.15 : 0)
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
      if (type === 'planet' || type === 'moon') {
        pitch = type === 'moon' ? .2 : .36
        const light = Math.atan2(-object.position.x, -object.position.z)
        const angle = T.MathUtils.euclideanModulo(light - yaw + Math.PI, Math.PI * 2) - Math.PI
        yawGoal = yaw + angle - (Math.sign(angle) || 1) * 1.04
      }
      if (type === 'primary-star' && object.userData.disc) pitch = .68
      if (type === 'flotilla') {
        pitch = .31
        yawGoal = -.68
      }
      zoomGoal = 1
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
      const bloom = halo(stage, 0xff8436, r * 11, 0.16)
      bloom.position.copy(sun)
      update.push((t) => (disc.material.uniforms.t.value = t))
      return hole
    }
    const body = star(stage, r, tint, sun, halo)
    update.push(body.tick)
    return body.root
  }
  function localIncident(e, body, radius) {
    const alert = ['revolt', 'meteor', 'flare'].includes(e.topic)
    const tint = alert ? '#ff9858' : '#69eedf'
    if (e.topic === 'meteor') {
      // The orbit preview approaches the target but never anticipates the impact roll.
      const rock = new T.Mesh(new T.IcosahedronGeometry(.47, 2), new T.MeshStandardMaterial({
        color: 0x937363, flatShading: true, roughness: .92,
      }))
      rock.scale.set(1.19, .83, .92)
      const path = V(-.72, .96, .12).normalize()
      const tail = new T.Group()
      stage.add(rock, tail)
      const near = data.state.turn + 1 === e.due
      for (let i = 0; i < 24; i++) {
        const u = i / 24
        const ember = halo(tail, i < 4 ? '#ffd69a' : tint, 1.7 - .4 * u, .68 * (1 - u))
        ember.position.copy(path).multiplyScalar(.38 + 5.2 * u)
      }
      mark(rock, '来袭陨石', .58, 'dock', tint)
      update.push((t, dt) => {
        rock.rotation.z += dt * .3
        rock.rotation.x += dt * .21
        const gap = (near ? 2.5 : 6) + 2.1 * Math.exp(-t * .24)
        rock.position.copy(body.position).addScaledVector(path, radius + gap)
        tail.position.copy(rock.position)
      })
      return
    }
    const beacon = new T.Group()
    stage.add(beacon)
    halo(beacon, tint, 1.5, 1)
    const waves = [0,1,2].map(() => {
      const ring = new T.Mesh(new T.RingGeometry(.972, 1, 80), new T.MeshBasicMaterial({
        color: tint, transparent: true, depthWrite: false, side: T.DoubleSide,
      }))
      beacon.add(ring)
      return ring
    })
    mark(beacon, e.title, .48, 'dock beacon', tint)
    update.push(t => {
      beacon.position.copy(body.position).add(V(0, radius + 1.2, 0))
      beacon.quaternion.copy(camera.quaternion)
      waves.forEach((wave, i) => {
        const u = (t * .32 + i / 3) % 1
        wave.scale.setScalar(.24 + u * 2.55)
        wave.material.opacity = .85 * (1 - u)
      })
    })
  }
  // Fix the distant scenery in world space relative to the two entry gates.
  // It never participates in targeting, picking, orbit markers or camera framing.
  function laneHorizon(x, heading) {
    const basis = new T.Euler(-.94, heading, 0, 'YXZ')
    const point = (x, y, depth) => V(x, y, -depth).applyEuler(basis)
    const seed = x.lane[0] * 31 + x.lane[1]
    const surface = ['jupiter', 'neptune', 'venus_atmosphere', 'uranus'][seed % 4]
    const light = point(-123, 87, 348)
    const world = planet(stage, surface, 82, point(106, 82, 168), light, 1 + seed % 5)
    const sun = star(stage, 3.7, '#ffd79e', light, halo)
    update.push(world.tick, sun.tick)
    // A cold reflection from the giant, a hot rim from the distant star.
    key.position.copy(point(74, 52, -89))
    key.color.set(0xcde8ff)
    back.position.copy(light)
    back.color.set(0xffcb8f)
    back.intensity = 5.8
    const belt = debris(stage, 67, seed)
    belt.rotation.order = 'YXZ'
    belt.rotation.y = heading
    belt.rotation.z = -.28
    belt.position.copy(point(-3, -18, 52))
    update.push((_, dt) => belt.rotateY(.004 * dt))
  }
  function buildOrbit(x, k) {
    if (battle?.lane) {
      fight = theatre({ stage, halo, camera, data, x, battle, units, colors, fog })
      laneHorizon(x, fight.yaw)
      return
    }
    key.position.set(6, 5, 3)
    key.color.set(0xffeed4)
    back.position.set(-3, 2, -6)
    back.color.set(0xaacfff)
    back.intensity = 3.65
    const sun = V()
    const hole = x.kind === '黑洞'
    const tint = spectra[x.kind]?.[0] || '#ffda95'
    const r = hole ? 2.48 : x.kind?.includes('巨星') ? 2.56 : x.kind === '中子星' ? 1.15 : 1.98
    const primary = systemStar(x, sun, tint, r)
    const home = owner && data.state.nations[owner].home === x.id && (!fog || fog === owner)
    const docked = home || (k && (fog ? k.works : x.works.length))
    const planets = modelPlanets(x)
    const incident = mode === 'orbit' && data.shot?.incidents.find(e => e.at === x.id && !e.phase)
    const origin = planets.find(p => p[3] === 'earth_daymap') || planets[1]
    if (incident?.topic === 'flare') localIncident(incident, primary, r)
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
      if (incident && incident.topic !== 'flare' && label === origin[4]) localIncident(incident, body, size)
      mark(body, label, size, 'planet', tex === 'earth_daymap' ? '#90ccff' : '#c5d9e9')
      let phase = a
      update.push((_, dt) => {
        phase += (dt * 0.022) / Math.pow(radius, 1.5)
        body.position.set(radius * Math.cos(phase), 0, radius * Math.sin(phase))
      })
      if (tex === 'earth_daymap') {
        const moon = solarBody('moon', 0.34, body.position, sun)
        moon.name = 'moon'
        mark(moon, '月球', .34, 'moon', '#d9e4ef')
        update.push((t) =>
          moon.position
            .copy(body.position)
            .add(V(-2.7 * Math.cos(0.7 + t * 0.068), 0.63, -2.7 * Math.sin(0.7 + t * 0.068))),
        )
      }
    }
    const belt = debris(stage, hole ? 13.4 : 13.35, 100 + x.id)
    update.push((_, dt) => (belt.rotation.y += dt * 0.009))
    mark(primary, hole ? '银心' : x.name === '太阳系' ? '太阳' : x.name, hole ? r * 1.65 : r, 'primary-star', tint)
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
      const hulls = new Map()
      list.sort((a, b) => b.stats[1] - a.stats[1] || b.stats[0] - a.stats[0])
      for (let n = 0; n < Math.min(7, list.length); n++) {
        const { name, stats } = list[n]
        const key = [name, ...stats].join('/')
        if (!hulls.has(key)) hulls.set(key, warship(colors[c], stats, true, name))
        const craft = hulls.get(key).clone()
        craft.scale.multiplyScalar(n ? .155 : .265)
        const row = Math.ceil(n / 2)
        craft.position.set(row * 1.62, (n % 3) * .28, (n % 2 ? 1 : -1) * row * 1.03)
        craft.rotation.y = 2.79
        const exhaust = halo(craft, colors[c], 4.4, .86)
        exhaust.position.x = -4.36
        squad.add(craft)
      }
      mark(
        squad,
        data.identities[c].nick + '  ·  ' + list.length + ' 艘',
        .92,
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
    const bounds = fight.show(age, delta > 0)
    if (mode !== 'fleet' || bounds.isEmpty() || pinned) return
    const ext = bounds.getSize(V())
    bounds.getCenter(target)
    const spread = Math.hypot(ext.x, ext.y, ext.z)
    const opening = 1 - T.MathUtils.smoothstep(age, 0.55, 5)
    const fit = clamp(12 + spread * 1.44, 23, 84)
    const tall = Math.hypot(ext.z * Math.cos(yaw), ext.x * Math.sin(yaw))
    const view = Math.max((battle?.lane ? 44 : 54) * opening, fit, 4 + tall * 1.98)
    framing += (view - framing) * (1 - Math.exp(-dt * 2.2))
  }
  function clear() {
    inspect(null)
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
    const prior = keep && pinned ? pinned.name : null
    clear()
    sky ??= cosmos(scene)
    index = i
    const s = data.state,
      x = battleSite(s, i)
    const k = fog ? s.nations[fog].known[i] : x
    const current = k && (!fog || k.turn === s.turn)
    owner = current ? k.owner : null
    units = current ? s.ships.filter((f) => f.at === i) : []
    battle = data.visible.find((e) => e.kind === 'battle' && e.at === i)
    const hasFleet = !!(units.length || battle)
    const next = battle?.lane || (view === 'fleet' && hasFleet) ? 'fleet' : 'orbit'
    if (next !== mode) keep = false
    mode = next
    soundSpace(battle?.lane ? 'lane' : mode === 'fleet' ? 'fleet' : x.kind === '黑洞' ? 'hole' : 'orbit')
    if (!same) {
      age = 0
      manualReplay = false
      playback(true)
    }
    fightFrame = data.state
    document.body.classList.add('in-system')
    $('local-name').textContent = x.name
    $('local-orbit').hidden = !!battle?.lane
    $('local-kind').textContent = battle?.lane ? '航道遭遇战' : 'S-' + String(i).padStart(2, '0') + '   /   ' + (x.kind || '恒星')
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
      framing = battle?.lane ? 44 : 54
      distance = mode === 'orbit' && !battle ? 39 : framing
      reset()
    }
    if (prior != null) {
      pinned = selected = prior ? markers.find((m) => m.object.name === prior)?.object : null
      if (!pinned) reset()
      else syncSelection()
    }
  }
  function leave() {
    if (index === null) return
    soundSpace('')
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
    zoomGoal = pinned ? clamp(zoomGoal * factor, .22, 1.85) : clamp(zoomGoal * factor, .67, 4.3)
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
    const side = mobile || hidden ? 0 : clamp(W * .234, 314, 400) + 24
    const width = W - side
    const top = mobile && !hidden ? (H < 520 ? 58 : 111) : 0,
      bottom = mobile && !hidden ? (H < 520 ? 88 : 137) : 0
    const height = Math.max(195, H - top - bottom)
    frameWidth = W
    frameHeight = H
    sky(dt, W / H, renderer.getPixelRatio(), zoom, index)
    camera.aspect = W / H
    camera.setViewOffset(W, H, side / 2, (bottom - top) / 2, W, H)
    const blend = still.matches ? 1 : 1 - Math.exp(-dt * 7)
    yaw += (yawGoal - yaw) * blend
    animate(dt, rate)
    if (pinned?.visible) target.copy(pinned.position)
    else if (pinned) reset()
    center.lerp(target, blend)
    zoom += (zoomGoal - zoom) * blend
    const fitWidth = mode === 'orbit' ? (mobile ? 1.72 : 1.44)
      : mobile ? (battle?.lane ? 1.02 : 1.22) : 1.29
    const overview = (mode === 'orbit' ? (battle ? 54 : 39) : framing) *
      Math.max(H / height, fitWidth * H / width)
    // A close-up is sized from the subject's own radius, not the extent of
    // the fleet. Mercury and a ship stay legible even in very large battles.
    let range = overview
    const subject = pinned && markers.find(m => m.object === pinned)
    if (subject) {
      const ringed = pinned.userData.surface === 'saturn'
      const wide = subject.el.classList.contains('flotilla') || subject.el.classList.contains('dock')
      const diameter = ringed ? Math.min(height * .41, width * .34)
        : wide ? Math.min(height * .54, width * .56) : Math.min(height * .56, width * .79)
      const radius = subject.el.classList.contains('dock') ? 1.82 : subject.size
      range = radius * Math.hypot(1, H / (diameter * Math.tan(camera.fov * Math.PI / 360)))
    } else if (pinned) {
      range = pinned.scale.x * 9.6 * H / (Math.min(height * .68, width * .67) * .768)
    }
    distance += (range / zoom - distance) * blend
    const tilt = clamp(pitch + (pinned ? 0 : mode === 'orbit' ? 0.58 : 0.13) * clamp(1.64 - width / H, 0, 1), -0.09, 1.48)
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
      const range = camera.position.distanceTo(object.position)
      const r = (size * H) / (0.768 * Math.sqrt(Math.max(.001, range * range - size * size)))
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
      const anchors = [y + r + 20, y - r - 20]
      if (el.classList.contains('moon') || el.classList.contains('beacon')) anchors.reverse()
      const py = anchors.find(fits)
      el.hidden = (!!pinned && pinned !== object) || !object.visible || p.z >= 1 || py === undefined || x < wide || x > width - wide || p.z <= -1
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
    const docked = event.target.closest('[data-vessel]')
    if (docked && !battle) {
      document.body.classList.remove('system-sheet')
      if (mode !== 'fleet') focus(index, 'fleet')
      if (fight) {
        fight.show(age)
        trackShip(fight.vessel(+docked.dataset.vessel))
      }
      return
    }
    const row = event.target.closest('[data-track]')
    if (!fight || !row) return
    const object = fight.ship(+row.dataset.track)
    trackShip(object)
  })
  function trackShip(object) {
    if (!object?.visible) return
    if (pinned === object) return reset()
    selected = pinned = object
    pitch = .36
    const angle = object.rotation.y - .59 - yaw
    yawGoal = yaw + T.MathUtils.euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI
    zoomGoal = 1
    $('local-reset').disabled = false
    syncSelection()
  }
  function syncSelection() {
    inspect(pinned)
    document.querySelectorAll('#drawer [data-vessel]').forEach(button => {
      button.setAttribute('aria-pressed', String(!!pinned && fight?.vessel(+button.dataset.vessel) === pinned))
    })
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
