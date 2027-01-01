import { replayCourse } from './clearance.js'
import { damageLog } from './damage.js'
import { raceLife } from './story.js'
import { roadside } from './roadside.js'
import { roadProbe } from './coachwork.js'
import { traffic } from './traffic.js'
import { shutter } from './lens.js'
import * as T from '/three.module.min.js'
import { roadMirror } from './reflections.js'
import { daylight } from './daylight.js'
import { combat } from './combat.js'
import { loadCanyon } from './canyon.js'
import { buildPath, buildRoad } from './road.js'
import { motorcycle, bikeIndex } from './bike.js'
import { debris, tyreSmoke } from './impact.js'
import { stunts } from './stunts.js'
import { disposeGroup } from './textures.js'

const { clamp, lerp } = T.MathUtils
const folder = '/games/moto/'
const mobile = () => innerWidth < 670
export async function venue(canvas) {
  const gentle = matchMedia('(prefers-reduced-motion: reduce)').matches
  const lightweight = mobile() || matchMedia('(pointer: coarse)').matches
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: lightweight,
    powerPreference: 'high-performance',
  })
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  if (lightweight || !hdr) renderer.toneMapping = T.NeutralToneMapping
  const shoot = lightweight || !hdr ? (scene, lens) => renderer.render(scene, lens) : shutter(renderer)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene()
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
  const [plate, atlas, asphalt, normal, scans, hide] = await Promise.all([
    ...['sierra', 'baja', 'asphalt', 'asphalt-normal'].map((id) => loader.loadAsync(folder + id + '.webp')),
    loadCanyon(loader),
    // A failed optional micro-normal must never block an existing replay.
    loader.loadAsync(folder + 'leather_red_02_nor_gl.webp').catch(() => {
      const flat = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
      flat.needsUpdate = true
      return flat
    }),
  ])
  plate.colorSpace = atlas.colorSpace = T.SRGBColorSpace
  plate.wrapS = T.MirroredRepeatWrapping
  atlas.anisotropy = 4
  hide.wrapS = hide.wrapT = T.RepeatWrapping
  hide.anisotropy = 4
  const light = daylight(scene, renderer, plate, lightweight, hdr)
  const probe = hdr && !lightweight ? roadProbe(renderer, scene) : null
  const mirror = roadMirror(renderer, lightweight, hdr)
  // Cache decodes across legs, but only upload the current landscape.
  const assets = new Map()
  async function environment({ world }) {
    const ids = { arm: 'asphalt_04_arm' }
    if (world === 'city') Object.assign(ids, { district: 'district', treeline: 'treeline' })
    else if (world !== 'coast') {
      ids.village = 'village'
      if (world && world !== 'dunes') {
        ids.ridge = 'ridge'
        ids.treeline = 'treeline'
        ids.canopy = 'canopy'
        ids.soil = 'forest_ground_04_diff'
        ids.soilNormal = 'forest_ground_04_nor_gl'
      }
    }
    return Object.fromEntries(
      await Promise.all(
        Object.entries(ids).map(async ([slot, id]) => {
          if (!assets.has(id)) {
            assets.set(
              id,
              loader.loadAsync(folder + id + '.webp').catch((e) => {
                assets.delete(id)
                throw e
              }),
            )
          }
          const map = await assets.get(id)
          map.anisotropy = 8
          map.wrapS = map.wrapT = T.RepeatWrapping
          map.colorSpace = slot === 'arm' || slot === 'soilNormal' ? T.NoColorSpace : T.SRGBColorSpace
          return [slot, map]
        }),
      ),
    )
  }
  const cars = traffic(scene, light, probe)
  const garage = new Map(),
    puff = tyreSmoke(scene),
    chips = debris(scene)
  let human, path, road, tricks, flattened, frame, signature, fight, bikes, life, crowd, damage
  const pin = new T.Vector3()
  function load(data, events, logos, art) {
    data = { ...data, course: replayCourse(data.course, events) }
    frame = data
    const key = JSON.stringify(frame.course)
    if (crowd) disposeGroup(crowd.root)
    if (key !== signature) {
      if (road) disposeGroup(road)
      signature = key
      path = buildPath(data.course)
      road = buildRoad(
        scene,
        data.course,
        path,
        atlas.clone(),
        asphalt.clone(),
        normal.clone(),
        scans,
        art,
        mirror.uniforms,
      )
      mirror.uniforms.mirrorStrength.value = 0
      light.set(data.course.kind, data.course.world, art.ridge)
      light.prepare(road)
    }
    tricks?.dispose()
    tricks = stunts(scene, events, frame.seats, path, (root) => light.prepare(root, probe), data.course.loads)
    fight = combat(data, events, path)
    flattened = data.seats.map(seat => events.find(e=>e.seat===seat && e.kind==='out' && e.cause==='coil'))
      .map(e => e && { ...e })
    damage = damageLog(data, events)
    life = raceLife(frame, events)
    crowd = roadside(road, path, frame, life, events)
    light.prepare(crowd.root)
    // The starting grid can have gaps after a failed submission is skipped.
    for (const bike of garage.values()) {
      bike.reset()
      bike.root.visible = false
    }
    bikes = frame.seats.map((seat) => {
      const paint = data.series?.teams?.[seat] || seat
      const entry = seat + paint
      if (!garage.has(entry)) {
        const bike = motorcycle(scene, bikeIndex(seat), bikeIndex(paint), hide, (root) => light.prepare(root, probe))
        light.prepare(bike.root, probe)
        garage.set(entry, bike)
      }
      const bike = garage.get(entry)
      bike.setLogo(logos[seat])
      return bike
    })
    // Keep GPU resources, road and traffic identities alive between driving ticks.
    function update(changed = true) {
      fight = combat(frame, events, path)
      if (changed) {
        damage = damageLog(frame, events)
        Object.assign(life, raceLife(frame, events))
      }
    }
    return { path, life, update }
  }

  function draw(t, follow, mode, partner = -1, phone, after, driver) {
    const { samples, dt, course } = frame
    const rain = road.userData.asphalt.userData.rain
    const tick = clamp(t / dt, 0, samples.length - 1)
    const step = Math.floor(tick),
      mix = tick - step
    const at = (i, n) => samples[clamp(i, 0, samples.length - 1)][n]
    const { poses, impacts } = fight(t)
    const riders = samples[step].map((start, i) => {
      const next = at(step + 1, i)
      const r = [...start]
      r[4] = lerp(start[4], next[4], mix)
      const out = flattened[i]
      const stamp = out && t >= out.contact
      const poseTime = stamp ? out.contact : t
      if (stamp) {
        out.pose ??= fight(poseTime).poses[i]
        const weight = T.MathUtils.smoothstep(t-out.contact,0,.1)
        poses[i] = {...out.pose, press:{part:out.part,weight}}
        r[3]=0
      }
      const { wreck: w, contact } = poses[i]
      r[0] = contact.s
      r[1] = contact.x
      r[2] = contact.speed
      r.vx = contact.vx
      r.ax = contact.ax
      if (w) {
        r.wreck = w
        r[0] = w.s
        r[1] = w.x
        r[3] = 0
        r[5] = 16
      }
      const p = (poses[i].life = life.pose(i, poseTime, r))
      const entry = poses[i].entry
      if (entry) {
        const { s, x, speed } = entry.contact
        entry.life = life.pose(i, entry.at, [s, x, speed])
        entry.frame = path(s, x)
      }
      if (w?.walking) {
        r[0] = w.s
        r[2] = w.pushSpeed
      }
      if (stamp) r[2] = r.vx = r.ax = 0
      const direction = clamp(r.vx * 0.16, -1, 1)
      r.visualX = r[1]
      r.visualS = r[0]
      r.point = path(r.visualS, r.visualX)
      bikes[i].pose(r, r.point, poseTime, direction, poses[i], path, damage.bikes[frame.seats[i]], rain)
      if (p.scrape && !stamp) {
        r.scraping = true
        for (let j = 0; j < 3; j++) {
          const at = (Math.floor(t * 36) - j) / 36
          impacts.push({
            t: at,
            age: t - at,
            kind: 'scrape',
            from: i,
            to: i,
            side: Math.sign(p.scrape.x),
            point: path(r.visualS - p.scrape.z - (t - at) * r[2], r.visualX + p.scrape.x, 0.054).pos,
            power: 0.92,
          })
        }
      }
      return r
    })
    tricks.draw(t, riders, bikes)
    if (human) human.root.visible = !!driver
    if (driver) {
      if (!human) {
        human = motorcycle(scene, 8, 2, hide)
        human.setLogo(null)
        light.prepare(human.root, probe)
      }
      driver.visualS = driver[0]
      driver.visualX = driver[1]
      driver.point = path(driver[0], driver[1])
      const motion = {
        life: life.pose(0, 0, driver),
        accel: driver[5] & 8 ? -1 : 0.2,
        spill: 0,
        roll: 0,
        yaw: 0,
        pitch: 0,
        jolt: driver.hit,
        shock: driver.hit,
        guard: 0,
        boost: driver[5] & 2 ? 1 : 0,
      }
      human.pose(driver, driver.point, t, driver.steer, motion, path, [], rain)
    }
    const primary = driver || riders[follow]
    const [s, x, speed] = primary
    crowd.draw(t, riders, primary, phone)
    if (!driver) primary.impacts = impacts
    const close = !phone && !after && (mode === 0 || mode === 2)
    const narrow = camera.aspect < 0.93
    let eye, aim
    const lag = clamp(-primary.vx * 0.14, -0.68, 0.68)
    const race = primary.point
    let fov = narrow ? 67 : 52
    const other = riders[partner]
    const w = primary.wreck
    const view = w?.view || w
    if (phone) {
      // A stabilized roadside shot should not inherit the spectator's flinch.
      eye = path(phone.s, phone.x - Math.sign(phone.x) * 0.51, 1.63).pos
      const targetS = w ? lerp(view.rs, view.s, 0.29) : s
      const targetX = w ? lerp(view.rx, view.x, 0.29) : x
      const span = w ? Math.hypot(view.rs - view.s, view.rx - view.x) : 0
      const distance = Math.max(4, Math.hypot(phone.s - targetS, phone.x - targetX))
      const angle =
        (2 * Math.atan((4.6 + 0.64 * span) / (Math.min(0.5625, camera.aspect) * distance)) * 180) / Math.PI
      fov = clamp(angle, 49, 99)
      aim = path(targetS, targetX, 0.9 + 0.57 * (view?.height || 0)).pos
    } else if (after) {
      const pair = riders[after.other]
      const center = pair ? (x + pair[1]) * 0.5 : x
      const gap = pair ? Math.abs(x - pair[1]) : 0
      const zoom = (narrow ? 4.25 : 3.05) + gap * (narrow ? 0.82 : 0.31)
      const front = after.age >= 1.99
      eye = path(s + (front ? zoom : -zoom * 1.44), center + (front ? -1 : 1) * 1.45, front ? 1.24 : 1.81).pos
      aim = path(s, center, after.age >= 2 && after.age < 4.7 ? 1.27 : 1.03).pos
      fov = front ? 46 : 52
    } else if (w && mode === 0) {
      // Keep the landing and the bike in one shot, then move down to
      // shoulder height to show the hands lifting the bike.
      const gap = Math.hypot(view.rs - view.s, view.rx - view.x)
      const mid = lerp(view.x, view.rx, 0.56)
      const center = lerp(view.s, view.rs, 0.38)
      const distance = (narrow ? 5.05 : 3.46) + gap * (narrow ? 0.57 : 0.28)
      const viewSide = w.cameraSide
      const offset = viewSide * (narrow ? 1.5 : 2.92 + 0.2 * gap)
      const lift = view.height * 0.44
      eye = path(
        Math.min(view.rs, view.s) - distance,
        clamp(mid + offset, -6.4, 6.4),
        1.44 + gap * 0.21 + lift,
      ).pos
      aim = path(center, mid, 0.68 + 0.7 * lift).pos
      if (!gentle && w.followRun) {
        // Keep the camera on one side of the subject. Interpolating to a
        // reverse angle used to take the lens right through the landing.
        const lateral = clamp(view.rx * 0.78 + viewSide * (narrow ? 1.65 : 2.36), -6.35, 6.35)
        const shoulder = path(view.rs - (narrow ? 4.68 : 3.6), lateral, 1.66 + lift + 0.32 * w.stand)
        const target = path(view.rs - 0.36, view.rx, 0.48 + 0.42 * w.stand + 0.74 * view.height)
        eye.lerp(shoulder.pos, w.followRun)
        aim.lerp(target.pos, w.followRun)
      }
      const out = w.walking ? 0 : T.MathUtils.smoothstep(w.age, w.end - 1.05, w.end)
      // Ease out of the pre-impact speed zoom along with the camera arm.
      const approach = 1 - T.MathUtils.smoothstep(w.age, 0, 0.63)
      fov += Math.max(0, w.spinSpeed - 42) * 0.155 * approach
      const chase = Math.max(out, approach)
      if (chase) {
        const dist = (narrow ? 4.34 : innerHeight < 500 ? 5.22 : 4.58) + clamp(speed / 70, 0, 1) * 0.26
        const chaseEye = path(view.s - dist, view.x * 0.94 + lag * 0.33, 1.73).pos
        const chaseAim = path(view.s + 9, view.x * 0.82, narrow ? 0.56 : 0.93).pos
        // Interpolate directions at equal radius. The chase target is much
        // farther away, so lerping raw positions snaps the last few degrees.
        aim.sub(eye).normalize().lerp(chaseAim.sub(chaseEye).normalize(), chase)
        eye.lerp(chaseEye, chase)
        aim.add(eye)
      }
    } else if (other) {
      // Keep both bikes in frame through the wind-up, hit and brief recovery.
      // If one falls away, stay with the subject instead of following empty road.
      const ds = clamp(other.visualS - s, -5, 5)
      const dx = other.visualX - x
      const mid = x + dx * 0.5
      const span = Math.abs(dx) + 1.85
      const distance = Math.max(5.35, span / (1.72 * camera.aspect * Math.tan((fov * Math.PI) / 360)))
      const offset = clamp(mid * -0.22, -0.9, 0.9)
      eye = path(s + Math.min(0, ds) - distance, mid + offset, 2.48 + distance * 0.07).pos
      aim = path(s + ds * 0.5 + 1.8, mid, 1.06).pos
    } else if (mode === 1) {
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
      const dist = (narrow ? 4.34 : innerHeight < 500 ? 5.22 : 4.58) + clamp(speed / 70, 0, 1) * 0.26
      eye = path(s - dist, x * 0.94 + lag * 0.33, 1.73).pos
      aim = path(s + 9, x * 0.82, narrow ? 0.56 : 0.93).pos
      fov += Math.max(0, speed - 42) * 0.155
    }
    // Lift the boom over riders overtaking through the camera's sight line.
    if (close && !w && !other) {
      let lift = 0
      for (const r of riders) {
        if (r === primary || r.wreck) continue
        const d = (mode === 2 ? 1 : -1) * (r.visualS - s)
        const across = lerp(x, mode === 2 ? x - 0.61 : x * 0.94 + lag * 0.33, clamp(d / 4.7, 0, 1))
        const center = 1 - T.MathUtils.smoothstep(Math.abs(r.visualX - across), 0.3, 1.55)
        lift = Math.max(
          lift,
          center * T.MathUtils.smoothstep(d, 0.65, 2.8) * (1 - T.MathUtils.smoothstep(d, 5.3, 8.6)),
        )
      }
      eye.y += 1.42 * lift
      aim.y -= 1.28 * lift
    }
    const crushed = !driver && !phone && !after && mode===0 && flattened[follow]
    if (crushed && t>crushed.contact-.65) {
      const age=t-crushed.contact
      const u=T.MathUtils.smoothstep(age,-.65,.08)
      const side=crushed.x>0 ? -1 : 1
      eye.lerp(path(crushed.s-2.8,crushed.x+side*1.6,4.3).pos,u)
      aim.lerp(path(crushed.s,crushed.x,.17).pos,u)
    }
    camera.fov = fov
    camera.updateProjectionMatrix()
    camera.position.copy(eye)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    if (!mode && !gentle && !after && !phone) camera.rotateZ(race.turn * 3.75)
    camera.updateMatrixWorld()
    road.userData.cullPlants(eye)
    light.move(eye, race.pos, gentle ? 0 : t)
    road.userData.weather?.(t, eye, scene, light, s, gentle)
    cars(road.userData.vehicles, course.length, path, t, primary, mode, eye, damage.cars)
    for (const [i, r] of riders.entries()) {
      // Avoid driving the lens through a trailing rider or hiding the selected bike.
      const offset = (mode === 2 ? 1 : -1) * (r.visualS - primary.visualS)
      const out = frame.scores.at(-1).find((v) => v.seat === frame.seats[i])?.out
      bikes[i].root.visible =
        !(driver && Math.abs(offset) < 2.25 && Math.abs(r.visualX - x) < 1) && !(out && t >= out + (flattened[i] ? 2.2 : .4))
      if (!bikes[i].root.visible) continue
      if (r.wreck) pin.copy(path(r.wreck.rs, r.wreck.rx, 1.98 + r.wreck.height).pos)
      else {
        pin.copy(r.point.pos)
        pin.y += 1.98
      }
      pin.project(camera)
      r.label = pin.z < 1 && pin.z > 0 ? [(1 + pin.x) * 0.5, (1 - pin.y) * 0.5] : null
    }
    puff(frame, path, t)
    chips(impacts, riders)
    mirror.uniforms.mirrorStrength.value = 0
    probe?.capture(road, race.pos, t)
    mirror.capture(scene, camera, race, road.userData.asphalt)
    shoot(scene, camera, mode === 3 || gentle || phone ? 0 : Math.abs(speed), light.sun, light.direction)
    return riders
  }
  return { load, draw, environment }
}
