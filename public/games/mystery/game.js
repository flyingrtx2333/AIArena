import { localPath } from '/shared/locale.js'
import { createModelPicker, createProvidersModal, describeModel, escHtml as esc } from '/shared/providers-modal.js'
import { activityLog, matchPoll, gameFailed, gameReady, waitForFrame } from '/shared/game-loading.js'
import { bindScrub, createReplayTimer, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { mountRoom } from '/shared/room-table.js'
import { roomPlayers } from '/shared/room-players.js'
import { roster } from '/shared/model-names.js'
import { icon, scene, jacket } from './prints.js'
import { colors, paint, sheet } from './board.js'

const $ = id => document.getElementById(id)
const home = localPath('/games/mystery')
const params = new URLSearchParams(location.search)
const storage = 'mystery.practice'
const picker = createModelPicker()
const usage = createUsageModal({game:'mystery', seatColors:colors})
const timer = createReplayTimer()
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const local = Object.fromEntries(Object.keys(colors).map(s=>[s,'local']))
const providers = createProvidersModal({
  onUpdate(models, profiles) {
    Object.assign(status, {models, profiles})
    if (room.active) return room.refresh()
    picks()
  },
})
let books, selected, status, state, match, memory, token, timeout, choices, mode
let epoch = 0, rate = 1, busy = false, playing = false, calls = []
const library = () => mode === 'library'
const watching = () => ['live','replay','preview'].includes(mode)
const ownerLive = () => mode === 'live' && !status.spectator && !match?.result
const usageData = () => ({match, matches:status.matches, models:status.models, calls})
const refreshCalls = activityLog('mystery', () => usage.update(usageData()))
const frames = replayWindow((id, turn) => api('frame?id='+id+'&turn='+turn), { game:'mystery', speed:()=>rate })

async function api(path, body) {
  const res = await fetch('/api/games/mystery/'+path, {
    cache:path.startsWith('frame?')?'default':'no-store', signal:AbortSignal.timeout(15000),
    ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '无法读取对局')
  return data
}
function notice(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(timeout)
  timeout = setTimeout(()=>{ $('toast').hidden = true },4200)
}
const guard = fn => async (...args) => {
  try { await fn(...args) } catch (e) { notice(e.message) }
}
function cast(models = local, human = false) {
  const names = roster(models)
  return roomPlayers(Object.fromEntries(Object.entries(models).map(([s,key],i)=>[s,
    human && s==='A' ? {human:true, name:'我'} :
      {name:names[s], model:key==='local' ? key : describeModel(key,status.models,status.profiles).model, position:(i+1)+' 号'},
  ])))
}

function toolbar() {
  document.body.dataset.mode = mode
  $('library').hidden = !library()
  $('btn-library').hidden = room.active || library()
  $('btn-matches').hidden = room.active
  $('btn-rooms').hidden = room.active || library()
  $('btn-new').hidden = status.spectator || !library()
  $('btn-new').disabled = busy || status.running || status.busy
  $('btn-usage').hidden = !['live','replay'].includes(mode)
  $('match-id').textContent = ({room:'好友房间',solo:'我 + 5 名本地角色',preview:'本地 AI 观战',live:'AI 对战',replay:'回放'})[mode] || ''
  document.querySelector('footer').hidden = !watching()
  if (library()) {
    $('continue').hidden = !token
    $('continue').textContent = '继续上次试玩'
    const live = status.matches.find(m=>m.id===status.id)
    $('live').hidden = !live?.latest && !status.running && !status.busy
    $('live').textContent = (live?.result ? '观看回放' : '返回现场')+' · #'+status.id
  }
  if (!watching() || !state) return
  const live = ownerLive(), running = live ? status.running : playing
  $('scrub').max = match.latest
  $('scrub').value = state.turn
  $('scrub').dataset.playing = String(running)
  $('scrub').style.setProperty('--progress',100*state.turn/Math.max(match.latest,1)+'%')
  $('state-label').textContent = mode === 'live' && status.running ? '直播中' : state.result ? '已结束' : running ? '播放中' : '已暂停'
  $('state-label').classList.toggle('active', running || mode === 'live' && status.running)
  $('turn-label').textContent = state.turn+' / '+match.latest
  $('btn-first').disabled = $('btn-prev').disabled = !state.turn
  $('btn-step').disabled = state.turn >= match.latest && (!live || status.running || status.busy)
  $('btn-live').disabled = mode==='live' || (mode==='preview' || replayId!==null) && state.turn===match.latest
  $('btn-play').innerHTML = icon(running?'pause':'play')
  $('btn-play').title = running ? '暂停' : '播放'
  $('btn-play').setAttribute('aria-label',$('btn-play').title)
  $('btn-play').disabled = busy || !live && !match.latest
  $('btn-speed').textContent = (live ? status.speed : rate)+'×'
}
function draw(st, props) {
  state = st
  if (st) selected = st.script
  scene(selected)
  paint({state:st,localCast:mode==='solo' || mode==='preview',script:selected,book:books[selected],room:room.active,...props})
  toolbar()
  gameReady()
}
function stop() {
  epoch++
  timer.cancel()
  playing = false
}
function choose(key) {
  selected = key
  $('jacket').innerHTML = jacket(key, books[key])
  $('index').textContent = '0'+(Object.keys(books).indexOf(key)+1)+'  /  0'+Object.keys(books).length
  if (library()) history.replaceState(null,'',home+'?script='+key)
  for (const button of $('books').children) button.setAttribute('aria-pressed',String(button.dataset.book===key))
  draw(null,{id:key, people:cast()})
}
function openLibrary() {
  if (busy) return
  if (replayId!==null) return location.assign(home+'?script='+selected)
  stop()
  mode = 'library'
  memory = null
  choose(selected)
}
$('btn-library').onclick = openLibrary
$('books').onclick = e => {
  const key = e.target.closest('[data-book]')?.dataset.book
  if (key && !busy) choose(key)
}
function turnPage(delta) {
  if (!library() || busy) return
  const keys=Object.keys(books)
  choose(keys[(keys.indexOf(selected)+delta+keys.length)%keys.length])
}
$('prev-book').onclick = () => turnPage(-1)
$('next-book').onclick = () => turnPage(1)
$('rules').onclick = () => {
  const guide = books[selected].guide
  sheet(books[selected].title+' · 怎么玩', `
    <h3>${esc(guide.goal)}</h3>
    <p>你和另外五个人里藏着一名真凶。开局点「我的剧本」看身份和秘密。人人都有难言之隐，认了旧账也未必杀了人。</p>
    <h3>第一步 · 选一处搜证</h3>
    <p>${esc(guide.first)} 轮到你陈述时，选「公开证物」让大家一起看，或保留在自己手里。</p>
    <h3>第二步 · 看证物，点人提问</h3>
    <p>${esc(guide.second)} 打开「证物」点选特征，核对人名。点头像提问，对方马上回答。被问最多的人可补交证物，次数相同取最后被问的人。</p>
    <div class="exhibit"><b>举例 · 每局答案会变</b>${esc(guide.example)}</div>
    <h3>第三步 · 先答题，再投人</h3>
    <p>${esc(guide.side)} 每项取唯一最高票。指认平票复投一次，再平票真凶就脱身。</p>
    <h3>抽到真凶</h3>
    <p>让大家把票投给别人。你能保留证物，对质时还能出示一次仿件。别人如果查了同一处，可能拿出原件揭穿你。</p>
    <h3>开局方式</h3>
    <p>单机试玩由你和五名本地角色同桌，AI 观战由六名本地角色自动推演。两种模式都使用内置台词和规则。真人 VS AI 可以邀请朋友和选择模型。</p>`)
}

const room = mountRoom({
  game:'mystery', picker, notice, manage:()=>providers.open(status.profiles),
  exit:()=>location.replace(localPath('/rooms#create=mystery')),
  update(next, old, table) {
    mode = 'room'
    selected = next.script
    if (!next.state) {
      const holder = document.createElement('label')
      holder.className = 'book-choice'
      holder.innerHTML = `剧本<select aria-label="剧本" ${next.owner?'':'disabled'}>${Object.entries(books).map(([k,b])=>
        `<option value="${k}" ${k===selected?'selected':''}>${esc(b.title)} · ${esc(b.genre)}</option>`).join('')}</select>`
      holder.querySelector('select').onchange = e => table.configure('script',{script:e.target.value},next.ticket)
      $('room-panel').querySelector(next.invited?'#take-seat label':'.chairs').before(holder)
      if (!old && next.owner && params.has('play') && Object.hasOwn(books,params.get('script')) && params.get('script')!==selected)
        table.configure('script',{script:params.get('script')},next.ticket)
    }
    let again
    if (next.phase === 'finished') {
      const ready = next.again.includes(next.me)
      const others = Object.entries(next.seats).some(([s,p])=>p.human && s!==next.me && !next.again.includes(s))
      again = next.owner ? {label:others?'等待好友准备':'再来一局',disabled:others,run:()=>room.change('rematch')} :
        {label:ready?'取消准备':'再来一局',run:()=>room.change('again',{ready:!ready})}
    }
    draw(next.state,{id:next.match || next.id, people:table.people, me:next.me, menu:next.prompt,
      submit:room.act,again,
      paused:next.paused && (next.pause_reason || '对局已暂停，等待房主恢复')})
  },
})
$('friends').onclick = $('btn-rooms').onclick = () => {
  location.assign(!status.spectator || status.canCreateRooms || status.joinedRoom
    ? home+'?play&script='+selected : localPath('/rooms#create=mystery'))
}

async function practice(action, fields={}) {
  if (busy) return
  busy = true
  const pending = $('library')
  pending.inert = true
  try {
    const data = await api('practice',{action,script:selected,token,...fields})
    stop()
    memory = null
    mode = 'solo'
    token = data.token
    if (action!=='move') history.replaceState(null,'',home+'?practice')
    try { sessionStorage.setItem(storage,token) } catch {}
    const people = cast(local,true)
    for (const st of data.frames) {
      const last = st===data.frames.at(-1)
      draw(st,{id:token, people, me:'A',menu:last ? data.prompt : null,
        submit:guard((choice,text)=>practice('move',{choice,text,turn:st.turn})),
        again:st.result ? {label:'再来一局',run:guard(()=>practice('new'))}:null})
      if (!last && !reduced.matches) await new Promise(resolve=>setTimeout(resolve, st.log[0].seat ? 1000:360))
    }
  } catch (error) {
    if (error.message.includes('过期')) {
      token = null
      try { sessionStorage.removeItem(storage) } catch {}
    }
    throw error
  } finally {
    busy = pending.inert = false
    toolbar()
  }
}
$('solo').onclick = guard(()=>practice('new'))
$('continue').onclick = guard(()=>practice('resume'))
async function preview() {
  if (busy) return
  stop()
  const current = epoch
  const data = await api('practice',{action:'watch',script:selected})
  if (current !== epoch) return
  memory = data.frames
  match = {id:'preview-'+epoch,latest:memory.length-1,config:{models:local}}
  mode = 'preview'
  await seek(0)
  play()
}
$('watch').onclick = guard(preview)
async function seek(turn) {
  const current = ++epoch
  const st = memory ? memory[turn] : (await waitForFrame(frames.read(match.id,turn))).state
  if (current !== epoch) return
  draw(st,{id:match.id,people:cast(match.config.models)})
}
async function manual(turn, latest=false) {
  stop()
  mode = memory ? 'preview' : latest && replayId===null ? 'live':'replay'
  await seek(Math.max(0,Math.min(match.latest,turn)))
}
function play() {
  if (!memory) mode = 'replay'
  playing = true
  toolbar()
  const tick = guard(async ()=>{
    if (!playing) return
    try {
      if (state.turn < match.latest) await seek(state.turn+1)
      if (!playing) return
      if (state.turn >= match.latest) stop()
      else {
        if (!memory) frames.warm(match.id,state.turn+1,match.latest)
        const text = state.log[0].text
        timer.schedule(tick, Math.min(6200,1600+text.length*55)/rate)
      }
    } catch (e) { stop(); throw e }
    finally { toolbar() }
  })
  timer.schedule(tick,1500/rate)
}
async function sync(enter=false, initial=null) {
  const current = epoch
  const data = initial || viewing(await api('status'))
  if (epoch!==current) return
  status = data
  providers.setProfiles(status.profiles)
  if (status.error && (enter || mode==='live')) notice(status.error)
  if (!enter && mode!=='live') {
    if (mode==='replay' && replayId===null) match = status.matches.find(m=>m.id===match.id) || match
    return toolbar()
  }
  const changed = match?.id !== status.id
  memory = null
  match = status.matches.find(m=>m.id===status.id)
  if (changed) calls = []
  if (enter || changed) {
    stop()
    mode = replayId===null ? 'live':'replay'
    await seek(replayId===null ? match.latest : replayTurn(match.latest))
    if (replayId!==null && !replayPaused && !reduced.matches && state.turn < match.latest) play()
  } else if (state.turn !== match.latest) await seek(match.latest)
  else toolbar()
}
$('live').onclick = guard(async ()=>{
  if (status.matches.find(m=>m.id===status.id)?.result) location.assign(home+'?match='+status.id+'&replay')
  else await sync(true)
})
async function control(action, fields={}) {
  if (busy || status.spectator) return
  busy = true
  stop()
  try {
    await api('control',{action,...fields})
    await sync(action!=='delete' || !library())
  } finally { busy=false; toolbar() }
}
$('btn-first').onclick = guard(()=>manual(0))
$('btn-prev').onclick = guard(()=>manual(state.turn-1))
$('btn-step').onclick = guard(()=>state.turn<match.latest ? manual(state.turn+1) : ownerLive() && control('step'))
$('btn-live').onclick = guard(()=>manual(match.latest,true))
bindScrub($('scrub'),guard(turn=>manual(turn)),stop)
$('btn-play').onclick = guard(async ()=>{
  if (ownerLive()) return control(status.running?'pause':'play')
  if (playing) { stop(); return toolbar() }
  if (state.turn === match.latest) await manual(0)
  play()
})
bindSpeedMenu($('btn-speed'),()=>ownerLive()?status.speed:rate,guard(value=>{
  if (ownerLive()) return control('speed',{speed:value})
  timer.rescale(rate,value)
  rate = value
  toolbar()
}),()=>ownerLive()?liveRates:replayRates)
$('expand').onclick = guard(()=>document.fullscreenElement ? document.exitFullscreen():document.documentElement.requestFullscreen())
$('btn-usage').onclick = guard(async ()=>{
  if (calls.length < match.usage.count) await waitForFrame(refreshCalls(match.id,calls,match.usage.count))
  usage.open(usageData())
})
$('btn-matches').onclick = createMatchHistory({
  game:'mystery',colors,status:()=>status,act:(action,target)=>control(action,{target}),
})
function picks() {
  $('picks').innerHTML = Object.entries(choices).map(([s,k],i)=>
    `<button class="ar-btn" data-pick="${s}"><b>${i+1} 号</b><span>${esc(k==='local'?'本地策略':describeModel(k,status.models,status.profiles).model)}</span>⌄</button>`).join('')
}
$('btn-new').onclick = () => {
  choices = {...local}
  $('new-title').textContent = '新建对局 · '+books[selected].title
  $('seed').value = Math.floor(Math.random()*1000000)
  $('new-error').textContent = ''
  picks()
  $('new-modal').hidden = false
  $('seed').focus()
}
$('btn-providers').onclick = ()=>providers.open(status.profiles)
$('picks').onclick = e => {
  const seat = e.target.closest('[data-pick]')?.dataset.pick
  if (!seat) return
  picker.open({
    title:'选择模型',models:status.models,profiles:status.profiles,current:choices[seat],
    owner:!status.spectator,
    onManage:()=>providers.open(status.profiles),
    pick(k) { choices[seat]=k; picks() },
    pickAll(k) { for (const s in choices) choices[s]=k; picks() },applyAllLabel:'应用到全部选手',
  })
}
$('btn-start-match').onclick = async () => {
  if (!$('seed').reportValidity() || busy) return
  $('btn-start-match').disabled = true
  try {
    await control('new',{models:choices,seed:+$('seed').value,script:selected})
    $('new-modal').hidden = true
  } catch (e) { $('new-error').textContent = e.message }
  finally { $('btn-start-match').disabled = false }
}
for (const id of ['new-modal','matches-modal']) {
  const modal = $(id)
  const close = modal.querySelector('.ar-modal-close')
  close.onclick = ()=>{ modal.hidden=true }
  modal.onclick = e=>{ if (e.target===modal) close.click() }
  modal.onkeydown = e=>{ if (e.key==='Escape') close.click() }
}
document.addEventListener('keydown', e=>{
  if (e.target.closest('input,select,dialog,.ar-modal') || document.querySelector('dialog[open],.ar-modal:not([hidden])')) return
  if (library() && ['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault()
    turnPage(e.key==='ArrowLeft' ? -1 : 1)
    return
  }
  if (!watching() || e.target.closest('button')) return
  const target = {ArrowLeft:'btn-prev',ArrowRight:'btn-step',' ':'btn-play'}[e.key]
  if (target) { e.preventDefault(); $(target).click() }
})
const poll = matchPoll(async ()=>{
  if (!busy && !document.hidden) await guard(sync)()
},()=>mode==='live' && (status.running || status.busy) ? 400 : 5000)

async function init() {
  try { token = sessionStorage.getItem(storage) } catch {}
  const [catalog, initial] = await Promise.all([api('rules'),api('status')])
  books = catalog
  status = viewing(initial)
  providers.setProfiles(status.profiles)
  selected = Object.hasOwn(books,params.get('script')) ? params.get('script') : Object.keys(books)[0]
  $('books').innerHTML = Object.entries(books).map(([key,b],i)=>
    `<button data-book="${key}" style="--art:url('/games/mystery/${key}.webp')">
      <span>0${i+1} <i></i> ${esc(b.genre)}</span><b>${esc(b.title)}</b></button>`).join('')
  if (room.requested) return room.open()
  if (replayId!==null) return sync(true,status)
  if (params.has('watch')) await preview()
  else if (params.has('demo')) await practice('new')
  else if (token && params.has('practice')) {
    try { await practice('resume') } catch { openLibrary() }
  } else if ((status.running || status.busy) && !params.has('script')) await sync(true,status)
  else openLibrary()
  setTimeout(poll,1000)
}
init().catch(e=>{ gameFailed(); notice(e.message) })
