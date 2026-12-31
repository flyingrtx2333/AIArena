import * as T from '/three.module.min.js'
import { halo } from './textures.js'
import { racer } from './rider.js'
import { chassis } from './chassis.js'

export const paints = ['#ff321a', '#01baff', '#ffbf00', '#b44bff', '#38e381', '#ff2e87', '#e6f1ff', '#1760ff']

export function motorcycle(scene, index) {
  const root = new T.Group(),
    lean = new T.Group()
  root.add(lean)
  scene.add(root)
  const number = String(index + 1).padStart(2, '0')
  const wheels = chassis(lean, paints[index], number)
  const riderPose = racer(lean, paints[index], number)
  const soft = halo()

  // Ambient occlusion under the frame and a smaller dense core at each tyre.
  function contact(width, length, z, opacity) {
    const shade = new T.Mesh(
      new T.PlaneGeometry(width, length),
      new T.MeshBasicMaterial({ map: soft, transparent: true, color: '#08090f', opacity, depthWrite: false }),
    )
    shade.rotation.x = -Math.PI / 2
    shade.position.set(0, 0.018, z)
    root.add(shade)
    return shade
  }
  contact(1.65, 3.21, 0, 0.82)
  for (const w of wheels) contact(0.48, 0.87, w.position.z, 0.98)
  function glow(color, x, y, z, w, h) {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({
        map: soft,
        color,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
      }),
    )
    sprite.scale.set(w, h, 1)
    sprite.position.set(x, y, z)
    lean.add(sprite)
    return sprite
  }
  const brake = glow('#ff2713', 0, 0.94, 0.98, 0.59, 0.28)
  const jets = [-1, 1].map((d) => glow('#2bbcff', d * 0.272, 0.54, 0.825, 0.3, 0.36))
  const hit = glow('#ff9517', 0, 0.78, 0.12, 1.43, 1.43)
  hit.material.opacity = 0.46
  function pose(sample, frame, t, steer, kick, tilt) {
    const [distance, , speed, , , flags] = sample
    root.position.copy(frame.pos)
    root.rotation.set(Math.atan(frame.slope), -frame.yaw - steer * 0.05, 0, 'YXZ')
    const bank = T.MathUtils.clamp(-frame.turn * speed * 1.12 - steer * 0.15, -0.66, 0.66)
    lean.rotation.z = bank + (flags & 32 ? Math.sin(t * 42) * 0.13 : 0) + tilt * (index % 2 ? -1 : 1) * 1.17
    lean.position.y = 0.069 * (1 - Math.cos(lean.rotation.z)) + tilt * 0.13
    riderPose(bank, steer, kick, distance, speed, flags, t)
    for (const w of wheels) w.rotation.x = -distance / 0.328
    brake.material.opacity = flags & 8 ? 0.56 : 0.2
    for (const j of jets) j.visible = !!(flags & 2)
    hit.visible = !!(flags & 32)
  }
  return { root, pose }
}
