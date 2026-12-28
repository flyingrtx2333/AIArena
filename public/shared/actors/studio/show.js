import { dialogue } from '../performance.js'
import { clamp, mix } from './mesh.js'

const ease = (u) => clamp(u) ** 2 * (3 - 2 * clamp(u))
const range = (x, start, end) => ease((x - start) / (end - start))
const pulse = (x, begin, end) => range(x, begin, begin + 0.48) * (1 - range(x, end - 0.48, end))

// Expressions are normalized pose channels, shared with live game cues.
export function expression(id, t) {
  const face = {
    smile: { lip: [0.032, 0, 0.45, 1], mood: [0.26, 0.67, 0, 0], nuance: [0, 0, 0.63, 0] },
    wink: { lip: [0.34, 0.08, 0.33, 1], nuance: [1, 0, 0.74, 0.2] },
    laugh: { eye: [1, 0, 0, 0], lip: [0.76 + 0.083 * Math.sin(t * 19), 0.05, 0.65, 0.97], mood: [0.8, 1, 0, 0] },
    shock: { eye: [0, 0, 0, 1], lip: [0.79, 0.93, 0.06, -0.34], mood: [0.91, 0, 0, 0] },
    angry: { eye: [0.215, 0.33, 0, 0], lip: [0.025, 0, 0.21, -0.96], nuance: [0, 0, 0, 1] },
    sad: { eye: [0.28, -0.25, 0.61, 0], lip: [0.01, 0, 0.12, -0.92], mood: [-0.4, 0, 1, 0] },
  }
  return face[id]
}

const quiet = dialogue()
export function sample(name, t, { yaw = 0, auto = true, hand, face, zoom = 1, side = 0, both = false } = {}) {
  const view = { yaw, hand, zoom, face: expression(face, t), both }
  const current = {
    turn: 1,
    start: null,
    rate: 1,
    impact: 0,
    power: 0.83,
    effect: '',
    outcome: '',
    line: quiet,
    reply: quiet,
  }
  if (auto) {
    const turn = range(t, 5.2, 10.55)
    view.yaw = yaw + 0.244 * Math.cos((t * Math.PI) / 6) + 2 * Math.PI * turn
    view.look = -0.255 * Math.sin((t * Math.PI) / 3)
    view.hand = t < 2.33 ? 'wave' : t < 4.27 ? 'v' : t < 7 ? 'fist' : t < 10 ? 'idle' : 'point'
    view.amount = pulse(t, 0, 2.33) + pulse(t, 2.33, 4.27) + pulse(t, 4.27, 6.57) + pulse(t, 10, 12)
    if (t < 2.33) {
      current.start = 410
      current.line = dialogue('准备好了？那就接招吧！')
    } else if (t < 4.27) {
      current.start = 2620
      current.effect = 'clear'
      current.line = dialogue('哈哈，漂亮！')
    } else if (t < 7) {
      current.start = 4510
      current.effect = 'hit'
    }
    if (t > 10) {
      current.start = 10420
      current.effect = 'attack'
      current.line = dialogue('这次轮到我了！')
    }
  } else if (face === 'talk') {
    current.start = 1000 * (t - (t % 2.9))
    current.line = dialogue('好险！这次我们换个方向，继续进攻！')
  }
  if (zoom > 1) view.top = mix(1.94, 1.56, clamp(zoom - 1))
  return { name, id: name, attention: 0, current, view, side }
}
