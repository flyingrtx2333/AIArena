// All controls use the head's own landmarks. Signed values are relative to
// the painted face. An absent control keeps the underlying performance.
const poses = {
  neutral: {},
  agree: { close: .37, joy: .57, brow: .44, smile: .88, flush: .36, stretch: .11 },
  ponder: { close: .45, flat: .38, brow: -.28, smile: -.32, stretch: -.37, down: .62 },
  wary: { grow: .64, slant: .47, dilate: -.34, brow: -.46, smile: -.7, stretch: -.26 },
  hesitate: { grow: .33, slant: -.49, brow: .79, wave: .44, smile: -.61, flush: .23 },
  annoyed: { close: .52, slant: .65, flat: .64, brow: -.87, smile: -.98, stretch: -.42, flush: .31 },
  relief: { close: .45, joy: .72, brow: .48, smile: .72, flush: .46 },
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

export const expressionNames = Object.keys(poses)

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

// On the illustrated faces an eye smile can leave the iris visible. The
// corners, lids and jaw have separate timing, even on the same directed beat.
//                       lid, jaw, spread, lean (degrees), timing offset
const portraitStyles = {
  xiaobai:   [.14, .065, .14, -1.9, .06],
  wutong:    [1.1, .46, .12,  2.6, -.02],
  qingshan:  [.24, .54, .28, -3.1,  .01],
  moli:      [.92, .37, .06,  2.2,  .04],
  nanxing:   [.32, .84, .31,  3.6, -.05],
  shian:     [.21, .47, .22, -2.1,  .02],
  zhixia:    [1.2, .73, .26, -3.8, -.04],
  mingchuan: [.17, .32, .17,  1.6,  .07],
  yuelan:    [.44, .29, .02, -1.6,  .05],
  xiaoyu:    [.34, .63, .2,   3.2, -.02],
  tangli:    [.36, .57, .23, -2.6,    0],
  aliya:     [1.1, .78, .32,  3.5, -.03],
}
// In texture space, before the whole seat is mirrored.
const farWink = new Set(['qingshan', 'wutong', 'nanxing', 'shian', 'zhixia'])

export function stageExpression(cue, clocks, actor) {
  const [name, strength, age, span] = direct(cue, clocks)
  const weight = Number.isFinite(strength) ? clamp(strength) : 0
  const scene = { name, weight, age, span, tilt:0, bounce:0 }
  if (!Object.hasOwn(portraitStyles, actor)) return scene
  scene.portrait = true
  const [lid, jaw, spread, lean, delay] = portraitStyles[actor]
  const tears = name === 'cackle'
  // An untimed direction is a held pose.
  const t = age == null || !span ? .39 : clamp(age / span) - delay
  if (!tears && name !== 'laugh') {
    // Let a tense jaw release before the eyes do. Keep audio-driven
    // articulation and explicit directions on their own clocks.
    const stress = beat(t, .18, .32, .72)
    const cool = ramp((t - .47) / .4)
    if (name === 'fury') {
      scene.detail = { close:.1 + .17*cool, grow:.34*stress,
        jaw:(.15 + .48*jaw)*stress, stretch:spread*.62, depth:.36*stress,
        teeth:(.22 + .65*spread)*stress, slant:.95 - .28*cool,
        brow:-.92 + .48*cool, skew:.14*lean*stress }
    } else if (name === 'cry' || name === 'pout') {
      const well = ramp((t - .04)/.31)
      scene.detail = { wave:.2*stress, jaw:.1*jaw*stress, smile:-.69,
        brow:.34 + .43*well, tears:well*(name === 'cry' ? 1 : .37),
        stretch:-.21, down:.44*cool, close:.12 + .21*cool }
    } else if (name === 'grit') {
      scene.detail = { squeeze:Math.min(1,lid)*stress, jaw:.38*stress,
        stretch:spread, sweat:.7*cool, slant:.8, close:.12 + .28*stress }
    } else if (name === 'wink') {
      // Keep a single short closure even over a long spoken line.
      const seconds = (t - .38) * Math.max(1.5, span || 0)
      scene.wink = beat(seconds + .18, .11, .27, .44) * weight
      scene.reserveBlink = span <= 2.5 || Math.abs(seconds) < .5
      scene.side = farWink.has(actor) ? 1 : 0
      const smile = beat(t, .29, .48, .85)
      scene.detail = { wink:0, star:0, skew:0, brow:0, joy:0,
        smile:.56*smile, jaw:.21*jaw*smile, flush:.26*smile }
    }
    return scene
  }
  // Laughter comes in two breaths, with a smaller second lift and a
  // trailing closed-mouth smile.
  const corners = beat(t, .22, .63, 1)
  const eyes = beat(t - .05, .18, .42, .75)
  const squint = tears ? beat(t - .14, .11, .16, .27) : 0
  const first = beat(t - .09, .21, .29, .46)
  const second = beat(t - .46, .13, .16, .35)
  const breath = first + (tears ? .82 : .53) * second
  const lift = .31 * eyes + .69 * breath
  scene.tilt = .32 * lean * corners * weight
  scene.bounce = .42 * (breath - .54 * corners) * jaw * weight
  scene.laughter = {
    close: Math.min(1, lid * eyes + (1 - Math.min(lid,1)) * squint + .036 * lift),
    joy: .78 * eyes + .21 * corners,
    smile: (.74 + spread * .57) * corners + .07 * breath,
    jaw: (jaw + (tears ? .13 : 0)) * lift,
    stretch: spread * corners, depth: (.21 + .43 * jaw) * lift,
    smirk: (lean < 0 ? .44 : .13) * corners * (1 - .73 * lift),
    brow: .38 * corners - .19 * lift + clocks.accent * .23,
    skew: lean * .13 * corners, flush: (.15 + jaw * .25) * beat(t - .08,.31,.53,.92),
    tears: tears ? beat(t - .14,.19,.48,.79) : 0,
  }
  return scene
}

const responses = {
  smug: 'doubt', wink: 'bashful', laugh: 'pout', cackle: 'doubt', star: 'bashful',
  doubt: 'sweat', fierce: 'fierce', fury: 'startle', startle: 'smug', sigh: 'doubt',
  sweat: 'smug', squeeze: 'fierce', pout: 'sweat', cry: 'sigh', blank: 'startle',
  grit: 'fierce', bashful: 'wink', dizzy: 'sweat', love: 'bashful',
}

// A director may set cue.expression to a preset name or { name, strength }.
// In the normal game only the current public line and visible cues are used.
function direct(cue, { impact, time, spoken, variant, playful, lively, pose, exchangeAt, style }) {
  const { line, reply, effect, outcome, power, expression } = cue
  if (expression) {
    if (typeof expression === 'string') return [expression, 1]
    return [expression.name, expression.strength ?? 1, pose?.age, pose?.span]
  }
  if (cue.greeting) return ['neutral', 0]
  if (outcome && impact > .2) {
    if (cue.settled && impact >= 1.15) return cue.settled
    const age = impact - .2
    if (outcome === 'loss') return [lively ? 'cry' : playful ? 'pout' : 'sigh', beat(age, .24, .99, 1.67), age, 1.67]
    return [playful ? 'wink' : lively ? 'laugh' : 'star', beat(age, .17, .74, 1.36), age, 1.36]
  }
  if (effect === 'hit' && impact >= 0 && impact < .54) {
    const hit = power >= .95 ? 'grit' : power >= .73 ? 'squeeze' : 'startle'
    return [hit, beat(impact, .085, .23, .54)]
  }
  if (line.text && spoken >= 0 && spoken < line.duration + .2) {
    // Voiced beats are fractions of the spoken line, independent of the board clock.
    if (line.envelope && line.changes?.length) {
      const progress = spoken / line.duration
      const change = line.changes.findLast(p => p.at <= progress)
      const next = line.changes.find(p => p.at > progress)
      const age = spoken - (change?.at || 0) * line.duration
      const span = ((next?.at ?? 1) - (change?.at || 0)) * line.duration + .14
      const face = change || line
      if (face.expression) return [face.expression, (face.intensity ?? 1) * beat(age, .1, span-.16, span), age, span]
    }
    // Explicit direction owns the whole line. In its absence the speaker
    // can laugh, pause and turn serious without restarting articulation.
    const part = exchangeAt?.part
    const local = part && line.intensity == null
    const name = local ? part.expression : line.expression
    if (name) {
      const weight = line.intensity ?? (name === 'startle' && line.tone === 'question' ? .68 : 1)
      const age = spoken - (local ? part.start * line.duration : 0)
      const span = local ? (part.end - part.start) * line.duration + .17 : line.duration + .2
      const amount = weight * (1 - .38 * (exchangeAt?.pause ?? 0))
      return [name, amount * beat(age, .13, span - Math.min(.46, span * .27), span), age, span]
    }
  }
  if (cue.reaction && impact >= 0 && impact < 1.1) {
    return [cue.reaction, (cue.strength ?? .84) * beat(impact, .12, .53, 1.1), impact, 1.1]
  }
  // Watch the speaker, but reserve the answering expression for the addressee.
  const answer = responses[reply.expression]
  if (answer && exchangeAt?.addressed && exchangeAt.age >= 0 && exchangeAt.age < exchangeAt.span) {
    const { age, span } = exchangeAt
    const response = reply.expression === 'smug' || reply.expression === 'cackle' ? style.answer : answer
    const amount = (.39 + .48 * style.lift) * Math.sqrt(reply.intensity ?? 1)
    return [response, amount * beat(age, Math.min(.2, span * .32), span * .69, span), age, span]
  }
  if (cue.settled && !outcome && impact >= 1.1) return cue.settled
  if (cue.celebrate || (effect === 'attack' && power >= .87)) {
    return [cue.celebrate ? 'star' : playful && variant === 0 ? 'smug' : 'fierce', beat(impact, .1, .31, .71)]
  }
  if (cue.danger) return ['sweat', .74 * beat(time, .25, .97, 1.54)]
  return ['neutral', 0]
}

// Shape a public performance inside its own time window. The lead is a
// glance or brow lift, the mouth follows, and the eyes release last.
// No random numbers, additional phonemes, or changes to manual presets.
function inflect(name, age, span, clocks, tension, celebrate) {
  const base = Object.hasOwn(poses, name) ? poses[name] : poses.neutral
  if (age == null || !span) return base
  const { variant, lively, serene, playful, accent } = clocks
  const progress = clamp(age / span)
  const lead = 1 - ramp((age - .11) / Math.min(.36, span * .42))
  const finish = ramp((progress - .49) / .31)
  const emphasis = beat(progress, .34, .51, .81)
  const { lift, avert } = clocks.style
  const reflect = clocks.exchangeAt?.reflect ?? 0
  const question = clocks.exchangeAt?.part?.tone === 'question' ? 1 : 0
  const glance = beat(progress, .16, .24, .48)
  const arch = variant % 2 ? 1 : -1

  switch (name) {
    case 'wink': {
      const wink = beat(progress - .22, .1, .25, .38)
      return { ...base, wink: 1.24 * wink, joy: .76 * wink, jaw: .38 * wink,
        star: .64 * wink, brow: .61 * lead, skew: -.65 * wink, smile: .91 * (1 - .65 * lead) }
    }
    case 'smug': {
      // A recent hit turns a boast into a brave face. Keep the smile, but
      // betray the pressure in the eyebrows and at the temple.
      const hold = beat(progress - .55, .095, .21, .34)
      const pleased = lively && span > 1.3 ? hold * (1 - .33 * tension) : 0
      const sparkle = celebrate ? beat(clocks.impact, .16, .43, .82) : 0
      const wink = !celebrate && (playful || (lively && variant === 0)) && span <= 1.3
      return { ...base, star: sparkle, wink: wink ? beat(progress - .29, .1, .21, .36) * 1.25 : 0,
        brow: -.32 + .95 * lead + .58 * tension, skew: -.66 - .54 * lead - .64 * question,
        grow: .48 * lead + .68 * sparkle + .41 * accent,
        close: (.44 - .37 * accent + .28 * reflect) * (1 - lead) * (1 - sparkle) + 1.32 * pleased, joy: 1.2 * pleased,
        smile: (.93 + .15 * emphasis) * (1 - .93 * lead),
        smirk: (1 - .82 * lead) * (serene ? .73 : 1), stretch: .24 * emphasis * lift - .15 * lead,
        flush: .43 + .38 * finish, sweat: tension, blue: .48 * tension,
        glance: .33 * glance - (serene ? .49 : .19) * finish, down: -.29 * lead + .22 * finish }
    }
    case 'doubt':
    case 'pout': {
      const scoff = name === 'doubt'
      return { ...base, grow: .78 * lead + .44 * accent, close: (1 - lead) * (scoff ? .63 : .4) * (1 - .74 * accent),
        blue: scoff ? .54 * emphasis : 0, flush: scoff ? 0 : .7 * emphasis,
        flat: scoff ? .95 * (1 - lead) * (1 - .68 * accent) : 0, skew: arch * (.48 + .65 * emphasis),
        brow: base.brow + .75 * lead - .18 * emphasis,
        stretch: base.stretch - .17 * emphasis, smile: base.smile * (1 - .7 * lead),
        glance: .24 * lead - (scoff ? .87 : .41) * finish, down: (scoff ? -.63 : .56) * finish }
    }
    case 'sigh':
      return { ...base, close: 1.28 * beat(progress, .28, .52, .82) + .28 * finish,
        down: .68 * finish, glance: -avert * finish, skew: arch * .65 * lead,
        brow: .67 * lead + .26, stretch: -.47 + .34 * emphasis, blue: .44 * emphasis }
    case 'fury':
    case 'fierce': {
      // Let a long outburst breathe between the challenge and the rebuttal.
      // On an authored beat only soften the hold. Keep its timing and target.
      const rest = Math.max(reflect, span > 1.8 ? .6 * beat(progress, .39, .5, .68) : 0)
      return { ...base, slant: base.slant * (.66 + .34 * emphasis - .32 * rest),
        brow: base.brow + .54 * lead + .68 * rest + .39 * question, close: .62 * rest,
        grow: ((base.grow || 0) + lift * (.43 * lead + .22 * accent)) * (1 - rest),
        dilate: ((base.dilate || 0) - .12 * emphasis) * (1 - rest), skew: arch * (.56 * lead + .85 * question),
        flush: (name === 'fury' ? .88 : .37) * (1 - .79 * lead), sweat: .65 * tension,
        stretch: (base.stretch || 0) + .16 * accent - .19 * finish }
    }
    case 'sweat':
    case 'bashful':
      return { ...base, skew: arch * .74 * emphasis, glance: -.86 * emphasis, down: .54 * finish,
        smile: base.smile * (1 - .9 * lead), flush: (base.flush || 0) * (1 - .65 * lead) }
    case 'startle':
      return { ...base, grow: 1 - .67 * finish, dilate: .19 - .48 * lead, brow: .95 - .58 * finish }
    case 'star':
    case 'love':
      return { ...base, grow: base.grow * (1 - .38 * finish), dilate: base.dilate + .09 * emphasis,
        flush: base.flush * (1 - .74 * lead), brow: base.brow - .32 * finish, smile: base.smile * (1 - lead) }
    case 'laugh':
    case 'cackle':
      return { ...base, flush: base.flush * (1 - .7 * lead), brow: base.brow + .27 * accent,
        stretch: base.stretch * (1 - .51 * lead) }
    default:
      return base
  }
}

// The raised lash is at a different height from the relaxed one. First
// pair: laughing tears. Second pair: only the five closed relief drawings.
// Units are portrait pixels relative to each eye's line between its corners.
const smilingLashes = {
  xiaoyu: [1.2,.7], xiaobai: [-.3,-1.5, 3,.9], tangli: [0,-.7, 2.2,3.6],
  qingshan: [-.6,-.3, 2.5,2.8], aliya: [-.3,-3.6], wutong: [2.1,2.5],
  nanxing: [-2.9,1.9, 0,1.9], moli: [2.2,.7], shian: [-1.8,1.2, 1.5,2.9],
  zhixia: [-2.3,-3.5], mingchuan: [-.5,1.4], yuelan: [1.3,3.5],
}

// Vertical offset from the resting seam to the upper lip in each cel,
// in atlas order (1–25). Median of five samples across the central half
// of the mouth, converted to the same portrait units as the lash anchors.
const lipSeams = {
  xiaoyu:    [-.5,-.3,.2,0,0,-.1,-.3,0,-.3,.6,.3,-2.4,-2.4,0,0,1.1,-.9,-.9,.4,-1.8,-1.2,.1,.2,.7,-1],
  xiaobai:   [-1.1,.1,-.6,-.6,-.5,-.7,-.1,.2,-.6,-.5,-.3,-2.8,-3.2,.1,-.2,.4,-1.7,-.6,.6,-.6,-1.4,-.3,-.7,.6,-1],
  tangli:    [-.8,-1.3,-1.2,-1.3,-.2,-1.2,-.8,-.8,-.5,1.1,-.9,-3,-3,1,-.2,.1,-.6,-1.3,1.4,-1.5,-2.3,1.1,.4,.6,-1],
  qingshan:  [-1.5,-1.1,-.4,-.3,-.5,-.3,-.6,-.9,0,-.7,.1,-3.1,-3.1,-.3,-.4,.2,-1.9,.4,1,-.6,-.1,.5,.5,1,-.1],
  aliya:     [-.9,.6,.3,.2,1,-.4,.1,1.2,.7,1.4,.4,-2.7,-2.5,.9,.9,1.2,-.4,.5,1.5,-.1,-.8,.5,1,1.9,.7],
  wutong:    [-.5,-.2,-.2,-.8,.3,-.3,-1.2,-.2,-.8,.5,.4,-1.1,-2.5,.9,1.2,2,.6,.7,2.2,-.7,.4,1.8,2,2.1,.6],
  nanxing:   [-.8,-.8,-.8,0,.4,-.5,-1,.5,.5,0,.8,-3,-2.7,-.2,.5,.8,-.2,-.7,1.3,-1.6,-.4,.8,.6,1.4,-.3],
  moli:      [-.7,-1.1,-.5,0,-.4,-1.9,-1.1,-.3,-.8,.2,-.7,-1.9,-2.8,.2,.6,-.2,-.7,-.5,.6,-2.6,-1.1,-.3,-.3,.9,-.1],
  shian:     [-1.1,.4,0,.3,0,.2,-.3,.5,1,-.6,.1,-2.5,-2.6,0,-.3,1.9,-1.1,-1.1,1.1,.1,.1,.6,.5,2.1,-.5],
  zhixia:    [-.2,-.1,-.2,-.7,-.3,-.4,-.1,.9,-.2,-.1,.3,-2.7,-2.9,.9,.1,1.6,-.1,-.5,1.7,-1.2,.1,1,1.3,1.7,-.3],
  mingchuan: [-.2,-.9,.4,-.3,-.2,-.5,.3,.3,1.3,0,1.9,-1.4,-1.4,.6,.7,1.2,-.4,.4,1.9,.4,.4,1.8,1,2.3,.1],
  yuelan:    [-.5,.1,-.1,.4,-.1,-.1,0,1.4,.8,-.2,1.5,-1,-2.7,.9,.1,2.2,1,1.5,2.3,.7,1,1.8,2.3,2.6,1.4],
}

// Fractions of a beat: eyes arrive, lips arrive, lips release, eyes release.
// Quick reactions lead with the eyes. A smile can linger after a glance.
// Limit the lead-in and recovery on long lines so they don't play in slow motion.
const timing = {
  agree:   [.16,.23,.58,.68], ponder: [.27,.33,.61,.76], wary:   [.11,.23,.65,.78],
  hesitate:[.21,.34,.55,.69], annoyed:[.18,.24,.71,.77], relief: [.21,.28,.61,.52],
  startle: [.09,.16,.39,.58], squeeze:[.15,.18,.54,.64], fury:   [.13,.22,.53,.72],
  pout:    [.22,.31,.69,.73], sigh:   [.19,.32,.61,.53], cackle: [.22,.24,.68,.49],
  laugh:   [.18,.23,.68,.64], cry:    [.29,.32,.67,.77], sweat:  [.13,.27,.57,.64],
  doubt:   [.16,.29,.58,.74], smug:   [.21,.29,.72,.62], wink:   [.15,.28,.63,.66],
  fierce:  [.14,.22,.64,.78], star:   [.11,.21,.53,.67], love:   [.22,.31,.63,.74],
  dizzy:   [.13,.22,.57,.69], blank:  [.10,.19,.67,.78], bashful:[.26,.35,.69,.61],
  grit:    [.13,.19,.54,.64],
}

function paintedPose(scene, { speaking, blink = 0 }, motion, lip, restLid) {
  const {name, age, span, weight} = scene
  const slot = Math.max(0, expressionNames.indexOf(name))
  const [, jawRange,,, delay] = portraitStyles[motion.name]
  const timed = age != null && span > 0
  const t = timed ? clamp(age / span - delay) : .4
  const amount = slot ? weight : 0
  const [look, speak, relax, release] = slot ? timing[name] : timing.agree
  const scale = timed ? Math.max(1, span / 2.25) : 1
  const start = timed ? age / span * scale - delay : .4
  const end = timed ? (1 - age / span) * scale + Math.min(delay,.05) : .6
  let eyes = amount * ramp(start / look) * ramp((end - .04) / (.96 - release))
  const mouth = amount * ramp((start - .035) / (speak - .035)) * ramp((end - .1) / (.90 - relax))
  let lead = slot
  let accent = 1
  let open = 1
  // Approach the widest openings through a closed drawing of this person.
  // Open vowels settle on the exhale, even during a sustained expression.
  if (scene.laughter) {
    const top = jawRange + (name === 'cackle' ? .13 : 0)
    lead = expressionNames.indexOf('agree')
    accent = beat(t - .14, .105, .47, .62)
    open = .29 + .71 * clamp(lip[0] / top)
  } else if (name === 'fury' || name === 'grit') {
    lead = expressionNames.indexOf('fierce')
    accent = beat(t - .12, .09, .35, .57)
    open = .53 + .47 * beat(t, .26, .35, .68)
  } else if (name === 'cry') {
    lead = expressionNames.indexOf('pout')
    accent = beat(t - .13, .16, .51, .72)
    open = .82 + .18 * beat(t, .32, .42, .64)
  } else if (name === 'sigh' || name === 'relief') {
    open = .46 + .54 * beat(t - .1, .24, .36, .68)
  } else if (name === 'startle' || name === 'star' || name === 'love' || name === 'dizzy') {
    open = .48 + .52 * beat(t, speak, name === 'startle' ? .31 : .42, .76)
  }

  const fit = smilingLashes[motion.name]
  const closed = name === 'cackle' || name === 'sigh' || (name === 'relief' && fit.length === 4)
  if (closed && timed) {
    // Close on the first exhale and reopen before the smile dissolves.
    eyes *= ramp((start - .09) / (name === 'sigh' ? .13 : .1)) * ramp((Math.min(end,1-start) - .23) / .16)
  }
  const both = closed ? Math.max(blink,eyes) : blink
  const lash = closed && eyes > 0 ? slot : expressionNames.indexOf('sigh')
  const lidArt = [both, both, lash, slot ? Math.min(.12,restLid) : restLid]
  const parted = poses[name]?.jaw || name === 'sigh' || name === 'relief' || name === 'sweat'
  const art = {lidArt}
  if (lash === slot && name !== 'sigh') {
    const i = name === 'cackle' ? 0 : 2
    art.lashFit = [fit[i],fit[i+1],0]
  }
  if (scene.wink != null) {
    eyes = 0
    if (scene.wink > 0) {
      lidArt[scene.side] = scene.wink
      lidArt[2] = slot
    }
    lead = expressionNames.indexOf('agree')
    accent = beat(t - .15, .16, .46, .64)
    open = .78
  }
  if (speaking) {
    // One painted, open vowel per person. Rounding, spreading and the
    // corners follow the adjacent syllables continuously. The audio clock
    // alone decides whether the lips meet, including inside a smile.
    const [jaw, round, wide, smile] = lip
    const vowel = expressionNames.indexOf('star')
    const width = 1 + .22 * wide - .39 * round + .13 * smile * (1 - round)
    const lift = (1.26 * smile + .48 * wide) * (1 - round)
    art.lipMotion = [width, lift, .23, 0]
    art.ink = [slot, eyes, vowel, ramp(jaw / .19)]
    art.paint = [clamp(.18 + jaw * (1.07 + .26 * round - .32 * wide)), vowel, 1]
  } else {
    const minimum = parted ? .38 : .87
    const seam = lead ? lipSeams[motion.name][lead - 1] : 0
    art.lipMotion = [1, 0, minimum, seam * (lead === slot ? minimum : 1)]
    art.ink = [slot, eyes, slot, mouth]
    art.paint = [open, lead, accent]
  }
  return art
}

// A second click or an impact can interrupt a held drawing before its
// scheduled release. Finish just the outgoing features in the first 120 ms
// of the new beat. Never delay speech, a new blink or an explicit seek.
function handoff(art, motion, {now, speaking, blink = 0}, nuance) {
  const last = motion.drawing
  const slot = art.ink[0]
  if (last && slot !== last.slot) motion.outgoing = last.slot ? last : null
  motion.drawing = {slot, now, art, speaking, wink:nuance.slice(0,2)}
  const prior = motion.outgoing
  if (!prior) return art
  const elapsed = now - prior.now
  if (elapsed < 0 || elapsed >= 120) {
    motion.outgoing = null
    return art
  }
  const left = 1 - ramp(elapsed / 120)
  const old = prior.art
  const result = {...art, ink:art.ink.slice()}
  const eyes = old.ink[1] * left
  const wink = Math.max(...prior.wink) * left
  if (Math.max(eyes,wink) > Math.max(art.ink[1], ...nuance.slice(0,2), blink)) {
    result.ink[0] = old.ink[0]
    result.ink[1] = eyes
    if (old.lashFit) result.lashFit = old.lashFit
    else delete result.lashFit
    result.lidArt = old.lidArt.slice()
    for (let i=0; i<2; i++) {
      nuance[i] = prior.wink[i] * left
      result.lidArt[i] = Math.max(blink, nuance[i], old.lidArt[2] === old.ink[0] ? eyes : 0)
    }
  }
  if (!speaking && !prior.speaking && old.ink[3] * left > art.ink[3]) {
    result.ink[2] = old.ink[2]
    result.ink[3] = old.ink[3] * left
    result.paint = old.paint
    result.lipMotion = old.lipMotion
  }
  return result
}

export function express(cue, clocks, motion, { eye, lip, mood, nuance }, scene = stageExpression(cue, clocks, motion.name)) {
  const { name, weight:w, age, span } = scene
  // New matches and replay seeks discard motion. Explicit direction never
  // inherits a preceding turn's emotion or invents a listener's response.
  const directed = cue.expression || cue.poses || cue.greeting
  const hurt = cue.effect === 'hit' && clocks.impact >= 0 && clocks.impact < .54
  const reset = directed || cue.line.expression === 'neutral' || cue.line.intensity === 0
  const pressure = hurt ? cue.power ?? 1 : cue.danger ? .68 : 0
  const tension = motion.retain('tension', reset ? null : pressure, 2.4)
  const base = scene.laughter ?? inflect(name, age, span, clocks, tension, cue.celebrate && !directed)
  const detail = clocks.pose?.inflection?.face
  const pose = detail || scene.detail ? { ...base, ...scene.detail, ...detail } : base
  const smile = w * (pose.smile || 0)
  const warmth = motion.retain('warmth', reset ? null : Math.max(0, smile), 2.25)
  const upset = motion.retain('upset', reset ? null : Math.max(0, -smile), 2.65)
  const linger = 1 - w
  const feeling = (warmth - upset) * linger
  lip[3] = Math.min(1, Math.max(-1, lip[3] + .52 * feeling))
  mood[0] += .24 * feeling
  eye[0] = Math.max(eye[0], .21 * Math.abs(feeling))
  const restLid = eye[0]
  // Smooth individual controls across turn cuts. The seat motion is discarded
  // on a seek. Never ease the audio envelope or introduce a second jaw clock.
  const channel = (key, tau = .043, weight = w) => motion.follow('face.' + key, (pose[key] || 0) * weight, tau)
  const mix = (v, key, tau) => {
    const weight = motion.follow('mix.' + key, key in pose ? w : 0, tau)
    return v * (1 - weight) + channel(key, tau)
  }
  const lidFx = [channel('squeeze'), channel('slant'), channel('dilate'), channel('grow')]
  const irisFx = [channel('star'), channel('heart'), channel('spiral'), channel('flat')]
  const blush = Math.max(channel('flush', .11), .27 * warmth * linger)
  const cheekFx = [blush, channel('tears', .075), channel('sweat', .069), channel('blue')]
  const lipFx = [channel('stretch', .068), channel('depth'), channel('teeth'), channel('wave') - channel('smirk', .081)]
  // Close first so a half-open eye cannot peek through a folding crease.
  eye[0] = clamp(Math.max(eye[0] * (1 - lidFx[3]), 2.15 * lidFx[0], channel('close')))
  const shy = channel('shy')
  const glance = channel('glance', .031)
  const down = channel('down', .038)
  if (!clocks.pose?.sight) {
    eye[1] += (-.55 - eye[1]) * shy
    eye[2] += (.61 - eye[2]) * shy
    eye[1] = Math.max(-.8, Math.min(1.1, eye[1] + glance))
    eye[2] = Math.max(-.82, Math.min(.94, eye[2] + down))
  }
  mood[0] = mix(mood[0], 'brow', .03)
  mood[1] = clamp(Math.max(mood[1], channel('joy')))
  mood[3] = mix(mood[3], 'skew', .036)
  const conversation = clocks.exchangeAt
  const active = !hurt && !cue.outcome && conversation
  const notice = active ? conversation.notice : 0
  // Lift the brow on hearing one's name, before the answering expression.
  // Keep this independent from the jaw, blink and model-directed beats.
  const accent = active ? conversation.brow : 0
  mood[0] += motion.follow('notice', .69 * notice + .46 * accent, .045)
  mood[3] += motion.follow('arch', (clocks.variant % 2 ? 1 : -1) * (.36 * notice + .91 * accent), .063)
  lidFx[3] = Math.max(lidFx[3], motion.follow('alert', .52 * notice, .044))
  nuance[0] = clamp(Math.max(nuance[0], channel('wink')))
  if (scene.wink != null) {
    nuance[0] = 0
    nuance[scene.side] = scene.wink
  }
  lip[3] = mix(lip[3], 'smile', .079)
  // Do not open the mouth during a pause in the line or on its tail.
  const { speaking } = clocks
  const jaw = channel('jaw', .043, speaking ? 0 : w)
  const round = channel('round', .043, speaking ? 0 : w)
  if (!speaking) {
    lip[0] = Math.max(lip[0], jaw)
    lip[1] = Math.max(lip[1], round)
  }
  if (!scene.portrait) return { lidFx, irisFx, cheekFx, lipFx }
  const drawn = handoff(paintedPose(scene, clocks, motion, lip, restLid), motion, clocks, nuance)
  // Preserve procedural blinking when the optional sheet fails to load.
  eye[0] = Math.max(eye[0], clocks.blink ?? 0)
  return { lidFx, irisFx, cheekFx, lipFx, ...drawn }
}
