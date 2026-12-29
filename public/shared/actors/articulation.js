// Silent replays approximate the visible parts of Mandarin syllables.
// In pinyin order, these common characters mark the start of each group
// of similar finals. Only the lip shape matters here, not the tone.
// Unknown words and engines without pinyin collation use a relaxed vowel.
const boundaries = {
  a: '阿边擦叉揣蹿搭掂端发嘎瓜哈花加娟咖夸垃俩孪妈眠拿拈暖趴偏掐圈然阮撒杀刷酸他天湍挖虾轩丫冤匝扎抓钻',
  i: '卑逼憋吃吹疵崔低爹堆飞给归黑灰讥阶亏勒哩列没眯灭馁妮捏呸批撇七且日蕊谁尸水丝虽剔帖推危夕些一贼之追孜嘴',
  o: '拨充戳匆搓丢多否工郭轰豁炯空扩溜罗谬牛挪坡穷戎若收说松唆通托挝凶哟中拙宗昨',
  u: '补出春粗村督吨夫估辊乎昏居军枯坤卢抡母奴仆区裙如闰书吮苏孙凸吞乌吁勋迂晕朱谆租尊',
  e: '奔册车得讹分戈根呵痕撅苛乐棱掠么门呢嫩疟喷炔惹色奢申特温削掖曰则怎遮',
}
const order = new Intl.Collator('zh-Hans-u-co-pinyin')
const ranges = Object.entries(boundaries).flatMap(([vowel, chars]) => [...chars].map(c => [c, vowel]))
ranges.sort(([a], [b]) => order.compare(a, b))
const pinyin = order.resolvedOptions().locale.startsWith('zh') && order.compare('阿', '八') < 0
const between = (c, a, b) => order.compare(c, a) >= 0 && order.compare(c, b) < 0

// Vertical opening, rounding, lateral spread. Tongue and teeth are shaded
// from the resulting aperture, never toggled on individual syllables.
const vowels = {
  a: [.69, .04, .24], e: [.48, .02, .14], i: [.38, 0, .65], o: [.54, .69, 0], u: [.38, .9, 0],
}
function syllable(word) {
  if (!pinyin || !/^[\u4e00-\u9fff]$/.test(word)) {
    const vowel = word.toLowerCase().match(/[aeiou]/)?.[0] || 'e'
    return { vowel, seal: /^[bmp]/i.test(word) }
  }
  let lo = 0, hi = ranges.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (order.compare(ranges[mid][0], word) <= 0) lo = mid + 1
    else hi = mid
  }
  const seal = between(word, '八', '擦') || between(word, '妈', '拿') || between(word, '趴', '七')
  return { vowel: ranges[lo - 1]?.[1] || 'e', seal }
}

export function articulation(words, span, duration) {
  const beats = []
  if (!words.length) return beats
  // At replay speed combine rapid syllables, without moving punctuation.
  const group = Math.max(1, Math.ceil(span / (Math.max(duration, .01) * 8.8)))
  let index = 0, start = 0
  for (const { word, length, rest } of words) {
    if (rest) {
      beats.push({ start, length, rest })
      index = 0
    } else {
      const { vowel, seal } = syllable(word)
      const [jaw, round, wide] = vowels[vowel]
      const amount = jaw * (index % 3 === 0 ? 1 : .87)
      const phase = index % group
      if (phase === 0) {
        beats.push({ start, length, jaw: amount, round, wide, seal, vowel })
      } else {
        const prev = beats.at(-1)
        prev.length += length
        prev.jaw = Math.max(prev.jaw, amount)
        prev.round += (round - prev.round) / (phase + 1)
        prev.wide += (wide - prev.wide) / (phase + 1)
      }
      index++
    }
    start += length
  }
  return beats
}

const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)
const mix = (a, b, t) => a + (b - a) * t

const drawings = {a:2, e:3, i:4, o:5, u:6}
const drawing = beat => drawings[beat?.vowel] ?? 1
const spreads = slot => slot === 3 || slot === 4 ? 1 : 0

// Shape is scheduled on the same clock as say(). A beat's neighbours
// share a boundary drawing, even on a direct seek or a fast replay.
// Slot 0 is a lip press, 1 a relaxed opening. The last channel blends
// a painted smile into spread vowels without crossing a hard threshold.
export function speechPose(line, seconds, smile = 0) {
  if (seconds < 0 || seconds >= line.duration) return [1,1,0,0]
  const pos = seconds * line.span / line.duration
  const beats = line.beats
  const i = beats?.findIndex(b => pos < b.start + b.length)
  const beat = beats?.[i]
  if (!beat) return [1,1,0,0]
  const u = (pos - beat.start) / beat.length
  const early = u < .47
  const previous = early ? beats[i-1] : beat
  const next = early ? beat : beats[i+1]
  const distance = early ? u : 1-u
  const current = drawing(beat)
  // A bilabial closes just before the syllable begins. Keep this brief
  // when timestamps are estimated from text over a real voice recording.
  let neighbour, share
  if (next?.seal) {
    const span = beat.length * line.duration / line.span
    neighbour = 0
    share = 1 - ease((distance*span - .006) / Math.min(.046,span*.33))
  } else if (beat.rest) {
    return [1,1,0,0]
  } else {
    const adjacent = early ? previous : next
    neighbour = drawing(adjacent)
    share = (adjacent && !adjacent.rest ? .5 : 1) * (1 - ease(distance / .40))
  }
  const smileWeight = mix(spreads(current), spreads(neighbour), share) * ease((smile - .24) / .44)
  return [current,neighbour,share,smileWeight]
}

// Sample directly from the speech clock. Adjacent vowels share the same
// boundary pose. Only a pause or a bilabial consonant fully seals the lips.
export function say(line, t) {
  if (t < 0 || t >= line.duration) return [0, 0, 0]
  const pos = t * line.span / line.duration
  const i = line.beats?.findIndex(b => pos < b.start + b.length)
  const beat = line.beats?.[i]
  const voiced = line.envelope
  let jaw = 0
  if (voiced) {
    const f = t * 50, k = Math.floor(f)
    jaw = .83 * mix(voiced[k] || 0, voiced[k + 1] || 0, f - k)
    if (!jaw) return [0, 0, 0]
  }
  if (!beat || beat.rest) return [jaw, 0, 0]
  const u = (pos - beat.start) / beat.length
  const rising = u < .47
  const other = line.beats[i + (rising ? -1 : 1)]
  const seal = !other || other.rest || (rising ? beat.seal : other.seal)
  const rise = rising ? u / .47 : (1 - u) / .53
  const weight = ease(rise)
  if (!voiced) {
    const join = seal ? 0 : Math.min(beat.jaw, other.jaw) * .59
    jaw = mix(join, beat.jaw, weight)
  }
  // Rounding anticipates the next vowel. A recorded 50 Hz envelope owns
  // jaw opening and silence even when the text is only roughly aligned.
  const blend = seal ? 0 : .5 * (1 - weight)
  const amount = ease(jaw / .31) * (voiced && seal ? weight : 1)
  return [
    jaw,
    amount * mix(beat.round, other?.round ?? 0, blend),
    amount * mix(beat.wide, other?.wide ?? 0, blend),
  ]
}
