import { dist } from './navigation.js'
import * as harbor from './world.js'
import * as school from './campus-plan.js'
export const campus = new URLSearchParams(location.search).get('scene') === 'campus'
const { sites, path, clear } = campus ? school : harbor
const key = campus ? 'arena-windbell-campus-duo-v1' : 'arena-windbell-duo-v1'
const build = campus ? '布置展板' : '造长椅'
const resident = (name, pos, style, fruit) => ({
  name,
  pos,
  style,
  fruit,
  wood: 0,
  fish: 0,
  energy: 8,
  memory: [],
  history: [],
  friends: 0,
  yaw: 0,
})
const fresh = () => ({
  layout: 2,
  time: 0,
  built: 0,
  ...(campus ? {} : { orchard: 6 }),
  events: [],
  people: campus
    ? [
        resident('小禾', [20.6, 10], '工科学生，正在准备课程原型展，和阿岚是老同学', 1),
        resident('阿岚', [23.4, 10], '摄影社成员，喜欢拍银杏和湖面倒影', 0),
      ]
    : [
        resident('小禾', [-1.65, 1.27], '细心的木匠，喜欢亲手造东西', 1),
        resident('阿岚', [1.32, 1.96], '外向的渔夫，喜欢海和认识朋友', 0),
      ],
})
export const state = JSON.parse(localStorage.getItem(key) || 'null') || fresh()
// Older browser saves use the original 23-metre layout. Move only blocked
// positions to a valid site and keep inventories, memories and event times.
if (!campus && state.layout !== 2) {
  for (const group of [
    state.people,
    ...state.events.flatMap((e) => (e.snapshot ? [e.snapshot.people] : [])),
  ]) {
    for (const [i, a] of group.entries()) {
      const landmark = { 坐长椅休息: '长椅', 钓鱼: '栈桥', 摘果子: '果园', 造长椅: '工坊', 取木料: '磨坊' }[
        a.status
      ]
      if (!landmark && clear(...a.pos)) continue
      const [x, z] = sites[landmark || '广场']
      a.pos = [x + (i === 0 ? -0.46 : 0.46), z]
    }
  }
  state.layout = 2
}
if (!state.session) {
  state.session = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
  state.requests = 0
}
export const people = state.people
export const runtime = {
  paused: false,
  speed: 1,
  driver: null,
  issue: '',
  models: { local: '本地规则' },
}

const other = (a) => people.find((b) => b !== a)
const near = (a, b) => dist(a.pos, b.pos) < 3.8
const at = (a, name) => dist(a.pos, sites[name]) < 1.6
const today = () => Math.floor(state.time / 240) + 1
export function clock() {
  const hrs = 7 + (state.time % 240) / 16
  return (
    '第' +
    today() +
    '天 ' +
    String(Math.floor(hrs)).padStart(2, '0') +
    ':' +
    String(Math.floor((hrs % 1) * 60)).padStart(2, '0')
  )
}
export function save() {
  if (runtime.replaying) return
  localStorage.setItem(
    key,
    JSON.stringify({
      ...state,
      people: people.map((a) => {
        const { name, pos, style, fruit, wood, fish, energy, memory, history, friends, yaw } = a
        return { name, pos, style, fruit, wood, fish, energy, memory, history, friends, yaw }
      }),
    })
  )
}
for (const [i, a] of people.entries())
  Object.assign(a, {
    route: [],
    job: null,
    walking: false,
    acting: 0,
    bubble: 0,
    say: '',
    version: 0,
    pending: null,
    brain: 'local',
    wait: 1 + i * 2,
    status: campus ? '在银杏大道' : '在广场',
    busy: false,
  })
function remember(a, msg) {
  a.memory.push(msg)
  a.memory = a.memory.slice(-18)
}
function event(a, text, heard = true) {
  const msg = a.name + text
  const snapshot = {
    time: state.time,
    built: state.built,
    people: people.map(({ pos, yaw, acting, status, say, bubble }) => ({
      pos: [...pos],
      yaw,
      acting,
      status,
      say,
      bubble,
    })),
  }
  state.events.unshift({
    time: clock(),
    msg,
    snapshot,
    by: runtime.driver === a ? '玩家' : runtime.models[a.brain],
  })
  state.events.length = Math.min(180, state.events.length)
  remember(a, msg)
  if (heard && near(a, other(a))) remember(other(a), msg)
  save()
}
export function halt(a) {
  a.version++
  a.job = null
  a.route = []
  a.walking = false
  a.wait = 0.8
  a.busy = false
  a.status = '驻足'
}
export function control(a) {
  if (runtime.driver) halt(runtime.driver)
  runtime.driver = a
  if (a) {
    halt(a)
    a.pending = null
  }
}
export function move(a, goal, job = null) {
  const route = path(a.pos, goal)
  if (!route.length) return false
  a.route = route
  a.job = job
  a.status = job ? '去' + job.place : '散步'
  return true
}
export function walk(a, x, z, dt) {
  if (!x && !z) {
    a.walking = false
    return
  }
  a.route = []
  a.job = null
  const d = (dt * 3.7) / Math.hypot(x, z)
  a.yaw = Math.atan2(x, z)
  a.walking = true
  a.status = '走路'
  if (clear(a.pos[0] + x * d, a.pos[1])) a.pos[0] += x * d
  if (clear(a.pos[0], a.pos[1] + z * d)) a.pos[1] += z * d
}
export function say(a, text, reply = true) {
  const b = other(a)
  if (!near(a, b) || !text.trim()) return false
  a.yaw = Math.atan2(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1])
  a.bubble = 5
  a.say = text.trim()
  a.status = '交谈'
  a.wait = 8
  if (b !== runtime.driver) {
    halt(b)
    b.yaw = a.yaw + Math.PI
    if (reply) {
      b.pending = a.say
      b.wait = 1
    } else b.wait = 5
  }
  event(a, '：“' + a.say + '”')
  return true
}
// The two scenes share inventory and replay fields. Here fruit, fish and wood
// represent notes, photographs and finished pieces for the exhibition.
function campusJobs(a, add) {
  if (a.energy <= 6) {
    add(
      '去食堂吃饭',
      '学生食堂',
      () => {
        a.energy = 10
      },
      0
    )
    add(
      '在西湖边休息',
      '西湖',
      () => {
        a.energy = Math.min(10, a.energy + 4)
      },
      0
    )
  }
  if (!a.energy) return
  if (state.built < 4) {
    if (a.wood)
      add(build, '时间广场', () => {
        a.wood--
        state.built++
      })
    if (a.wood < 2) {
      if (a.fruit)
        add('把笔记做成图解', '实验楼', () => {
          a.fruit--
          a.wood++
        })
      if (a.fish)
        add('冲印展览照片', '学生活动中心', () => {
          a.fish--
          a.wood++
        })
    }
  } else {
    add('看校园展板', '时间广场', () => {})
    if (a.fruit) add('分享学习笔记', '品学楼', () => a.fruit--)
    if (a.fish) add('向摄影社投稿', '学生活动中心', () => a.fish--)
  }
  if (a.fruit < 3) {
    add('去图书馆做笔记', '图书馆', () => a.fruit++)
    add('去品学楼听课', '品学楼', () => a.fruit++)
  }
  if (a.fish < 3) {
    add('拍银杏大道', '银杏大道', () => a.fish++)
    add('拍东湖倒影', '东湖', () => a.fish++)
  }
  add('去运动场跑步', '运动场', () => {}, 1)
}
export function jobs(a) {
  const b = other(a),
    list = []
  function add(name, place, apply, cost = 1) {
    list.push({ name, place, apply, cost })
  }
  if (near(a, b)) {
    if (a.fruit)
      add(
        (campus ? '把笔记送给' : '送果子给') + b.name,
        null,
        () => {
          a.fruit--
          b.fruit++
          b.friends++
          a.friends++
        },
        0
      )
    if (a.fish)
      add(
        (campus ? '把照片送给' : '送鱼给') + b.name,
        null,
        () => {
          a.fish--
          b.fish++
          b.friends++
          a.friends++
        },
        0
      )
  }
  if (campus) {
    campusJobs(a, add)
    return list
  }
  if (a.energy <= 6) {
    if (state.built === 4)
      add(
        '坐长椅休息',
        '长椅',
        () => {
          a.energy = Math.min(10, a.energy + 3)
        },
        0
      )
    if (a.fruit)
      add(
        '吃果子',
        null,
        () => {
          a.fruit--
          a.energy = Math.min(10, a.energy + 4)
        },
        0
      )
    if (a.fish)
      add(
        '吃烤鱼',
        null,
        () => {
          a.fish--
          a.energy = Math.min(10, a.energy + 5)
        },
        0
      )
    add(
      '回旅舍睡觉',
      '旅舍',
      () => {
        a.energy = 10
      },
      0
    )
  }
  if (a.energy > 0) {
    if (a.fruit < 3 && state.orchard > 0)
      add('摘果子', '果园', () => {
        a.fruit++
        state.orchard--
      })
    if (a.fish < 2) add('钓鱼', '栈桥', () => a.fish++)
    if (a.fish && a.fruit < 3)
      add('用鱼换果子', '鱼市', () => {
        a.fish--
        a.fruit++
      })
    if (state.built < 4) {
      if (a.wood < 2) add('取木料', '磨坊', () => a.wood++)
      if (a.wood)
        add(build, '工坊', () => {
          a.wood--
          state.built++
        })
    }
  }
  return list
}
function perform(a, job) {
  const valid = jobs(a).find((x) => x.name === job.name)
  if (!valid || (job.place && !at(a, job.place))) {
    halt(a)
    return
  }
  a.energy -= valid.cost
  valid.apply()
  a.status = job.name
  a.acting = 2.4
  a.wait = 5
  if (job.place)
    a.yaw =
      { 果园: -1.6, 栈桥: 0, 工坊: 0, 图书馆: -Math.PI / 2, 西湖: 0, 学生活动中心: 0 }[job.place] ?? Math.PI
  event(a, ' · ' + job.name + (job.name === build ? ' ' + state.built + '/4' : ''))
}
export function start(a, job) {
  a.route = []
  a.job = null
  if (job.place && (job.place === '长椅' || !at(a, job.place))) {
    const [x, z] = sites[job.place]
    const offset = a === people[0] ? -0.46 : 0.46
    if (!move(a, [x + offset, z], job)) a.status = '没有通路'
  } else perform(a, job)
}
export function approach(a) {
  const b = other(a)
  if (near(a, b)) return true
  for (const [x, z] of [
    [1.5, 0],
    [-1.5, 0],
    [0, 1.5],
    [0, -1.5],
  ]) {
    if (move(a, [b.pos[0] + x, b.pos[1] + z])) {
      a.status = '去找' + b.name
      return true
    }
  }
  return false
}
function advance(a, dt) {
  const target = a.route[0]
  const d = dist(target, a.pos),
    step = dt * 2.45
  if (d <= step) {
    a.pos = a.route.shift()
    if (!a.route.length) {
      const job = a.job
      a.job = null
      if (job) perform(a, job)
      else {
        a.status = '驻足'
        a.wait = 2
      }
    }
  } else {
    a.yaw = Math.atan2(target[0] - a.pos[0], target[1] - a.pos[1])
    a.pos = a.pos.map((v, i) => v + ((target[i] - v) * step) / d)
  }
}
const letters = 'ABCDEFGHIJKLMNOPQRST'
async function ask(a, view) {
  state.requests++
  save()
  const res = await fetch('/api/games/windbell/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'duo',
      scene: campus ? 'campus' : 'harbor',
      session: state.session,
      model: a.brain,
      seat: people.indexOf(a),
      turn: state.requests,
      view,
    }),
    signal: AbortSignal.timeout(100000),
  })
  const data = await res.json()
  if (!res.ok || !data.answer) throw Error(data.error || '模型没有回复')
  return data.answer
}
function context(a) {
  const b = other(a)
  if (campus) {
    const closest = Object.keys(sites).reduce((u, v) =>
      dist(a.pos, sites[u]) < dist(a.pos, sites[v]) ? u : v
    )
    return [
      `你是电子科技大学清水河校区的${a.name}，${a.style}。${clock()}，你在${closest}附近。`,
      `你有体力${a.energy}/10、笔记${a.fruit}份、照片${a.fish}张、展板素材${a.wood}份。`,
      near(a, b) ? b.name + '就在旁边。' : '附近没人。',
      state.built === 4
        ? '时间广场的校园展板已布置好。'
        : `你和${b.name}正在合办校园展览。笔记可在实验楼做成图解，照片可在学生活动中心冲印。时间广场的展板还需${4 - state.built}份素材。`,
      '近期记忆：' + (a.memory.slice(-7).join('；') || '刚到银杏大道') + '。',
    ].join('')
  }
  return (
    '你是海边风铃镇的' +
    a.name +
    '，' +
    a.style +
    '。' +
    clock() +
    '。' +
    '你有体力' +
    a.energy +
    '/10、果子' +
    a.fruit +
    '、鱼' +
    a.fish +
    '、木料' +
    a.wood +
    '。' +
    (near(a, b) ? b.name + '就在旁边。' : '附近没人。') +
    '造好公用长椅还需' +
    (4 - state.built) +
    '份木料。你的近期记忆：' +
    (a.memory.slice(-7).join('；') || '刚到镇里') +
    '。'
  )
}
let busy = false,
  turn = 0
async function modelDecision(a) {
  const version = a.version,
    b = other(a)
  const valid = () => version === a.version && a !== runtime.driver
  busy = a.busy = true
  a.status = '思考中'
  try {
    const options = jobs(a)
    if (near(a, b)) options.push({ name: '和' + b.name + '说话', chat: true })
    else options.push({ name: '去找' + b.name, meet: true })
    const choices = options.filter((j) => !a.history.slice(-2).includes(j.name))
    const list = choices.length ? choices : options
    // Recent player speech takes priority, but the villager supplies its own words.
    let selected = { name: '回应', chat: true }
    if (!a.pending) {
      const prompt =
        context(a) +
        '请根据个人需要选择接下来的行动。' +
        list.map((j, i) => letters[i] + '.' + j.name).join('，') +
        '。只回答一个选项字母。'
      const letter = await ask(a, prompt)
      if (!valid()) return
      selected = list[letters.indexOf(letter.trim().toUpperCase()[0])]
      if (!selected) throw new Error('没有识别到有效选项')
    }
    if (selected.chat) {
      if (!near(a, b)) {
        a.pending = null
        a.wait = 1
        return
      }
      const reply = !!a.pending
      const text = await ask(
        a,
        context(a) +
          (reply
            ? '直接回答' + b.name + '刚说的：“' + a.pending + '”。'
            : '主动向' + b.name + '搭话，聊个具体的话题。') +
          '只写你说的一句口语，20字以内，不要旁白、名字前缀或动作。'
      )
      if (!valid()) return
      a.pending = null
      if (
        !say(
          a,
          text
            .split('\n')[0]
            .replace(/^[“"]|[”"]$/g, '')
            .slice(0, 65),
          !reply
        )
      ) {
        a.wait = 1
        return
      }
    } else if (selected.meet) {
      if (!approach(a)) a.wait = 2
    } else start(a, selected)
    a.history = [...a.history.slice(-3), selected.name]
  } catch (e) {
    if (valid()) {
      runtime.issue = a.name + ' · ' + e.message
      runtime.paused = true
      a.status = '推理暂停'
    }
  } finally {
    busy = a.busy = false
  }
}
function decide(a) {
  if (a.brain !== 'local') return modelDecision(a)
  a.pending = null
  const list = jobs(a)
  const options = list.filter((j) => !a.history.slice(-2).includes(j.name))
  const replenish = a.energy <= 3 && list.find((j) => !j.cost && /吃|休息|睡觉/.test(j.name))
  let job = replenish || options[0] || list[0]
  if (campus && !replenish) {
    const goal =
      state.built < 4 && list.find((j) => [build, '把笔记做成图解', '冲印展览照片'].includes(j.name))
    const interests = a === people[0] ? /笔记|听课/ : /拍|投稿/
    const outings = options.filter((j) => j.cost > 0)
    job = goal || outings.find((j) => interests.test(j.name)) || outings[0] || job
  }
  if (job) {
    start(a, job)
    a.history = [...a.history.slice(-3), job.name]
  } else a.wait = 2
}
export function tick(dt, keys) {
  if (runtime.paused || document.hidden) return
  const step = dt * runtime.speed
  const before = state.time
  state.time += step
  if (!campus && Math.floor(before / 36) !== Math.floor(state.time / 36))
    state.orchard = Math.min(6, state.orchard + 1)
  for (const a of people) {
    a.bubble = Math.max(0, a.bubble - step)
    a.acting = Math.max(0, a.acting - step)
    if (runtime.driver === a) walk(a, ...keys, dt)
    if (a.route.length && a.status.startsWith('去找') && near(a, other(a))) {
      a.route = []
      a.status = '等候'
      a.wait = 1
      const b = other(a)
      if (a === runtime.driver && b !== runtime.driver) {
        halt(b)
        b.wait = 9
      }
    }
    if (a.route.length) advance(a, step)
    else a.wait -= step
  }
  if (!busy) {
    const ready = (a) => a !== runtime.driver && !a.route.length && a.wait <= 0
    const a = [people[turn], people[1 - turn]].find(ready)
    if (a) {
      turn = 1 - people.indexOf(a)
      decide(a)
    }
  }
}
export function pause() {
  runtime.paused = !runtime.paused
  runtime.issue = ''
  if (runtime.paused)
    for (const a of people)
      if (a.busy) {
        a.version++
        a.status = '暂停'
      }
  save()
}
if (new URLSearchParams(location.search).get('mode') === 'duo') {
  window.addEventListener('pagehide', save)
  setInterval(() => {
    if (!document.hidden && !runtime.paused) save()
  }, 5000)
}
