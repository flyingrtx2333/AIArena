import { damageLog } from './damage.js'
import { traffic } from './traffic.js'
import { shutter } from './lens.js'
import * as T from '/three.module.min.js'
import { daylight } from './daylight.js'
import { combat } from './combat.js'
import { loadCanyon } from './canyon.js'
import { buildPath, buildRoad } from './road.js'
import { motorcycle, bikeIndex } from './bike.js'
import { debris, recoil, tyreSmoke } from './impact.js'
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
  const [plate, atlas, asphalt, normal, scans] = await Promise.all([
    ...['sierra', 'baja', 'asphalt', 'asphalt-normal'].map((id) => loader.loadAsync(folder + id + '.webp')),
    loadCanyon(loader),
  ])
  plate.colorSpace = atlas.colorSpace = T.SRGBColorSpace
  plate.wrapS = T.MirroredRepeatWrapping
  atlas.anisotropy = 4
  const light = daylight(scene, renderer, plate, lightweight, hdr)
  const cars = traffic(scene, light)
  const garage = new Map(),
    puff = tyreSmoke(scene),
    chips = debris(scene)
  let path, road, frame, signature, fight, bikes, damage
  const pin = new T.Vector3()
  function load(data, events, logos) {
    frame = data
    const key = JSON.stringify(frame.course)
    if (key !== signature) {
      if (road) disposeGroup(road)
      signature = key
      path = buildPath(data.course)
      road = buildRoad(scene, data.course, path, atlas.clone(), asphalt.clone(), normal.clone(), scans)
      light.set(data.course.kind)
      light.prepare(road)
    }
    fight = combat(data, events, path)
    damage = damageLog(data, events)
    // The starting grid can have gaps after a failed submission is skipped.
    for (const bike of garage.values()) {
      bike.reset()
      bike.root.visible = false
    }
    bikes = frame.seats.map((seat) => {
      if (!garage.has(seat)) {
        const bike = motorcycle(scene, bikeIndex(seat))
        light.prepare(bike.root)
        garage.set(seat, bike)
      }
      const bike = garage.get(seat)
      bike.setLogo(logos[seat])
      return bike
    })
    return path
  }

  function draw(t, follow, mode, partner = -1) {
    const { samples, dt, course } = frame
    const tick = clamp(t / dt, 0, samples.length - 1)
    const step = Math.floor(tick),
      mix = tick - step
    const at = (i, n) => samples[clamp(i, 0, samples.length - 1)][n]
    const { poses, impacts } = fight(t)
    const riders = samples[step].map((start, i) => {
      const next = at(step + 1, i)
      const r = start.map((value, j) => (j < 3 || j === 4 ? lerp(value, next[j], mix) : value))
      const { wreck: w, contact } = poses[i]
      if (contact) {
        r[0] = contact.s
        r[1] = contact.x
        r[2] = contact.speed
      }
      if (w) {
        r.wreck = w
        r[0] = w.s
        r[1] = w.x
        r[3] = 0
        r[5] = 16
      }
      const x = r[1]
      const end = frame.scores.at(-1)?.find((row) => row.seat === frame.seats[i])?.time
      if (end && end < t) {
        const dt = t - end
        r[0] = course.length + Math.min(88, dt * r[2] * 0.77)
        r[5] = 0
      }
      const direction = lerp(next[1] - at(step - 1, i)[1], at(step + 2, i)[1] - start[1], mix) * 0.38
      r.visualX = x + (contact ? 0 : poses[i].lunge)
      r.visualS = r[0] + (contact ? 0 : poses[i].surge)
      r.point = path(r.visualS, r.visualX)
      bikes[i].pose(r, r.point, t, direction, poses[i], path, damage.bikes[frame.seats[i]])
      return r
    })
    const primary = riders[follow]
    const [s, x, speed] = primary
    const hit = recoil(impacts, follow)
    primary.sound = hit.sound
    const close = mode === 0 || mode === 2
    const punch = close && !gentle
    const narrow = camera.aspect < 0.93
    let eye, aim
    const input = at(Math.max(0, step - 1), follow)
    const lag = clamp(lerp(input[1], at(step, follow)[1], mix) - x, -0.6, 0.6)
    const race = primary.point
    let fov = narrow ? 67 : 52
    const other = riders[partner]
    const w = primary.wreck
    if (w && mode === 0) {
      // Keep the landing and the bike in one shot, then move down to
      // shoulder height to show the hands lifting the bike.
      const gap = Math.hypot(w.rs - s, w.rx - x)
      const mid = lerp(x, w.rx, 0.56)
      const center = lerp(s, w.rs, 0.38)
      const distance = (narrow ? 5.05 : 3.46) + gap * (narrow ? 0.57 : 0.28)
      const viewSide = w.side
      const offset = viewSide * (narrow ? 1.5 : 2.92 + 0.2 * gap)
      const lift = w.height * 0.44
      eye = path(Math.min(w.rs, s) - distance, clamp(mid + offset, -6.4, 6.4), 1.44 + gap * 0.21 + lift).pos
      aim = path(center, mid, 0.68 + 0.7 * lift).pos
      if (!gentle && w.followRun) {
        // Track the descent, then follow the run with the bike ahead.
        const flight = w.rig ? w.height : 0
        const wide = w.rig ? 1 - T.MathUtils.smoothstep(w.age, w.land - 0.11, w.land + 0.47) : 0
        eye = narrow
          ? path(
              w.rs + 3.96 + wide,
              clamp(w.rx + (w.rx - x) * 0.26 - w.side * 0.86, -6.5, 6.5),
              2.08 + 0.55 * flight,
            ).pos
          : path(
              w.rs + 2.29 + 1.28 * wide,
              clamp(w.rx * 0.76 - w.side * 1.17, -6.5, 6.5),
              1.47 + w.stand * 0.5 + 0.56 * flight,
            ).pos
        aim = path(
          w.rs - 0.94,
          narrow ? lerp(w.rx, x, 0.27) : w.rx * 0.93,
          0.42 + 0.43 * w.stand + flight * 0.97,
        ).pos
      }
      const out = T.MathUtils.smoothstep(w.age, w.end - 0.42, w.end)
      if (out) {
        eye.lerp(path(s - (narrow ? 4.34 : 4.58), x * 0.94, 1.73).pos, out)
        aim.lerp(path(s + 9, x * 0.82, narrow ? 0.56 : 0.93).pos, out)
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
    if (punch) {
      // The chassis takes the first impulse, the sprung chase rig follows.
      eye.y += hit.lift * 0.083
      fov -= hit.thrust * 3.7
    }
    camera.fov = fov
    camera.updateProjectionMatrix()
    camera.position.copy(eye)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    if (!mode && !gentle) camera.rotateZ(race.turn * 3.75)
    if (punch) camera.rotateZ(hit.roll * 0.033)
    camera.updateMatrixWorld()
    road.userData.cullPlants(eye)
    light.move(eye, race.pos)
    cars(road.userData.vehicles, course.length, path, t, primary, mode, eye, damage.cars)
    for (const [i, r] of riders.entries()) {
      // Avoid driving the lens through a trailing rider or hiding the selected bike.
      const offset = (mode === 2 ? 1 : -1) * (r.visualS - primary.visualS)
      const crossing = lerp(
        primary.visualX,
        mode === 2 ? x - 0.61 : x * 0.94 + lag * 0.33,
        clamp(offset / 4.7, 0, 1),
      )
      const hidden =
        !w &&
        !r.wreck &&
        i !== partner &&
        close &&
        offset > 1.24 &&
        offset < 6 &&
        Math.abs(r.visualX - crossing) < 0.75
      bikes[i].root.visible = !hidden
      if (hidden) continue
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
    shoot(scene, camera, mode === 3 || gentle ? 0 : speed, light.sun, light.direction)
    return riders
  }
  return { load, draw }
}
