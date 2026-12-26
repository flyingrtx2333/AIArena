import { cast } from '../bubble/characters.js'
import { createCast, identity, previewFigures } from './cast.js'
import { createBoard, names, colors, rank } from './board.js'
import {
  createModelPicker,
  createProvidersModal,
  escHtml as esc,
  shortModelName,
  describeModel,
} from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { viewing, replayId } from '/shared/replay.js'

const $ = (id) => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const seats = Object.keys(names)
const picker = createModelPicker()
const providers = createProvidersModal({
  gameLimit: 256,
  onUpdate(models, profiles) {
    Object.assign(status, { models, profiles })
    picks()
  },
})
const usage = createUsageModal({ game: 'junqi', seatColors: colors })
let map,
  board,
  st,
  selected = null,
  legal = {},
  status,
  current,
  setup = false,
  human = true,
  token = ''
let following = true,
  playing = false,
  frameTimer,
  replayFrame,
  noticeTimer,
  choices = {},
  speed = 1,
  busy = false
const cacheKey = 'junqi.session'
const formationKey = 'junqi.formation'
function notice(text) {
  clearTimeout(noticeTimer)
  $('notice').textContent = text
  $('notice').hidden = false
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 3300)
}
async function api(path, body) {
  const res = await fetch(
    '/api/games/junqi/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '读取棋局失败')
  return data
}
async function guard(fn) {
  if (busy) return
  busy = true
  try {
    await fn()
  } catch (e) {
    notice(e.message)
    stop()
  } finally {
    busy = false
  }
}
const modelName = (k) =>
  k === 'local' ? '本地电脑' : shortModelName(describeModel(k, status.models, status.profiles).model)
const phaseName = (seat) => names[seat] + '军'
const position = (i) =>
  i >= 120
    ? '中央'
    : names[seats[Math.floor(i / 30)]] + (map.camps.includes(i) ? '营' : map.bases.includes(i) ? '本部' : '阵')
function eventLine(e) {
  const info = [
    ...e.reveal.map((s) => names[s] + '军亮旗'),
    ...Object.entries(e.out).map(([s, r]) => names[s] + '军' + r),
  ]
  const target = e.enemy ? names[e.enemy] + '军' : position(e.path.at(-1))
  return `<button data-turn="${e.turn}" data-side="${e.seat}" title="查看第 ${e.turn} 步">
    <time>${String(e.turn).padStart(2, '0')}</time>
    <strong>${phaseName(e.seat)}</strong>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 12h17m-5-5 5 5-5 5"/></svg>
    ${target}<span class="${e.enemy ? 'clash' : ''}">${e.outcome}</span>
    ${info.length ? '<small>' + info.join(' · ') + '</small>' : ''}
    </button>`
}
const stage = createCast($('roster'), render)
function player(s) {
  const model = human ? null : current.config.models[s]
  const id = identity(s, model, status.models[model])
  const local = human || model === 'local'
  const label = local ? cast[id].name : modelName(model)
  const role = human ? { A: '我方', B: '敌方', C: '盟友', D: '敌方' }[s] : local ? '本地' : ''
  return { s, id, label, role, local: local && (!human || s !== 'A') }
}
let logMarkup = ''
const legend = `<div class="legend">
  <p><i class="walk"></i>可行军</p><p><i class="attack"></i>可进攻</p>
  <p><i class="line-road"></i>公路</p><p><i class="line-rail"></i>铁路</p>
  <p><i>营</i>行营</p><p><i>本</i>大本营</p>
</div>`

function phaseText() {
  if (human) return '本地试玩'
  const label = !following || current.result ? '复盘' : status.running ? '进行中' : current.latest ? '已暂停' : '待开局'
  return label + ' #' + current.id
}

function render() {
  const last = st.log[0],
    self = st.active === 'A'
  const hint =
    selected === null
      ? ''
      : rank(st.board[selected]) +
        ' · ' +
        (setup ? '再选一枚己方棋子交换' : Object.keys(legal[selected] || {}).length + ' 个可选落点')
  $('human').setAttribute('aria-pressed', human)
  $('watch').setAttribute('aria-pressed', !human)
  $('playback').hidden = human
  $('setup').hidden = $('formation').hidden = !setup
  $('dispatch').hidden = setup
  $('fast').textContent = speed + '×'
  $('play').hidden = !human || setup
  $('last').disabled = !last
  $('phase').textContent = phaseText()
  const limit = human || (following && !current.result) ? st.max_turns : current.latest
  $('counter').textContent = setup ? '25 枚棋子' : `${st.turn} / ${limit} 步`
  $('headline').textContent = st.result
    ? st.result.split(' · ')[0]
    : setup
      ? '南军布阵'
      : human && self
        ? '轮到你行军'
        : phaseName(st.active) + '行动'
  const reason = st.result?.split(' · ')[1]
  $('hint').textContent = !human
    ? status.error || ''
    : st.result
      ? reason || '对方两军已出局'
      : hint ||
        (setup
          ? '点选两枚棋子交换位置'
          : self
            ? '点选棋子，查看行军路线'
            : st.players.A.alive
              ? '等待其他三军行棋'
              : '南军已出局，观战至终局')
  stage.render(st, seats.map(player), setup, human, $('perspective').value)
  document.body.dataset.mode = setup ? 'setup' : human ? 'play' : 'watch'

  $('log-heading').textContent = last ? '行军记录' : '棋盘图例'
  $('peace').textContent = !last ? '' : !human && reason ? reason : '未交战 ' + st.quiet + ' / 70'
  const log = setup ? '' : last ? st.log.map(eventLine).join('') : legend
  if (logMarkup !== log) {
    logMarkup = log
    $('log').innerHTML = log
    $('log').scrollTop = 0
  } else $('log').querySelector('.traced')?.classList.remove('traced')
  $('cast-btn').hidden = !setup
  if (!human) toolbar()
  board.draw(st, selected, st.active === 'A' ? legal : {}, human ? 'A' : $('perspective').value, last, setup)
  if (setup) {
    for (const button of $('formation').children)
      button.setAttribute('aria-pressed', selected !== null && st.board[selected] === 'A' + button.dataset.rank)
    if (selected !== null) {
      for (const i of map.slots) {
        if (valid(i, st.board[selected]) || valid(selected, st.board[i])) {
          document.querySelector(`.cell[data-index="${i}"]`).classList.add('blocked')
        }
      }
    }
  }
}
function pieces() {
  return map.slots.map((i) => st.board[i].slice(1))
}
function valid(i, p) {
  const k = p.slice(1)
  if (k === '旗' && !map.bases.includes(i)) return '军旗只能放在大本营'
  if (k === '地雷' && i < 20) return '地雷只能放在后两排'
  if (k === '炸弹' && i < 5) return '炸弹不能放在第一排'
}
$('formation').onclick = (e) => {
  const target = e.target.closest('[data-rank]')
  if (!target || busy || !setup) return
  const matches = map.slots.filter((i) => st.board[i] === 'A' + target.dataset.rank)
  const next = matches[(matches.indexOf(selected) + 1) % matches.length]
  selected = next === selected ? null : next
  $('notice').hidden = true
  render()
}
function cell(i) {
  if (!human || busy || st.result || st.active !== 'A') return
  $('notice').hidden = true
  const a = selected
  if (i === a) selected = null
  else if (a !== null && legal[a]?.[i]) {
    return guard(() => practice('move', { move: [a, i] }))
  } else if (st.board[i].startsWith('A')) {
    if (setup && a !== null) {
      const error = valid(i, st.board[a]) || valid(a, st.board[i])
      if (error) return notice(error)
      ;[st.board[a], st.board[i]] = [st.board[i], st.board[a]]
      selected = null
    } else if (!setup && !legal[i]) {
      return notice(
        map.bases.includes(i)
          ? '大本营内的棋子不能移动'
          : st.board[i] === 'A地雷'
            ? '地雷不能移动'
            : '这枚棋子无路可走',
      )
    } else selected = i
  } else selected = null
  render()
}
let lastRound = []
function stop() {
  playing = false
  clearTimeout(frameTimer)
}
async function practice(action, data = {}) {
  $('notice').hidden = true
  const result = await api('practice', { action, token, turn: st?.turn, ...data })
  stop()
  selected = null
  human = true
  token = result.token
  try {
    sessionStorage.setItem(cacheKey, token)
  } catch {}
  setup = result.setup
  legal = result.legal
  lastRound = action === 'move' || action === 'continue' ? [st, ...result.frames] : []
  $('last').querySelector('span').textContent = lastRound.length ? '复看本轮' : '查看上步'
  for (const frame of result.frames) {
    const moving = ['move', 'continue'].includes(action)
    if (moving) await board.animate(frame.log[0], reduced.matches ? 0 : 340 / speed)
    st = frame
    render()
    if (moving && !reduced.matches && st.active !== 'A') await new Promise((r) => setTimeout(r, 235 / speed))
  }
}
async function openHuman() {
  if (replayId !== null) {
    location.assign('/games/junqi?play')
    return
  }
  try {
    token = sessionStorage.getItem(cacheKey) || ''
  } catch {}
  if (token)
    try {
      return await practice('resume')
    } catch (e) {
      if (!e.message.includes('过期')) throw e
    }
  return practice('new')
}
$('human').onclick = () => {
  if (!human) guard(openHuman)
}
$('start').onclick = () => guard(() => practice('start', { pieces: pieces() }))
$('restart').onclick = () =>
  guard(() => {
    if (st.result || confirm('放弃当前对局并重新布阵？')) return practice('new')
  })
$('shuffle').onclick = () => guard(() => practice('new'))
$('save').onclick = () =>
  guard(() => {
    localStorage.setItem(formationKey, JSON.stringify(pieces()))
    notice('阵型已保存到本机')
  })
$('restore').onclick = () =>
  guard(() => {
    const saved = JSON.parse(localStorage.getItem(formationKey) || 'null')
    if (
      !Array.isArray(saved) ||
      saved.length !== 25 ||
      saved.slice().sort().join() !== pieces().sort().join() ||
      saved.some((p, j) => valid(map.slots[j], 'A' + p))
    )
      return notice('本机暂无可用阵型')
    map.slots.forEach((i, j) => (st.board[i] = 'A' + saved[j]))
    selected = null
    render()
  })
function trace(event) {
  if (!event) return
  selected = null
  render()
  board.draw(st, null, legal, 'A', event, false)
  const line = $('log').querySelector('[data-turn="' + event.turn + '"]')
  line?.classList.add('traced')
  $('hint').textContent =
    '第 ' +
    event.turn +
    ' 步 · ' +
    phaseName(event.seat) +
    ' · ' +
    position(event.path[0]) +
    ' → ' +
    position(event.path.at(-1)) +
    ' · ' +
    event.outcome
}
$('log').onclick = (e) => {
  const button = e.target.closest('[data-turn]')
  if (!button) return
  const turn = +button.dataset.turn
  if (human) guard(() => trace(st.log.find((e) => e.turn === turn)))
  else seek(turn)
}
$('last').onclick = () =>
  guard(async () => {
    if (!lastRound.length) return trace(st.log[0])
    const saved = st
    selected = null
    try {
      st = lastRound[0]
      render()
      for (const next of lastRound.slice(1)) {
        $('phase').textContent = '本轮回看'
        await new Promise((r) => setTimeout(r, 380))
        await board.animate(next.log[0], reduced.matches ? 0 : 480)
        st = next
        render()
      }
    } finally {
      st = saved
      render()
    }
  })
$('roster').onclick = (e) => {
  const target = e.target.closest('button.portrait')
  if (!target) return
  const side = target.parentElement.dataset.side
  if (human) {
    if (setup && !busy) stage.open(side)
    return
  }
  $('perspective').value = $('perspective').value === side ? '' : side
  render()
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open], .ar-modal:not([hidden])')) return
  if (selected !== null) {
    selected = null
    render()
  } else if ($('viewport').classList.contains('magnified')) $('zoom').click()
})
$('zoom').onclick = () => {
  const open = $('viewport').classList.toggle('magnified')
  $('zoom').setAttribute('aria-pressed', open)
  $('zoom').setAttribute('aria-label', open ? '恢复全盘' : '放大棋盘')
  $('zoom').title = $('zoom').getAttribute('aria-label')
  if (open) {
    const box = $('viewport')
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
    box.scrollTop = human ? box.scrollHeight : (box.scrollHeight - box.clientHeight) / 2
  }
}
$('cast-btn').onclick = () => {
  if (setup && !busy) stage.open('A')
}
$('rules').onclick = () => $('guide').showModal()
$('close').onclick = () => $('guide').close()
$('guide').onclick = (e) => {
  if (e.target === $('guide')) $('guide').close()
}

function toolbar() {
  const controllable = following && !status.spectator && !current.result
  $('toggle').textContent = controllable
    ? status.running
      ? '暂停'
      : st.turn
        ? '继续'
        : '开局'
    : playing || (following && status.running)
      ? '暂停'
      : st.turn === current.latest
        ? '重播'
        : '播放'
  $('toggle').title = $('toggle').textContent
  $('toggle').classList.toggle('pause', $('toggle').textContent === '暂停')
  $('toggle').classList.toggle('command', controllable && !status.running)
  $('toggle').disabled = !controllable && !current.latest && !status.running
  $('prev').disabled = !st.turn
  $('next').disabled = st.turn >= current.latest && (!controllable || status.running)
  $('latest').disabled = st.turn === current.latest && (following || replayId !== null)
  $('scrub').max = current.latest
  if (!$('scrub').matches(':active')) $('scrub').value = st.turn
  $('scrub').disabled = !current.latest
  updateScrub()
  $('speed').textContent = (controllable ? status.speed : speed) + '×'
}
async function sync() {
  status = viewing(await api('status'))
  providers.setProfiles(status.profiles)
  current = status.matches.find((m) => m.id === status.id)
}
async function show(turn, animate = false) {
  const frame = await api(`frame?id=${current.id}&turn=${turn}`)
  if (animate && st && st.turn + 1 === turn) await board.animate(frame.state.log[0], reduced.matches ? 0 : 225 / speed)
  human = setup = false
  selected = null
  legal = {}
  st = frame.state
  render()
}
async function watch() {
  stop()
  await sync()
  following = replayId === null
  await show(following ? current.latest : 0)
  if (!following && !reduced.matches) play()
}
async function control(action, body = {}) {
  if (status.spectator) return
  await api('control', { action, ...body })
  await watch()
}
// Let the current piece land, even if the viewer pauses or seeks mid-flight.
async function seek(turn, live = false) {
  stop()
  await replayFrame
  if (human) return
  return guard(async () => {
    following = live && replayId === null
    await show(Math.max(0, Math.min(turn, current.latest)))
  })
}
function play() {
  stop()
  playing = true
  $('phase').textContent = phaseText()
  toolbar()
  const tick = async () => {
    if (!playing) return
    if (!busy) {
      replayFrame = guard(async () => {
        if (st.turn < current.latest) await show(st.turn + 1, true)
        if (st.turn >= current.latest) {
          stop()
          toolbar()
        }
      })
      await replayFrame
      replayFrame = null
    }
    if (playing) frameTimer = setTimeout(tick, 660 / speed)
  }
  frameTimer = setTimeout(tick, 600 / speed)
}
$('toggle').onclick = async () => {
  if (playing) {
    stop()
    toolbar()
    return
  }
  await replayFrame
  return guard(async () => {
    if (following && !status.spectator && !current.result) return control(status.running ? 'pause' : 'play')
    if (following && status.running) {
      following = false
      render()
      return
    }
    following = false
    if (st.turn >= current.latest) await show(0)
    play()
  })
}
$('watch').onclick = () => {
  if (human) guard(watch)
}
$('prev').onclick = () => seek(st.turn - 1)
$('next').onclick = () => (st.turn < current.latest ? seek(st.turn + 1) : guard(() => control('step')))
$('latest').onclick = () => seek(current.latest, true)
function updateScrub() {
  const slider = $('scrub')
  slider.style.setProperty('--played', (+slider.value / (+slider.max || 1)) * 100 + '%')
  slider.setAttribute('aria-valuetext', '第 ' + slider.value + ' 步')
}
$('scrub').oninput = () => {
  if (playing) {
    const target = $('scrub').value
    stop()
    toolbar()
    $('scrub').value = target
  }
  updateScrub()
}
$('scrub').onchange = () => seek(+$('scrub').value)
const nextSpeed = (n) => (n === 4 ? 1 : n * 2)
$('fast').onclick = () => {
  speed = nextSpeed(speed)
  $('fast').textContent = speed + '×'
}
$('speed').onclick = () =>
  guard(async () => {
    if (following && !status.spectator && !current.result) await control('speed', { speed: nextSpeed(status.speed) })
    else {
      speed = nextSpeed(speed)
      toolbar()
    }
  })
$('perspective').onchange = render
$('usage').onclick = () =>
  guard(async () => {
    const { rows: calls } = await api('calls?id=' + current.id)
    usage.open({ match: current, matches: status.matches, models: status.models, calls })
  })
const history = createMatchHistory({
  game: 'junqi',
  colors,
  status: () => status,
  act: async (action, target) => {
    if (busy) throw Error('请稍候')
    busy = true
    try {
      await control(action, { target })
    } finally {
      busy = false
    }
  },
})
$('btn-matches').onclick = () =>
  guard(async () => {
    await sync()
    history()
  })
function picks() {
  $('picks').innerHTML = seats
    .map((s) => {
      const id = identity(s, choices[s], status.models[choices[s]])
      const avatar = id
        ? `<canvas width="320" height="320" aria-hidden="true" data-actor="${id}"></canvas>`
        : '<span class="unknown" aria-hidden="true">AI</span>'
      return `<button data-pick="${s}" data-side="${s}">${avatar}<strong>${phaseName(s)}</strong>　${esc(modelName(choices[s]))}</button>`
    })
    .join('')
  previewFigures($('picks'))
  $('cost').textContent = Object.values(choices).some((m) => m !== 'local')
    ? '云模型按步调用，可能产生 API 费用。'
    : '全部使用本地电脑'
}
$('btn-new').onclick = () =>
  guard(async () => {
    await sync()
    if (status.running || status.busy) return notice('请先到 AI 观战暂停当前对局')
    choices = Object.fromEntries(seats.map((s) => [s, 'local']))
    $('seed').value = Math.floor(Math.random() * 900000 + 100000)
    $('new-error').textContent = ''
    picks()
    $('new-modal').hidden = false
  })
$('picks').onclick = (e) => {
  const s = e.target.closest('[data-pick]')?.dataset.pick
  if (!s) return
  picker.open({
    title: '选择' + phaseName(s) + '模型',
    current: choices[s],
    models: status.models,
    profiles: status.profiles,
    onManage: () => providers.open(status.profiles),
    pick: (k) => {
      choices[s] = k
      picks()
    },
    pickAll: (k) => {
      for (const s of seats) choices[s] = k
      picks()
    },
    applyAllLabel: '应用到全部四席',
  })
}
$('btn-providers').onclick = () => providers.open(status.profiles)
$('launch').onclick = () =>
  guard(async () => {
    if (!$('seed').reportValidity()) return
    try {
      await control('new', { models: choices, seed: +$('seed').value, max_turns: +$('limit').value })
      $('new-modal').hidden = true
    } catch (e) {
      $('new-error').textContent = e.message
    }
  })
$('new-modal').querySelector('.ar-modal-close').onclick = () => ($('new-modal').hidden = true)
$('new-modal').onclick = (e) => {
  if (e.target === $('new-modal')) e.target.hidden = true
}
async function poll() {
  if (!document.hidden && !busy && st) {
    if (human && !setup && !st.result && !st.players.A.alive) await guard(() => practice('continue'))
    if (!human && replayId === null)
      await guard(async () => {
        const old = current.id
        await sync()
        if (old !== current.id) {
          stop()
          following = true
          await show(current.latest)
        } else if (following && current.latest !== st.turn) await show(current.latest, true)
        else if (!playing) render()
      })
  }
  setTimeout(poll, !human && status?.running ? 450 : 1200)
}
guard(async () => {
  ;[map] = await Promise.all([api('map'), sync()])
  board = createBoard(map, cell)
  if (replayId !== null || (status.running && !location.search.includes('play'))) await watch()
  else await openHuman()
  poll()
})
