import { voice } from '../../shared/voice.js'
import { confirmAction, confirmReset } from '/shared/dialog.js'
import { gameReady, gameFailed, waitForFrame } from '/shared/game-loading.js'
import { formationLibrary, guestLayout, rememberLayout } from './formation-library.js'
import { createChat, messageKey } from './chat.js'
import { createTable, orient, position as seatName, relative, waitingBoard } from './room.js'
import { guestNickname, rememberNickname } from '/shared/room-api.js'
import { avatarStyle } from '/shared/avatars.js'
import { roomPlayers } from '/shared/room-players.js'
import { roster } from '/shared/model-names.js'
import { english, localPath } from '/shared/locale.js'
import { actorName, createCast, identity, portraitCanvas } from './cast.js'
import { createInsights } from './insights.js'
import { clearLineupUndo, openLineupPicker, seatModel, validateLineup } from '/shared/lineup.js'
import { createTactics } from './tactics.js'
import { createPhases } from './phases.js'
import { createSound } from './sound.js'
import { createBoard, names, colors, rank } from './board.js'
import { createMarkEditor, markLabel } from './marks.js'
import {
  createModelPicker,
  createProvidersModal,
  escHtml as esc,
  shortModelName,
  describeModel,
} from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { roomUsageData } from './room-usage.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { readStatus, createReplayTimer, viewing, replayId, replayLink, replayPaused, replayWindow, replayTurn } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'

const $ = (id) => document.getElementById(id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const seats = Object.keys(names)
const sound = createSound()
const phases = createPhases($('board'), sound, reduced)
let replayOpening = false
let openingUntil = 0
const picker = createModelPicker()
const providers = createProvidersModal({
  onUpdate(models, profiles) {
    Object.assign(status, { models, profiles })
    if (table.data) guard(table.poll)
    if (!$('new-modal').hidden) validatePicks()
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
  human = false,
  token = ''
let following = true,
  playing = false,
  replayFrame,
  refreshing,
  pollTimer,
  noticeTimer,
  choices = {},
  speed = 1,
  busy = false
const frameTimer = createReplayTimer()
const cacheKey = 'junqi.session'
function notice(text) {
  clearTimeout(noticeTimer)
  $('notice').textContent = text
  $('notice').hidden = false
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 3300)
}
const replayFrames = replayWindow((id, turn) => api('frame?id=' + id + '&turn=' + turn), {
  game: 'junqi', speed: () => speed, maxFrames: 8,
})
async function api(path, body) {
  const res = await fetch(
    '/api/games/junqi/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: path.startsWith('frame?') ? 'default' : 'no-store' },
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '读取棋局失败')
  return data
}
async function guard(fn) {
  // Never lose a button press to a stream poll or a piece still in flight.
  if (busy && (refreshing || replayFrame)) await (refreshing || replayFrame)
  if (busy) return
  busy = true
  try {
    await fn()
  } catch (e) {
    gameFailed()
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
const expressions = english
  ? { fierce: 'Focused', doubt: 'Skeptical', smug: 'Smug', wink: 'Wink', sweat: 'Nervous', pout: 'Pout',
      startle: 'Surprised', laugh: 'Laugh', sigh: 'Sigh', fury: 'Furious', squeeze: 'Tense', grit: 'Grit',
      cackle: 'Cackle', star: 'Impressed', blank: 'Stunned', cry: 'Tears', bashful: 'Shy', dizzy: 'Dizzy', love: 'Love' }
  : { fierce: '认真', doubt: '质疑', smug: '得意', wink: '眨眼', sweat: '冒汗', pout: '撇嘴',
      startle: '吃惊', laugh: '大笑', sigh: '叹气', fury: '炸毛', squeeze: '憋气', grit: '咬牙',
      cackle: '笑出泪', star: '佩服', blank: '石化', cry: '泪目', bashful: '害羞', dizzy: '晕', love: '心动' }
function tableLine(report) {
  if (!report) return ''
  const { quip, expression, intensity } = report
  const face = intensity !== 0 && Object.hasOwn(expressions, expression) && expressions[expression]
  if (!quip && !face) return ''
  return `<span class="table-line">${face ? '<em>' + face + '</em>' : ''}${esc(quip || '')}</span>`
}
const hqHistory = english
  ? { near: 'Back line breached', gate: 'HQ under threat', miss: 'Wrong HQ' }
  : { near: '突入后排', gate: '直逼本部', miss: '试旗扑空' }
function eventLine(e) {
  if (e.outcome === '投降') return `<button data-turn="${e.turn}" data-side="${e.seat}">
    <time>${String(e.turn).padStart(2, '0')}</time><strong>${phaseName(e.seat)}</strong>
    <span class="surrender-result">投降</span></button>`
  const info = [
    ...(hqHistory[e.hq] ? [hqHistory[e.hq]] : []),
    ...(e.assisted ? ['本地代走'] : []),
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
    ${human || replayPlayers ? tableLine(e.report) : ''}
    ${replayPlayers && replayThought && e.turn === st.turn
      ? `<span class="table-line replay-thought"><em>${english ? 'Move rationale' : '这手怎么想的'}</em>${esc(replayThought)}</span>` : ''}
    </button>`
}
let roomChat = true
$('room-chat').onclick = () => {
  roomChat = true
  render()
}
$('room-moves').onclick = () => {
  roomChat = false
  render()
}
function chatNames() {
  const people = table.data ? table.people : replayPlayers
  // Multiple characters can share a model. Keep the room's names in replays too.
  if (people) return Object.fromEntries(seats.map(s => [s, people[s].name]))
  if (human)
    return Object.fromEntries(seats.map(s => [s, s === me ? (english ? 'You' : '你') : player(s).label]))
  const models = Object.fromEntries(seats.map(s => {
    const key = st.players[s].report?.model || current.config.models[s]
    return [s, key && key !== 'local' ? key : identity(s, 'local')]
  }))
  return roster(models)
}
function roomConversation(lines) {
  if (!lines.length) return '<p class="chat-empty">还没人开口</p>'
  const nick = chatNames()
  const turns = new Set(st.log.map(e => e.turn))
  const byId = new Map(lines.map(r => [messageKey(r), r]))
  return lines.map(row => {
    const tag = human && !table.data?.canChat && !turns.has(row.turn) ? 'div' : 'button'
    const parent = byId.get(row.quote)
    const ref = parent ? '↪ ' + (parent.quip || expressions[parent.expression]) :
      row.square != null ? '◇ ' + nick[row.side] + ' · ' + position(row.square) + ' #' + (row.square + 1) : ''
    const { label, id, avatar } = player(row.seat)
    const to = names[row.to] ? `<span>→ ${esc(nick[row.to])}</span>` : ''
    return `<${tag} class="chat-entry" data-message="${messageKey(row)}" data-turn="${row.turn}" data-side="${row.seat}">
      <span class="chat-avatar" aria-hidden="true" style="${avatarStyle(avatar || id)}"></span>
      <span class="chat-meta"><strong>${esc(label)}</strong>${to}<time>#${row.turn}</time></span>
      ${ref ? `<span class="chat-reference">${esc(ref)}</span>` : ''}
      ${tableLine(row)}</${tag}>`
  }).join('')
}
const rail = createInsights(switchModel)
const tactics = createTactics()
let opening,
  review = '',
  replayTopic = '',
  dismissed = false
const tour = () => (playing ? replayTopic : following && replayId === null && !dismissed ? status.briefing : '')
const layer = () => {
  const topic = review || tour()
  return !human && opening && (topic === 'force' || topic === 'mines') ? topic : ''
}
const tabs = ['insights', 'moves', 'chat']
let panel = new URLSearchParams(location.search).has('chat') ? 'chat' : 'insights'
let chatRows = []
let replayPlayers = null
let replayThought = ''
let canLogin = false
let beforeLast
const stage = createCast($('roster'), render)
let me = 'A',
  baseMap,
  flight
function faceSeat(side) {
  if (me === side) return
  me = side
  baseMap ??= map
  map = orient(baseMap, me)
  $('cells').replaceChildren()
  board = createBoard(map, cell)
}
const table = createTable({
  guard,
  notice,
  picker,
  manage: () => providers.open(status.profiles),
  update: async (next, old) => {
    if (!refreshing) scheduleRoomPoll()
    if (!old?.state) roomChat = true
    if (!old) {
      stop()
      sound.clear()
      human = true
    }
    faceSeat(next.me)
    const frame = next.state || waitingBoard(map)
    const moving = old?.state && frame.turn === st.turn + 1 && frame.log[0]
    if (!old?.state || old.match !== next.match || old.me !== next.me || !frame.turn) beforeLast = null
    else if (frame.turn !== st.turn) beforeLast = moving ? st : null
    const confirmed = flight && await confirmMove(frame)
    if (moving && !confirmed) await animateMove(frame, 310 / speed)
    token = table.id
    // A bot can finish while two pieces are being swapped. Keep our draft
    // and selection until this seat submits, including across a room pause.
    const editing =
      old?.state?.phase === 'deploy' && old.match === next.match && old.me === next.me &&
      frame.phase === 'deploy' &&
      !next.deployment?.ready.includes(me) &&
      (next.prompt?.formations || next.paused)
    if (editing) frame.board = st.board
    else if (!old?.prompt?.legal || old.prompt.ticket !== next.prompt?.ticket) selected = null
    st = frame
    sound.dialogue(next, messageKey, stage.speak)
    lastRound = []
    setup = !!next.prompt?.formations
    if (setup && next.guest && (!editing || old.paused)) restoreGuestLayout()
    legal = next.prompt?.legal || {}
    render()
    if (!next.state) phases.clear()
    else if (setup && !old?.state) phases.deploy(speed)
    else if (st.phase === 'play' && old?.state?.phase === 'deploy' && !st.turn) phases.start(st, speed, myTurn())
    else if (moving && !next.paused) phases.turn(st, speed, myTurn())
  },
})
const chat = createChat(table, chatNames, expressions, notice, () => {
  if (!roomChat) $('room-chat').click()
})
function roomControls() {
  const r = table.data
  chat.sync(r)
  const lobby = !r.state
  $('situation').hidden = lobby
  $('btn-matches').hidden = !r.replay_id
  $('last').querySelector('span').textContent = r.replay_id ? '回放本局' : '查看上步'
  $('cast-btn').hidden = true
  $('room-reset').hidden = lobby || !r.owner || (!setup && !r.paused && st.phase !== 'deploy')
  const lineupLabel = english ? 'Lineup' : '返回选人'
  $('room-reset').textContent = r.paused ? (english ? 'Resume' : '恢复对局') : lineupLabel
  $('restart').hidden = !r.owner
  $('restart').textContent = st.result ? '再来一局' : lineupLabel
  $('play').hidden = lobby || setup || (st.phase === 'deploy' && !r.paused)
  $('dispatch').hidden = lobby || setup
  if (lobby) return
  const ally = seats.find((s) => table.player(s).corner === 'C')
  $('phase').textContent = phaseName(me) + ' · 盟友 ' + r.seats[ally].name +
    (st.phase === 'deploy' && st.first ? ' · ' + phaseName(st.first) + '先行' : '')
  if (st.phase === 'deploy' && !setup) {
    $('headline').textContent = '布阵已锁定'
    $('hint').textContent = '等待其他玩家确认布阵'
    const waitingFor = r.deployment && seats.filter(
      (s) => !r.seats[s].human && !r.deployment.ready.includes(s) && !r.deployment.failed.includes(s),
    )
    if (waitingFor?.length) {
      const retry = waitingFor.every((s) => r.deployment.retrying?.includes(s))
      $('hint').textContent = english
        ? (retry ? 'Retrying' : 'Deploying') + ' · ' + waitingFor.map((s) => r.seats[s].name).join(', ')
        : waitingFor.map((s) => phaseName(s) + ' ' + r.seats[s].name).join('、') + (retry ? ' 正在重试布阵' : ' 正在布阵')
    }
  }
  if (r.paused) {
    $('headline').textContent = '对局暂停'
    $('hint').textContent = r.owner ? r.pause_reason || '棋局已保留，点击「恢复对局」继续' : '等待房主恢复对局'
  }
}
const markGame = () => table.data ? table.data.markGame : token
const editor = createMarkEditor(data => guard(async () => {
  if (data.markGame !== markGame()) return notice('棋局已变化，请重新标注')
  if (table.data) await table.send('mark', data)
  else {
    const result = await api('practice', { action: 'mark', token, ...data })
    st = result.frames[0]
    legal = result.legal
    if (lastRound.length) lastRound[lastRound.length - 1] = st
    render()
  }
  sound.cue('pick', 0.45, 1.2)
}))
async function returnToLineup(closeVersion = table.data.closeVersion) {
  if (st.result || await confirmReset(table.data)) return table.send('reset', { closeVersion })
}
$('room-reset').onclick = () => {
  const { paused, closeVersion } = table.data
  return guard(() => paused ? table.send('resume', { closeVersion }) : returnToLineup(closeVersion))
}

function player(s) {
  if (table.data) return table.player(s)
  if (replayPlayers) {
    const p = replayPlayers[s]
    return { s, id: p.art, label: p.name, avatar: p.avatar, human: p.human, role: p.human ? '真人' : '', detail: p.detail }
  }
  const model = human ? null : rail.model(s)
  const id = identity(s, model, status.models[model])
  const local = human || model === 'local'
  if (human) {
    const corner = relative(s, me)
    const nick = s === me && practiceName
    return { s, id, label: nick || actorName(id), human: !!nick, corner, local: s !== me,
      role: { A: '我方', B: '敌方', C: '盟友', D: '敌方' }[corner] }
  }
  if (current.config.decisionEngine && !local)
    return { s, id, label: modelName(model), role: '聊天', local, detail: current.config.decisionEngine + ' 走棋' }
  if (current.config.decisionEngine)
    return { s, id, label: current.config.decisionEngine, role: current.config.layoutEngine, local: true, unbranded: true }
  if (!local && following && !st.result && status.decisionEngine)
    return { s, id, label: modelName(model), role: '角色', local, detail: status.decisionEngine }
  return { s, id, label: local ? actorName(id) : modelName(model), role: local ? '本地' : '', local }
}
function renderChat() {
  const list = $('table-chat')
  const opened = list.hidden
  list.hidden = false
  const changed = list.dataset.match !== String(current.id)
  if (!opened && !changed && st.turn === +list.dataset.step && chatRows.length === +list.dataset.lines) return
  list.dataset.lines = chatRows.length
  const follow =
    opened || changed || st.turn < +list.dataset.step || list.scrollHeight - list.scrollTop - list.clientHeight < 30
  list.dataset.match = current.id
  list.dataset.step = st.turn
  const nick = chatNames()
  list.innerHTML = chatRows.map(({ seat, model, quip, turn, to, addressee, reply_to, expression, intensity }) => {
    const face = intensity !== 0 && Object.hasOwn(expressions, expression) && expressions[expression]
    const label = !model || model === 'local' ? actorName(identity(seat, 'local')) : modelName(model)
    return `<button data-side="${esc(seat)}" data-turn="${turn}" aria-current="${turn === st.turn}"
      class="${reply_to ? 'reply' : ''}" title="查看第 ${turn} 步">
      <b>${names[seat]}</b><strong>${esc(label)}</strong>
      <small>${names[to] ? '→ ' + esc(addressee || nick[to]) : ''}${face ? '<em>' + face + '</em>' : ''}</small><time>#${turn}</time>
      <span>${esc(quip)}</span></button>`
  }).join('') || '<p>还没人开口</p>'
  if (follow) list.scrollTop = list.scrollHeight
}
let logMarkup = ''
let chatTurn = null
function updateLog(markup, chatting, latest) {
  const list = $('log')
  const opened = chatTurn === null || st.turn < chatTurn
  chatTurn = chatting ? st.turn : null
  if (markup === logMarkup) {
    list.querySelector('.traced')?.classList.remove('traced')
    return
  }
  // The move log is newest-first. Chat follows the bottom unless reading history.
  const top = list.scrollTop
  const sent = human && latest?.seat === me && list.lastElementChild?.dataset.message !== messageKey(latest)
  const follow = chatting && (opened || sent || list.scrollHeight - top - list.clientHeight < 24)
  logMarkup = markup
  list.innerHTML = markup
  list.scrollTop = follow ? list.scrollHeight : chatting ? top : 0
}
const legend = `<div class="legend">
  <p><i class="walk"></i>可行军</p><p><i class="attack"></i>可进攻</p>
  <p><i class="line-road"></i>公路</p><p><i class="line-rail"></i>铁路</p>
  <p><i>营</i>行营</p><p><i>本</i>大本营</p>
</div>`

function phaseText() {
  if (human) return '本地试玩'
  if (replayPlayers) return current.start ? '残局回放 · 部分棋子未知' : '真人局回放'
  if (replayOpening) return '复盘 #' + current.id
  if (st.phase === 'deploy' && (status.running || status.busy || status.deployment?.failed.length))
    return '布阵 #' + current.id
  const label =
    !following || current.result
      ? '复盘'
      : status.running
        ? '进行中'
        : current.latest || st.phase === 'play'
          ? '已暂停'
          : '待开局'
  return label + ' #' + current.id
}

let reviewingRound = false
function myTurn() {
  return human && !reviewingRound && !setup && !st.result && st.active === me &&
    (!table.data || !!table.data.prompt?.legal)
}

function render(speak = false) {
  const topic = layer()
  const deployment = !human && st.phase === 'deploy' && status.deployment
  const arranging =
    deployment && (status.running || status.busy || deployment.failed.length || deployment.ready.length)
  const last = st.log[0],
    self = st.active === me
  $('human').hidden = human
  $('watch').hidden = !human && replayId === null
  $('usage').hidden = human && !table.data?.match
  $('btn-new').hidden = human || status.spectator
  $('btn-providers').hidden = human || status.spectator
  const localWatch = !human && !!current.config.decisionEngine
  $('insights').textContent = localWatch ? '本地决策' : 'AI 思考'
  const silent = localWatch && !chatRows.length && seats.every(s => current.config.models[s] === 'local')
  if (silent && panel === 'chat') panel = 'insights'
  $('btn-login').hidden = human || !canLogin || !status.spectator || replayId !== null
  $('rail-tabs').hidden = human || !!replayPlayers
  $('tactics').hidden = human || !!replayPlayers || replayOpening || st.phase === 'deploy' || (!current.latest && !opening)
  $('tactics').setAttribute('aria-pressed', !!topic)
  $('leave-plan').hidden = !topic
  $('leave-plan').textContent = topic && tour() ? (status.spectator && following ? '收起' : '跳过') : '返回'
  $('rail-list').hidden = human || (panel !== 'insights' && !topic)
  for (const tab of tabs) $(tab).setAttribute('aria-pressed', panel === tab && !topic)
  $('chat').hidden = !!topic || silent
  if (human || replayPlayers || topic || panel !== 'chat') $('table-chat').hidden = true
  else renderChat()
  if (!human && !replayPlayers)
    rail.render(topic ? opening : st, status, current, following && !topic, replayOpening ? null : opening)
  $('playback').hidden = human
  $('setup').hidden = $('formation').hidden = !setup
  $('practice-options').hidden = !setup || !!table.data
  if (setup && !table.data) $('practice-seat').value = me
  if (!setup) $('formation-library').close()
  $('dispatch').hidden = setup || (!human && (panel !== 'moves' || !!topic))
  $('fast').textContent = speed + '×'
  $('play').hidden = !human || setup
  $('surrender').hidden = !human || setup || reviewingRound || !!st.result ||
    (table.data ? !table.data.surrender : st.phase !== 'play')
  $('last').disabled = !last
  $('phase').textContent = phaseText()
  const limit = human || (following && !current.result) ? st.max_turns : current.latest
  $('counter').textContent = setup ? '25 枚棋子' : `${st.turn} / ${limit} 步`
  $('headline').textContent = st.result
    ? st.result.split(' · ')[0]
    : !human && !current.latest && !status.running && st.phase !== 'play'
      ? status.spectator
        ? '等待开局'
        : '选择参战模型'
      : setup
        ? phaseName(me) + '布阵'
        : myTurn()
          ? '轮到你行军'
          : phaseName(st.active) + '行动'
  if (topic) {
    $('headline').textContent = topic === 'mines' ? '雷区与军旗' : '主力分布'
    $('phase').textContent = '开局阵型'
    $('counter').textContent = topic === 'mines' ? '每军 3 枚地雷' : '司令 · 军长 · 师长'
  } else if (arranging) {
    $('headline').textContent = deployment.failed.length && !status.busy ? '布阵未完成' : '四军布阵'
    $('counter').textContent = '已就绪 ' + deployment.ready.length + ' / 4'
  } else if (replayOpening) {
    $('headline').textContent = '四军布阵'
    $('counter').textContent = '布阵回放'
  }
  const reason = st.result?.split(' · ')[1]
  $('hint').textContent = !human
    ? status.error || ''
    : st.result
      ? reason || '对方两军已出局'
      : selectionHint() ||
        (setup
          ? '点选两枚棋子交换位置'
          : self
            ? turnHint()
            : st.players[me].alive
              ? st.markHints ? '等待行棋 · 可点暗子标注' : '等待其他三军行棋'
              : st.players[me].surrendered ? '你已投降，正在观战' : phaseName(me) + '已出局，观战至终局')
  stage.render(
    topic ? { ...opening, active: '' } : st,
    seats.map(player),
    setup,
    human,
    $('perspective').value,
    human ? token : current.id,
    arranging ? { ...deployment, streams: status.streams, paused: !status.busy && !status.running }
      : table.data?.deployment ? { ...table.data.deployment, paused: table.data.paused } : null,
    speak,
    human ? st.chat : replayPlayers || localWatch ? chatRows : null,
    human ? sound.deferred : null,
  )
  const acting = !topic && !replayOpening && !setup && !st.result && !table.data?.paused &&
    st.phase !== 'deploy' && st.active
  stage.indicate(acting, myTurn(), table.data?.seats[acting]?.human === false, table.data?.thinkingStarted)
  document.body.dataset.mode = setup ? 'setup' : human ? 'play' : 'watch'

  $('log-heading').textContent = last ? '行军记录' : '棋盘图例'
  const privateHistory = !!((last || st.phase === 'play') && ((human && table.data) || replayPlayers))
  const lines = human ? st.chat || [] : chatRows
  $('log-heading').hidden = privateHistory
  $('room-history').hidden = !privateHistory
  $('room-chat').querySelector('b').textContent = lines.length || ''
  $('room-moves').setAttribute('aria-pressed', !roomChat)
  $('room-chat').setAttribute('aria-pressed', roomChat)
  $('peace').textContent = current?.start && replayPlayers
    ? '仅保留第 ' + (current.start + 1) + '–' + current.latest + ' 步'
    : !last ? '' : !human && reason ? reason : '未交战 ' + st.quiet + ' / 70'
  $('cast-btn').hidden = !setup
  if (table.data) roomControls()
  const chatting = !setup && privateHistory && roomChat
  const log = setup ? '' : chatting ? roomConversation(lines) : last ? st.log.map(eventLine).join('') : legend
  updateLog(log, chatting, lines.at(-1))
  if (human) sound.music(st, st.phase !== 'lobby', setup)
  else toolbar()
  board.draw(
    topic ? opening : st,
    selected,
    st.active === me ? legal : {},
    human ? me : replayOpening ? '?' : $('perspective').value,
    topic ? null : last,
    setup,
  )
  tactics.draw(opening, topic, $('perspective').value)
  editor.sync(st, human ? markGame() : null)
  if (setup) {
    for (const button of $('formation').children)
      button.setAttribute('aria-pressed', selected !== null && st.board[selected] === me + button.dataset.rank)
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
function selectionHint() {
  if (selected === null) return ''
  return rank(st.board[selected]) + ' · ' +
    (setup ? '再选一枚己方棋子交换' : Object.keys(legal[selected] || {}).length + ' 个可选落点')
}
function turnHint() {
  return st.markHints ? '点己子行军 · 点暗子标注' : '点选棋子，查看行军路线'
}
function valid(i, p) {
  const k = p.slice(1)
  if (k === '旗' && !map.bases.includes(i)) return '军旗只能放在大本营'
  if (k === '地雷' && i % 30 < 20) return '地雷只能放在后两排'
  if (k === '炸弹' && i % 30 < 5) return '炸弹不能放在第一排'
}
$('formation').onclick = async (e) => {
  if (busy && table.data && refreshing) await refreshing
  const target = e.target.closest('[data-rank]')
  if (!target || busy || !setup) return
  const matches = map.slots.filter((i) => st.board[i] === me + target.dataset.rank)
  const next = matches[(matches.indexOf(selected) + 1) % matches.length]
  selected = next === selected ? null : next
  if (selected !== null) sound.cue('pick', 0.68, 1.15)
  $('notice').hidden = true
  render()
}
async function cell(i, piece, annotate = false) {
  if (busy && table.data && refreshing) await refreshing
  if (layer()) return tactics.select(i)
  if (!human) {
    const mark = st.marksBySeat?.[$('perspective').value]?.[i]
    if (mark) notice(markLabel(mark))
    return
  }
  if (busy || reviewingRound || $('mark-editor').open) return
  if (piece && st.markHints && (annotate || selected === null || !legal[selected]?.[i])) {
    return editor.open(st, markGame(), piece, phaseName(piece[0]))
  }
  if (st.result || (!setup && st.active !== me) || (table.data && !table.data.prompt)) return
  $('notice').hidden = true
  const a = selected
  if (i === a) selected = null
  else if (a !== null && legal[a]?.[i]) {
    return guard(() => submitMove(a, i))
  } else if (st.board[i].startsWith(me)) {
    if (setup && a !== null) {
      const error = valid(i, st.board[a]) || valid(a, st.board[i])
      if (error) {
        return confirmAction({
          title: '无法交换棋子', message: error, action: '知道了', notice: true, danger: false, symbol: 'warning',
        })
      }
      ;[st.board[a], st.board[i]] = [st.board[i], st.board[a]]
      if (isGuest()) rememberLayout(pieces())
      sound.cue('place')
      selected = null
    } else if (!setup && !legal[i]) {
      return notice(
        map.bases.includes(i)
          ? '大本营内的棋子不能移动'
          : st.board[i] === me + '地雷'
            ? '地雷不能移动'
            : '这枚棋子无路可走',
      )
    } else {
      selected = i
      sound.cue('pick', 0.68, 1.15)
    }
  } else selected = null
  if (setup) return render()
  // Selection doesn't change the roster, conversation or clock.
  $('hint').textContent = selectionHint() || turnHint()
  $('log').querySelector('.traced')?.classList.remove('traced')
  board.draw(st, selected, legal, me, st.log[0], false)
}
let lastRound = []
async function confirmMove(frame) {
  const event = frame.log[0]
  const matches = frame.turn === st.turn + 1 && event?.seat === me &&
    event.path[0] === flight.from && event.path.at(-1) === flight.to
  flight.resolveFrame(matches ? frame : null)
  await flight.done
  flight = null
  return matches
}
async function submitMove(from, to) {
  // Only preview the path already authorized for this seat. No optimistic
  // board mutation, combat result, sound of a capture or next-turn prompt.
  const path = legal[from][to]
  const note = table.data ? chat.takeMove() : ''
  const before = st.board
  const event = { path, seat: me, enemy: before[to].slice(0, 1) }
  const duration = reduced.matches ? 0 : (path.length > 2 ? 200 : 140) / speed
  const pending = { from, to }
  const confirmation = new Promise(resolve => { pending.resolveFrame = resolve })
  stage.indicate(null)
  selected = null
  board.draw(st, null, {}, me, null, false)
  sound.travel(event, map.points, duration)
  $('headline').textContent = english ? 'Moving…' : '行军中…'
  $('hint').textContent = ''
  const waiting = setTimeout(() => {
    if (flight === pending) $('headline').textContent = english ? 'Confirming…' : '等待确认…'
  }, 400)
  pending.done = board.animate(event, duration, frame => sound.land(frame, map, me, before, duration), confirmation)
  flight = pending
  try {
    if (table.data) await table.act(from + '-' + to, note)
    else await practice('move', { move: [from, to] })
  } finally {
    clearTimeout(waiting)
    if (table.data) chat.finishMove(st.board !== before)
    flight = null
    pending.resolveFrame(null)
    await pending.done
    if (st.board === before) {
      selected = from
      render()
    }
  }
}
function animateMove(next, duration, before = st.board) {
  stage.indicate(null)
  const event = next.log[0]
  if (!event.path.length) return
  const ms = reduced.matches ? 0 : duration
  sound.travel(event, map.points, ms)
  return board.animate(event, ms, () => sound.land(next, map, human ? me : $('perspective').value, before, duration))
}
function stop(finished = false) {
  if (!finished) voice.cancel()
  playing = false
  frameTimer.cancel()
  if (!finished) phases.clear()
  replayTopic = review = ''
  openingUntil = 0
  if (replayOpening) {
    replayOpening = false
    render()
  }
}
function isGuest() {
  return table.data ? table.data.guest : status.spectator && !status.canCreateRooms
}
let practiceName = ''
for (const side of seats) {
  $('practice-seat').add(new Option((english ? 'Seat · ' : '换座 · ') + seatName(side), side))
}
if (english) {
  $('practice-name').placeholder = 'Guest name'
  $('practice-name').setAttribute('aria-label', 'Guest name')
  $('practice-seat').setAttribute('aria-label', 'Switch seat')
}
$('practice-name').onchange = e => {
  if (!setup || table.data || !isGuest()) return
  practiceName = e.target.value.trim()
  rememberNickname(practiceName)
  render()
}
$('practice-seat').onchange = e => {
  const seat = e.target.value
  e.target.value = me
  if (setup && !table.data && seat !== me) guard(() => practice('new', { seat }, pieces()))
}
async function practice(action, data = {}, draft) {
  $('notice').hidden = true
  const result = await api('practice', { action, token, turn: st?.turn, seat: me, ...data })
  stop()
  faceSeat(result.me || 'A')
  selected = null
  human = true
  token = result.token
  try {
    sessionStorage.setItem(cacheKey, token)
  } catch {}
  setup = result.setup
  legal = result.legal
  if (action === 'new' || action === 'resume') {
    $('practice-name').hidden = !isGuest()
    practiceName = $('practice-name').value = isGuest() ? guestNickname() : ''
  }
  if (action === 'new') {
    roomChat = true
    sound.clear()
  }
  lastRound = action === 'move' || action === 'continue' ? [st, ...result.frames] : []
  $('last').querySelector('span').textContent = lastRound.length ? '复看本轮' : '查看上步'
  for (const frame of result.frames) {
    const moving = ['move', 'continue'].includes(action)
    const confirmed = flight && await confirmMove(frame)
    if (moving && !confirmed && !layer()) await animateMove(frame, 340 / speed)
    st = frame
    if (setup) {
      if (draft === undefined && isGuest()) restoreGuestLayout()
      else if (validLayout(draft)) placeLayout(draft)
      if (isGuest()) rememberLayout(pieces())
    }
    render()
    if (action === 'new') phases.deploy(speed, true)
    if (action === 'start') phases.start(st, speed, myTurn())
    if (moving || action === 'surrender') phases.turn(st, speed, myTurn())
    if (moving && !reduced.matches && st.active !== me) await new Promise((r) => setTimeout(r, 235 / speed))
  }
}
async function openHuman() {
  if (replayId !== null) {
    location.assign(localPath('/games/junqi?play'))
    return
  }
  if (await table.enter()) return
  window.history.replaceState(null, '', localPath('/games/junqi?play'))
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
$('human').onclick = async () => {
  stop()
  await replayFrame
  if (!human) guard(openHuman)
}
function closeReview() {
  review = ''
  if (tour()) {
    dismissed = true
    if (playing) finishTour()
  }
}
$('plan-key').onclick = (event) => {
  const button = event.target.closest('[data-layer]')
  if (!button || !layer()) return
  review = button.dataset.layer
  sound.cue('pick', 0.48, 1.18)
  render()
}
$('tactics').onclick = () =>
  guard(async () => {
    if (layer()) return
    if (playing) stop()
    if (!opening) opening = (await api('frame?id=' + current.id + '&turn=0')).state
    panel = 'insights'
    review = 'mines'
    phases.clear()
    render()
  })
$('leave-plan').onclick = () =>
  guard(async () => {
    if (tour() && !playing && !status.spectator && following) {
      await api('control', { action: 'skip_briefing', id: current.id })
      phases.start(st, status.speed)
    }
    closeReview()
    render()
  })
for (const tab of tabs) {
  $(tab).onclick = () => {
    closeReview()
    panel = tab
    render()
  }
}
$('table-chat').onclick = (event) => {
  const row = event.target.closest('button[data-turn]')
  if (row) seek(+row.dataset.turn)
}
$('btn-login').onclick = () => location.assign(localPath('/?login=junqi'))
$('start').onclick = () =>
  guard(async () => {
    const ranks = pieces()
    if (!table.data) return practice('start', { pieces: ranks })
    const guest = table.data.guest
    await table.act('deploy', ranks.map(p => p === '地雷' ? '雷' : p[0]).join(''))
    if (guest) rememberLayout(ranks)
  })
$('surrender').onclick = () =>
  guard(async () => {
    const room = table.data
    const mode = room ? room.surrender : 'team'
    if (!mode || reviewingRound || !human || st.result || setup) return
    const ally = room && seats.find(s => table.player(s).corner === 'C')
    const ends = mode === 'team' || !st.players[ally].alive
    if (!(await confirmAction({
      title: ends ? '确认认负？' : '确认投降？',
      message: !room ? '本次试玩将结束，判我方负。'
        : ends ? '我方将判负，本局立即结束并保留回放。'
          : '你的棋子将全部撤下，队友继续行军。你可以留在房间观战。',
      action: '确认投降',
      symbol: 'stop',
    }))) return
    if (room) await table.send('junqi_surrender', { match: room.match, ticket: room.prompt?.ticket })
    else await practice('surrender')
  })
$('restart').onclick = () =>
  guard(async () => {
    if (table.data) return returnToLineup()
    if (st.result || await confirmAction({
      title: '重新布阵？', message: '当前练习进度将被清除。', action: '重新布阵',
    })) return practice('new')
  })
let preset = 0
function validLayout(saved) {
  if (!Array.isArray(saved) || saved.length !== 25) return false
  const ranks = pieces().sort()
  return saved.every((rank, j) => typeof rank === 'string' && !valid(map.slots[j], me + rank)) &&
    saved.slice().sort().every((rank, j) => rank === ranks[j])
}
function restoreGuestLayout() {
  const saved = guestLayout()
  if (validLayout(saved)) placeLayout(saved)
}
function placeLayout(ranks) {
  map.slots.forEach((i, j) => (st.board[i] = me + ranks[j]))
  selected = null
}
function changeLayout(ranks) {
  if (!setup) throw Error('布阵已结束')
  placeLayout(ranks)
  if (isGuest()) rememberLayout(ranks)
  sound.cue('place')
  render()
}
function randomLayout() {
  const current = pieces()
  const slots = current.map((_, j) => j)
  // Place the most restricted pieces first so officers cannot take the last HQ.
  const army = current.map(rank => ({
    rank, choices: slots.filter(j => !valid(map.slots[j], me + rank)),
  })).sort((a, b) => a.choices.length - b.choices.length)
  const ranks = []
  for (const { rank, choices } of army) {
    const free = choices.filter(j => !ranks[j])
    ranks[free[Math.floor(Math.random() * free.length)]] = rank
  }
  if (current.every((rank, j) => rank === ranks[j])) {
    const a = ranks.indexOf('司令'), b = ranks.indexOf('军长')
    ;[ranks[a], ranks[b]] = [ranks[b], ranks[a]]
  }
  return ranks
}
$('random-layout').onclick = () => guard(() => changeLayout(randomLayout()))
$('shuffle').onclick = () =>
  guard(() => {
    if (!table.data) return practice('new', {}, null)
    const options = Object.entries(table.data.prompt.formations)
    const [title, ranks] = options[preset++ % options.length]
    changeLayout(ranks)
    notice(title)
  })
const formations = formationLibrary({
  api, notice, pieces,
  valid: validLayout,
  apply: changeLayout,
})
$('save').onclick = () => formations(true)
$('restore').onclick = () => formations(false)
// Rejoining may skip the prior frame. Reconstruct only the visible contact,
// leaving casualties whose rank wasn't recorded face down.
function beforeContact(event) {
  const board = st.board.slice()
  const from = event.path[0], to = event.path.at(-1)
  const lost = event.outcome === '失利'
  const mutual = event.outcome === '同归于尽'
  board[from] = lost || mutual ? event.seat + '?' : board[to] || event.seat + '?'
  if (!lost) board[to] = event.enemy ? event.enemy + '?' : ''
  const marks = { ...st.marks }
  if (!lost && !mutual && marks[to]) marks[from] = marks[to]
  if (!lost) delete marks[to]
  const players = { ...st.players }
  for (const side of event.reveal) players[side] = { ...players[side], revealed: false }
  return { board, players, marks }
}
async function replayLast(event) {
  if (!event?.path.length) return trace(event)
  const before = beforeLast || beforeContact(event)
  selected = null
  reviewingRound = true
  phases.clear()
  try {
    render()
    $('last').disabled = true
    $('headline').textContent = english ? 'Last move' : '回看上步'
    board.draw(before, null, {}, me, null, false)
    board.trail(event)
    await new Promise(resolve => setTimeout(resolve, 420))
    await animateMove(st, Math.min(1600, 560 + event.path.length * 70), before.board)
  } finally {
    reviewingRound = false
    trace(event)
  }
}
function trace(event) {
  if (!event) return
  selected = null
  render()
  board.draw(st, null, legal, me, event, false)
  const line = $('log').querySelector('[data-turn="' + event.turn + '"]')
  line?.classList.add('traced')
  if (!event.path.length) {
    $('hint').textContent = phaseName(event.seat) + event.outcome
    return
  }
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
  const button = e.target.closest('button[data-turn]')
  if (!button) return
  const turn = +button.dataset.turn
  if (button.dataset.message && table.data?.canChat && !e.target.closest('time')) {
    const row = st.chat.find(r => messageKey(r) === button.dataset.message)
    if (row && chat.address(row.seat, e.target.closest('.chat-avatar, strong') ? null : row)) return
  }
  if (human) guard(() => turn === st.turn && table.data ? replayLast(st.log[0]) : trace(st.log.find((e) => e.turn === turn)))
  else seek(turn)
}
$('last').onclick = () =>
  guard(async () => {
    if (table.data?.replay_id) return location.assign(replayLink('junqi', table.data.replay_id))
    if (!lastRound.length) return replayLast(st.log[0])
    const saved = st
    selected = null
    try {
      reviewingRound = true
      st = lastRound[0]
      render()
      for (const next of lastRound.slice(1)) {
        $('phase').textContent = '本轮回看'
        await new Promise((r) => setTimeout(r, 380))
        await animateMove(next, 480)
        st = next
        render()
        phases.turn(st, 1)
      }
    } finally {
      reviewingRound = false
      st = saved
      render()
    }
  })
$('roster').onclick = (e) => {
  const target = e.target.closest('button.portrait')
  if (!target) return
  const side = target.parentElement.dataset.side
  if (table.data) return table.choose(side)
  if (human) {
    if (setup && !busy) stage.open(side)
    return
  }
  $('perspective').value = $('perspective').value === side ? '' : side
  render()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('shared-model-picker').hidden) return picker.close()
  if (
    e.key === 'Escape' &&
    !$('new-modal').hidden &&
    !document.querySelector('.ar-modal:not([hidden]):not(#new-modal)')
  )
    return $('cancel').click()
  if (document.querySelector('dialog[open], .ar-modal:not([hidden])')) return
  if (
    !human &&
    st &&
    !e.target.closest('input,select,textarea') &&
    !(e.key === ' ' && e.target.closest('button,a'))
  ) {
    const action = { ArrowLeft: 'prev', ArrowRight: 'next', ' ': 'toggle' }[e.key]
    if (action) {
      e.preventDefault()
      if (!e.repeat) $(action).click()
      return
    }
  }
  if (e.key !== 'Escape') return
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
  if (setup && !busy) stage.open(me)
}
$('rules').onclick = () => $('guide').showModal()
$('close').onclick = () => $('guide').close()
$('guide').onclick = (e) => {
  if (e.target === $('guide')) $('guide').close()
}

const controlsSpeed = () => following && !status.spectator && !current.result
function toolbar() {
  const arranging = replayOpening || !!layer() || (st.phase === 'deploy' && !current.config.decisionEngine)
  sound.music(st, playing || (following && (status.running || status.busy)), arranging)
  const controllable = controlsSpeed()
  $('toggle').textContent = controllable
    ? status.running
      ? '暂停'
      : st.phase === 'deploy' && status.deployment?.failed.length
        ? '重试布阵'
        : st.turn || st.phase === 'play'
          ? '继续'
          : '开始对局'
    : playing || (following && status.running)
      ? '暂停'
      : st.turn === current.latest
        ? '重播'
        : '播放'
  $('toggle').title = $('toggle').textContent
  $('toggle').classList.toggle('pause', $('toggle').textContent === '暂停')
  $('toggle').classList.toggle('command', controllable && !status.running)
  $('toggle').disabled =
    (!controllable && !current.latest && !status.running) || (controllable && status.busy && !status.running)
  $('first').disabled = $('prev').disabled = st.turn <= (current.start || 0)
  $('next').disabled = st.turn >= current.latest && (!controllable || status.running || status.busy)
  $('latest').disabled = st.turn === current.latest && (following || replayId !== null)
  $('scrub').dataset.playing = String(!!playing)
  $('scrub').min = current.start || 0
  $('scrub').max = current.latest
  if (!$('scrub').matches(':active')) $('scrub').value = st.turn
  $('scrub').disabled = !current.latest
  updateScrub()
  $('speed').textContent = (controllable ? status.speed : speed) + '×'
}
async function sync() {
  const raw = await readStatus(() => api('status'))
  // A pinned replay is read-only, including when the owner is watching.
  canLogin = !!raw.can_login
  const ownerView = !raw.spectator
  status = Object.assign(viewing(raw), { ownerView })
  if (!$('new-modal').hidden) validatePicks()
  providers.setProfiles(status.profiles)
  current = status.matches.find((m) => m.id === status.id)
  replayPlayers = current.roomSeats ? roomPlayers(current.roomSeats) : null
  if (replayPlayers) {
    status.ownerView = false
    panel = 'moves'
  }
}
let previousId, wasRunning
async function show(turn, animate = false) {
  turn = Math.max(turn, current.start || 0)
  const frame = await waitForFrame(replayFrames.read(current.id, turn))
  // sync clears the old ledger synchronously before requesting any new rows.
  const reports = !replayPlayers && rail.sync(api, status, current, turn).catch((e) => notice(e.message))
  if (previousId !== current.id) {
    roomChat = true
    dismissed = false
    opening = null
    review = ''
  }
  if (!turn && frame.state.phase !== 'deploy') opening = frame.state
  const entering =
    frame.state.phase === 'deploy' &&
    (status.running || status.busy) &&
    (human || current.id !== previousId || st?.phase !== 'deploy' || !wasRunning)
  const starting = animate && st?.phase === 'deploy' && frame.state.phase === 'play'
  const moving = animate && st && st.turn + 1 === turn && !starting
  const rate = following ? status.speed : speed
  voice.setSpeed(rate || 1)
  if (moving && !layer()) await animateMove(frame.state, 225 / rate)
  human = setup = false
  selected = null
  legal = {}
  st = frame.state
  replayThought = replayPlayers ? frame.thought || '' : ''
  st.marksBySeat = frame.marks
  chatRows = frame.chat ?? st.log.filter((e) => e.report?.quip).reverse().map((e) => e.report)
  previousId = current.id
  wasRunning = status.running || status.busy
  render(animate)
  gameReady()
  if (playing) replayFrames.warm(current.id, st.turn + 1, current.latest)
  if (entering && !current.config.decisionEngine) phases.deploy(rate)
  if (starting && !tour()) {
    const duration = phases.start(st, rate)
    if (!current.config.decisionEngine) openingUntil = performance.now() + duration * 0.82
  }
  if (animate && st.turn > 0 && !layer()) phases.turn(st, rate)
  if (reports) {
    await reports
    if (st === frame.state && !layer()) rail.render(st, status, current, following, opening)
  }
}
async function watch(refresh = true) {
  stop()
  faceSeat('A')
  sound.clear()
  if (refresh) await sync()
  if (replayId === null && location.search) window.history.replaceState(null, '', localPath('/games/junqi'))
  following = replayId === null && !(status.spectator && current.result && current.latest)
  await show(following ? current.latest : replayTurn(current.latest))
  if (!following && !reduced.matches && !replayPaused && replayTurn(current.latest) < current.latest) play()
}
async function control(action, body = {}) {
  if (status.spectator) return
  await api('control', { action, ...body })
  if (action === 'new') {
    $('perspective').value = ''
    panel = 'insights'
  }
  if (action === 'speed') {
    await sync()
    render()
  } else {
    if (action === 'play' || action === 'step') wasRunning = false
    await watch()
  }
  // Do not wait out an idle poll interval when the first tokens arrive.
  if (status.running) {
    clearTimeout(pollTimer)
    pollTimer = setTimeout(poll, 150)
  }
}
// Let the current piece land, even if the viewer pauses or seeks mid-flight.
async function seek(turn, live = false, animate = false) {
  stop()
  await replayFrame
  if (human) return
  sound.clear()
  return guard(async () => {
    following = live && replayId === null
    await show(Math.max(0, Math.min(turn, current.latest)), animate)
  })
}
let finishTour
function play() {
  replayFrames.warm(current.id, st.turn + 1, current.latest)
  const fromReview = !!review
  stop()
  if (fromReview) render()
  playing = true
  $('phase').textContent = phaseText()
  const tick = async () => {
    if (!playing) return
    if (voice.busy) return frameTimer.schedule(tick, 50)
    if (!busy) {
      replayFrame = guard(async () => {
        if (st.turn < current.latest) await show(st.turn + 1, true)
        if (st.turn >= current.latest) {
          stop(true)
          toolbar()
        }
      })
      await replayFrame
      replayFrame = null
    }
    if (playing) frameTimer.schedule(tick, 660 / speed)
  }
  // Legacy replays have a complete opening board but no phase field.
  if (!replayPlayers && !fromReview && st.turn === 0 && opening && st.phase !== 'deploy') {
    replayOpening = true
    render()
    finishTour = () => {
      review = replayTopic = ''
      render()
      frameTimer.schedule(tick, phases.start(st, speed))
    }
    const section = (topic, next) => {
      replayTopic = topic
      render()
      frameTimer.schedule(next, 4800 / Math.max(1, speed))
    }
    frameTimer.schedule(() => {
      replayOpening = false
      section('mines', () => section('force', finishTour))
    }, phases.deploy(speed))
  } else {
    toolbar()
    frameTimer.schedule(tick, 600 / speed)
  }
}
$('toggle').onclick = async () => {
  if (playing) {
    const topic = layer()
    stop()
    sound.clear()
    review = topic
    render()
    return
  }
  await replayFrame
  return guard(async () => {
    if (following && !status.spectator && !current.result) {
      const hold = status.running && layer()
      await control(status.running ? 'pause' : 'play')
      if (hold) {
        review = hold
        render()
      }
      return
    }
    if (following && status.running) {
      review = layer()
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
  if (table.data || replayId !== null) return location.assign(localPath('/games/junqi'))
  if (human) {
    panel = 'insights'
    guard(watch)
  }
}
$('first').onclick = () => seek(0)
$('prev').onclick = () => seek(st.turn - 1)
$('next').onclick = () => (st.turn < current.latest ? seek(st.turn + 1, false, true) : guard(() => control('step')))
$('latest').onclick = () => seek(current.latest, true)
function updateScrub() {
  const slider = $('scrub')
  slider.style.setProperty('--played', ((slider.value - slider.min) / (slider.max - slider.min || 1)) * 100 + '%')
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
bindSpeedMenu($('fast'), () => speed, (next) => {
  speed = next
  $('fast').textContent = speed + '×'
})
bindSpeedMenu($('speed'), () => controlsSpeed() ? status.speed : speed, (next) => {
  if (controlsSpeed()) return guard(() => control('speed', { speed: next }))
  voice.setSpeed(next)
  if (replayOpening || replayTopic) frameTimer.rescale(Math.max(1, speed), Math.max(1, next))
  else frameTimer.rescale(speed, next)
  speed = next
  toolbar()
}, () => controlsSpeed() ? liveRates : replayRates)
$('perspective').onchange = render
$('usage').onclick = () =>
  guard(async () => {
    const room = table.data
    if (room?.match || replayPlayers) {
      const target = room?.match ? { id: room.id, match: room.match } : { replay: current.id }
      try {
        usage.open(await roomUsageData(target, room?.seats || current.roomSeats))
      } catch (err) {
        notice(err.message)
      }
      return
    }
    const { rows: calls } = await api('calls?id=' + current.id)
    usage.open({ match: current, matches: status.matches.filter((m) => !m.roomSeats), models: status.models, calls })
  })
const history = createMatchHistory({
  game: 'junqi',
  colors,
  status: () => {
    // The shared history calls an unqualified 'local' seat a heuristic.
    // Present the version saved at creation, never today's server version.
    const matches = status.matches.map(m => {
      const engine = m.config.decisionEngine
      if (!engine) return m
      const models = Object.fromEntries(seats.map(s => [s, m.config.models[s] === 'local' ? engine : m.config.models[s]]))
      return { ...m, config: { ...m.config, models } }
    })
    const view = { ...status, matches }
    return table.data ? { ...view, spectator: true, id: table.data.replay_id } : view
  },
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
    await waitForFrame(sync())
    history()
  })
function switchModel(s) {
  if (human || status.spectator || (status.decisionEngine && !current.config.decisionEngine) || current.result || status.running || status.busy || !following) return
  const id = current.id
  picker.open({
    title: '切换' + phaseName(s) + (status.decisionEngine ? '聊天 AI' : '模型'),
    localName: status.decisionEngine ? '不聊天' : undefined,
    current: current.config.models[s],
    models: status.models,
    profiles: status.profiles,
    owner: !status.spectator,
    onManage: () => providers.open(status.profiles),
    pick: (model) =>
      guard(async () => {
        await sync()
        if (id !== current.id || current.result || status.running || status.busy)
          return notice('对局状态已变化，请重新选择')
        await control('seat_model', { seat: s, model, chat: !!status.decisionEngine })
      }),
  })
}
function validatePicks() {
  return validateLineup(choices, status, status.decisionEngine ? () => '' : undefined)
}
function picks() {
  $('cast-options').hidden = !status.decisionEngine
  if (status.decisionEngine) {
    const enabled = seats.some(s => choices[s] !== 'local')
    $('cast-options').querySelector('strong').textContent = enabled ? '聊天 AI · 计入用量' : '选择聊天 AI'
    $('cast-options').querySelector('span').textContent = status.layoutEngine + ' 布阵 · ' + status.decisionEngine + ' 走棋'
  }
  $('picks').innerHTML = seats
    .map((s) => {
      const id = identity(s, choices[s], status.models[choices[s]])
      const avatar = portraitCanvas(id, 128)
      const model = seatModel(choices[s], status)
      if (status.decisionEngine && choices[s] === 'local') {
        model.name = '不聊天'
        model.title = phaseName(s) + ' · 当前不聊天'
      }
      return `<button data-pick="${s}" data-side="${s}" title="${model.title}" aria-haspopup="dialog">${avatar}<strong>${phaseName(s)}</strong><span class="pick-model">${model.name}<small>${model.effort}</small></span></button>`
    })
    .join('')
  stage.preview($('picks'))
  validatePicks()
}
$('btn-new').onclick = () =>
  guard(async () => {
    await waitForFrame(sync())
    if (status.running || status.busy) return notice('请暂停并等待当前行动结束')
    stop()
    if (!human) toolbar()
    choices = Object.fromEntries(
      seats.map((s) => {
        const key = current.config.models[s]
        return [s, !status.decisionEngine && status.models[key] && key.includes('|') ? key : 'local']
      }),
    )
    $('seed').value = Math.floor(Math.random() * 900000 + 100000)
    $('new-error').textContent = ''
    clearLineupUndo()
    picks()
    $('new-modal').hidden = false
    sound.prime()
  })
$('picks').onclick = (e) => {
  const s = e.target.closest('[data-pick]')?.dataset.pick
  if (!s) return
  openLineupPicker({
    picker, title: '选择' + phaseName(s) + (status.decisionEngine ? '聊天 AI' : '模型'),
    localName: status.decisionEngine ? '不聊天' : undefined,
    seat: s, seats, draft: choices, status, render: picks,
    assignments: seats.map(id => ({key: choices[id], position: phaseName(id), current: s === id})),
    manage: () => providers.open(status.profiles),
  })
}
$('btn-providers').onclick = () => providers.open(status.profiles)
$('launch').onclick = () =>
  guard(async () => {
    await providers.settled()
    if ($('new-modal').hidden || !validatePicks() || !$('seed').reportValidity() || status.spectator) return
    $('launch').disabled = true
    $('launch').setAttribute('aria-busy', 'true')
    try {
      await control('new', { models: choices, chat: !!status.decisionEngine, seed: +$('seed').value, max_turns: +$('limit').value })
      closeNew()
    } catch (e) {
      $('new-error').hidden = false
      $('new-error').textContent = e.message
    } finally {
      $('launch').removeAttribute('aria-busy')
      validatePicks()
    }
  })
function closeNew() {
  $('new-modal').hidden = true
  stage.resume()
}
$('cancel').onclick = $('new-modal').querySelector('.ar-modal-close').onclick = closeNew
$('new-modal').onclick = (e) => {
  if (e.target === $('new-modal')) closeNew()
}
function scheduleRoomPoll() {
  clearTimeout(pollTimer)
  const delay = table.pollDelay(table.data.state ? 600 : 1050)
  if (delay && !document.hidden) pollTimer = setTimeout(poll, delay)
}
async function poll() {
  if (!document.hidden && !busy && st) {
    if (table.data) {
      refreshing = table.poll(commit => !busy && guard(commit)).catch(e => notice(e.message))
      await refreshing
      refreshing = null
    } else if (human && !setup && !st.result && !st.players[me].alive) await guard(() => practice('continue'))
    if (!human && replayId === null) {
      refreshing = guard(async () => {
        const previous = status
        const old = current
        await sync()
        if (old.id !== current.id || previous.spectator !== status.spectator) {
          stop()
          following = true
          await show(current.latest)
        } else if (following && st.phase === 'deploy' && (!status.deployment || (previous.busy && !status.busy))) {
          // Deployment replaces frame zero; the move counter has not advanced.
          await show(0, true)
        } else if (
          following &&
          !dismissed &&
          status.briefing !== previous.briefing &&
          st.phase === 'play' &&
          !st.turn
        ) {
          if (status.briefing === 'start') {
            review = ''
            openingUntil = performance.now() + phases.start(st, status.speed) * 0.82
          }
          if (status.briefing === 'force') sound.cue('pick', 0.5, 1.14)
          render()
        } else if (following && (current.config.decisionEngine || !voice.busy) && current.latest !== st.turn && performance.now() >= openingUntil) {
          // A very quick local move can arrive while the opening is still on
          // screen. Play through short gaps, but jump to live after a long absence.
          await show(current.latest - st.turn <= 3 ? st.turn + 1 : current.latest, true)
        } else if (following && status.chatTurn && status.chatTurn !== previous.chatTurn && current.latest === st.turn) {
          await show(st.turn)
        } else if (!playing) {
          if (following && st.phase === 'deploy') {
            if (!previous.running && status.running) phases.deploy(status.speed)
            const ready = status.deployment?.ready || []
            const arrivals = ready.filter((s) => !previous.deployment?.ready.includes(s))
            if (arrivals.length && ready.length < 4) phases.ready(arrivals[0], ready.length)
          }
          if (
            JSON.stringify(previous.deployment) !== JSON.stringify(status.deployment) ||
            current.latest !== old.latest ||
            previous.running !== status.running ||
            previous.busy !== status.busy ||
            previous.error !== status.error ||
            previous.speed !== status.speed ||
            seats.some((s) => current.config.models[s] !== old.config.models[s])
          )
            render()
          else if (!layer() && (status.busy || previous.busy)) rail.render(st, status, current, following, opening)
        }
      })
      await refreshing
      refreshing = null
    }
  }
  schedulePoll()
}
function schedulePoll() {
  if (table.data) return scheduleRoomPoll()
  if (!human && replayId !== null) return
  const streaming = !human && following && status?.busy && status.ownerView && !status.decisionEngine
  const behind =
    !document.hidden && !human && following && current?.latest > st?.turn && performance.now() >= openingUntil
  const interval = streaming
    ? 200
    : !human && status?.running
      ? Math.min(360, 580 / status.speed)
      : !human && current?.result ? 10000 : !human && status?.decisionEngine ? 2500 : 1200
  clearTimeout(pollTimer)
  pollTimer = setTimeout(poll, behind ? (voice.busy && !current.config.decisionEngine ? 300 : 75) : interval)
}
document.addEventListener('visibilitychange', () => {
  if (table.data) {
    clearTimeout(pollTimer)
    if (!document.hidden && !refreshing && table.pollDelay()) poll()
  } else if (!document.hidden && pollTimer && !refreshing && !human && replayId === null) {
    clearTimeout(pollTimer)
    poll()
  }
})
guard(async () => {
  ;[map] = await Promise.all([api('map'), sync()])
  const perspective = new URLSearchParams(location.search).get('perspective')
  if (replayId !== null && seats.includes(perspective)) $('perspective').value = perspective
  board = createBoard(map, cell)
  if (replayId === null && (table.id || new URLSearchParams(location.search).has('play'))) await openHuman()
  else {
    if (!current.config.decisionEngine) voice.install()
    await watch(false)
  }
  gameReady()
  schedulePoll()
})
