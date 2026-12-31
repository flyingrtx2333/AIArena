import * as T from '../../three.module.min.js'
import { warship } from './shipyard.js'

// The inspection light rig is independent of the current star. Never rotate
// the actual battle camera or transfer preview objects into the simulation.
export function createHangar(host) {
  const canvas = host.querySelector('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!gl) {
    host.classList.add('no-webgl')
    return { show() {}, pause() {} }
  }
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(31, 1, 0.1, 100)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let model, signature, handle, last, drag
  let yaw = -0.59,
    pitch = 0.42,
    zoom = 1,
    spinning = !motion.matches
  const spin = host.querySelector('[data-spin]')
  const light = (tint, strength, x, y, z) => {
    const lamp = new T.DirectionalLight(tint, strength)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  scene.add(new T.HemisphereLight(0xcde4ff, 0x364459, 1.37))
  light(0xfff0dd, 3.05, 4, 8, 3)
  light(0x66caff, 4.8, -6, 3, -6)
  light(0xbddfff, 1.24, -2, 0, 6)
  const core = new T.PointLight(0xff9f38, 0, 7)
  scene.add(core)
  function render(time) {
    handle = 0
    if (!model || !host.offsetWidth || document.hidden) return
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    if (spinning && !drag && last) yaw -= Math.min(time - last, 100) * 0.00018
    last = time
    const ratio = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1))
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
      renderer.setPixelRatio(ratio)
      renderer.setSize(w, h, false)
    }
    camera.aspect = w / h
    camera.position.set(0, 0.24, Math.max(14.8, 23 / camera.aspect) / zoom)
    camera.updateProjectionMatrix()
    model.rotation.set(pitch, yaw, 0, 'XYZ')
    core.position.set(1.45, 0.32, 0.5).applyQuaternion(model.quaternion)
    renderer.render(scene, camera)
    if (spinning && !drag) draw()
  }
  function draw() {
    if (!handle && model) handle = requestAnimationFrame(render)
  }
  function toggle(on) {
    spinning = on
    spin.setAttribute('aria-pressed', String(on))
    spin.title = on ? '暂停旋转' : '自动旋转'
    spin.setAttribute('aria-label', spin.title)
    draw()
  }
  function reset() {
    yaw = -0.59
    pitch = 0.42
    zoom = 1
    draw()
  }
  function magnify(direction) {
    zoom = T.MathUtils.clamp(zoom + direction * 0.17, 0.72, 2.4)
    draw()
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, pitch }
    toggle(false)
  }
  canvas.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return
    yaw = drag.yaw + (e.clientX - drag.x) * 0.013
    pitch = T.MathUtils.clamp(drag.pitch + (e.clientY - drag.y) * 0.012, -1.48, 1.48)
    draw()
  }
  canvas.onlostpointercapture = () => {
    drag = null
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      magnify(-Math.sign(e.deltaY))
    },
    { passive: false },
  )
  canvas.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    toggle(false)
    yaw += e.key === 'ArrowLeft' ? -0.18 : e.key === 'ArrowRight' ? 0.18 : 0
    pitch = T.MathUtils.clamp(
      pitch + (e.key === 'ArrowUp' ? 0.15 : e.key === 'ArrowDown' ? -0.15 : 0),
      -1.48,
      1.48,
    )
  }
  spin.onclick = () => toggle(!spinning)
  host.querySelector('[data-reset]').onclick = reset
  host
    .querySelectorAll('[data-magnify]')
    .forEach((button) => (button.onclick = () => magnify(+button.dataset.magnify)))
  new ResizeObserver(draw).observe(host)
  document.addEventListener('visibilitychange', draw)
  motion.addEventListener('change', () => toggle(!motion.matches))
  toggle(spinning)

  function pause() {
    cancelAnimationFrame(handle)
    handle = last = 0
    drag = null
    if (!model) return
    scene.remove(model)
    for (const mesh of model.children) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    model = null
    signature = ''
  }
  return {
    pause,
    show(name, color, stats) {
      const key = [name, color, ...stats].join('/')
      if (signature !== key) {
        const first = !signature || !signature.startsWith(name + '/')
        pause()
        signature = key
        model = warship(color, stats, true, name)
        core.intensity = name === '焚天神兵' ? 8 : name === '天启' ? 4 : 0
        core.color.set(name === '天启' ? 0xa489ff : 0xffa238)
        scene.add(model)
        if (first) reset()
      }
      draw()
    },
  }
}
