import { openingGet, practiceSeed } from '/shared/opening.js'
import { confirmAction } from '/shared/dialog.js'
import { gameReady, gameFailed, waitForFrame, matchPoll, activityLog } from '/shared/game-loading.js'
import { bayCast, joinBay, roomToolbar } from './room.js'
import { logo, portrait as roomPortrait } from '/shared/room-players.js'
import { tycoonDialogue } from './dialogue.js'
import { board, art, coin, colors, die, reduced, highlight } from './board.js'
import { cast, defaults, characterFor, loadActor, pose, portrait, practiceCast } from '../bubble/characters.js'
import { previews, pawn, animateActor } from './pawns.js'
import {
  createProvidersModal,
  createModelPicker,
  describeModel,
  shortModelName,
  escHtml as esc,
} from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { bindScrub, readStatus, createReplayTimer, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'

const $ = (id) => document.getElementById(id)
const seed = () => Math.floor(100000 + Math.random() * 900000)
const money = (n) => n.toLocaleString('en-US')
const house = '<svg viewBox="0 0 24 24"><path d="M3 10 12 3l9 7v11h-7v-7h-4v7H3z"/></svg>'
const usage = createUsageModal({ game: 'tycoon', seatColors: colors })
const picker = createModelPicker()
const providers = createProvidersModal({
  gameLimit: 256,
  onUpdate(models, profiles) {
    Object.assign(status, { models, profiles })
    if(room.active) return room.refresh()
    picks()
  },
})
let status = { matches: [], spectator: true, models: {}, profiles: {} },
  current,
  st,
  moving,
  calls = []
let local = true,
  gameSeed,
  moves,
  classic = false,
  menu,
  rolling = false,
  busy = false,
  speed = 1,
  audio,
  sound = false
let follow = true,
  playing = false,
  version = 0,
  errorTimer
const timer = createReplayTimer()
const usageData = () => ({ match: current, matches: status.matches, models: status.models, calls })
const refreshLog = activityLog('tycoon', () => usage.update(usageData()))
// Keep failure markers visible on the board without opening the usage panel.
const deferLog = () => replayId > 0 && !current.usage.failed
async function ensureLog() {
  if (deferLog() && current.usage.count > calls.length)
    await waitForFrame(refreshLog(current.id, calls, current.usage.count))
}
const team = {},
  names = {}
let skins = defaults
try {
  skins = practiceCast(localStorage.getItem('tycoon.character') || localStorage.getItem('bubble.character'))
} catch {}
const time = (ms) => new Promise((resolve) => setTimeout(resolve, reduced.matches ? 0 : ms / speed))

const replayFrames = replayWindow((id, turn) => api('frame?id=' + id + '&turn=' + turn), {
  game: 'tycoon', speed: () => speed,
})
async function api(path, body) {
  const res = await (body ? fetch : openingGet)(
    '/api/games/tycoon/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: path.startsWith('frame?') ? 'default' : 'no-store' },
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '无法读取对局 · ' + res.status)
  return data
}
function notice(text) {
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(errorTimer)
  errorTimer = setTimeout(() => {
    $('notice').hidden = true
  }, 5000)
}
function guarded(fn) {
  return async (...args) => {
    try {
      await fn(...args)
    } catch (e) {
      notice(e.message)
    }
  }
}
function chime(notes) {
  if (!sound) return
  notes.forEach((hz, i) => {
    const tone = audio.createOscillator(),
      gain = audio.createGain(),
      t = audio.currentTime + i * 0.08
    tone.frequency.value = hz
    gain.gain.setValueAtTime(0.065, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2)
    tone.connect(gain).connect(audio.destination)
    tone.start(t)
    tone.stop(t + 0.22)
  })
}
$('sound').onclick = guarded(async () => {
  audio ??= new AudioContext()
  await audio.resume()
  sound = !sound
  $('sound').setAttribute('aria-pressed', String(sound))
  chime([660, 880])
})

function actor(s, model) {
  return (model !== 'local' && characterFor(model, status.models[model])) || defaults[s]
}
function playerName(s) {
  if (room.data) return room.people[s].name
  const key = local ? 'local' : current.config.models[s]
  const name =
    key === 'local' ? cast[team[s]].name : shortModelName(describeModel(key, status.models, status.profiles).model)
  return local && s === 'A' ? '你 · ' + name : name
}
function avatar(canvas, seat, id, whole = false) {
  previews().then(() => {
    if (!canvas.isConnected) return
    const c = canvas.getContext('2d')
    const size = canvas.width
    c.clearRect(0, 0, size, size)
    c.imageSmoothingQuality = 'high'
    pawn(c, id, seat, size / 2, size * (whole ? 0.98 : 1.52), size * (whole ? 0.9 : 1.56))
  })
}

function rankings(acting = st.active) {
  const order = [...st.seats].sort((a, b) => st.players[b].score - st.players[a].score)
  const high = st.players[order[0]].score
  $('players').innerHTML = order
    .map((s) => {
      const p = st.players[s],
        name = esc(names[s])
      const leader = p.score === high && high > st.players[order[1]].score
      const progress = high ? (100 * p.score) / high : 0
      const active = acting === s
      const sub = !p.alive
        ? '已破产'
        : st.winner === s
          ? '首富'
          : active
            ? local && s === (room.data?.me || 'A')
              ? '你的回合'
              : '本回合'
            : st.board[p.pos].name
      return `<button data-seat="${s}" class="player ${leader ? 'leader' : ''} ${active ? 'current' : ''} ${p.alive ? '' : 'out'}" style="--seat:${colors[s]};--wealth:${progress}%" title="${name} · 现金 ${p.cash} · 地产 ${p.plots} · 顺风券 ${p.tickets}${p.shield ? ' · 免租保护' : ''}">
      <span class="avatar"><canvas width="184" height="184" aria-hidden="true"></canvas><i>${room.data ? (room.people[s].human ? s===room.data.me ? '我' : '友' : logo(room.people[s])) : s}</i></span>
      <span class="stats"><span class="identity"><b>${name}</b></span>
      <span class="holding">${coin}${money(p.cash)}${house}${p.plots}</span></span>
      <span class="total"><b>${money(p.score)}</b><small>${sub}</small></span>
      <span class="wealth" aria-hidden="true"></span></button>`
    })
    .join('')
  for (const button of $('players').children) {
    const s = button.dataset.seat
    avatar(button.querySelector('canvas'), s, team[s])
  }
}
function commentary() {
  if (room.data) return text=>text
  return tycoonDialogue(st.seats, team, local ? null : current.config.models)
}
function ledger() {
  const speak = commentary()
  $('ledger').querySelector('h2').textContent = st.log.length ? '行动记录' : '航线'
  $('log').innerHTML = st.log.length
    ? st.log
        .map((e) => {
          const failed = !local && calls.find((row) => row.turn === e.turn)?.failed
          return `<div class="entry">${room.data ? roomPortrait(room.people[e.seat]) : `<i class="letter" style="--seat:${colors[e.seat]}">${e.seat}</i>`}
      ${die(e.die)}<span><b>${room.data ? esc(names[e.seat])+' · ' : ''}${st.board[e.pos].name}</b>${e.boost ? ' · 顺风' : ''}
      <small>${esc(speak(e.text))}${failed ? ' · 本地接管' : ''}</small></span>
      <strong class="${e.delta > 0 ? 'plus' : ''}">${e.delta > 0 ? '+' : ''}${e.delta ? money(e.delta) : ''}</strong></div>`
        })
        .join('')
    : `<div class="routes"><div><i></i><b>外圈</b>28 格<span>启航港 ＋360</span></div>
       ${st.board.length > 28 ? '<div><i></i><b>内圈</b>16 格<span>珍珠港 ＋200</span></div>' : ''}</div>`
  $('log').scrollTop = 0
}
function showTurn(seat) {
  const badge = $('turn-face')
  badge.hidden = !seat
  if (!seat) return
  badge.style.setProperty('--seat', colors[seat])
  const canvas = badge.querySelector('canvas')
  avatar(canvas, seat, team[seat])
  $('turn-reserve').textContent = st.players[seat].tickets
  $('turn-shield').toggleAttribute('hidden', !st.players[seat].shield)
}
function render(state, ms = 0) {
  st = state
  const roomTeam=room.data && bayCast(room.people)
  for (const s of st.seats) {
    team[s] = roomTeam ? roomTeam[s] : local ? skins[s] : actor(s, current.config.models[s])
    names[s] = playerName(s)
  }
  $('round').innerHTML = `第 <strong>${st.round}</strong> / ${st.rounds} 轮`
  showTurn(ms && !reduced.matches ? st.log[0].seat : st.active || st.winner)
  board(st, team, ms)
  $('prize').hidden = !st.winner
  if (st.winner) {
    const seat = st.winner,
      id = team[seat]
    loadActor(id).then(() => portrait($('champion'), id, seat, pose('win')))
    $('prize').style.setProperty('--delay', (reduced.matches ? 0 : ms) + 'ms')
  }
  moving = ms && !reduced.matches && st.log[0]
  rankings(moving ? moving.seat : st.active)
  if (moving)
    setTimeout(() => {
      if (state !== st) return
      moving = null
      showTurn(st.active || st.winner)
      rankings()
      if (!local || room.data) toolbar()
    }, ms)
  ledger()
  toolbar()
  gameReady()
  if (ms) {
    const e = st.log[0]
    chime(st.result ? [523, 659, 784, 1047] : e.fee ? [493, 330] : e.cost ? [784, 1046] : [660])
  }
}
function action(id, text, dice) {
  return `<button id="${id}" class="primary-btn">${dice ? die(dice) : ''}${text}</button>`
}
function toolbar() {
  if (room.data) return roomToolbar(room.data,moving,action,die)
  $('cast').hidden = !local
  $('cast').disabled = busy
  $('btn-new').hidden = status.spectator
  $('btn-new').disabled = !!(status.running || status.busy || busy)
  $('btn-matches').hidden = !current || (local && !status.matches.some((m) => m.latest))
  const joined = status.joinedRoom && replayId === null
  $('practice').hidden = !joined && !status.canCreateRooms && status.spectator && local && !current?.latest && !status.running && !status.busy
  $('practice').textContent = joined ? '返回对局' : local && status.spectator && !status.canCreateRooms ? '返回赛事' : '真人 VS AI'
  $('practice').disabled = busy
  $('transport').hidden = local
  $('btn-speed').textContent = speed + '×'
  if (!local) {
    $('scrub').dataset.playing = String(!!playing)
    $('scrub').max = current.latest
    $('scrub').value = st.turn
    $('btn-prev').disabled = $('btn-first').disabled = !st.turn
    $('btn-step').disabled =
      st.turn === current.latest && (status.spectator || !!st.result || status.running || status.busy)
    $('btn-live').disabled = st.turn === current.latest && (follow || replayId !== null)
    $('mode').textContent = (follow ? '赛事' : '回放') + ' #' + current.id + ' · ' + st.turn + '/' + st.max_turns
  }
  if (local && (busy || rolling)) return
  const buttons = $('controls')
  let title = '',
    html
  if (st.result) {
    title = st.winner ? `${names[st.winner]} 胜出 · ${money(st.players[st.winner].score)}` : '资产持平 · 平局'
    html = local ? action('again', '再来一局') : action('btn-play', '重播')
  } else if (local) {
    const pos = st.players.A.pos
    title = (pos < 28 ? '外圈' : '内圈') + ' · ' + st.board[pos].name
    html = action('roll', '掷骰子', 5)
  } else {
    const running = playing || (follow && status.running)
    const seat = moving ? moving.seat : st.active
    const pos = st.players[seat].pos
    title = commentary()(seat) + ' · ' + (pos < 28 ? '外圈' : '内圈') + ' · ' + st.board[pos].name
    html =
      (moving ? die(moving.die) : '') +
      action('btn-play', running ? '暂停' : !follow || status.spectator ? '播放' : st.turn ? '继续对局' : '开始对局')
  }
  $('banner').textContent = title
  if (buttons.dataset.markup !== html || !buttons.firstElementChild) {
    buttons.innerHTML = html
    buttons.dataset.markup = html
  }
  if ($('btn-play')) $('btn-play').disabled = status.spectator && !current.latest
}

function stop() {
  playing = false
  timer.cancel()
}
function practiceURL(seed, trail) {
  return 'practice?seed=' + seed + '&moves=' + trail + (classic ? '&map=classic' : '')
}
async function startPractice(fresh = false) {
  let s = fresh ? seed() : practiceSeed,
    trail = ''
  classic = false
  if (!fresh) {
    try {
      const saved = JSON.parse(sessionStorage.getItem('tycoon.trail'))
      if (Number.isInteger(saved?.seed) && /^[A-H]{0,20}$/.test(saved.moves)) {
        s = saved.seed
        trail = saved.moves
        classic = !!trail && saved.map !== 'islands'
      }
    } catch {}
  }
  let data
  try {
    data = await api(practiceURL(s, trail))
  } catch (error) {
    if (!trail || !error.message.includes('无效')) throw error
    return startPractice(true)
  }
  stop()
  version++
  local = true
  busy = rolling = false
  gameSeed = s
  moves = trail
  menu = data.choices
  $('deal').hidden = true
  $('console').hidden = false
  classic = data.frames.at(-1).state.board.length === 28
  render(data.frames.at(-1).state)
  saveTrail()
}
function saveTrail() {
  try {
    sessionStorage.setItem(
      'tycoon.trail',
      JSON.stringify({ seed: gameSeed, moves, map: classic ? 'classic' : 'islands' }),
    )
  } catch {}
}
function offer(boost, cross = false) {
  const me = st.players[room.data?.me || 'A']
  const [key, trade] = cross ? (boost ? 'GH' : 'EF') : boost ? 'CD' : 'AB'
  const route = menu[key],
    buy = menu[trade],
    site = st.board[route.pos]
  const facts = []
  const reward = route.reward ?? route.lap * 360
  if (reward) facts.push('过港 +' + reward)
  if (route.shield) facts.push('免租保护')
  if (route.fee) facts.push(`付租给 ${esc(names[site.owner])} −${route.fee}`)
  if (site.detail) facts.push(site.detail)
  const balance = buy ? st.players[st.active].cash + reward - route.fee - buy.cost : null
  if (buy) {
    const rent = site.owner === st.active ? `${site.rent} → ${buy.rent}` : buy.rent
    facts.push((buy.pair ? '连街双租 ' : '租金 ') + rent)
  } else if (site.price && !site.owner) facts.push('现金不足')
  if (route.fee > me.cash + reward) facts.push('<em>现金不足，将清算</em>')
  const routeButton = (value, label) =>
    `<button class="route" data-boost="${+value}" aria-pressed="${value === boost}">${label}</button>`
  const inner = me.pos >= 28
  const branch = menu.E || menu.G
  const crossing = branch
    ? `<div class="choices crossing">
    <button class="route" data-cross="0" aria-pressed="${!cross}">沿${inner ? '内' : '外'}圈走</button>
    <button class="route" data-cross="1" aria-pressed="${cross}">过桥到${inner ? '外' : '内'}圈${menu.E ? '' : ' · 用券'}</button>
  </div>`
    : ''
  $('console').hidden = true
  $('deal').hidden = false
  $('deal').innerHTML = `<div class="choices">${die(route.die)}
     ${routeButton(false, '前进 ' + route.die + ' 格')}${menu.C ? routeButton(true, '用券走 ' + menu.C.steps + ' 格（余' + me.tickets + '）') : ''}</div>
${crossing}
    <div class="offer">${art(site.icon)}<div><strong>${route.pos >= 28 ? '内圈' : '外圈'} · ${site.name}</strong>
    <p>${facts.join(' · ') || '你的地产'}</p></div>
    ${buy ? `<div class="balance"><small>成交后现金</small><b>${coin} ${money(balance)}</b></div>` : ''}</div>
    <footer><button data-key="${key}" class="${buy ? '' : 'buy'}">${buy ? (route.fee ? '只付租金' : '路过') : '确认前进'}</button>
    ${buy ? `<button data-key="${trade}" class="buy">${buy.action} ${coin} ${buy.cost}</button>` : ''}</footer>`
  highlight(route)
}
// Faces in each opposite pair sum to seven. Roll the chosen face forward
// to show the actual game result, also announced by the small die in the dock.
async function toss(n) {
  if (reduced.matches) return
  const faces = [
    [0, 0],
    [0, 90],
    [90, 0],
    [-90, 0],
    [0, -90],
    [0, 180],
  ]
  const group = document.createElement('div')
  group.id = 'toss'
  group.setAttribute('aria-hidden', 'true')
  group.style.setProperty('--time', 860 / speed + 'ms')
  group.innerHTML = '<div>' + faces.map((_, i) => die(i + 1)).join('') + '</div>'
  faces.forEach(([a, b], i) => {
    group.firstChild.children[i].style.transform = `rotateX(${a}deg) rotateY(${b}deg) translateZ(.492em)`
  })
  const [a, b] = faces[n - 1]
  group.firstChild.style.setProperty('--face', `rotateY(${-b}deg) rotateX(${-a}deg)`)
  $('bay').append(group)
  await time(860)
  group.remove()
}
$('controls').onclick = guarded(async (e) => {
  const id = e.target.closest('button')?.id
  if (busy || !id || (room.data && !room.data.prompt)) return
  if (id === 'btn-play') return toggle()
  if (id === 'again') return startPractice(true)
  if (id !== 'roll' || rolling) return
  rolling = true
  animateActor(team[room.data?.me || 'A'])
  const v = version
  chime([400, 520, 460, 740])
  $('controls').dataset.markup = ''
  $('controls').innerHTML = die(menu.A.die, true)
  await toss(menu.A.die)
  if (v === version) offer(false)
})
$('deal').onclick = guarded(async (e) => {
  const button = e.target.closest('button')
  if (!button || busy) return
  const boosted = $('deal').querySelector('[data-boost="1"][aria-pressed=true]')
  const crossing = $('deal').querySelector('[data-cross="1"][aria-pressed=true]')
  if (button.dataset.cross) {
    const cross = button.dataset.cross === '1'
    return offer(!!boosted || (cross && !menu.E), cross)
  }
  if (button.dataset.boost) {
    const boost = button.dataset.boost === '1'
    return offer(boost, !!crossing && !!menu[boost ? 'G' : 'E'])
  }
  const key = button.dataset.key
  if(room.data) {
    busy=true
    try { await room.act(key) } finally { busy=false }
    return
  }
  busy = true
  toolbar()
  try {
    const data = await api(practiceURL(gameSeed, moves + key))
    moves += key
    saveTrail()
    menu = data.choices
    $('deal').hidden = true
    $('console').hidden = false
    for (const frame of data.frames) {
      const event = frame.events[0]
      const ms = 620 + event.steps * 126
      $('controls').innerHTML = die(event.die, true)
      const speak = commentary()
      $('banner').textContent =
        speak(event.seat) + ' · ' + frame.state.board[event.pos].name + ' · ' + speak(event.text)
      render(frame.state, ms / speed)
      await time(ms + 300)
    }
    rolling = false
  } finally {
    busy = false
    toolbar()
  }
})

// A replay URL is always read-only, including for the owner.
let controlling = false
async function seek(turn, animate = false) {
  const v = ++version
  const data = await waitForFrame(replayFrames.read(current.id, turn))
  if (v !== version || local) return
  render(data.state, animate ? 840 / speed : 0)
}
async function sync(enter = false) {
  const v = version
  const data = await readStatus(() => api('status'))
  if (v !== version) return
  status = viewing(data)
  providers.setProfiles(status.profiles)
  const changed = current?.id !== status.id
  current = status.matches.find((m) => m.id === status.id)
  if (changed) calls = []
  if (status.error) notice(status.error)
  if (local && !enter) {
    toolbar()
    return
  }
  if (!st && replayId === null && !status.busy && !status.running && !status.joinedRoom) return startPractice()
  if (changed || enter) {
    stop()
    local = rolling = false
    follow = replayId === null
    speed = follow ? status.speed : 1
    $('deal').hidden = true
    $('console').hidden = false
    await seek(follow ? current.latest : replayTurn(current.latest))
    if (!follow && !reduced.matches && !replayPaused && replayTurn(current.latest) < current.latest) play()
  } else if (follow && st.turn !== current.latest) {
    speed = status.speed
    await seek(current.latest, st.turn + 1 === current.latest)
  } else toolbar()
  if (local || !st) return
  if (!deferLog() && current.usage.count > calls.length) {
    const id = current.id
    const result = await api('calls?id=' + id + '&after=' + (calls.at(-1)?.seq || 0))
    if (current.id !== id || local) return
    calls.push(...result.rows)
    if (result.rows.some((r) => r.failed)) ledger()
  }
  usage.update(usageData())
}
const poll = matchPoll(async () => {
  if (room.active || controlling || busy || document.hidden) return
  try {
    await sync(!st)
  } catch (e) {
    gameFailed()
    notice(e.message)
  }
}, () => {
  if (room.active || (st && replayId !== null)) return 0
  if (!st) return 1450
  if (local) return 10000
  return status.running || status.busy ? 175 : current?.result ? 10000 : 1450
})
async function control(action, args = {}) {
  if (controlling || status.spectator) return
  controlling = true
  version++
  try {
    await api('control', { action, ...args })
    stop()
    follow = true
    await sync(local || ['select', 'resume', 'new'].includes(action))
  } finally {
    controlling = false
  }
}
async function manual(turn, live = false) {
  stop()
  follow = live && replayId === null
  if (controlsSpeed()) speed = status.speed
  await seek(Math.max(0, Math.min(current.latest, turn)))
}
function play() {
  stop()
  playing = true
  replayFrames.warm(current.id, st.turn + 1, current.latest)
  follow = false
  toolbar()
  async function tick() {
    if (!playing) return
    try {
      if (st.turn < current.latest) await seek(st.turn + 1, true)
      if (st.turn >= current.latest) {
        stop()
        toolbar()
      }
      if (playing) replayFrames.warm(current.id, st.turn + 1, current.latest)
      if (playing) timer.schedule(tick, 1180 / speed)
    } catch (e) {
      stop()
      toolbar()
      notice(e.message)
    }
  }
  timer.schedule(tick, 650 / speed)
}
async function toggle() {
  if (playing) {
    stop()
    toolbar()
    return
  }
  if (follow && !status.spectator && !current.result) return control(status.running ? 'pause' : 'play')
  if (follow && status.running) {
    follow = false
    toolbar()
    return
  }
  if (st.turn >= current.latest) await manual(0)
  play()
}
$('btn-first').onclick = guarded(() => manual(0))
$('btn-prev').onclick = guarded(() => manual(st.turn - 1))
$('btn-step').onclick = guarded(() => (st.turn < current.latest ? manual(st.turn + 1) : control('step')))
$('btn-live').onclick = guarded(() => manual(current.latest, true))
bindScrub($('scrub'), guarded(turn => manual(turn)), stop)
const controlsSpeed = () => !local && follow && !status.spectator && !current.result
bindSpeedMenu($('btn-speed'), () => speed, guarded(async (next) => {
  timer.rescale(speed, next)
  speed = next
  if (controlsSpeed()) await control('speed', { speed })
  toolbar()
}), () => controlsSpeed() ? liveRates : replayRates)
const room=joinBay({
  picker,notice,manage:guarded(async()=>providers.open((await api('status')).profiles)),
  exit:poll,
  show(state,ms){
    stop()
    version++
    local=true
    busy=rolling=false
    menu=room.data.prompt?.routes
    render(state,ms)
  }
})
$('practice').onclick = guarded(async () => {
  if (replayId === null && (!status.spectator || status.canCreateRooms || status.joinedRoom)) return room.open()
  if (!local) return startPractice()
  await sync(true)
})
$('btn-usage').onclick = async () => {
  await ensureLog()
  usage.open(usageData())
}
$('btn-matches').onclick = createMatchHistory({
  game: 'tycoon',
  colors,
  status: () => status,
  act: (action, target) => control(action, { target }),
})
let choices
function picks() {
  const seats = [...'ABCD'].slice(0, +$('nm-count').value)
  $('picks').innerHTML = seats
    .map(
      (s) =>
        `<button class="ar-btn" data-pick="${s}"><canvas width="120" height="120" aria-hidden="true"></canvas>${s} · <span>${esc(describeModel(choices[s], status.models, status.profiles).model)}</span></button>`,
    )
    .join('')
  for (const b of $('picks').children) {
    const s = b.dataset.pick
    avatar(b.querySelector('canvas'), s, actor(s, choices[s]))
  }
}
$('btn-providers').onclick = () => providers.open(status.profiles)
$('btn-new').onclick = () => {
  choices = Object.fromEntries([...'ABCD'].map((s) => [s, 'local']))
  $('nm-seed').value = seed()
  $('new-error').textContent = ''
  picks()
  $('new-modal').hidden = false
}
$('nm-count').onchange = picks
$('picks').onclick = (e) => {
  const s = e.target.closest('[data-pick]')?.dataset.pick
  if (s)
    picker.open({
      title: '为 ' + s + ' 位选择模型',
      models: status.models,
      profiles: status.profiles,
      current: choices[s],
      owner: !status.spectator,
      onManage: () => providers.open(status.profiles),
      pick: (key) => {
        choices[s] = key
        picks()
      },
      pickAll: (key) => {
        for (const seat of 'ABCD') choices[seat] = key
        picks()
      },
      applyAllLabel: '应用到全部选手',
    })
}
$('btn-start-match').onclick = async () => {
  const field = $('nm-seed')
  if (!field.reportValidity()) return
  $('btn-start-match').disabled = true
  $('btn-start-match').setAttribute('aria-busy', 'true')
  const count = +$('nm-count').value
  const models = Object.fromEntries([...'ABCD'].slice(0, count).map((s) => [s, choices[s]]))
  try {
    await control('new', { models, seed: +field.value, max_turns: count * +$('nm-rounds').value })
    $('new-modal').hidden = true
  } catch (e) {
    $('new-error').textContent = e.message
  } finally {
    $('btn-start-match').disabled = false
    $('btn-start-match').removeAttribute('aria-busy')
  }
}
for (const id of ['new-modal', 'matches-modal']) {
  const modal = $(id)
  modal.querySelector('.ar-modal-close').onclick = () => {
    modal.hidden = true
  }
  modal.onclick = (e) => {
    if (e.target === modal) modal.hidden = true
  }
}
function sheet(title, content) {
  if (playing) {
    stop()
    toolbar()
  }
  $('sheet-title').textContent = title
  $('sheet-body').innerHTML = content
  if (!$('sheet').open) $('sheet').showModal()
}
$('close').onclick = () => $('sheet').close()
$('cast').onclick = () => {
  if (!st || busy) return
  sheet(
    '选择你的棋子',
    '<div id="figures">' +
      Object.entries(cast)
        .map(
          ([id, entry]) =>
            `<button data-actor="${id}" aria-pressed="${id === skins.A}"><canvas width="160" height="160" aria-hidden="true"></canvas>${esc(entry.name)}</button>`,
        )
        .join('') +
      '</div>',
  )
  for (const b of $('figures').children) {
    const id = b.dataset.actor
    avatar(b.querySelector('canvas'), 'A', id, true)
    b.onclick = () => {
      skins = practiceCast(id)
      try {
        localStorage.setItem('tycoon.character', id)
      } catch {}
      $('sheet').close()
      render(st)
    }
  }
}
$('sheet').onclick = (e) => {
  if (e.target === $('sheet')) $('sheet').close()
}
$('sites').onclick = (e) => {
  const idx = e.target.closest('[data-pos]')?.dataset.pos
  if (!idx) return
  inspectSite(Number(idx))
}
function inspectSite(idx) {
  const t = st.board[idx]
  const pairIndex = st.board.findIndex((x) => x.icon === t.icon && x !== t)
  const pair = st.board[pairIndex]
  const bridge = st.bridges?.[idx]
  const owner = (lot) => (lot.owner ? esc(names[lot.owner]) : '在售')
  const summary = t.owner ? `${owner(t)} · ${t.level} 级` : '在售'
  const facts = t.price
    ? `<strong>${summary}</strong><div>地价 ${coin} ${t.price}</div><div>升级 ${coin} ${t.price / 2}</div>`
    : `<strong>${idx >= 28 ? '内圈' : '外圈'}</strong><div>${t.detail}</div>`
  const rents = !t.price
    ? ''
    : `<table class="rents">
    <thead><tr><th>等级</th><th>租金</th><th>连街双租</th></tr></thead>
    <tbody>${[40, 85, 145]
      .map((rate, i) => {
        const active = t.level === i + 1
        const rent = (rate * t.price) / 100
        return `<tr class="${active ? 'held' : ''}"><th scope="row">${i + 1} 级</th>
      <td class="${active && !t.pair ? 'earning' : ''}">${Math.floor(rent)}</td>
      <td class="${active && t.pair ? 'earning' : ''}">${Math.floor(rent * 2)}</td></tr>`
      })
      .join('')}</tbody></table>
    <button class="neighbour" id="pair" data-site="${pairIndex}">${art(pair.icon)}
      <span>同街区<b>${pair.name}</b></span>
      <strong>${owner(pair)}</strong>
      <svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
    </button>`
  sheet(
    t.name,
    `<div class="landscape" style="--flag:${colors[t.owner] || '#226688'}">${art(t.icon)}<div>${facts}</div></div>` +
      rents +
      (bridge != null
        ? `<p><b>单向桥</b>　可走一格到${bridge >= 28 ? '内圈' : '外圈'}的${st.board[bridge].name}</p>`
        : ''),
  )
  if ($('pair'))
    $('pair').onclick = () => {
      inspectSite(pairIndex)
      $('pair').focus({ preventScroll: true })
    }
}
$('players').onclick = async (e) => {
  const s = e.target.closest('[data-seat]')?.dataset.seat
  if (!s) return
  if (!local && !room.data) await ensureLog()
  const p = st.players[s]
  const deeds = st.board
    .filter((t) => t.owner === s)
    .map(
      (t) =>
        `<div class="deed"><b>${t.name}</b><span>${t.level} 级 ${t.pair ? '· 连街' : ''}</span>租金 ${t.rent}</div>`,
    )
    .join('')
  const speak = commentary()
  const history = local
    ? ''
    : calls
        .filter((c) => c.turn <= st.turn && c.seat === s)
        .reverse()
        .map((c) => `<p>第 ${c.turn} 步　${esc(c.failed || speak(c.thought) || c.response || '已行动')}</p>`)
        .join('')
  const model = room.data ? esc(room.people[s].detail || '真人玩家') : local
    ? s === 'A'
      ? '真人玩家'
      : '本地对手'
    : current.config.models[s] === 'local'
      ? '本地引擎'
      : esc(current.config.models[s])
  sheet(
    names[s],
    `<p>${model}　总资产 <b>${p.score}</b></p>
    <p>现金 ${p.cash}　累计收租 ${p.income}</p>
    <p>顺风券 × ${p.tickets}${p.shield ? '　免租保护' : ''}　地产 ${p.plots} 处</p>${deeds}${history}`,
  )
}
$('rules').onclick = () => {
  sheet(
    '海湾大富翁',
    `<p><b>环岛航行</b>　从启航港顺时针走，掷骰后可用一张顺风券多走一格。经过启航港领 360 金币和一张券，最多存三张。</p>
    ${st.board.length > 28 ? '<p><b>双环选路</b>　米白色为外圈，薄荷绿为内圈。掷骰后，金线上的数字标出每一步。经过拿铁街、海洋馆可转入内圈，经过云端桥、珊瑚桥可返回外圈。过桥走一格，每次最多转向一次。经过内圈珍珠港领 200 和一张券，正好停靠再领 80。</p>' : '<p>本局沿用经典单环地图。新开局可体验双环地图。</p>'}
    <p><b>镜头</b>　跟随视角自动切换到行动棋子。拖动旋转，滚轮或加减号缩放，点全景查看整座岛。</p>
    <p><b>地产经营</b>　停在空地可以买下，再次到访可花一半地价升级，最高三级。拥有同一街区两处地产时，整条街租金翻倍。点击地块查看地契。</p>
    <p><b>收购与免租</b>　停在对手地盘要付租，免租保护自动生效一次。未连街的一级地产可再付 1.5 倍地价向原主收购。</p>
    <p><b>决胜</b>　资金不足按价值从低到高六折卖地，仍欠款则破产。独自存活或 ${st.rounds} 轮后总资产最高者获胜。总资产为现金加地价及升级费，收购溢价不计入。</p>
    ${room.data ? '' : `<p>当前种子 ${st.seed} · ${local ? '试玩不计入战绩' : '每轮按 ' + st.order.map(s => esc(commentary()(s))).join(' → ') + ' 行动'}</p>`}` +
      (local && !room.data && !busy ? '<button class="primary-btn" id="restart">重新开局</button>' : ''),
  )
  if ($('restart'))
    $('restart').onclick = guarded(async () => {
      if (moves && !st.result && !await confirmAction({
        title: '重新开局？', message: '本标签页的试玩进度将被替换。', action: '重新开局',
      })) return
      $('sheet').close()
      await startPractice(true)
    })
}
window.addEventListener('keydown', (e) => {
  if ($('sheet').open || (room.data && !room.data.prompt)) return
  const modal = [...document.querySelectorAll('.ar-modal:not([hidden])')].at(-1)
  if (modal) {
    if (e.key === 'Escape') modal.querySelector('.ar-modal-close')?.click()
    return
  }
  if (e.code === 'Space' && !e.repeat && e.target === document.body) {
    e.preventDefault()
    if ($('deal').hidden) $('controls').querySelector('button')?.click()
  }
})
if (room.requested && replayId===null) room.open()
else poll()
