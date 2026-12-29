import { clamp } from './world.js'

export function controls(canvas, game) {
  const keys = new Set(),
    holds = new Map()
  const stick = document.querySelector('#stick')
  const sheet = document.querySelector('#sheet')
  const touch = { forward: 0, right: 0 }
  const locked = () => document.pointerLockElement === canvas
  let repeat = 0,
    drag,
    finger,
    fallback = !canvas.requestPointerLock
  const steer = (dx, dy) => {
    const p = game.player
    p.yaw -= dx
    p.pitch = clamp(p.pitch - dy, -1.555, 1.555)
  }
  function reset() {
    keys.clear()
    holds.clear()
    drag = finger = null
    touch.right = touch.forward = 0
    stick.firstElementChild.style.transform = ''
  }
  window.addEventListener('blur', reset)
  document.addEventListener('pointerlockchange', reset)
  function dragMode() {
    if (!fallback) game.notify('按住拖动调整视角')
    fallback = true
  }
  document.addEventListener('pointerlockerror', dragMode)
  document.addEventListener('mousemove', (e) => {
    if (locked() && !sheet.open) steer(e.movementX * 0.0023, e.movementY * 0.0023)
  })
  window.addEventListener('keydown', (e) => {
    if (sheet.open || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
    if (e.repeat) return
    game.audio()
    keys.add(e.code)
    if (/^Digit[1-9]$/.test(e.code)) game.select(Number(e.code[5]) - 1)
    if (e.code === 'KeyF') game.fly()
    if (e.code === 'KeyE') game.open('inventory')
    if (e.code === 'KeyP' || (e.code === 'Escape' && !locked())) game.open('settings')
    if (e.code === 'KeyX') game.act(false)
    if (e.code === 'KeyV') game.act(true)
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      game.select((game.slot + Math.sign(e.deltaY) + 9) % 9)
    },
    { passive: false },
  )
  const hold = (e, key) => {
    holds.set(e.pointerId, key)
    if (key === 'mine' || key === 'build') {
      game.act(key === 'build')
      repeat = 0.36
    }
  }
  canvas.addEventListener('pointerdown', (e) => {
    game.audio()
    if (e.pointerType === 'touch') {
      if (!drag) {
        canvas.setPointerCapture(e.pointerId)
        drag = { x: e.clientX, y: e.clientY, id: e.pointerId }
      }
      return
    }
    if (!locked() && e.button === 0) {
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId, mine: fallback, distance: 0 }
      if (fallback) canvas.setPointerCapture(e.pointerId)
      else {
        try {
          canvas.requestPointerLock()?.catch(dragMode)
        } catch {
          dragMode()
        }
      }
      return
    }
    if (e.button === 1) game.pick()
    else hold(e, e.button === 2 ? 'build' : 'mine')
  })
  canvas.addEventListener('pointermove', (e) => {
    if (locked() || drag?.id !== e.pointerId) return
    const sensitivity = e.pointerType === 'touch' ? 0.005 : 0.003
    if (drag.mine) drag.distance += Math.hypot(e.clientX - drag.x, e.clientY - drag.y)
    steer((e.clientX - drag.x) * sensitivity, (e.clientY - drag.y) * sensitivity)
    drag.x = e.clientX
    drag.y = e.clientY
  })
  for (const btn of document.querySelectorAll('[data-hold]')) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      game.audio()
      btn.setPointerCapture(e.pointerId)
      hold(e, btn.dataset.hold)
    })
  }
  function joystick(e) {
    const rect = stick.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2
    const scale = Math.max(38, Math.hypot(x, y))
    touch.right = x / scale
    touch.forward = -y / scale
    stick.firstElementChild.style.transform =
      'translate(' + touch.right * 33 + 'px,' + -touch.forward * 33 + 'px)'
  }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    finger = e.pointerId
    joystick(e)
  }
  stick.onpointermove = (e) => {
    if (finger === e.pointerId) joystick(e)
  }
  for (const event of ['pointerup', 'pointercancel'])
    window.addEventListener(event, (e) => {
      holds.delete(e.pointerId)
      if (e.pointerId === drag?.id) {
        if (event === 'pointerup' && drag.mine && drag.distance < 4) game.act(false)
        drag = null
      }
      if (e.pointerId === finger) {
        finger = null
        touch.right = touch.forward = 0
        stick.firstElementChild.style.transform = ''
      }
    })
  const pressed = (a, b) => keys.has(a) || keys.has(b)
  return {
    reset,
    poll(dt) {
      const buttons = [...holds.values()]
      const shift = pressed('ShiftLeft', 'ShiftRight')
      const build = buttons.includes('build')
      if ((repeat -= dt) <= 0 && (build || buttons.includes('mine'))) {
        game.act(build)
        repeat = 0.16
      }
      return {
        forward: touch.forward + pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown'),
        right: touch.right + pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft'),
        run: (shift && !game.player.flying) || keys.has('KeyR'),
        jump: keys.has('Space') || buttons.includes('jump'),
        down: shift || buttons.includes('down'),
      }
    },
  }
}
