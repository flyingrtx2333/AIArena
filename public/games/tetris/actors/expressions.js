// All controls use the head's own landmarks. Signed values are relative to
// the painted face. An absent control keeps the underlying performance.
const poses = {
  neutral: {},
  startle: { grow: 1, dilate: .14, brow: .95, smile: -.36, jaw: .38, round: 1, flush: .36 },
  squeeze: { squeeze: 1, brow: -.8, slant: .82, smile: -1, stretch: -.39, flush: .72 },
  fury: { slant: .98, grow: .28, dilate: -.24, brow: -.95, smile: -.93, jaw: .86, depth: .77, stretch: .44, flush: .69 },
  pout: { close: .36, slant: -.5, brow: .48, smile: -1, stretch: -.41, flush: .55, tears: .42 },
  sigh: { close: 1, slant: -.35, brow: .38, smile: -.82, stretch: -.46, blue: .19 },
  cackle: { close: 1, joy: 1, brow: .37, smile: 1, jaw: .84, stretch: .42, depth: .68, tears: 1, flush: .83 },
  laugh: { close: 1, joy: 1, brow: .58, smile: 1, jaw: .9, stretch: .4, depth: .79, flush: .68 },
  cry: { slant: -.73, dilate: .15, brow: .83, tears: 1, smile: -.95, wave: 1, jaw: .16, flush: .76 },
  sweat: { grow: .31, dilate: -.26, brow: .62, sweat: 1, smile: .62, wave: .42, blue: .29 },
  doubt: { close: .52, flat: .94, slant: -.17, brow: -.39, skew: 1, smile: -.86, stretch: -.21, blue: .31 },
  smug: { close: .31, slant: .35, brow: -.25, skew: -.94, smile: .96, smirk: 1, flush: .32 },
  wink: { wink: 1, joy: .76, smile: .91, jaw: .52, depth: .43, flush: .74, star: .64 },
  fierce: { slant: .69, dilate: -.11, brow: -.89, smile: -.54, stretch: -.17 },
  star: { grow: .83, dilate: .23, star: 1, brow: .87, smile: .75, jaw: .58, depth: .53, flush: .51 },
  love: { grow: .81, dilate: .11, heart: 1, brow: .58, smile: .64, jaw: .34, round: .21, flush: 1 },
  dizzy: { spiral: 1, grow: .63, brow: .94, smile: -.53, wave: 1, jaw: .24, sweat: .73 },
  blank: { grow: .68, dilate: -.79, brow: .68, smile: -.44, stretch: -.34, blue: 1 },
  bashful: { close: .33, slant: -.29, smile: .42, wave: .27, flush: 1, skew: .3, shy: 1 },
  grit: { squeeze: 1, slant: .82, brow: -.87, smile: -.74, jaw: .59, stretch: .62, teeth: 1, sweat: .96, flush: .5 },
}

// Match files are untrusted. Never let a reply name a shader control.
export function delivery(data) {
  const name = data?.expression
  if (typeof name !== 'string' || !Object.hasOwn(poses, name)) return {}
  const value = data.intensity
  const intensity = Number.isFinite(value) && value >= 0 && value <= 1 ? value : 1
  return { expression: name, intensity }
}

export function expressionFor(text, tone) {
  if (/笑死|绷不住|哈哈哈|笑出|🤣|😂/.test(text)) return 'cackle'
  if (/可爱|爱了|喜欢|心动|😍|🥰|❤/.test(text)) return 'love'
  if (/害羞|脸红|过奖|不好意思|承让/.test(text)) return 'bashful'
  if (/看晕|晕了|头晕|眼花|懵了|😵/.test(text)) return 'dizzy'
  if (/破防|气死|可恶|休想|别得意|😡|🤬/.test(text)) return 'fury'
  if (/呜呜|哭了|😭|泪目/.test(text)) return 'cry'
  if (/顶住|咬牙|拼了|撑住/.test(text)) return 'grit'
  if (/不服|哼|😤/.test(text)) return 'squeeze'
  if (/委屈|欺负|过分|🥺/.test(text)) return 'pout'
  if (/无语|服了你|算了|唉|😮‍💨/.test(text)) return 'sigh'
  if (/完了|完蛋|我寄|人傻了|😱/.test(text)) return 'blank'
  if (/认真的|就这|还要多久|不是说|🙄/.test(text)) return 'doubt'
  if (/眨眼|嘻嘻|😉/.test(text)) return 'wink'
  if (/急啥|别急|嘿嘿|😏|^\d+手[。！!]?$/.test(text)) return 'smug'
  if (/不会吧|什么|居然|竟然|怎么会|😮/.test(text)) return 'startle'
  return { laugh: 'laugh', worry: 'sweat', praise: 'star', challenge: 'fierce', smirk: 'smug', question: 'startle' }[tone]
}

const clamp = x => Math.min(1, Math.max(0, x))
const ramp = x => clamp(x) ** 2 * (3 - 2 * clamp(x))
const beat = (age, attack, hold, end) => ramp(age / attack) * ramp((end - age) / (end - hold))

// A director may set cue.expression to a preset name or { name, strength }.
// In the normal game only the current public line and visible cues are used.
function direct(cue, { impact, time, spoken, heard, variant, playful, lively }) {
  const { line, reply, effect, outcome, power, expression } = cue
  if (expression) return typeof expression === 'string' ? [expression, 1] : [expression.name, expression.strength ?? 1]
  if (cue.greeting) return ['neutral', 0]
  if (outcome && impact > .2) {
    const age = impact - .2
    if (outcome === 'loss') return [lively ? 'cry' : playful ? 'pout' : 'sigh', beat(age, .24, .99, 1.67)]
    return [playful ? 'wink' : lively ? 'laugh' : 'star', beat(age, .17, .74, 1.36)]
  }
  if (effect === 'hit' && impact >= 0 && impact < .54) {
    const hit = power >= .95 ? 'grit' : power >= .73 ? 'squeeze' : 'startle'
    return [hit, beat(impact, .085, .23, .54)]
  }
  if (line.text && spoken >= 0 && spoken < line.duration + .2) {
    const name = line.expression
    const weight = name === 'startle' && line.tone === 'question' ? .68 : 1
    return [name, weight * beat(spoken, .13, Math.min(1, line.duration * .78), Math.min(1.56, line.duration + .2))]
  }
  if (reply.expression && heard >= .18 && heard < reply.duration + .15) {
    const response = { smug: 'doubt', wink: 'bashful', laugh: 'pout', cackle: 'doubt', star: 'bashful',
      doubt: 'sweat', fierce: 'fierce', fury: 'startle', startle: 'smug' }[reply.expression]
    return [response, .87 * beat(heard - .18, .21, .74, 1.21)]
  }
  if (cue.celebrate || (effect === 'attack' && power >= .87)) {
    return [cue.celebrate ? 'star' : playful && variant === 0 ? 'smug' : 'fierce', beat(time, .1, .26, .61)]
  }
  if (cue.danger) return ['sweat', .74 * beat(time, .25, .97, 1.54)]
  return ['neutral', 0]
}

export function express(cue, clocks, motion, { eye, lip, mood, nuance }) {
  const [name, strength] = direct(cue, clocks)
  const pose = Object.hasOwn(poses, name) ? poses[name] : poses.neutral
  const w = Number.isFinite(strength) ? clamp(strength) : 0
  // Smooth individual controls across turn cuts. The seat motion is discarded
  // on a seek. Never ease the audio envelope or introduce a second jaw clock.
  const channel = (key, tau = .043, weight = w) => motion.follow('face.' + key, (pose[key] || 0) * weight, tau)
  const mix = (v, key) => {
    const weight = motion.follow('mix.' + key, key in pose ? w : 0, .043)
    return v * (1 - weight) + channel(key)
  }
  const lidFx = [channel('squeeze'), channel('slant'), channel('dilate'), channel('grow')]
  const irisFx = [channel('star'), channel('heart'), channel('spiral'), channel('flat')]
  const cheekFx = [channel('flush', .067), channel('tears', .075), channel('sweat', .069), channel('blue')]
  const lipFx = [channel('stretch'), channel('depth'), channel('teeth'), channel('wave') - channel('smirk')]
  // Close first so a half-open eye cannot peek through a folding crease.
  eye[0] = Math.max(eye[0] * (1 - lidFx[3]), clamp(2.15 * lidFx[0]), channel('close'))
  const shy = channel('shy')
  if (!clocks.pose?.sight) {
    eye[1] += (-.55 - eye[1]) * shy
    eye[2] += (.61 - eye[2]) * shy
  }
  mood[0] = mix(mood[0], 'brow')
  mood[1] = Math.max(mood[1], channel('joy'))
  mood[3] = mix(mood[3], 'skew')
  nuance[0] = Math.max(nuance[0], channel('wink'))
  lip[3] = mix(lip[3], 'smile')
  // Do not open the mouth during a pause in the line or on its tail.
  const speaking = cue.line.text && clocks.spoken >= 0 && clocks.spoken < cue.line.duration + .2
  const jaw = channel('jaw', .043, speaking ? 0 : w)
  const round = channel('round', .043, speaking ? 0 : w)
  if (!speaking) {
    lip[0] = Math.max(lip[0], jaw)
    lip[1] = Math.max(lip[1], round)
  }
  return { lidFx, irisFx, cheekFx, lipFx }
}
