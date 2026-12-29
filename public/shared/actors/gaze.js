// Stable on replay. Each seat has its own fixations, blink rhythm and rests.
// x points inward after mirroring. y points down toward the playing field.
const clamp = v => Math.max(0, Math.min(1, v))
const ease = v => clamp(v) ** 2 * (3 - 2 * clamp(v))
const mix = (a, b, amount) => a + (b - a) * amount
const hash = n => {
  const x = Math.sin(n * 43.47 + 3.113) * 43758.5453
  return x - Math.floor(x)
}

// Fast downstroke, one fully shut frame even at 30 Hz, then lift most
// of the way before easing the last few millimetres back into the gaze.
export function blinkAt(t, span = 1) {
  const age = t / span
  if (age < .088) return ease(age / .088)
  const lift = clamp((age - .128) / .184)
  return (1 - lift) ** 3 * (1 + 3 * lift)
}

export function gaze(t, id, focus, contact, loss, shock, danger, target) {
  const speed = 0.92 + 0.2 * hash(id)
  const clock = t * speed + hash(id + 3) * 9
  const cycle = Math.floor(clock / 3.96)
  const r = id + 17 * cycle
  const local = clock - cycle * 3.96
  const blinkTime = local - (0.38 + 2.69 * hash(r + 4))
  const blink = Math.max(
    blinkAt(blinkTime, 0.87 + 0.3 * hash(r + 5)),
    hash(r + 6) < 0.19 ? blinkAt(blinkTime - 0.38, 0.84) : 0,
  )
  // Saccades land quickly, with a small corrective movement during a hold.
  // Stagger the intervals inside each slot without a jump at its boundary.
  const slot = clock / 1.37
  const step = Math.floor(slot)
  const k = id + 13 * step
  const age = slot - step - 0.1 - hash(k + 1) * 0.48
  const change = ease(age / 0.08)
  const peek = seed => {
    const pick = hash(seed)
    if (pick < 0.24) return [-0.52, 0.01] // audience
    if (pick < 0.44) return [0.69, -0.51] // score
    if (pick < 0.72) return [0.93, 0.06] // opponent
    return [0.25, 0.78] // board
  }
  const from = peek(k - 13),
    to = peek(k)
  const scan = mix(hash(k - 11), hash(k + 2), change)
  const dart = ease((age - 0.21) / 0.052) * ease((0.36 - age) / 0.066)
  let x = mix(from[0], to[0], change)
  let y = mix(from[1], to[1], change)
  const study = Math.max(focus, danger * 0.76)
  x = mix(x, -0.22 + 1.14 * scan, study)
  y = mix(y, 0.86 - 0.34 * scan, study)
  x = mix(x, (target?.[0] ?? 0.84) + 0.2 * (scan - 0.5), contact)
  y = mix(y, (target?.[1] ?? -0.05) + 0.24 * (scan - 0.5), contact)
  x = mix(mix(x, 0.72, shock), -0.4 + scan * 0.5, loss)
  y = mix(mix(y, -0.33, shock), 0.81, loss)
  return { blink, x: x + dart * 0.072, y: y - dart * 0.061 }
}
