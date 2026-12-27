// Simulation time is integral minutes. Rendering and inference have no access to the clock.
export const places = {
  cafe: { name: '海盐咖啡馆', x: -6.7, z: -0.3, inside: true },
  studio: { name: '日光画室', x: -4.7, z: -5.1, inside: true },
  garden: { name: '蔷薇花房', x: 2.7, z: -5.7, inside: true },
  pier: { name: '白帆码头', x: 8.5, z: -0.9 },
  market: { name: '风铃市集', x: 5.6, z: 4.65 },
  square: { name: '喷泉广场', x: -0.1, z: 3.6 },
}
const keys = Object.keys(places)
const roles = [
  ['咖啡师', '开海盐咖啡快闪店', 'cafe', '好客，乐意请客，喜欢试新配方'],
  ['街头乐手', '办一场露天音乐会', 'square', '直率，爱热闹，在意谁愿意来听歌'],
  ['插画师', '办海岸画展', 'studio', '慢热，守约，想找模特'],
  ['摄影师', '拍六个人的合照', 'pier', '好奇心强，容易被新鲜事吸引'],
  ['花艺师', '搭一座鲜花拱门', 'garden', '细心，爱交朋友，不喜欢失约'],
  ['旧物店主', '办旧物交换会', 'market', '精打细算，想多赚点钱'],
]
export const firstCast = ['deepseek', 'claude', 'openai', 'gemini', 'hunyuan', 'zhipu']
export const events = {
  rain: ['一场阵雨', '露天活动更耗精力，大家可以去咖啡馆躲雨。', 'rain'],
  feast: ['免费下午茶', '海盐咖啡馆限时免单，饿肚子的人会收到消息。', 'coffee'],
  festival: ['广场音乐节', '广场演出有额外收入，一起听歌更容易交朋友。', 'music'],
  wallet: ['遗失的钱包', '一位居民在码头丢了钱。捡到的人可以归还，也可以私藏。', 'wallet'],
}
export const timeText = (min) =>
  [Math.floor(min / 60) % 24, min % 60].map((n) => String(n).padStart(2, '0')).join(':')
export const day = (s) => Math.floor(s.time / 1440) + 1
const limit = (n) => Math.max(0, Math.min(100, n))
const place = (k) => places[k].name
const wet = (s, a) => s.event?.type === 'rain' && !places[a.at].inside
export const mood = (s, a) =>
  a.food < 24
    ? '饥饿'
    : a.energy < 24
      ? '疲惫'
      : wet(s, a)
        ? '淋湿了'
        : a.social < 27
          ? '孤单'
          : a.feeling || (a.social > 75 ? '愉快' : '自在')
export const relation = (v) =>
  v < -12 ? '有芥蒂' : v < 0 ? '生分' : v < 10 ? '初识' : v < 28 ? '熟人' : v < 55 ? '朋友' : '挚友'

function random(s) {
  s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0
  return s.seed / 4294967296
}

function log(s, kind, text, people = [], voice = '') {
  const entry = {
    id: ++s.seq,
    time: s.time,
    kind,
    text,
    people: people.map((a) => a.i),
    voice,
    source: people[0]?.source || '',
  }
  s.log.unshift(entry)
  s.log.length = Math.min(s.log.length, 160)
  for (const a of people) {
    a.memory.unshift(entry)
    a.memory.length = Math.min(a.memory.length, 12)
  }
}

export function createTown(cast, seed) {
  const s = { time: 480, seq: 0, log: [], seed, event: null, plans: [], residents: [] }
  const start = ['square', 'square', 'studio', 'pier', 'cafe', 'market']
  s.residents = cast.map(({ key, name }, i) => {
    const [job, dream, work, trait] = roles[i]
    const at = start[i]
    const { x, z } = slot(at, i)
    return {
      i,
      key,
      name,
      job,
      dream,
      work,
      trait,
      at,
      x,
      z,
      food: 45 + Math.floor(random(s) * 38),
      energy: 89,
      social: 35 + Math.floor(random(s) * 30),
      cash: 12,
      ties: cast.map(() => 0),
      memory: [],
      successes: 0,
      turns: 0,
      next: s.time + 2 + i * 3,
      activity: '四处看看',
      thought: '',
      path: [],
      angle: i === 0 ? 1.38 : i === 1 ? -1.1 : 0.35,
      until: 0,
      revision: 0,
    }
  })
  log(s, 'town', '六位新邻居搬进了晴汐镇。')
  return s
}

// Six gathering areas form a ring around the fountain. The two middle lanes
// cross the island to either side of the basin, never through it.
const slots = [
  [-1.05, 0.28],
  [1.05, 0.2],
  [0, -1.1],
  [0, 1.32],
  [-1.25, -1],
  [1.25, -1],
]
function slot(at, i) {
  return { x: places[at].x + slots[i][0], z: places[at].z + slots[i][1] }
}
const network = [
  [-6, 0],
  [-4, -3.5],
  [2, -3.5],
  [6.9, -0.65],
  [5.4, 3.8],
  [0, 3],
  [-3.2, 0.7],
  [3.2, 0.5],
]
const roads = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 0],
  [6, 0],
  [6, 1],
  [6, 5],
  [7, 2],
  [7, 3],
  [7, 4],
  [7, 5],
]
function route(a, dest) {
  const from = keys.indexOf(a.at),
    to = keys.indexOf(dest)
  const cost = network.map(() => Infinity),
    prev = []
  cost[from] = 0
  for (let n = 0; n < network.length; n++) {
    for (const [u, v] of roads) {
      const [x, z] = network[u],
        [xx, zz] = network[v]
      const len = Math.hypot(xx - x, zz - z)
      if (cost[u] + len < cost[v]) {
        cost[v] = cost[u] + len
        prev[v] = u
      }
      if (cost[v] + len < cost[u]) {
        cost[u] = cost[v] + len
        prev[u] = v
      }
    }
  }
  const path = [slot(dest, a.i)]
  for (let k = to; k !== undefined; k = prev[k]) {
    const [x, z] = network[k]
    path.unshift({ x: x + slots[a.i][0] * 0.3, z: z + slots[a.i][1] * 0.25 })
  }
  return path
}

function feel(s, a, label) {
  a.feeling = label
  a.until = s.time + 48
}
function bond(a, b, delta) {
  a.ties[b.i] = Math.max(-80, Math.min(100, a.ties[b.i] + delta))
  a.social = limit(a.social + Math.max(0, delta * 2))
}
function wake(s, a, wait = 1) {
  a.next = s.time + wait
  a.revision++
}
function available(a) {
  return !a.path.length && !a.offer && !a.invited && !a.plan
}
function talk(s, a, b) {
  a.angle = Math.atan2(b.x - a.x, b.z - a.z)
  b.angle = a.angle + Math.PI
  a.partner = b.i
  b.partner = a.i
  a.talkUntil = b.talkUntil = s.time + 12
}
function nextMorning(s) {
  for (const a of s.residents) {
    a.energy = 100
    a.social = limit(a.social - 10)
    a.food = Math.max(28, a.food - 12)
    a.feeling = a.offer = a.invited = a.plan = a.line = null
    a.path = []
    a.at = a.work
    Object.assign(a, slot(a.at, a.i))
    a.activity = '开始新的一天'
    a.angle = 0.3
    wake(s, a, 2 + 3 * a.i)
  }
  log(s, 'town', '清晨，大家从家中回到街上。')
}

export function intervene(s, type) {
  if (!Object.hasOwn(events, type) || s.event) return false
  const e = (s.event = { type, end: s.time + 90 })
  if (type === 'wallet') {
    const rich = s.residents.filter((a) => a.cash >= 3)
    if (!rich.length) {
      s.event = null
      return false
    }
    const a = rich[Math.floor(random(s) * rich.length)]
    e.owner = a.i
    e.value = Math.min(8, a.cash)
    a.cash -= e.value
    log(s, 'event', a.name + '在白帆码头丢了钱包，里面有 ' + e.value + ' 枚金币。', [a])
  } else log(s, 'event', events[type][0] + '开始了。')
  for (const a of s.residents) if (!a.path.length && !a.invited && !a.offer) wake(s, a, 2 + a.i)
  return true
}

function finishEvent(s) {
  const e = s.event
  if (e.type === 'wallet') {
    const a = s.residents[e.owner]
    a.cash += e.value
    log(s, 'event', a.name + '沿路找回了钱包。', [a])
  } else log(s, 'event', e.type === 'rain' ? '雨停了，阳光又照到了广场上。' : events[e.type][0] + '结束了。')
  s.event = null
}

function appointment(s, p) {
  const pair = p.pair.map((i) => s.residents[i])
  const [a, b] = pair
  const here = pair.filter((r) => !r.path.length && r.at === p.where)
  if (s.time < p.time || (here.length < 2 && s.time < p.time + 25)) return false
  if (here.length === 2) {
    a.successes++
    talk(s, a, b)
    for (const r of pair) {
      r.cash += 5
      feel(s, r, '有成就感')
      r.activity = '一起' + a.dream
      r.talkUntil = s.time + 24
    }
    bond(a, b, 20)
    bond(b, a, 17)
    log(
      s,
      'heart',
      a.name + '和' + b.name + '如约在' + place(p.where) + '碰面，一起' + a.dream + '。各赚了 5 枚金币。',
      pair,
    )
  } else if (here.length) {
    const waiting = here[0],
      absent = waiting === a ? b : a
    bond(waiting, absent, -19)
    bond(absent, waiting, -4)
    feel(s, waiting, '失望')
    feel(s, absent, '内疚')
    log(s, 'break', waiting.name + '在' + place(p.where) + '多等了 25 分钟，' + absent.name + '还是没来。', pair)
  } else log(s, 'break', a.name + '和' + b.name + '都错过了碰面的时间。', pair)
  for (const r of pair) {
    r.plan = null
    wake(s, r, here.length === 2 ? 25 : 4)
  }
  return true
}

export function minute(s) {
  s.time++
  if (s.event && s.time >= s.event.end) finishEvent(s)
  for (const a of s.residents) {
    a.energy = limit(a.energy - (a.path.length ? 0.16 : 0.09) - (wet(s, a) ? 0.2 : 0))
    a.food = limit(a.food - 0.15)
    a.social = limit(a.social - 0.097)
    if (s.time > a.until) a.feeling = ''
    if (!a.path.length) continue
    const { x, z } = a.path[0]
    const dist = Math.hypot(x - a.x, z - a.z)
    a.angle = Math.atan2(x - a.x, z - a.z)
    const step = Math.min(1, 0.56 / Math.max(dist, 0.001))
    a.x += step * (x - a.x)
    a.z += step * (z - a.z)
    if (step === 1) a.path.shift()
    if (!a.path.length) {
      a.at = a.dest
      a.activity = '在' + place(a.at)
      a.angle = 0.32
      wake(s, a, 3)
    }
  }
  s.plans = s.plans.filter((p) => !appointment(s, p))
  if (s.time % 1440 === 22 * 60) {
    if (s.event) finishEvent(s)
    s.time += 10 * 60
    for (const p of s.plans) appointment(s, p)
    s.plans = []
    nextMorning(s)
  }
}

function choices(s, a) {
  const choices = [],
    event = s.event?.type
  function add(type, label, score, target) {
    choices.push({ type, label, score, target })
  }
  if (a.offer) {
    const b = s.residents[a.offer.from]
    const like = a.ties[b.i]
    add('yes', '答应' + b.name + '的邀请，一起' + b.dream, 62 + like - (a.energy < 22 ? 45 : 0), b.i)
    add('no', '婉拒' + b.name + '的邀请，自己安排时间', 40, b.i)
    return choices
  }
  const wallet = event === 'wallet' && a.i !== s.event.owner
  if (wallet && a.at === 'pier') {
    const b = s.residents[s.event.owner]
    add('return', '把捡到的钱包还给' + b.name, 85 + a.ties[b.i], b.i)
    add('keep', '私藏' + b.name + '掉的钱包，得到' + s.event.value + '枚金币', a.cash < 5 ? 76 : 26, b.i)
    return choices
  }
  if (a.plan && a.plan.time <= s.time + 48) {
    const p = a.plan,
      b = s.residents[p.pair.find((i) => i !== a.i)]
    if (p.where === a.at) add('wait', '等' + b.name + '一起' + s.residents[p.pair[0]].dream, 110)
    else add('go', '去' + place(p.where) + '赴' + b.name + '的约', 106, p.where)
  }
  const free = event === 'feast'
  if (a.at === 'cafe' && a.food < 84 && (a.cash >= 3 || free))
    add('eat', free ? '享用免费的下午茶' : '花3枚金币吃点东西', 101 - a.food + (free ? 23 : 0))
  if (a.food < 22) add('snack', '吃随身带的饼干垫肚子', 85)
  if (a.energy < 72) add('rest', '找个安静的地方歇一会儿', 100 - a.energy)
  if (a.at === a.work && a.previous !== 'job' && a.energy > 14)
    add('job', '做一会儿' + a.job + '的工作，赚5枚金币', a.cash < 6 ? 85 : 39)
  if (event === 'festival' && a.at === 'square') add('music', '参加露天演出，获得6枚金币', 65)
  const speaker = s.residents[a.partner]
  if (
    speaker?.line &&
    speaker.partner === a.i &&
    speaker.at === a.at &&
    !speaker.path.length &&
    a.talkUntil > s.time &&
    speaker.lineTime > a.lineTime &&
    !speaker.invited &&
    !speaker.offer
  ) {
    add('reply', '回应' + speaker.name + '刚才的话', 76, speaker.i)
  }
  const neighbors = s.residents
    .filter((b) => b !== a && b.at === a.at && !b.path.length && !b.offer && !b.invited)
    .sort((b, c) => (b.i === a.partner) - (c.i === a.partner) || b.ties[a.i] - c.ties[a.i])
  const b = neighbors[0]
  if (b && (!a.plan || a.plan.time > s.time + 50)) {
    const score = 70 - a.social * 0.43 + (a.partner === b.i ? -17 : 8)
    if (available(b) && available(a) && s.time % 1440 < 1210 && a.lastInvite !== b.i)
      add(
        'invite',
        '邀请' + b.name + '一小时后去' + place(a.work) + '一起' + a.dream,
        score + 19 + a.ties[b.i] * 0.25,
        b.i,
      )
    if (a.previous !== 'talk' || a.partner !== b.i) add('talk', '和' + b.name + '聊聊近况', score, b.i)
    if (a.cash >= 4 && a.previous !== 'gift')
      add('gift', '花2枚金币送' + b.name + '一份小礼物', score + (a.i === 0 ? 3 : -8), b.i)
  }
  for (const k of keys) {
    if (k === a.at || (a.plan && a.plan.time <= s.time + 48 && k === a.plan.where)) continue
    const peer = s.residents.find((r) => r !== a && !r.path.length && r.at === k)
    let value = 17 + random(s) * 12
    if (peer) value += (75 - a.social) * 0.43 + a.ties[peer.i] * 0.13
    if (k === a.work) value += a.cash < 5 ? 52 : 9
    if (k === a.last) value -= 12
    if (k === 'cafe') value += Math.max(0, 57 - a.food) + (free ? 32 : 0)
    if (k === 'garden') value += Math.max(0, 50 - a.energy)
    if (k === 'square' && event === 'festival') value += 48
    if (k === 'pier' && wallet) value += 62
    if (event === 'rain') value += places[k].inside ? 24 : -25
    add('go', '去' + place(k) + (peer ? '找' + peer.name : '逛逛'), value, k)
  }
  // No indefinite loop of the same routine, but urgent needs always remain feasible.
  for (const c of choices) c.score += 12 * random(s) - (c.type === a.previous && c.type !== 'go' ? 36 : 0)
  return choices.sort((a, b) => b.score - a.score).slice(0, 4)
}

export function decide(s, a) {
  if (a.next > s.time || a.path.length || a.invited) return
  const options = choices(s, a)
  const context = [
    '你是' + a.name + '，职业' + a.job + '。' + a.trait + '。愿望：' + a.dream,
    '现在' +
      timeText(s.time) +
      '，在' +
      place(a.at) +
      '，' +
      mood(s, a) +
      '。' +
      (s.event ? events[s.event.type][0] + '进行中。' : ''),
    '饱腹' +
      Math.floor(a.food) +
      '/100，精力' +
      Math.floor(a.energy) +
      '/100，社交' +
      Math.floor(a.social) +
      '/100，金币' +
      a.cash,
    '你对邻居的看法：' +
      s.residents
        .filter((b) => a !== b)
        .map((b) => b.name + relation(a.ties[b.i]))
        .join('、'),
    ...a.memory
      .slice(0, 3)
      .reverse()
      .map((m) => '记得：' + m.text + (m.voice ? s.residents[m.people[0]].name + '说「' + m.voice + '」' : '')),
    a.plan ? '约好' + timeText(a.plan.time) + '在' + place(a.plan.where) + '碰面，迟到25分钟会失约。' : '',
  ]
    .filter(Boolean)
    .join('\n')
  const cues = options.map(({ type, target }) => {
    const b = s.residents[target]
    const prompt = {
      invite: '请对方一小时后去' + place(a.work) + '帮你一起' + a.dream + '。',
      talk: '和面前这位邻居聊近况。说一件最近感兴趣的事，或者问对方一个问题。',
      reply: '用一句不同的话直接回应她，可以接她的问题也可以反问，不要重复她的话。',
      gift: '你正在递给对方一份小礼物，想给她一个惊喜。',
      yes: '她邀请你一起' + b?.dream + '。你愿意，答应她，约一小时后见。',
      no: '她邀请你一起' + b?.dream + '。你不方便去，找个理由婉拒。',
      return: '在码头捡到钱包，正在把它还给失主，提醒她别再弄丢。',
    }[type]
    if (!prompt) return ''
    const reply =
      b.line && s.time - b.lineTime < 35 && b.partner === a.i && ['talk', 'reply', 'yes', 'no'].includes(type)
    return (reply ? '对方刚刚说：“' + b.line + '”。' : '') + prompt
  })
  return { i: a.i, revision: a.revision, options, context, cues }
}

export function act(s, request, index, voice = '', source = '本地规则') {
  const a = s.residents[request.i],
    choice = request.options[index]
  if (!choice || a.revision !== request.revision || a.path.length || a.invited) return false
  const { type, target } = choice
  const b = s.residents[target]
  if (
    ['invite', 'talk', 'reply', 'gift'].includes(type) &&
    (b.at !== a.at || b.path.length || b.invited || b.offer || (type === 'invite' && !available(b)))
  )
    return false
  if (['return', 'keep'].includes(type) && (s.event?.type !== 'wallet' || s.event.owner !== target)) return false
  if (type === 'music' && s.event?.type !== 'festival') return false
  if (type === 'eat' && s.event?.type !== 'feast' && a.cash < 3) return false
  // Do not let a copied line look like a reply from a second speaker.
  if (voice && (voice === b?.line || voice === a.line || voice.includes(choice.label))) voice = ''
  a.source = source
  a.turns++
  a.previous = type
  a.line = voice
  a.lineTime = s.time
  a.thought = voice || choice.label
  a.activity = choice.label.split('，')[0]
  wake(s, a, 22 + Math.floor(13 * random(s)))
  const note = (kind, text, people = [a]) => log(s, kind, text, people, voice)
  switch (type) {
    case 'go':
      a.dest = target
      a.last = a.at
      a.path = route(a, target)
      a.activity = '前往' + place(target)
      a.talkUntil = 0
      note('walk', a.name + '出发去' + place(target) + '。')
      break
    case 'invite':
      talk(s, a, b)
      a.invited = { to: b.i }
      a.lastInvite = b.i
      a.activity = '等待' + b.name + '的答复'
      b.offer = { from: a.i }
      b.activity = '考虑' + a.name + '的邀请'
      wake(s, b, 4)
      note('chat', a.name + '邀请' + b.name + '一起' + a.dream + '。', [a, b])
      break
    case 'yes':
    case 'no': {
      const yes = type === 'yes'
      talk(s, a, b)
      a.offer = b.invited = null
      bond(a, b, yes ? 6 : 0)
      bond(b, a, yes ? 9 : -4)
      feel(s, b, yes ? '期待' : '失落')
      a.activity = b.activity = '聊起了各自的计划'
      if (yes) {
        const p = { time: s.time + 60, pair: [b.i, a.i], where: b.work }
        s.plans.push(p)
        a.plan = b.plan = p
        note(
          'heart',
          a.name + '答应了' + b.name + '，约好 ' + timeText(p.time) + ' 在' + place(p.where) + '见。',
          [a, b],
        )
      } else note('break', a.name + '婉拒了' + b.name + '的邀请。', [a, b])
      wake(s, b, 15)
      wake(s, a, 16)
      break
    }
    case 'reply':
    case 'talk':
    case 'gift': {
      talk(s, a, b)
      const gift = type === 'gift'
      if (gift) a.cash -= 2
      const bonus = s.event?.type === 'festival' && a.at === 'square' ? 5 : 0
      const bad = !gift && (a.energy < 20 || b.food < 20 || a.ties[b.i] < -5)
      bond(a, b, bad ? -4 : 5 + bonus)
      bond(b, a, bad ? -6 : (gift ? 11 : 5) + bonus)
      feel(s, b, bad ? '烦躁' : '开心')
      a.activity = '和' + b.name + '聊天'
      note(
        bad ? 'break' : gift ? 'heart' : 'chat',
        gift
          ? a.name + '给' + b.name + '送了小礼物。'
          : a.name + '和' + b.name + (bad ? '话不投机，闹了点别扭。' : '在' + place(a.at) + '聊了起来。'),
        [a, b],
      )
      if (!b.plan && type !== 'reply') wake(s, b, 6)
      break
    }
    case 'keep':
    case 'return': {
      const back = type === 'return'
      const value = s.event.value
      const recipient = back ? b : a
      recipient.cash += value
      s.event = null
      if (back) {
        bond(b, a, 23)
        bond(a, b, 9)
        feel(s, b, '感激')
        note('heart', a.name + '捡到钱包，把 ' + value + ' 枚金币全还给了' + b.name + '。', [a, b])
      } else {
        feel(s, a, '心虚')
        note('break', a.name + '偷偷拿走了钱包里的 ' + value + ' 枚金币。')
      }
      break
    }
    case 'rest':
      a.energy = limit(a.energy + 55)
      a.activity = '闭目养神'
      note('rest', a.name + '在' + place(a.at) + '休息。')
      break
    case 'eat':
    case 'snack':
      if (type === 'eat' && s.event?.type !== 'feast') a.cash -= 3
      a.food = limit(a.food + (type === 'eat' ? 60 : 22))
      a.activity = type === 'eat' ? '吃茶点' : '吃饼干'
      note('coffee', a.name + '在' + place(a.at) + a.activity + '。')
      break
    case 'job':
    case 'music':
      a.energy = limit(a.energy - 8)
      a.cash += type === 'music' ? 6 : 5
      a.activity = type === 'music' ? '参加演出' : '忙着手头的工作'
      note(
        'work',
        a.name + (type === 'music' ? '登台演出，赚了 6 枚金币。' : '在' + place(a.at) + '工作，赚了 5 枚金币。'),
      )
      break
    case 'wait':
      a.activity = '等待赴约'
      wake(s, a, 15)
      note('chat', a.name + '在' + place(a.at) + '等着碰面。')
      break
  }
  return true
}
