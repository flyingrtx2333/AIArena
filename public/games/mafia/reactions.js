import { family } from './cast.js'
import styles from './reactions.json' with { type: 'json' }

const aliases = { '混元四':'混元', Gemma:'Gemini', Muse:'Llama' }
// Visit every offset once, even when the cast size is a multiple of seven.
const offsets = styles.map((_, i) => i).sort((a, b) => a % 7 - b % 7)

// Match player.reaction_styles. Assign the whole public cast before play,
// including eliminated seats, so replays and late joins keep the same faces.
export function reactionStyles(models) {
  const taken = new Set(), result = {}, extras = []
  for (const seat of Object.keys(models).sort()) {
    const name = family(models[seat] || '')
    const portrait = aliases[name] || name
    const style = styles.find(s => s.family === portrait)
    if (!style || taken.has(style)) {
      extras.push([seat, style ? styles.indexOf(style) : seat.charCodeAt(0) - 65])
    } else {
      result[seat] = style
      taken.add(style)
    }
  }
  for (const [seat, base] of extras) {
    for (const offset of offsets) {
      const style = styles[(base + offset) % styles.length]
      if (taken.has(style)) continue
      result[seat] = style
      taken.add(style)
      break
    }
  }
  return result
}

// Reconstruct from published turns rather than renderer memory. A seek, a
// late listener and the saved frame must all see the same previous lines.
export function precedingLines(state, turn) {
  const rows = []
  for (let i = state.log.length - 1; i >= 0 && rows.length < 2; i--) {
    const row = state.log[i]
    if (row.secret || !(row.turn < turn)) continue
    if (row.day !== state.day || row.type !== 'speech') break
    rows.push(row)
  }
  return rows
}

function performanceOf(row, seat) {
  const action = row.seat === seat ? row : row.reactions?.[seat]
  if (!action) return {}
  const track = [action, ...(Array.isArray(action.beats) ? action.beats.slice(0, 3) : [])]
  const last = track.findLast(p => p?.expression)
  return {
    opening: action.intensity !== 0 && action.expression,
    end: last?.intensity !== 0 && last?.expression,
    gesture: action.gesture,
  }
}

export function deliveryContext(rows, seat, speech) {
  const [last = {}, earlier = {}] = rows.map(row => performanceOf(row, seat))
  const challenged = speech.suspect === seat
  return { last, earlier, challenged, pressed: challenged && rows[0]?.target === seat }
}

function ease(t) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

// Each beat has its own attack and release. A direct reply draws attention
// earlier. The eyes lead the head, which settles before the next beat.
export function interpretation(style, addressed, speaking, context = {}) {
  const { last = {}, earlier = {}, pressed, challenged } = context
  return ({ expression: { name, strength }, at, age, span, gesture }) => {
    if (!style || !strength || name === 'neutral' || span < .24) return
    const { lid, arch, tilt, peak } = style
    const repeat = name === last.end || (!at && name === last.opening)
    const sustained = repeat && (name === earlier.end || (!at && name === earlier.opening))
    const tempo = pressed ? .62 : repeat ? 1.42 : addressed ? .72 : 1
    const attack = Math.min(span * .34, peak * tempo * (gesture === 'back' ? .78 : 1))
    const enter = ease(age / attack)
    const settle = ease((age - attack) / Math.min(.9, span * .4))
    const release = ease((span - age) / Math.min(.6, span * .28))
    const progress = age / span
    const second = span > 2 ? Math.max(0, 1 - Math.abs(progress - (.55 + .22 * arch)) / .21) : 0
    const accent = enter * (1 - .53 * settle + .38 * ease(second)) * release
    const head = ease((age - .055) / (attack + .12)) * (1 - .62 * settle + .41 * ease(second)) * release
    const scale = sustained ? .28 : repeat ? .5 : 1
    const weight = strength * head * (speaking ? .57 : 1) * scale
    const face = { skew: arch * 1.36 * accent }
    let bow = lid * 3
    if (name === 'ponder') {
      // Weigh the point, then lift the eyes. An explicit look_at still wins.
      face.close = .19 + .28 * (1 + lid) * accent + .25 * settle
      face.flat = repeat ? .69 : .21
      face.brow = -.46 * settle + .52 * accent
      face.down = .75 * accent
      bow = 6
    } else if (name === 'wary') {
      // First notice opens the eyes. Continued pressure tightens the lids.
      face.grow = (repeat ? .21 : .84) * accent
      face.close = (.17 + (pressed ? .42 : .14)) * settle
      face.slant = .28 + (challenged ? .62 : .33) * enter
      face.dilate = -.16 - .32 * accent
      face.brow = .56 * accent - (pressed ? 1 : .7) * enter
      bow = pressed ? 4 : -3
    } else if (name === 'agree' || name === 'relief') {
      const exhale = name === 'relief'
      face.close = .18 + (exhale ? 1.35 : .56) * accent * scale
      face.joy = .43 + .56 * accent
      face.smile = (.45 + .48 * enter) * (1 - .34 * settle)
      bow = exhale ? 4 : 1
    } else if (name === 'hesitate') {
      face.close = .52 * settle
      face.brow = .54 + .45 * accent
      face.skew = arch * (1.4 * accent - .7 * settle)
      face.glance = -.61 * accent
      bow = 3
    } else if (name === 'annoyed') {
      face.close = .31 + .37 * settle
      face.brow = -.58 - .47 * accent
      face.flat = .48 + .43 * settle
      face.slant = .39 + .4 * accent
      bow = -3
    } else if (name === 'doubt') {
      // Narrow scrutiny, a raised eyebrow or wide-eyed disbelief.
      const narrow = (1 + lid) / 2
      face.close = (.12 + .76 * narrow) * enter
      face.flat = (.3 + .67 * narrow) * enter
      face.brow = -.28 - .74 * lid * accent
      face.grow = (1 - narrow) * (.32 + .84 * accent)
      face.skew = arch * (1 + .58 * accent)
    } else if (name === 'sigh') {
      // Exhale and reopen. Keeping the eyes shut for half a long speech
      // makes several listeners appear to fall asleep in unison.
      const breath = Math.min(span * .36, attack * (1 - .66 * arch))
      const exhale = ease((age - .23 * breath) / (breath + .09))
      const reopen = ease((age - 1.45 * breath - .09) / (.28 + breath))
      face.close = (.32 + .24 * lid + 1.57 * exhale * (1 - reopen) + .35 * second) * release
      face.brow = .47 + .47 * accent
      face.blue = .35 * accent
      bow = gesture === 'lower' ? 0 : 8 * exhale
    } else if (name === 'startle' || name === 'blank') {
      face.grow = .27 + .89 * accent
      face.dilate = name === 'blank' ? -.68 - .17 * accent : .13 - .59 * accent
      face.brow = .38 + .74 * accent
      if (name === 'startle') face.jaw = .44 * (1 - settle)
      bow = -5
    } else if (name === 'fury') {
      // The outburst is brief, then the mouth closes into a glare.
      face.jaw = .82 * (1 - settle) * scale
      face.stretch = .38 * (1 - settle) - .28 * settle
      face.slant = .91 - .23 * settle
      bow = -3
    } else if (name === 'laugh' || name === 'cackle') {
      face.jaw = .86 * (1 - settle) * scale
      face.close = 1 - .52 * settle
    } else if (name === 'squeeze' || name === 'grit') {
      face.squeeze = 1 - .85 * settle
      face.close = .55 * settle
      face.slant = .82 - .38 * settle
    } else if (name === 'smug') {
      face.close = (.46 + .24 * lid + .32 * accent) * enter
      face.skew = arch * (1 + .5 * accent)
      face.brow = -.29 + .61 * accent
      bow = -4
    }
    // Sustain the chosen emotion without replaying its whole entrance.
    // No new expression, target or gesture is introduced on a continuation.
    if (repeat) {
      if (name === 'sigh') {
        face.close = .43 + .4 * accent + .17 * settle
        face.flat = .55 * settle
      } else if (name === 'doubt') {
        face.close = .31 + .39 * settle
        face.skew = -arch * (.62 + .48 * accent)
        face.grow *= .26
      } else if (name === 'startle' || name === 'blank') {
        face.grow *= .48
        face.jaw = 0
        face.close = .36 * settle
      } else if (name === 'smug') {
        face.smile = .44 + .39 * accent
        face.smirk = .56 * enter
        face.close *= .58
      }
    }
    const gestureScale = !at && gesture && gesture === last.gesture
      ? (gesture === earlier.gesture ? .32 : .57) : 1
    return { face, tilt: tilt * weight, bow: bow * weight, gestureScale }
  }
}
