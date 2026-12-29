import { t } from '/shared/locale.js'
import { voice } from '../../shared/voice.js'
import { gameReady, gameFailed, waitForFrame } from '/shared/game-loading.js'
import { roomPlayers } from '/shared/room-players.js'
import { joinCouncil, councilPlayers, recoveryLabel } from './room.js'
import { readStatus, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'
import { warmPortraits, reduced } from '/shared/portraits.js'
import { councilSeconds } from '../../shared/actors/pacing.js'
import { createModelPicker, createProvidersModal } from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { estimate, costLabel } from '/shared/pricing.js'
import { roster } from './cast.js'
import { icon } from './icons.js'
import { councilSound } from './sound.js'
import { council, colors } from './council.js'
import { sequence, playback, openingNight, roomSequence } from './actions.js'
import { tableVotes } from './relations.js'
import { timeline, replaySteps, discussion, syncDeadline } from './timeline.js'
import { ritual } from './ritual.js'
import { createTraceUsage } from './traces.js'
import { createReport } from './report.js'
import { modelSeats, setup, winReason, winRules } from './lobby.js'

const $ = id => document.getElementById(id)
const api = '/api/games/mafia/'
const sound = councilSound(icon)
const fx = ritual()
for (const id of ['btn-play','btn-step','btn-prev']) {
  for (const event of ['pointerenter','pointerdown','focus']) {
    $(id).addEventListener(event, fx.warm, { once:true })
  }
}
const usage = createUsageModal({ game:'mafia', seatColors:colors })
const traces = createTraceUsage(usage,flash)
const picker = createModelPicker()
const provider = createProvidersModal({
  limitNote:'每次行动最多重试一次。失败后暂停，已提交的选择会保留。',
  onUpdate(models,profiles) {
    Object.assign(data,{ models, profiles })
    if (room.active) return room.refresh()
    refreshSetup()
    render()
  },
})
const manage = () => provider.open(data.profiles)
let data = { matches:[], spectator:true, models:{} }
let state, turn = 0, line = null, follow = true, speed = 1, syncingUntil = 0
let god = replayId < 0 ? new URLSearchParams(location.search).get('review') !== '0' : localStorage.getItem('arena.mafia.godview') !== '0'
let replayTimer, pollTimer, flashTimer, version = 0, sending = false
let scene = null, speechIndex = -1, spokeAt = 0
const frames = new Map()
let journal, track, fullTrack
function indexJournal(latest) {
  journal = latest
  track = timeline(latest.log,latest.turn,god,data.live_speeches || [])
  fullTrack = god ? track : timeline(latest.log,latest.turn,true,data.live_speeches || [])
}
function position() {
  if (follow && !scene && speechIndex>=0 && turn===journal.turn && speechIndex<track.liveCount) {
    return track.position(turn+1,speechIndex)
  }
  return track.position(turn,line,scene?.clock)
}
function nodeName(index) {
  const node = track.nodes[index]
  return node.seat ? match().names[node.seat] + ' · ' + node.label : node.label
}
function describe(index) {
  return nodeName(index) + '　' + index + ' / ' + (track.nodes.length-1)
}
let calls = []
const completedAttempts = row => !row.retried && !row.failed?.endsWith('，已重试')
const match = () => data.matches.find(m => m.id === data.id)
const canPlay = () => !data.spectator && !!match()?.config?.dark && !match().result
const isReplay = () => !follow || !canPlay()
const currentSpeed = () => isReplay() ? speed : data.speed
let privateView, pendingRoom, speechTimer
function onStage(snapshot) {
  return scene ? {...snapshot, last_votes:{}, log:snapshot.log.concat(scene.clock.rows)} : snapshot
}
function view() {
  if (privateView) return scene ? {...privateView, state:onStage(privateView.state),
    action:scene.clock.action, speech:null, prompt:false, playing:true} : privateView
  if (!state) return
  const live = !scene && follow && data.busy && match().latest === turn
  const speeches = live ? data.live_speeches?.slice(0,speechIndex + 1) : []
  const spoken = !scene && follow && state.autonomous && state.log.at(-1)?.type === 'speech'
  const current = live && state.phase === 'day_speech' && speeches?.at(-1)
  const speech = line != null ? state.last_speeches[line] : current || (spoken ? state.last_speeches.at(-1) : null)
  const duration = councilSeconds(speech, currentSpeed(), reduced.matches)
  const visible = onStage(state)
  return { people:match().people, me:match().me, recorded:!!match().roomSeats,
    data:{...data,live_speeches:speeches}, match:match(), turn, state:visible, line, live, speech, duration, calls:calls.filter(completedAttempts),
    action:scene?.clock.action, running:data.running, reveal:god || !!state.result, speed:currentSpeed(),
    playing:scene ? !scene.clock.paused : !!replayTimer || (follow && data.running) }
}
const report = createReport({
  traces,
  replay:() => safely(togglePlay),
  returnToEnd:done => safely(async () => {
    await seek(match().latest,true)
    done()
  }),
  watch:(n,key) => safely(async () => {
    const moment = key && track.nodes.find(node=>node.key===key)
    if (moment) return seek(n,false,false,moment)
    const id = data.id
    await seek(n-1)
    if (data.id === id && turn === n-1) await seek(n,false,true)
  }),
})
const draw = council(view, (seat, repair) => picker.open({
  title: repair ? t('更换本局模型') + ' · ' + match().names[seat] : '更换' + match().names[seat] + '的模型',
  current: match().config.models[seat],
  assignments: modelSeats(match().config.models, match().names, seat),
  models:Object.fromEntries(Object.entries(data.models).filter(([k]) => k.includes('|'))), localName:'', profiles:data.profiles, owner:!data.spectator, onManage:manage,
  pick: model => safely(() => send({ action:'seat_model', seat, model, repair })),
}), report, render)
const refreshSetup = setup({status:() => data, match, picker, manage, settled:provider.settled, send})
const history = createMatchHistory({
  game:'mafia', colors, status:() => {
    // The details view should describe the rules that were actually used.
    return {...data, matches:data.matches.map(m => {
      if (!god && m.id === data.id && !state?.result) {
        return {...m,summary:{},winner:'',win_reason:'',result:m.result ? '已结束' : ''}
      }
      if (!god && !m.result) return {...m,summary:{}}
      if (!m.result) return m
      const label = (winRules[m.config.win_rule] || winRules.parity).name
      return {...m, result:[label,m.result,winReason(m)].filter(Boolean).join(' · ')}
    })}
  },
  act: (action,target) => send({action,target}),
})
function usageContext() {
  // Even a list of nocturnal callers can identify the wolves.
  const hidden = !god && !state?.result
  const rows = calls.filter(r => r.turn < turn || (r.turn === turn && line == null))
  return { match:match(), matches:data.matches.filter(m => !m.roomSeats), models:data.models, calls:hidden ? [] : rows }
}

function flash(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { $('toast').hidden = true }, 4800)
}
async function safely(fn) {
  try { await fn() } catch (e) { flash(e.message) }
}
const replayFrames = replayWindow(
  (id, turn) => request('frame?id=' + id + '&turn=' + turn + (id < 0 && god ? '&review=1' : '')),
  { game: 'mafia', speed: () => speed },
)
async function request(path, body) {
  const res = await fetch(api + path, { cache:path.startsWith('frame?') || path.startsWith('timeline?') ? 'default' : 'no-store', signal:AbortSignal.timeout(10000), ...(body ? {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body),
  } : {}) })
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}))
    throw new Error(detail.error || (res.status === 403 ? '当前为观战模式，请在大厅登录后操作' : '请求失败 · ' + res.status))
  }
  return res.json()
}
async function frame(id, n) {
  const k = id + ':' + n
  if (!frames.has(k)) {
    const result = await waitForFrame(replayFrames.read(id, n))
    frames.set(k,{...result.state,events:result.events || []})
    if (frames.size > 120) frames.delete(frames.keys().next().value)
  }
  return frames.get(k)
}

function render(mode) {
  if (privateView) return renderStage(view().playing,1,mode)
  if (!state) return
  const m = match(), replay = isReplay()
  const playing = scene ? !scene.clock.paused : replay ? !!replayTimer : data.running
  $('match-id').textContent = m.roomSeats ? '真人局 ' + Math.abs(m.id) : '#' + m.id
  $('btn-godview').hidden = !!m.roomSeats && !m.result
  traces.toolbar(m,$('btn-usage'))
  $('fee').hidden = !!m.roomSeats
  $('btn-new').disabled = sending || data.busy || data.running
  $('btn-new').title = data.busy || data.running ? '请先暂停对局' : '新建对局'
  $('btn-providers').disabled = data.running || data.busy
  $('exit-replay').hidden = replayId === null
  $('guest').hidden = replayId !== null || !data.spectator
  $('btn-rooms').hidden = (data.spectator && !data.canCreateRooms && !data.joinedRoom) || replayId !== null
  const roomLabel = data.joinedRoom ? '返回对局' : '真人 VS AI'
  if ($('btn-rooms').title !== roomLabel) {
    $('btn-rooms').title = $('btn-rooms').querySelector('span').textContent = roomLabel
  }
  $('btn-godview').innerHTML = icon(god ? 'eye':'mask') + '<span>' + (god ? '上帝视角' : '迷雾视角') + '</span>'
  $('btn-godview').setAttribute('aria-pressed',String(god))
  $('btn-godview').setAttribute('aria-label',god ? '切换到迷雾视角':'切换到上帝视角')
  const cursor = position(), end = track.nodes.length-1
  $('turn-label').textContent = '节点 ' + cursor + ' / ' + end
  $('turn-label').title = describe(cursor)
  $('node-name').textContent = track.nodes[cursor].seat && (!scene || scene.clock.action.entry) ? nodeName(cursor) : ''
  const syncing = replayId === null && follow && !m.result && performance.now() < syncingUntil
  const status = scene ? playing ? '行动中' : '已暂停' : replayTimer ? '回放中' : state.result || (!follow ? '回看暂停' : data.busy && !data.running ? '正在结算'
    : data.running ? data.recovering ? recoveryLabel(data.recovery) : data.busy && !data.live_speeches?.length ? '推演中' : '进行中' : syncing ? '直播同步中' : turn ? data.spectator ? '等待直播更新' : '已暂停' : '待开局')
  $('state-label').textContent = status
  $('state-label').classList.toggle('active',!!playing || syncing || (!scene && follow && data.running))
  const play = $('btn-play')
  play.innerHTML = icon(playing ? 'pause':'play')
  play.title = scene?.mode === 'step' ? playing ? '暂停动画' : '继续动画'
    : playing ? replay ? '暂停回放' : '暂停对局' : replay ? '播放回放' : turn ? '继续对局' : '开始对局'
  play.setAttribute('aria-label',play.title)
  play.disabled = sending || (!scene && (replay ? !m.latest : data.busy && !data.running))
  $('btn-speed').textContent = currentSpeed() + '×'
  $('btn-first').disabled = $('btn-prev').disabled = (!cursor && !scene) || sending
  $('btn-step').disabled = sending || (cursor >= end && (!canPlay() || data.busy || data.running || !follow))
  $('btn-live').disabled = follow && !replayTimer && cursor === end
  const scrub = $('scrub')
  scrub.dataset.playing = String(playing)
  scrub.max = end
  if (!scrubbing) {
    scrub.value = cursor
    if (replayId > 0) {
      const node = track.nodes[cursor]
      scrub.dataset.cloudNode = god ? cursor : fullTrack.nodes.findIndex(n => n.turn === node.turn && n.key === node.key)
    }
    scrub.setAttribute('aria-valuetext',describe(cursor))
    scrub.style.setProperty('--progress',(100*cursor/(end||1))+'%')
  }
  const failed = calls.filter(r => r.failed && completedAttempts(r) && r.turn <= turn).length
  const warn = data.error || (failed && (god || state.result) ? '请求失败 ' + failed + ' 次 · 详见 AI 用量' : '')
  $('err-bar').textContent = warn
  $('err-bar').hidden = !warn
  const ctx = usageContext()
  $('fee').textContent = !god && !state.result ? '用量已隐藏' : costLabel(estimate(ctx.calls))
  if (!m.roomSeats && !traces.active) usage.update(ctx)
  const live = follow && data.running
  renderStage(scene ? playing : !!replayTimer || live,currentSpeed(),mode)
}
function renderStage(playing,rate,mode) {
  draw()
  sound({...view(),slow:draw.slow},playing,rate,mode)
}

function clearScene() {
  if (!scene) return
  scene.clock.pause(true)
  scene = null
  fx.clear()
}
function present(snapshot, mode, paused = false, opening = !turn && mode !== 'step', entry = '') {
  const seatProjection = match().roomSeats && !snapshot.review
  const base = seatProjection ? roomSequence(state,snapshot) : sequence(state,snapshot,god,opening)
  if (seatProjection && opening) base.unshift(openingNight(state.day))
  const steps = mode === 'replay' ? replaySteps(base,snapshot) : base
  if (!steps.length) return false
  const startAt = entry ? steps.findIndex(step=>step.entry===entry) : -1
  if (entry && startAt < 0) return false
  clearTimeout(replayTimer)
  replayTimer = null
  line = null
  playScene(steps,snapshot,mode,() => {
    turn = snapshot.turn
    state = snapshot
    line = null
    if (mode === 'replay' && !snapshot.result) scheduleReplay()
    catchUpSpeech()
    render()
  },startAt,paused)
  return true
}

function playScene(steps,snapshot,mode,commit,startAt = -1,paused = false) {
  fx.warm()
  const clock = playback(steps, {
    startAt,
    // Live discussion may already be arriving while night is on screen.
    rate:() => privateView ? (draw.slow ? .94 : 1.32)
      : currentSpeed() * (draw.slow ? (mode === 'live' ? .61 : .39)
      : mode === 'live' && state.phase === 'night' ? 1.6 : 1),
    change:render,
    paint(action,progress) {
      fx.paint(action,progress)
      if (draw.slow && progress > .94) {
        $('focus-shot').style.setProperty('--shot-opacity',String((1-progress)/.06))
      }
    },
    done() {
      clearScene()
      commit()
    },
  })
  scene = { mode, snapshot, clock }
  clock.pause(paused)
  if (paused) fx.paint(clock.action,startAt >= 0 ? .7 : .28)
}

// Keep polling while a cue plays. Only commit a new log, role card and
// actionable form together. The latest projection includes any missed turns.
function showRoom(next, panel) {
  if (!privateView) {
    ++version
    clearTimeout(pollTimer)
    stop()
    state = null
  }
  const entering = !privateView || privateView.lobby || next.match.id !== privateView.match.id
  if (next.lobby || next.paused || entering) {
    clearScene()
    pendingRoom = null
  } else if (scene) {
    pendingRoom = [next,panel]
    $('room-actions').inert = true
    return
  }
  clearTimeout(speechTimer)
  const started = privateView?.lobby && !next.lobby && !next.paused
  const opening = !next.lobby && !next.paused && !next.turn && (entering || privateView.paused)
  const steps = next.lobby || next.paused || (entering && !started)
    ? [] : roomSequence(privateView.state,next.state)
  if (opening || started) steps.unshift(openingNight(1))
  function commit() {
    privateView = next
    $('room-actions').inert = false
    render()
    if (!opening) panel()
    if (next.speech) speechTimer = setTimeout(() => {
      if (privateView === next && !scene) {
        privateView = {...next,speech:null}
        render()
      }
    },next.duration * 1000)
    const queued = pendingRoom
    pendingRoom = null
    if (queued) showRoom(...queued)
  }
  if (!steps.length) return commit()
  if (started && !opening) {
    // A fast night can finish between a guest's last lobby poll and their first game poll.
    privateView = {...privateView,lobby:false,playing:true}
    $('feed-list').replaceChildren()
    $('room-actions').replaceChildren()
    $('room-role').replaceChildren()
  } else if (opening) {
    privateView = next
  }
  $('room-actions').inert = true
  playScene(steps,next.state,'live',commit)
  render()
  // First-night controls need the same rendered seats as later turns.
  if (opening) panel()
}
function catchUpSpeech() {
  const count = data.live_speeches?.length || 0
  if (scene || !follow || !count || state.phase !== 'day_speech') { speechIndex = -1; return }
  const now = performance.now()
  if (speechIndex < 0 || (!voice.busy && speechIndex < count - 1 && (now - spokeAt) * data.speed >= 1350)) {
    speechIndex++
    spokeAt = now
  }
}

function schedulePoll() {
  clearTimeout(pollTimer)
  if (replayId === null || !state) pollTimer = setTimeout(() => {
    if (!document.hidden) refresh()
  }, data.busy || data.running || (follow && match()?.latest > turn) ? 280 : match()?.result ? 10000 : 1600)
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !room.active && (replayId === null || !state) && !sending) refresh()
})
async function refresh() {
  if (room.active) return
  clearTimeout(pollTimer)
  const token = ++version
  try {
    const res = await readStatus(() => request('status'))
    if (version !== token) return
    const next = viewing(res)
    if (next.running || next.busy || (replayId != null && !replayPaused)) fx.warm()
    for (const item of next.matches) if (!item.roomSeats) item.names = roster(item.config.cast_models || item.config.models)
    const m = next.matches.find(x => x.id === next.id)
    if (!m) throw new Error('没有可用的对局')
    if (m.roomSeats) m.people = councilPlayers(roomPlayers(m.roomSeats))
    const switched = next.id !== data.id || !state
    const opening = switched && next.running && m.latest === 1
    const target = replayId != null ? replayTurn(m.latest) : opening ? 0 : switched ? m.latest : Math.min(turn+(follow ? 1 : 0),m.latest)
    const changedCast = !switched && JSON.stringify(m.config.models) !== JSON.stringify(match().config.models)
    if (changedCast) frames.clear()
    if (switched || changedCast) warmPortraits(m, next.models)
    const prev = switched || changedCast ? [] : calls
    const need = switched || m.usage?.count !== prev.length
    const pending = frame(m.id,target)
    const [snapshot, latest] = await Promise.all([
      pending,
      target === m.latest ? pending
        : !switched && !changedCast && journal.turn === m.latest ? journal
        : replayId > 0 && m.result ? request('timeline?id=' + m.id + '&turn=' + m.latest)
        : frame(m.id,m.latest),
    ])
    if (token !== version) return
    if (switched) {
      stop()
      follow = replayId === null
      // Pin a speech link to its actual node before starting the replay clock.
      const speech = replayId != null && (snapshot.autonomous || m.roomSeats) && !snapshot.result &&
        snapshot.log.at(-1)?.type === 'speech' && snapshot.last_speeches?.length
      line = speech ? snapshot.last_speeches.length - 1 : null
      speed = 1
    }
    const updated = JSON.stringify(data.models) !== JSON.stringify(next.models)
    syncingUntil = replayId === null ? syncDeadline(data, next, performance.now(), syncingUntil) : 0
    data = next
    if (latest !== journal || track.liveCount !== (next.live_speeches?.length || 0)) indexJournal(latest)
    if (changedCast) clearScene()
    if (switched || changedCast) { turn = target; state = snapshot }
    else if (state.provisional && !follow) {
      if (target === turn) state = snapshot
      else if (track.liveCount) state = discussion(journal,next.live_speeches)
    }
    else if (follow && !scene && !voice.busy && target > turn && !present(snapshot,next.running ? 'live':'step')) {
      turn = target
      state = snapshot
    }
    catchUpSpeech()
    calls = prev
    if (updated && !m.roomSeats) refreshSetup()
    if (switched && replayId > 0) {
      const index = Number(new URLSearchParams(location.search).get('node'))
      const saved = index > 0 && fullTrack.nodes[index]
      if (saved) {
        // In public view a hidden night action resolves to its public turn boundary.
        const visible = track.nodes.findIndex(n => n.turn === saved.turn && n.key === saved.key)
        await seekNode(visible >= 0 ? visible : track.ends[saved.turn])
      }
    }
    if (switched && replayId != null && !replayPaused && turn < m.latest && !scene) scheduleReplay()
    render()
    gameReady()
    if (need && !m.roomSeats) {
      const records = await request('calls?id=' + m.id + '&after=' + (prev.at(-1)?.seq || 0))
      if (token !== version || !records.rows.length) return
      calls = prev.concat(records.rows)
      render()
    }
  } catch (e) {
    if (token === version) {
      gameFailed()
      $('err-bar').hidden = false
      $('err-bar').textContent = '连接异常，正在重试 · ' + e.message
    }
  } finally {
    if (token === version) schedulePoll()
  }
}
async function send(body) {
  if (sending) throw new Error('正在处理上一步操作')
  if (data.spectator) throw new Error('当前为观战模式')
  sending = true
  clearTimeout(pollTimer)
  version++
  try {
    await request('control',{...body,id:data.id})
    if (body.action !== 'speed' && body.action !== 'pause' && !(scene && body.action === 'play')) {
      stop()
      follow = true
      line = null
    }
  } finally {
    sending = false
    await refresh()
  }
}

let seekId = 0
function stop() {
  voice.cancel()
  seekId++
  clearScene()
  clearTimeout(replayTimer)
  replayTimer = null
}
async function seek(n, live = false, animate = false, node = null) {
  if (sending) return
  stop()
  follow = false
  const matchId = data.id
  if (!live && data.running && canPlay()) await send({action:'pause'})
  if (matchId !== data.id) return
  const id = ++seekId
  const decision = node?.key && node.line == null
  const pending = node?.line != null && n===journal.turn+1 && node.line<track.liveCount
  const [snapshot,before] = await Promise.all([pending ? discussion(journal,data.live_speeches) : frame(data.id,n),
    decision ? frame(data.id,n-1) : null])
  if (id !== seekId) return
  follow = live
  if (animate && n === turn + 1 && present(snapshot,'step')) { render(); return }
  if (decision) {
    turn = n-1
    state = before
    line = null
    const found = present(snapshot,'replay',true,false,node.key)
    render('seek')
    if (!found) flash('这条行动记录不可用，已退回上一阶段')
    return
  }
  turn = n
  state = snapshot
  line = node?.line ?? null
  render('seek')
}
function seekNode(index) {
  const node = track.nodes[index]
  if (!node) return
  return seek(node.turn,!node.key && node.turn===match().latest && !track.liveCount,false,node)
}
function scheduleReplay(recheck = false) {
  if (!frames.has(data.id + ':' + (turn + 1))) replayFrames.warm(data.id, turn + 1, match().latest)
  clearTimeout(replayTimer)
  const delay = line != null ? view().duration * 1000 : (state.phase === 'night' && !turn ? 950 :
    Object.keys(tableVotes(state)).length ? 2600 : 1500) / speed
  const timer = setTimeout(async () => {
    if (timer !== replayTimer) return
    if (voice.busy) return scheduleReplay(true)
    try {
      if (line != null && line + 1 < state.last_speeches.length) {
        line++
      } else if (line != null && state.phase === 'day_vote') {
        line = null
      } else if (turn < match().latest) {
        const snapshot = await frame(data.id,turn+1)
        if (timer !== replayTimer) return
        if (present(snapshot,'replay')) { render(); return }
        turn++
        state = snapshot
        line = snapshot.last_speeches?.length && ['day_vote','day_speech'].includes(snapshot.phase) ? 0 : null
      } else {
        stop()
        line = null
        follow = canPlay()
        render()
        return
      }
      scheduleReplay()
      render()
    } catch (e) { stop(); render(); flash(e.message) }
  },recheck ? 50 : delay)
  replayTimer = timer
}
function togglePlay() {
  if (scene) {
    const pause = !scene.clock.paused
    scene.clock.pause(pause)
    render(pause ? 'pause' : undefined)
    if (scene.mode === 'live' && canPlay() && data.running === pause) return send({action:pause ? 'pause':'play'})
    return
  }
  if (!isReplay()) return send({action:data.running ? 'pause':'play'})
  if (replayTimer) { stop(); render('pause'); return }
  return safely(async () => {
    if (turn >= match().latest && line == null) await seek(0)
    follow = false
    scheduleReplay()
    render()
  })
}
$('btn-play').onclick = () => safely(togglePlay)
$('btn-prev').onclick = () => safely(() => seekNode(Math.max(0,position()-1)))
$('btn-first').onclick = () => safely(() => seek(0))
$('btn-step').onclick = () => safely(() => position() < track.nodes.length-1 ? seekNode(position()+1) : send({action:'step'}))
$('btn-live').onclick = () => safely(() => seek(match().latest,true))
let scrubbing = false
function previewNode(index) {
  const preview = $('node-preview')
  preview.hidden = false
  preview.textContent = describe(index)
  const pct = 100 * index / (track.nodes.length-1 || 1) + '%'
  preview.style.left = 'clamp(min(120px,50%),'+pct+',max(100% - 120px,50%))'
  return pct
}
$('scrub').onpointermove = e => {
  if (!track || scrubbing || e.pointerType !== 'mouse') return
  const rect = e.currentTarget.getBoundingClientRect()
  const ratio = Math.max(0,Math.min(1,(e.clientX-rect.left-5.5)/(rect.width-11)))
  previewNode(Math.round((track.nodes.length-1)*ratio))
}
$('scrub').onpointerleave = () => { if (!scrubbing) $('node-preview').hidden = true }
$('scrub').oninput = e => {
  if (!track) return
  scrubbing = true
  const index = e.target.valueAsNumber
  e.target.setAttribute('aria-valuetext',describe(index))
  e.target.style.setProperty('--progress',previewNode(index))
}
$('scrub').onpointercancel = () => { scrubbing = false; $('node-preview').hidden = true; render() }
$('scrub').onchange = e => {
  scrubbing = false
  $('node-preview').hidden = true
  safely(() => seekNode(e.target.valueAsNumber))
}
bindSpeedMenu($('btn-speed'), currentSpeed, next => safely(async () => {
  if (!isReplay()) return send({action:'speed',speed:next})
  voice.setSpeed(next)
  speed = next
  if (replayTimer) scheduleReplay()
  render()
}), () => isReplay() ? replayRates : liveRates)
$('btn-godview').onclick = () => {
  if (match()?.roomSeats && match().result) {
    // Reload the same authorized archived turn in the other projection.
    const url = new URL(location.href)
    url.searchParams.set('review', god ? '0' : '1')
    url.searchParams.set('turn', String(turn))
    url.searchParams.set('paused', '1')
    url.searchParams.delete('node')
    location.replace(url)
    return
  }
  god = !god
  if (journal) indexJournal(journal)
  localStorage.setItem('arena.mafia.godview',god ? '1':'0')
  if (scene && !god && state.phase === 'night' && !['dawn','hunter'].includes(scene.clock.action.kind)) {
    const { snapshot, mode, clock } = scene
    const paused = clock.paused
    clearScene()
    present(snapshot,mode,paused,false)
    render('seek')
  } else render()
}
$('btn-providers').onclick = manage
const room = joinCouncil({
  picker, notice:flash, manage:()=>safely(async()=>provider.open((await request('status')).profiles)),
  exit:refresh,
  show:showRoom, traces:traces.room,
})
$('btn-rooms').onclick = room.open
$('btn-matches').onclick = () => safely(async () => {
  if (privateView) {
    const status = await request('status')
    data = {...status, id:privateView.replayId, spectator:true, running:false, busy:false}
  }
  if (privateView || state) history()
})
$('fee').onclick = $('btn-usage').onclick = () => {
  if (!state) return
  if (match().roomSeats) return traces.open('id='+match().id,match().names)
  if (!god && !state.result) return flash('迷雾视角下隐藏用量，终局后揭晓')
  if (!data.spectator) return traces.open('id='+match().id,match().names,null,usageContext())
  usage.open(usageContext())
}
$('expand').hidden = !document.fullscreenEnabled
$('expand').onclick = () => safely(() => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
for (let i=0; i<26; i++) {
  const d = document.createElement('i')
  d.style.cssText = 'left:' + Math.random()*100 + '%;animation-delay:-' + Math.random()*13 + 's;animation-duration:' + (6+Math.random()*8) + 's'
  $('dust').append(d)
}
document.addEventListener('click', e => {
  const close = e.target.closest('[data-close]')
  if (close) $(close.dataset.close).hidden = true
  if (e.target.classList.contains('ar-modal')) e.target.hidden = true
})
document.addEventListener('keydown', e => {
  if ($('report').open) return
  const open = [...document.querySelectorAll('.ar-modal:not([hidden])')].at(-1)
  if (open) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      const close = open.querySelector('.ar-modal-close')
      if (close) close.click()
      else open.hidden = true
    }
    return
  }
  if (!state || e.defaultPrevented || e.target.matches('input,select,textarea,[contenteditable]') || e.altKey || e.metaKey || e.ctrlKey) return
  if (e.key===' ' && e.target.matches('button')) return
  const id = { ' ':'btn-play',ArrowLeft:'btn-prev',ArrowRight:'btn-step' }[e.key]
  if (id && !e.repeat) { e.preventDefault(); $(id).click() }
})
if (room.requested && replayId === null) {
  fx.warm()
  room.open()
}
else refresh()

voice.install()
