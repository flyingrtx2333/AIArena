import { delivery, expressionFor } from './expressions.js'
import { blinkAt } from './gaze.js'

// Reaction delay (seconds), strength of eyebrow accents, tendency to break
// eye contact and how this character takes a boast. Each seat still has its
// own blink clock and variation, even when two seats use the same portrait.
const style = (delay, lift, avert, answer) => ({ delay, lift, avert, answer })
const styles = {
  openai:   style(.26, .68, .35, 'doubt'),
  hunyuan:  style(.24, .72, .54, 'sigh'),
  deepseek: style(.11, 1.16, .66, 'pout'),
  claude:   style(.23, .78, .86, 'bashful'),
  qwen:     style(.14, .94, .46, 'smug'),
  gemini:   style(.15, 1.12, .42, 'smug'),
  doubao:   style(.13, 1.06, .76, 'squeeze'),
  inkling:  style(.18, 1.08, .26, 'smug'),
  solar:    style(.29, .89, .29, 'doubt'),
  mimo:     style(.17, .97, .38, 'wink'),
  kimi:     style(.25, .7, .68, 'sigh'),
  grok:     style(.09, 1.08, .17, 'wink'),
  nvidia:   style(.12, .96, .32, 'fierce'),
  minimax:  style(.16, 1.02, .58, 'pout'),
  mistral:  style(.13, .92, .27, 'smug'),
  meta:     style(.16, .96, .48, 'wink'),
  baichuan: style(.27, .73, .58, 'doubt'),
  cohere:   style(.22, .82, .73, 'bashful'),
  yi:       style(.2, .86, .49, 'doubt'),
  stepfun:  style(.12, 1, .4, 'smug'),
  zhipu:    style(.23, .74, .43, 'doubt'),
  xiaoyu:   style(.12, 1.12, .61, 'wink'),
  xiaobai:  style(.28, .71, .36, 'doubt'),
  tangli:   style(.11, 1.14, .24, 'fierce'),
  qingshan: style(.18, .93, .37, 'smug'),
  aliya:    style(.13, 1.05, .55, 'wink'),
  wutong:   style(.24, .76, .44, 'doubt'),
  nanxing:  style(.1, 1.08, .19, 'smug'),
  moli:     style(.21, .89, .73, 'bashful'),
  shian:    style(.16, .81, .32, 'fierce'),
  zhixia:   style(.14, 1.11, .69, 'pout'),
  mingchuan:style(.29, .68, .28, 'sigh'),
  yuelan:   style(.25, .73, .48, 'doubt'),
}

export function temperament(name) {
  return Object.hasOwn(styles, name) ? styles[name] : styles.openai
}

// Resolve names as displayed at the table. Match the first full nickname,
// so 小Gemini doesn't also make Gemini answer. With simultaneous speakers,
// prefer whoever is actually talking to this seat.
export function interlocutor(seats, seat, quote, names, targetOf) {
  const calls = []
  for (const from of seats) {
    const text = quote(from)
    if (!text) continue
    const line = text.replace(/\s/g, '').toLowerCase()
    let to, first = Infinity
    for (const s of seats) {
      const name = names?.[s]?.toLowerCase()
      if (!name) continue
      const at = line.indexOf(name)
      if (at >= 0 && (at < first || (at === first && name.length > names[to].length))) {
        first = at
        to = s
      }
    }
    if (!to || to === from) to = targetOf?.(from) || (seats.length === 2 ? seats.find(s => s !== from) : null)
    calls.push({ from, to })
  }
  const listener = calls.find(c => c.from === seat)?.to
  const heard = calls.find(c => c.to === seat) || calls.find(c => c.from !== seat)
  return { speaker: heard?.from, toward: listener || heard?.from, addressed: heard?.to === seat }
}

function tone(text) {
  if (/哈[哈啊]|嘿嘿|呵呵|嘻嘻|笑死|乐死|绷不住|笑出|\blol\b/i.test(text)) return 'laugh'
  if (/我(慌|寄|凉|输了|完了|大意|撑不住)|救命|糟了|失误|完蛋|好险|手滑|惨了|呜呜|😭/.test(text)) return 'worry'
  if (/厉害|漂亮|佩服|好棋|甘拜|服了|精彩|打得好|\bgg\b/i.test(text)) return 'praise'
  if (/[？?]|难道|怎么|什么|莫非|哪来的|居然|不会吧|竟然|吗$/.test(text)) return 'question'
  if (/接招|吃我|看招|反击|清场|进攻|连击|送你|还你|挡不住|压你|[!！]/.test(text)) return 'challenge'
  if (/你|别|嘴|还敢|也配|自信|手慢|嘲|捞|等着|先把|稳了|赢定|😏/.test(text)) return 'smirk'
  return 'talk'
}

// Score the public line once, in the same units as articulation. The reel
// can substitute a recorded duration later without moving any punctuation.
const emphasis = /你自己|你们|你|别|没数|不能|根本|反超|不代表|就是|到底|居然|真是|漂亮|厉害|接招|怎么|凭什么|[a-z]{2,}/i
const pivot = /^(?:你自己|但是|可是|不过|倒是|偏偏|结果|没想到|反而|所以|难道)/

export function phrasing(text, units, span, acting, addressee) {
  const feeling = text ? tone(text) : 'quiet'
  const direction = delivery(acting)
  const phrases = []
  const name = addressee?.replace(/\s/g, '').toLowerCase()
  const centers = []
  let start = 0, pos = 0, words = '', mention
  const finish = (punctuation = '') => {
    if (!words) return
    const local = tone(words + punctuation)
    const index = name ? words.toLowerCase().indexOf(name) : -1
    const mark = index < 0 ? words.search(emphasis) : index + name.length - 1
    const peak = centers[mark] ?? (start + pos) / 2
    if (index >= 0) mention ??= peak / span
    phrases.push({ start: start / span, end: pos / span, peak: peak / span, tone: local,
      expression: expressionFor(words + punctuation, local), pointed: mark >= 0, pause: !!punctuation })
    words = ''
    centers.length = 0
  }
  for (let i = 0; i < units.length; i++) {
    const { word, length, rest } = units[i]
    if (rest) finish(word)
    else {
      if (words && pos - start >= 3 && pivot.test(word + (units[i + 1]?.word || '') + (units[i + 2]?.word || ''))) finish()
      if (!words) start = pos
      // A whole Latin model name shares one syllable on the mouth clock.
      for (let j = 0; j < word.length; j++) centers.push(pos + length / 2)
      words += word
    }
    pos += length
  }
  finish()
  // A listener needs time to actually hear the salient word. On a long
  // explanation, wait for the challenge instead of reacting to its preamble.
  const key = phrases.findLast(p => p.pointed) || phrases.at(-1)
  return { tone: feeling, expression: expressionFor(text, feeling), ...direction, phrases, point: mention ?? key?.peak ?? .5 }
}

const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)
const pulse = (t, rise, fall) => t < 0 ? ease(1 + t / rise) : ease(1 - t / fall)

// All times below are relative to the line being spoken or heard. A delayed
// voice, a cut to a new turn and a direct seek never queue a future reaction.
export function exchange(cue, spoken, heard, style, variant) {
  if (cue.poses || cue.greeting || cue.expression) return
  const talking = cue.line.text && spoken >= 0 && spoken < cue.line.duration + .36
  const line = talking ? cue.line : cue.reply
  const t = talking ? spoken : heard
  const d = line.duration
  if (!line.text || !d || t < 0 || t >= d + .36) return
  const { delay, lift, avert } = style
  const addressed = !talking && cue.addressed !== false
  const watching = !talking && !addressed
  const speed = Math.min(1, d / 1.1)
  const onset = (delay + .025 * variant + (watching ? .13 : 0)) * speed
  const progress = t / d
  const part = line.phrases?.findLast(p => p.start <= progress)
  const start = (part?.start || 0) * d
  const end = (part?.end ?? 1) * d
  const peak = (part?.peak ?? .5) * d
  const split = line.phrases?.length > 1 && d >= 1.1 && part && end - start >= .32
  const stress = pulse(t - peak, .16, .26)
  const pause = split && part.pause && end < d - .34 ? pulse(t - end - .05, .1, .19) : 0
  const point = (line.point ?? .5) * d
  const respond = Math.min(d, point + delay * speed + .018 * variant)
  const age = t - respond
  const span = Math.min(1.65, d + .32 - respond)
  const release = ease((t - d + .08) / .33)
  const turn = ease((t - onset) / (.12 * speed))
  // Eyes leave the board first. Return briefly at a thought break, then
  // re-establish contact on the next phrase. Bystanders return much sooner.
  const explaining = talking && split && part.tone === 'talk' && !part.pointed
  const reflect = explaining ? ease((t - start) / .14) * ease((end - t) / .18) : 0
  const away = watching ? ease((t - onset - .36 - variant * .08) / .37)
    : talking ? Math.max(pause, reflect) * avert : avert * ease((age - span * .63) / .26)
  const contact = turn * (1 - away) * (1 - release)
  const weight = ease(t / .13) * ease((d + .36 - t) / .17)
  const blink = d > 1.2 && talking && variant % 2 === 0 ? blinkAt(t - d, .91) : 0
  const strength = line.expression === 'neutral' ? 0 : line.intensity ?? 1
  const notice = addressed ? ease((t - point) / .08) * pulse(age + .06, .12, .21) * lift * strength : 0
  return {
    addressed, contact, weight, blink, notice, age, span, reflect,
    part: talking && split ? part : null,
    stress: talking ? stress : 0,
    brow: talking ? lift * strength * (.43 * stress - .25 * pause) : 0,
    pause: talking ? pause : 0,
  }
}
