import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

const { sin, cos, exp } = Math
const { clamp } = T.MathUtils

// A small translucent plume with broken edges. The skid history determines
// where each cloud remains on the track, even after the bike has recovered.
function smoke() {
  const random = seeded(317)
  return paint(128, 128, (c) => {
    for (let i = 0; i < 108; i++) {
      const a = random() * 6.28
      const d = random() * 39
      const x = 64 + cos(a) * d,
        y = 64 + sin(a) * d
      const g = c.createRadialGradient(x, y, 0, x, y, 8 + random() * 16)
      g.addColorStop(0, '#ffffff65')
      g.addColorStop(1, '#ffffff00')
      c.fillStyle = g
      c.fillRect(0, 0, 128, 128)
    }
  })
}

export function tyreSmoke(scene) {
  const map = smoke()
  const puffs = Array.from({ length: 72 }, () => {
    const puff = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false }))
    scene.add(puff)
    return puff
  })
  return ({ samples, dt }, path, t) => {
    let count = 0
    // 20 Hz emission, pinned to replay time rather than display refresh.
    for (let k = Math.floor(t * 20); k >= 0 && k > Math.floor(t * 20) - 9; k--) {
      const tick = k / (20 * dt)
      const step = Math.floor(tick)
      const next = samples[step + 1]
      if (!next) continue
      const age = t - k / 20
      for (const [i, r] of next.entries()) {
        if (!(r[5] & 24) || (r[5] & 16 && r[2] < 3)) continue
        const prev = samples[step][i]
        const seed = k * 17 + i * 47
        const offset = tick - step
        const s = T.MathUtils.lerp(prev[0], r[0], offset) - 0.79
        const x = T.MathUtils.lerp(prev[1], r[1], offset) + sin(seed) * age * 1.3
        const dirt = Math.abs(x) > 5.45 || !!(r[5] & 16)
        const puff = puffs[count++]
        puff.visible = true
        puff.position.copy(path(s + age * r[2] * 0.42, x, 0.14 + age * (1.49 + 0.38 * cos(seed))).pos)
        puff.material.rotation = seed * 0.73 + age * sin(seed * 7)
        puff.material.color.set(dirt ? 0xe1b889 : 0xcdd1da)
        puff.material.opacity = (dirt ? 0.285 : 0.113) * exp(-age * 6)
        puff.scale.setScalar(0.33 + age * (3.1 + sin(seed)))
      }
    }
    while (count < puffs.length) puffs[count++].visible = false
  }
}

// Sparks follow a ballistic arc away from the recorded contact point. A boot
// hit only dislodges grit. Metal on asphalt throws longer incandescent streaks.
export function debris(scene) {
  const shards = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 320)
  shards.frustumCulled = false
  scene.add(shards)
  const axis = new T.Vector3(0, 0, 1)
  const velocity = new T.Vector3(),
    tint = new T.Color()
  const chip = new T.Object3D()
  return (impacts, riders) => {
    let count = 0
    for (const { point, age, kind, to, from, side, t, power } of impacts) {
      const metal = kind !== 'kick' && kind !== 'block' && kind !== 'land'
      if (age > (metal ? 0.46 : 0.226)) continue
      const r = riders[to]
      const yaw = r.point.yaw
      const dice = seeded(Math.round(t * 1000) + from * 351 + to)
      const scraping = kind === 'scrape'
      for (let j = 0; j < (scraping ? 10 : metal ? 56 : 18) && count < shards.instanceMatrix.count; j++) {
        const speed = r[2] * (metal ? 0.09 + dice() * 0.61 : 0.62 + dice() * 0.35)
        const dx = (dice() - 0.54) * (scraping ? 5 : 12) + side * 2.4
        const vy = (dice() - (metal ? 0.16 : 0.53)) * (scraping ? 3 : 9)
        const life = (metal ? 0.46 : 0.226) * (0.33 + dice() * 0.67)
        const glow = metal && dice() > 0.22
        const radius = (0.004 + dice() * 0.008) * power
        if (age >= life) continue
        velocity.set(cos(yaw) * dx + sin(yaw) * speed, vy, sin(yaw) * dx - cos(yaw) * speed)
        chip.position.copy(point).addScaledVector(velocity, age)
        chip.position.y -= 6 * age * age
        if (chip.position.y < r.point.pos.y + 0.025) continue
        const fade = 1 - age / life
        const length = glow ? Math.min(0.34, velocity.length() * 0.009) : radius * 2.2
        velocity.y -= 12 * age
        chip.quaternion.setFromUnitVectors(axis, velocity.normalize())
        chip.scale.set(radius * fade, radius * fade, length * fade)
        chip.updateMatrix()
        shards.setMatrixAt(count, chip.matrix)
        if (glow) tint.setRGB(9, 0.76 + fade * 2.7, 0.04 + fade * 0.31).multiplyScalar(fade)
        else tint.set(j % 3 ? 0x382a20 : 0xe1c192)
        shards.setColorAt(count++, tint)
      }
    }
    shards.count = count
    shards.visible = count > 0
    if (count) {
      shards.instanceColor.needsUpdate = true
      shards.instanceMatrix.needsUpdate = true
    }
  }
}

export function recoil(impacts, follow) {
  let thrust = 0,
    roll = 0,
    lift = 0,
    sound = null
  for (const hit of impacts) {
    const { from, to, age, side, power } = hit
    if (to !== follow && from !== follow) continue
    if (hit.kind === 'scrape') continue
    if (!sound || age < sound.age || (age === sound.age && power > sound.power)) sound = hit
    const weight = power * (to === follow ? 1 : -0.54)
    thrust += Math.abs(weight) * sin(age * 22) * exp(-age * 11)
    roll += side * weight * sin(age * 42) * exp(-age * 10)
    lift += weight * sin(age * 68) * exp(-age * 15)
  }
  return { thrust: clamp(thrust, -1, 1), roll: clamp(roll, -1, 1), lift: clamp(lift, -1, 1), sound }
}
