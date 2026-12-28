import { gameReady, gameFailed, waitForFrame, matchPoll, activityLog } from '/shared/game-loading.js'
import { speakerText } from '/shared/model-names.js'
import { colors, sprite } from './art.js'
import { bot, create, depth, possible, step } from './practice.js'
import { paint, pawnHeight } from './stage.js'
import { cast, characterFor, defaults, loadActor, pose, portrait, practiceCast, sizePawns } from './characters.js'
import { createDressingRoom } from './dressing-room.js'
import { createProvidersModal, createModelPicker, describeModel, shortModelName, escHtml as esc } from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { bindScrub, readStatus, createReplayTimer, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'

const $ = id => document.getElementById(id)
const board = $('board'), ctx = board.getContext('2d')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const team = {}
let skins = defaults
try { skins = practiceCast(localStorage.getItem('bubble.character')) } catch {}
const labels = { R: '向右', L: '向左', U: '向上', D: '向下', S: '停留' }
const items = { shield: '护盾', capacity: '容量', reach: '射程' }
const base = '/api/games/bubble/'
const seed = () => Math.floor(100000 + Math.random() * 900000)
let status = { matches: [], spectator: true, models: {}, profiles: {}, streams: {} }
let current, frame, prev, calls = [], cache = new Map(), playWidth
let mode = 'loading', follow = true, playing = false, speed = 1, turnAt = 0, lastDraw = 0
const timer = createReplayTimer()
let serial = 0, request = 0, pending = false, hints = true, audio, enabled = false
let queued = '', drop = false, held = new Map(), infoSeat, errorTimer
const practice = () => mode === 'practice'
const match = () => mode === 'match'
const latest = () => match() ? current.latest : cache.size - 1
const owner = () => match() && !status.spectator
const tempo = () => (practice() ? 310 : match() ? 1000 : 550) / speed
const usage = createUsageModal({ game: 'bubble', seatColors: colors })
const usageData = () => ({ match: current, matches: status.matches, models: status.models, calls })
const refreshLog = activityLog('bubble', () => usage.update(usageData()))
// Keep failure markers visible on the board without opening the usage panel.
const deferLog = () => replayId > 0 && !current.usage.failed
async function ensureLog() {
  if (deferLog() && current.usage.count > calls.length)
    await waitForFrame(refreshLog(current.id, calls, current.usage.count))
}
const picker = createModelPicker()
const providers = createProvidersModal({
  gameLimit: 256,
  onUpdate(models, profiles) { Object.assign(status, { models, profiles }); renderPicks() },
})
function notice(text) {
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(errorTimer)
  errorTimer = setTimeout(() => { $('notice').hidden = true }, 4500)
}
const replayFrames = replayWindow((id, turn) => api('frame?id=' + id + '&turn=' + turn), {
  game: 'bubble', speed: () => speed, maxFrames: 8,
})
async function api(path, body) {
  const res = await fetch(base + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: path.startsWith('frame?') ? 'default' : 'no-store' })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '无法读取对局 · ' + res.status)
  return data
}
function sound(events) {
  if (!enabled || !audio) return
  const tones = { plant: [360, 640], burst: [240, 55], pickup: [660, 1180], guard: [510, 930], ko: [320, 90], tide: [125, 220] }
  for (const type of new Set(events.map(e => e.type))) {
    if (!tones[type]) continue
    const [from, to] = tones[type], t = audio.currentTime
    const osc = audio.createOscillator(), gain = audio.createGain()
    osc.type = type === 'burst' ? 'triangle' : 'sine'
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + .18)
    gain.gain.setValueAtTime(.09, t)
    gain.gain.exponentialRampToValueAtTime(.001, t + .23)
    osc.connect(gain).connect(audio.destination)
    osc.start(t)
    osc.stop(t + .25)
  }
}
function resize() {
  const scale = Math.min(devicePixelRatio, 2)
  const sidebars = $('seats').clientHeight === board.clientHeight
  const touchSides = $('pads').offsetHeight && getComputedStyle($('pads')).position === 'absolute'
  playWidth = touchSides ? board.clientWidth - 246 : sidebars ? board.clientWidth * .636 : board.clientWidth
  const seatWidth = $('seats').querySelector('.actor')?.clientWidth || 0
  sizePawns(pawnHeight(playWidth, board.clientHeight) * scale, seatWidth * scale)
  board.width = Math.round(board.clientWidth * scale)
  board.height = Math.round(board.clientHeight * scale)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  if (practice()) {
    const player = $('seats').querySelector('[data-seat="A"] b')
    if (player) player.textContent = innerWidth < 380 ? '你' : title('A')
  }
  lastDraw = 0
}
new ResizeObserver(resize).observe(board)
function draw(t) {
  requestAnimationFrame(draw)
  if (!frame || !board.width || !board.height || document.hidden || (lastDraw && t - lastDraw < 30)) return
  const elapsed = t - turnAt
  if (reduced.matches && lastDraw && lastDraw > turnAt && elapsed > 1000) return
  lastDraw = t
  const progress = Math.min(1, elapsed / Math.min(700, tempo()))
  const time = reduced.matches ? 0 : t / 1000
  const motions = paint(ctx, board.clientWidth, board.clientHeight, frame, reduced.matches ? null : prev,
    time, reduced.matches ? 1 : Math.max(0, progress), hints, practice(), false, playWidth, team)
  for (const button of $('seats').children) {
    const s = button.dataset.seat
    const motion = thinking(s) && progress === 1 ? pose('think', time) : motions[s]
    portrait(button.querySelector('.actor'), team[s], s, motion)
  }
  if (!$('result').hidden) {
    const s = practice() && !frame.state.players.A.alive ? 'A' : frame.state.winner
    $('final-actor').hidden = !s
    if (s) portrait($('final-actor'), team[s], s, motions[s])
  }
}
requestAnimationFrame(draw)

function icons(root) {
  for (const icon of root.querySelectorAll('canvas[data-sprite]')) {
    icon.width = icon.height = 144
    sprite(icon.getContext('2d'), icon.dataset.sprite, 72, 72, 134)
  }
}
const icon = id => '<canvas data-sprite="' + id + '" aria-hidden="true"></canvas>'
const model = s => match() ? current.config.models[s] : 'local'
const thinking = s => match() && follow && status.streams?.[s] && !status.streams[s].done
const actorId = (s, key) => key === 'local' ? (match() ? defaults[s] : skins[s]) :
  characterFor(key, status.models[key])
function commentary() {
  const models = Object.fromEntries(Object.keys(frame.state.players).map(s => [s, model(s) === 'local' ? actorId(s, 'local') : model(s)]))
  return speakerText(models, {
    numbered: false,
    human: practice() ? 'A' : null,
    // D also means down in the U/R/D/L/S movement alphabet.
    preserve: (token, before, after) => token === 'D' && ((!before && !after) || /(?:!|！|方向|候选|移动|选|走)\s*$/.test(before) || /^下/.test(after)),
  })
}
function title(s) {
  if (model(s) !== 'local') {
    const name = shortModelName(describeModel(model(s), status.models, status.profiles).model)
    return name.replace(/^gpt-/, 'GPT-').replace(/^gemini-/, 'Gemini ')
      .replace(/-(luna|terra|sol|flash|lite|helium|hydrogen)\b/g, (_, word) => ' ' + word[0].toUpperCase() + word.slice(1))
  }
  return (practice() && s === 'A' ? '你 · ' : '') + cast[actorId(s, 'local')].name
}
function actionLabel(s) {
  const st = frame.state, p = st.players[s]
  if (!p.alive) return '第 ' + p.ko_turn + ' 回合出局'
  if (st.winner === s) return '胜出'
  if (thinking(s)) return '决策中…'
  if (calls.findLast(r => r.seat === s && r.turn === st.turn)?.failed) return '本地接管'
  const pickup = frame.events.find(e => e.type === 'pickup' && e.seat === s)
  if (pickup) return items[pickup.item] + ' +1'
  if (frame.events.some(e => e.type === 'guard' && e.seat === s)) return '护盾抵挡'
  const auto = frame.events.some(e => e.type === 'forced' && e.seat === s)
  return st.turn ? (auto ? '自动 · ' : '') + (p.dropped ? '放泡 · ' : '') + labels[p.move] : '准备就绪'
}
function racers() {
  const st = frame.state
  const order = ['A', 'C', 'D', 'B'].filter(s => st.players[s])
  $('seats').style.setProperty('--count', order.length)
  if ($('seats').childElementCount !== order.length) {
    $('seats').innerHTML = order.map(s => '<button class="racer" data-seat="' + s + '" style="--seat:' + colors[s] + '">' +
      '<canvas class="actor" width="320" height="320" aria-hidden="true"></canvas>' +
      '<div><b></b><small></small></div><div class="stats"><span title="射程">' + icon('reach') +
      '<i></i></span><span title="容量">' + icon('capacity') + '<i></i></span><span title="护盾">' + icon('shield') +
      '<i></i></span></div><em></em></button>').join('')
    icons($('seats'))
    resize()
  }
  for (const button of $('seats').children) {
    const s = button.dataset.seat, p = st.players[s]
    const id = actorId(s, model(s))
    if (button.dataset.actor !== id) {
      team[s] = button.dataset.actor = id
      loadActor(id, false).then(() => { lastDraw = 0 })
    }
    button.classList.toggle('out', !p.alive)
    button.classList.toggle('won', st.winner === s)
    const name = button.querySelector('b')
    name.textContent = practice() && s === 'A' && innerWidth < 380 ? '你' : title(s)
    name.classList.toggle('long-name', name.textContent.length > 14)
    button.title = title(s) + ' · ' + actionLabel(s)
    button.querySelector('small').textContent = s + ' · ' + (match() && model(s) === 'local' ? '本地 · ' : '') +
      (p.alive ? p.score + ' 分' : '出局')
    button.querySelectorAll('i').forEach((el, i) => { el.textContent = [p.reach, p.capacity, +p.shield][i] })
    button.querySelector('em').textContent = actionLabel(s)
  }
}
function update() {
  if (!frame) return
  const st = frame.state, local = practice(), running = playing || (match() && follow && status.running)
  const watch = match() && (follow || replayId !== null)
  const changingLayout = $('island').classList.contains('playing') !== local
  $('island').classList.toggle('playing', local)
  $('practice').textContent = local ? '退出试玩' : '亲自上场'
  $('btn-new').hidden = $('btn-providers').hidden = !owner()
  $('btn-new').disabled = !!(status.busy || status.running)
  $('btn-matches').hidden = $('btn-usage').hidden = local || !current
  $('turn-label').textContent = '回合 ' + st.turn + ' / ' + st.max_turns
  $('mode').textContent = local ? (st.result ? '试玩结束' : !st.players.A.alive ? '已出局' :
    playing ? '单机试玩' : st.turn ? '已暂停' : '移动开始') :
    mode === 'demo' ? '本地演示' : (!watch || replayId !== null) ? '回放 #' + current.id :
    status.busy ? 'AI 决策中' : status.running ? '直播 #' + current.id :
    st.result ? '已完赛' : st.turn ? '已暂停' : '就绪'
  const tide = depth(st.turn, st.max_turns)
  const left = Math.ceil((tide + 4) * st.max_turns / 8) - st.turn
  $('tide').textContent = tide === 4 ? '决胜圈' : left + ' 回合后涨潮'
  $('tide').classList.toggle('hot', left <= 4 && tide < 4)
  $('btn-play').querySelector('path').setAttribute('d', running ? 'M5 4H10V20H5ZM14 4H19V20H14Z' : 'M6 3V21L21 12Z')
  $('btn-play').setAttribute('aria-label', running ? '暂停' : '播放')
  $('btn-play').disabled = !local && match() && !owner() && !latest()
  for (const id of ['btn-first','btn-prev','btn-live','btn-step','scrub']) $(id).hidden = local
  $('btn-first').disabled = $('btn-prev').disabled = !st.turn
  $('btn-step').disabled = st.turn >= latest() && mode !== 'demo' && (!owner() || !!st.result || status.running || status.busy)
  $('btn-live').disabled = follow && st.turn === latest()
  $('keys').hidden = $('pads').hidden = !local
  $('scrub').dataset.playing = String(!!running)
  $('scrub').max = latest()
  $('scrub').value = st.turn
  $('btn-speed').textContent = speed + '×'
  $('result').hidden = !st.result && !(local && !st.players.A.alive)
  if (!$('result').hidden) {
    $('result').querySelector('strong').textContent = local && !st.players.A.alive ? '你已出局' :
      st.winner ? commentary()(st.winner) + st.result.slice(1) : '平局'
    $('again').textContent = match() ? '观看回放' : '再来一局'
  }
  racers()
  if (changingLayout) resize()
  if (infoSeat && !$('info').hidden) details(infoSeat)
}
function apply(data, animate = false) {
  prev = animate ? frame?.state : null
  frame = data
  turnAt = performance.now() - (animate ? 0 : 1200)
  lastDraw = 0
  if (animate) sound(data.events)
  if (frame.state.result || (practice() && !frame.state.players.A.alive)) stop()
  update()
  gameReady()
}
function stop() {
  playing = false
  timer.cancel()
  held.clear()
  queued = ''
  drop = false
}
function localStart(kind) {
  serial++
  stop()
  mode = kind
  speed = 1
  follow = false
  const data = { turn: 0, state: create(seed()), events: [] }
  cache = new Map([[0, data]])
  calls = []
  apply(data)
  if (kind === 'demo' && !reduced.matches) play()
}
function localStep() {
  const st = frame.state
  if (st.result || (practice() && !st.players.A.alive)) return
  const actions = {}
  for (const s of st.seats) {
    if (!st.players[s].alive) continue
    if (s === 'A' && practice()) {
      const legal = possible(st, s)
      let move = queued || [...held.values()].at(-1) || 'S'
      if (!legal.includes(move)) move = 'S'
      actions.A = move + (drop && legal.includes(move + '!') ? '!' : '')
      queued = ''
      drop = false
    } else actions[s] = bot(st, s)
  }
  const data = step(st, actions)
  cache.set(data.turn, data)
  apply(data, true)
}
async function seek(turn, animate = false) {
  const id = ++serial
  let next = cache.get(turn)
  if (!next && match()) {
    next = await waitForFrame(replayFrames.read(current.id, turn))
    if (id !== serial) return
    cache.set(turn, next)
  }
  if (next) apply(next, animate)
}
function play() {
  playing = true
  for (const id of Object.values(team)) loadActor(id)
  update()
  function schedule() {
    if (match() && !cache.has(frame.turn + 1)) replayFrames.warm(current.id, frame.turn + 1, latest())
    timer.schedule(tick, tempo())
  }
  async function tick() {
    if (!playing) return
    try {
      if (frame.turn < latest()) await seek(frame.turn + 1, true)
      else if (!match()) localStep()
      else { stop(); update() }
    } catch (e) { stop(); notice(e.message) }
    if (playing) schedule()
  }
  schedule()
}
async function sync() {
  if (practice()) return
  const token = ++request
  const data = await readStatus(() => api('status'))
  if (token !== request || practice()) return
  status = viewing(data)
  const changed = status.id !== current?.id
  current = status.matches.find(m => m.id === status.id)
  providers.setProfiles(status.profiles)
  if (status.spectator && !current.latest && !status.running && !status.busy && replayId === null) {
    if (mode !== 'demo') localStart('demo')
    else update()
    return
  }
  const fresh = changed || !match() || !frame
  if (fresh) {
    stop()
    mode = 'match'
    follow = replayId === null
    cache.clear()
    calls = []
    speed = owner() ? status.speed : 1
  }
  if (fresh || (follow && frame?.turn !== current.latest)) {
    await seek(follow ? current.latest : replayTurn(current.latest), !fresh)
    if (fresh && !follow && match() && !replayPaused && replayTurn(current.latest) < current.latest) play()
  } else update()
  if (token !== request || !match()) return
  if (!deferLog() && current.usage.count > calls.length) {
    const result = await api('calls?id=' + current.id + '&after=' + (calls.at(-1)?.seq || 0))
    if (token !== request || !match()) return
    calls.push(...result.rows)
    update()
  }
  usage.update(usageData())
  if (status.error) notice(status.error)
}
const poll = matchPoll(async () => {
  try { if (!pending && !document.hidden && replayId === null) await sync() }
  catch (e) { gameFailed(); notice(e.message) }
}, () => {
  if (replayId !== null) return 0
  if (match() && (status.running || status.busy)) return 175
  return mode === 'demo' || current?.result ? 10000 : 1400
})
async function control(action, args = {}) {
  if (pending || status.spectator) return
  pending = true
  ++request
  try {
    await api('control', { action, ...args })
    if (action !== 'speed') { stop(); follow = true }
    await sync()
  } finally { pending = false }
}
async function toggle() {
  if (!frame) return
  if (playing) { stop(); update(); return }
  if (practice()) {
    if (frame.state.result || !frame.state.players.A.alive) localStart('practice')
    else play()
  } else if (owner() && follow && !current.result) {
    await control(status.running ? 'pause' : 'play')
  } else {
    if (match() && follow && status.running) { follow = false; update(); return }
    follow = false
    if (frame.turn === latest() && (match() || frame.state.result)) await seek(0)
    play()
  }
}
function guarded(fn) {
  return async (...args) => { try { await fn(...args) } catch (e) { notice(e.message) } }
}
async function manual(turn, live = false) {
  stop()
  follow = live
  if (controlsSpeed()) speed = status.speed
  await seek(Math.max(0, Math.min(turn, latest())))
}
$('btn-play').onclick = guarded(toggle)
$('btn-first').onclick = guarded(() => manual(0))
$('btn-prev').onclick = guarded(() => manual(frame.turn - 1))
$('btn-live').onclick = guarded(() => manual(latest(), replayId === null))
bindScrub($('scrub'), guarded(turn => manual(turn)), stop)
$('btn-step').onclick = guarded(async () => {
  if (frame.turn < latest()) await manual(frame.turn + 1)
  else if (mode === 'demo') { stop(); if (frame.state.result) localStart('demo'); else localStep() }
  else if (owner()) await control('step')
})
const controlsSpeed = () => owner() && follow && !current.result
bindSpeedMenu($('btn-speed'), () => speed, guarded(async next => {
  timer.rescale(speed, next)
  speed = next
  if (controlsSpeed()) await control('speed', { speed })
  update()
}), () => practice() ? replayRates.filter(rate => rate <= 2) : controlsSpeed() ? liveRates : replayRates)
$('practice').onclick = guarded(async () => {
  if (practice()) {
    stop()
    mode = 'loading'
    await sync()
  } else localStart('practice')
})
$('again').onclick = guarded(() => match() ? toggle() : localStart(mode))
$('hints').onclick = () => {
  hints = !hints
  $('hints').textContent = '爆破预警 ' + (hints ? '开' : '关')
  lastDraw = 0
}
$('sound').onclick = () => {
  audio ??= new AudioContext()
  audio.resume()
  enabled = !enabled
  $('sound').textContent = '音效 ' + (enabled ? '开' : '关')
  sound([{ type: 'plant' }])
}

function input(key, id) {
  if (!practice() || frame.state.result || !frame.state.players.A.alive) return
  if (key === '!') drop = true
  else { queued = key; held.set(id, key) }
  if (!playing) { play(); localStep() }
}
const codes = { ArrowUp:'U', ArrowDown:'D', ArrowLeft:'L', ArrowRight:'R', KeyW:'U', KeyA:'L', KeyS:'D', KeyD:'R', Space:'!' }
window.addEventListener('keydown', e => {
  if ($('cast-room').open) return
  if (e.key === 'Escape') {
    const modal = [...document.querySelectorAll('.ar-modal:not([hidden])')].at(-1)
    if (modal) modal.querySelector('.ar-modal-close')?.click()
    return
  }
  if (!practice() || document.querySelector('.ar-modal:not([hidden])') || e.altKey || e.metaKey || e.ctrlKey) return
  if (e.code === 'KeyP' && !e.repeat) return guarded(toggle)()
  if (!codes[e.code]) return
  e.preventDefault()
  if (!e.repeat) input(codes[e.code], e.code)
})
window.addEventListener('keyup', e => held.delete(e.code))
for (const btn of document.querySelectorAll('[data-key]')) {
  btn.onpointerdown = e => {
    e.preventDefault()
    btn.setPointerCapture(e.pointerId)
    btn.classList.add('pressed')
    input(btn.dataset.key, e.pointerId)
  }
  btn.onlostpointercapture = e => { btn.classList.remove('pressed'); held.delete(e.pointerId) }
  btn.onclick = e => { if (e.detail === 0) { input(btn.dataset.key, 'tap'); held.delete('tap') } }
}
function pausePractice() { if (practice() && playing) { stop(); update() } }
const dressingRoom = createDressingRoom(reduced, id => {
  skins = practiceCast(id)
  try { localStorage.setItem('bubble.character', id) } catch {}
  if (practice() && !frame.state.result && frame.state.players.A.alive) update()
  else localStart('practice')
  lastDraw = 0
})
$('btn-cast').onclick = () => { pausePractice(); dressingRoom(skins.A) }
window.addEventListener('blur', pausePractice)
document.addEventListener('visibilitychange', () => { if (document.hidden) pausePractice() })

function showInfo(name, html) {
  pausePractice()
  $('info-title').textContent = name
  $('info-body').innerHTML = html
  icons($('info-body'))
  $('info').hidden = false
}
async function details(s) {
  if (match()) await ensureLog()
  if (!frame.state.players[s]) return
  const p = frame.state.players[s]
  const history = calls.filter(r => r.seat === s && r.turn <= frame.turn).reverse()
  const stream = match() && follow && status.streams?.[s]
  const modelName = practice() && s === 'A' ? '手动操作' : model(s) === 'local' ? '本地引擎' : model(s)
  const speak = commentary()
  const action = raw => (raw || '').replace(/^([!！]?)([URDLS])(?=\s|$)(.*)$/s, (_, drop, move, note) =>
    (drop ? '放泡 · ' : '') + labels[move] + speak(note))
  const lines = history.map(r => '<p><b>第 ' + r.turn + ' 回合</b>　' + esc(r.failed || action(r.response)) + '\n' + esc(speak(r.thought)) + '</p>')
  if (frame.events.some(e => e.type === 'forced' && e.seat === s))
    lines.unshift('<p><b>第 ' + frame.turn + ' 回合</b>　唯一候选，自动执行</p>')
  showInfo(title(s), '<p>' + esc(modelName) + '　' + actionLabel(s) +
    '\n得分 ' + p.score + '　击倒 ' + p.kills + '　破箱 ' + p.crates +
    '\n射程 ' + p.reach + '　容量 ' + p.capacity + '　护盾 ' + +p.shield + '</p>' +
    (stream ? '<p>' + esc(speak(stream.thought) || '决策中…') + '</p>' : '') + (status.spectator ? '' : lines.join('')))
  infoSeat = s
}
$('seats').onclick = e => {
  const seat = e.target.closest('[data-seat]')?.dataset.seat
  if (seat) details(seat)
}
$('rules').onclick = () => {
  infoSeat = null
  showInfo('泡岛突围', '<p><b>活到最后</b>　海潮从第 40 回合起每 10 回合淹没一圈，红色地砖即将被淹。80 回合后，幸存者中得分最高者获胜，同分或全部出局为平局。</p>' +
    '<p><b>放泡与躲避</b>　水泡在原地留下，4 回合后沿十字爆破。水流遇石柱停止，击碎首个木箱，触及其他水泡会连锁引爆。放泡后及时拐弯躲开水流。</p>' +
    '<p>' + icon('reach') + ' 射程 +1　' + icon('capacity') + ' 容量 +1　' + icon('shield') + ' 挡一次爆破</p>' +
    '<p>破箱 +1　拾取 +2　击倒对手 +20</p>试玩操控 A 位，可在「角色」中换装。方向键或 WASD 移动，空格放泡，P 暂停。手机按住方向键移动，点放泡。')
}
$('rules-phone').onclick = $('rules').onclick
for (const id of ['info','new-modal','matches-modal']) {
  const modal = $(id)
  const close = () => { modal.hidden = true; infoSeat = null }
  modal.querySelector('.ar-modal-close').onclick = close
  modal.onclick = e => { if (e.target === modal) close() }
}
document.addEventListener('click', e => {
  if (!e.target.closest('summary')) $('options').open = false
})
$('btn-matches').onclick = createMatchHistory({
  game: 'bubble', colors, status: () => status, act: (action, target) => control(action, { target }),
})
$('btn-usage').onclick = async () => {
  await ensureLog()
  usage.open(usageData())
}
$('btn-providers').onclick = () => providers.open(status.profiles)
let choices = {}
function renderPicks() {
  const seats = [...'ABCD'].slice(0, +$('nm-count').value)
  $('picks').innerHTML = seats.map(s => '<button class="ar-btn" data-pick="' + s + '">' +
    '<canvas width="140" height="140" aria-hidden="true"></canvas>' + s + ' · ' +
    '<span>' + esc(describeModel(choices[s], status.models, status.profiles).model) + '</span></button>').join('')
  for (const button of $('picks').children) {
    const s = button.dataset.pick, id = actorId(s, choices[s])
    loadActor(id, false).then(() => portrait(button.querySelector('canvas'), id, s, pose('idle')))
  }
}
$('picks').onclick = e => {
  const seat = e.target.closest('[data-pick]')?.dataset.pick
  if (!seat) return
  picker.open({
    title: '为 ' + seat + ' 位选择模型', models: status.models, profiles: status.profiles, current: choices[seat],
    owner: !status.spectator,
    onManage: () => providers.open(status.profiles),
    pick: key => { choices[seat] = key; renderPicks() },
    pickAll: key => { for (const s of 'ABCD') choices[s] = key; renderPicks() },
    applyAllLabel: '应用到全部选手',
  })
}
$('btn-new').onclick = () => {
  choices = Object.fromEntries([...'ABCD'].map(s => [s, model(s) || 'local']))
  $('nm-seed').value = seed()
  $('nm-count').value = current.config.seats.length
  $('new-error').textContent = ''
  renderPicks()
  $('new-modal').hidden = false
}
$('nm-count').onchange = renderPicks
$('btn-start-match').onclick = async () => {
  const field = $('nm-seed')
  if (!field.value || !field.reportValidity()) return
  $('btn-start-match').disabled = true
  $('btn-start-match').setAttribute('aria-busy', 'true')
  const models = Object.fromEntries([...'ABCD'].slice(0, +$('nm-count').value).map(s => [s, choices[s]]))
  try {
    await control('new', { seed: +field.value, models })
    $('new-modal').hidden = true
  } catch (e) { $('new-error').textContent = e.message }
  finally { $('btn-start-match').disabled = false }
}
if (replayId === null) poll()
else sync().catch((e) => { gameFailed(); notice(e.message) })
