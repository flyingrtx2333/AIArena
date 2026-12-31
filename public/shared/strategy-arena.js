import { gameReady, gameFailed, activityLog, waitForFrame, matchPoll } from './game-loading.js'
import { createMatchHistory } from './match-history.js'
import { createUsageModal } from './usage-modal.js'
import { seatModel, lineupRows, validateLineup, openLineupPicker, clearLineupUndo } from './lineup.js'
import { createModelPicker, createProvidersModal, escHtml as esc } from './providers-modal.js'
import { readStatus, replayId, replayTurn, replayPaused, replayWindow, viewing, bindScrub, createReplayTimer } from './replay.js'
import { english, localPath, strategyEvent } from './locale.js'
import { cupIcon } from './game-icons.js'

const $ = id => document.getElementById(id)
const colors = {A:'#50c6ff', B:'#ff796f', C:'#ffd56a', D:'#4edcab', E:'#bd94ff', F:'#ff95c8', G:'#f69142', H:'#d0e585'}
const teams = Object.keys(colors)
const localNames = ['蓝鲸', '赤狐', '金雕', '青竹', '紫鸢', '粉鹭', '橙虎', '绿萤']
const verbs={move:'转移',gather:'采集',raid:'劫掠',guard:'警戒',offer:'挂单',trade:'交易',camp:'建营'}
const paths = {
  rules:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  matches:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
  usage:'M4 19v-5m5 5V9m6 10V4m5 15v-8',
  new:'M4 12h16M12 4v16', first:'M5 5v14m14-14L9 12l10 7Z', prev:'M17 4 6 12l11 8Z',
  play:'M6 4v16l13-8Z', pause:'M8 5v14m8-14v14', step:'M7 4v16l11-8Z',
  live:'M19 5v14M5 5l10 7-10 7Z', expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  event:'M2 12h5l3-8 4 16 3-8h5', list:'M4 5h16M4 12h16M4 19h16',
}
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24">${key === 'cup' ? cupIcon : '<path d="' + paths[key] + '"/>'}</svg>`
const button = (key, label, show=false) => `<button id="btn-${key}" aria-label="${label}" title="${label}">${icon(key)}${show ? '<span>'+label+'</span>' : ''}</button>`
const chip = seat => `<b class="team-chip" style="--team:${colors[seat]}">${seat}</b>`
const nums = n => String(n).padStart(2,'0')

function dialog(key, title, body='', foot='') {
  document.body.insertAdjacentHTML('beforeend', `<div class="ar-modal" id="${key}-modal" hidden role="dialog" aria-modal="true" aria-label="${title}">
    <div class="ar-modal-card ${key === 'matches' ? 'wide' : ''}">
      <div class="ar-modal-head"><h3>${title}</h3><button class="ar-modal-close" aria-label="关闭">×</button></div>
      <div class="ar-modal-body" id="${key}-body">${body}</div>${foot}
    </div></div>`)
  const panel = $(key+'-modal')
  panel.onclick = e => { if (e.target === panel || e.target.closest('.ar-modal-close')) panel.hidden = true }
}

function mount(legend) {
  $('toolbar').insertAdjacentHTML('afterbegin', button('rules','规则',true)+button('matches','历史对局')+button('usage','AI 用量'))
  $('toolbar').insertAdjacentHTML('beforeend', button('new','新建比赛',true))
  $('btn-new').hidden=true
  $('arena').innerHTML = `
    <section id="theatre">
      <div class="map-head">
        <button id="btn-cup" aria-label="锦标赛赛程">${icon('cup')}<span id="stage"></span><i>⌄</i></button>
        <span id="phase"></span><strong id="clock"></strong>
      </div>
      <div id="field">
        <canvas id="world" aria-label="实时比赛地图"></canvas>
        <div id="outcome" hidden></div>
      </div>
      <div class="map-key"><span id="mode"></span>${legend.map(([c,t])=>`<span><i style="background:${c}"></i>${esc(t)}</span>`).join('')}${button('expand','全屏地图')}</div>
      <div id="issue" role="alert" hidden></div>
      <div class="transport">
        ${button('first','回到开局')}${button('prev','上一步')}${button('play','播放')}${button('step','下一步')}${button('live','最新一步')}
        <input type="range" id="scrub" min="0" max="0" value="0" aria-label="回放进度">
        <button id="speed" aria-label="播放速度">1×</button>
      </div>
    </section>
    <aside id="bench">
      <section id="squads"><h2>参赛队伍<span id="table-key"></span></h2><div id="roster"></div></section>
      <section id="dispatch"><h2>${icon('event')}战况 <span id="record"></span></h2><div id="feed"></div></section>
    </aside>`
  dialog('matches', '历史对局')
  dialog('rules', '比赛规则')
  dialog('thought', '锦标赛赛程')
  dialog('new', '新建比赛', `
    <div id="format"><button data-format="single">单局</button><button data-format="cup">锦标赛</button></div>
    <div id="spec">
      <label id="count-label">队伍<select id="count"></select></label>
      <label id="round-label">轮数<select id="rounds"></select></label>
      <label>每轮上限<select id="limit">${[20,40,60,80,100,120].map(n=>`<option ${n===60?'selected':''}>${n}</option>`).join('')}</select></label>
      <label>地图种子<input type="number" id="nm-seed" required step="1"></label>
    </div>
    <label id="revise"><input type="checkbox" id="evolve">每轮赛后改版，留出地图验证</label>
    <div class="setup-heading"><b>选择模型</b><button id="btn-providers" class="ar-btn">模型中心</button></div>
    <div class="setup-grid" id="lineup"></div>`,
    `<div id="setup-error" role="alert" hidden></div><div class="ar-modal-foot"><span id="estimate"></span>
      <button id="btn-start-match" class="ar-btn primary">开始比赛</button></div>`)
}

export function startArena({ game, api, draw, legend, createScene }) {
  mount(legend)
  const hide = game === 'hideseek', unit = hide ? '步' : '天'
  const canvas = $('world'), ctx = createScene ? null : canvas.getContext('2d')
  let render3d, upcoming
  if (createScene) {
    try { render3d=createScene(canvas) }
    catch {
      gameFailed()
      $('game-loading').querySelector('span').textContent=english?'WebGL 2 is required':'无法启动 3D 场景，请检查 WebGL 2 和硬件加速'
      return
    }
  }
  const usage = createUsageModal({game, seatColors:colors})
  const timer = createReplayTimer()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let status, match, frame, previous, playedAt=0, rate=1, calls=[], log=[], ticket=0
  let owner=false, following=true, playing=false, sending=false, names={}, faces={}
  const active = () => !status.spectator && !match.result && following
  const get = async (part,signal) => {
    const res = await fetch(api+part, {cache:part.startsWith('frame?')?'default':'no-store',signal})
    if (!res.ok) throw Error((await res.json().catch(()=>({}))).error || '读取比赛失败 · '+res.status)
    return res.json()
  }
  const windowed = replayWindow((id,turn) => get('frame?id='+id+'&turn='+turn), {game,speed:()=>rate})
  const context = () => ({match,matches:status.matches,calls,models:status.models,
    loadDetail:owner ? (seq,signal)=>get('traces?id='+match.id+'&seq='+seq,signal) : null})
  const loadUsage = activityLog(game, ()=>usage.update(context()))
  $('btn-usage').onclick = async () => {
    await loadUsage(match.id,calls,match.usage.count)
    usage.open(context())
  }
  $('btn-matches').onclick = createMatchHistory({game,colors,status:()=>status,
    act:(action,target)=>control({action,target})})
  $('btn-rules').onclick = async () => {
    $('rules-modal').hidden=false
    if ($('rules-body').children.length) return
    try {
      const data=await get('rules')
      $('rules-body').innerHTML=`<ol>${data.rules.map(t=>'<li>'+esc(t)+'</li>').join('')}</ol>
        <h4>策略代码</h4>
        <p>每队独立生成，局内只执行已提交的代码，记忆不跨轮。开启改版后，模型下次出场可读本队上一版和上轮战报。新旧版在两张未参赛地图上对战相同的本地队伍，新版有效且总分不低于原版才采用。</p>
        <p>生成失败将暂停比赛，继续时只重试失败队伍。已提交策略运行出错，当步待命。</p>
        <details><summary>AI 观测与指令</summary><pre>${esc(data.prompt)}</pre></details>`
    } catch (e) { $('rules-body').textContent=e.message }
  }

  function identify() {
    for (const [i,s] of match.config.seats.entries()) {
      const key = match.config.models[s]
      const model = seatModel(key,status,i)
      names[s] = key === 'local' ? esc(strategyEvent(localNames[i]+'队')) : model.name
      faces[s] = key === 'local' ? '' : model.face
    }
  }

  function renderRoster() {
    const st = frame.state, b = st.board, cup = st.rounds>1
    $('table-key').textContent = cup ? '总积分' : hide ? '2 对 2' : '生存分'
    $('roster').innerHTML = b.seats.map(s=>{
      const p=b.players[s], writing=following && status.streams?.[s]?.thought
      const stats = hide ? [`搬箱 ${p.boxes}`, `移坡 ${p.ramps}`, `越障 ${p.jumps}`] : []
      const action = !hide && p.alive && b.turn ? verbs[b.activity[s]] || '待命' : ''
      const score = cup ? st.standings[s] : hide ? '' : p.score
      const tint=hide ? colors[b.seats[0]===s?'A':'B'] : colors[s]
      return `<article class="squad${p.alive?'':' out'}" style="--team:${tint}">
        ${hide?'<b class="team-chip">'+s+'</b>':chip(s)}${faces[s]}<div><strong><span translate="no">${names[s]}</span>${action?'<em>'+action+'</em>':''}</strong>
        <span>${esc(writing || p.stat)}</span></div><b class="points">${score}</b>
        ${hide ? '<small>'+stats.join(' <i>·</i> ')+'</small>' : ''}</article>`
    }).join('')
  }

  function render() {
    const st=frame.state, b=st.board
    $('stage').textContent=(st.rounds>1 ? '锦标赛 · '+st.round+' / '+st.rounds+' 轮' : match.config.demo ? '示范赛' : '单局 #'+match.id)
    $('clock').textContent=nums(b.turn)+' / '+b.max_turns+' '+unit
    $('phase').textContent=b.result ? '本轮结束' : hide ? (b.turn < b.prep ? '准备期 · '+(b.prep-b.turn)+' 步' : '搜索中')
      : Object.values(b.players).filter(p=>p.alive).length+' 队存活'
    $('record').textContent = '种子 '+(st.seed+match.config.schedule[st.round-1].map)
    $('outcome').hidden=!b.result
    $('outcome').textContent=st.result || b.result
    const tint=s=>hide && b.seats.includes(s) ? colors[b.seats[0]===s?'A':'B'] : colors[s]
    $('feed').innerHTML=log.map(({at,step,text})=>`<button data-at="${at}"><time>${nums(step)}${unit}</time>
      <span>${esc(strategyEvent(text)).replace(/\b[A-H](?=\d|\b|、|队)/g,s=>'<b style="color:'+tint(s)+'">'+s+'</b>')}</span></button>`).join('')
    renderRoster()
    transport()
  }

  function transport() {
    if (!frame || !match) return
    const running = active() ? status.running : playing
    const label = running ? '暂停' : active() ? '继续比赛' : frame.turn===match.latest ? '重新播放' : '播放'
    const play=$('btn-play')
    play.innerHTML=icon(running?'pause':'play')
    play.title=label
    play.setAttribute('aria-label',label)
    play.disabled=sending || (active() && status.busy && !running) || (!active() && !match.latest)
    $('btn-first').disabled=$('btn-prev').disabled=!frame.turn
    $('btn-step').disabled=frame.turn>=match.latest && (!active() || status.running || status.busy)
    $('btn-live').disabled=frame.turn>=match.latest && following
    $('btn-live').classList.toggle('broadcast', !following && status.running)
    $('btn-new').disabled=status.running || status.busy
    $('speed').textContent=(active()?status.speed:rate)+'×'
    $('mode').textContent=active() ? status.running?'直播':'已暂停' : status.running ? '回放 · 直播中' : match.config.demo ? '本地策略 · 回放' : '回放'
    $('scrub').max=match.latest
    $('scrub').value=frame.turn
    $('scrub').style.setProperty('--position',(frame.turn/Math.max(1,match.latest)*100)+'%')
  }

  async function show(turn) {
    const id=match.id, own=++ticket
    const next=await waitForFrame(upcoming?.id===id && upcoming.turn===turn ? upcoming.task : windowed.read(id,turn))
    if (own!==ticket || id!==match.id) return
    previous=frame && frame.turn+1===turn && frame.state.round===next.state.round ? frame.state.board : null
    frame=next
    upcoming=null
    playedAt=performance.now()
    const b=frame.state.board
    if (!previous) log=[]
    const messages = frame.events.length ? [...frame.events] : !turn ? [hide?'躲藏队先行动，搜索队闭眼等待':'八支小队从海滩登陆'] : []
    if (b.result && !messages.includes(b.result)) messages.push(b.result)
    messages.sort((a,b)=>Number(/淘汰|被抓|抓获/.test(b))-Number(/淘汰|被抓|抓获/.test(a)))
    log=[...messages.map(text=>({at:turn,step:b.turn,text})),...log].slice(0,30)
    if (!log.length) log.push({at:turn,step:b.turn,text:hide?'双方正在调整位置':'各队正在行动'})
    $('arena').hidden=false
    render()
    gameReady()
    windowed.warm(id,turn+1,match.latest)
  }
  function issue(message) {
    $('issue').hidden=!message
    $('issue').textContent=message
  }
  function failure(err) {
    issue(err.message)
    if (!frame) gameFailed()
    stop()
  }
  function stop() {
    playing=false
    timer.cancel()
    transport()
  }
  function seek(turn) {
    stop()
    following=false
    return show(Math.max(0,Math.min(turn,match.latest))).catch(failure)
  }
  function schedule() {
    if (!playing || frame.turn>=match.latest) return stop()
    if (render3d) {
      // Bind the clock, events and score to the last completed second. The next
      // frame already contains its ten subframes, including mid-step captures.
      const id=match.id, turn=frame.turn+1
      const target={id,turn,task:windowed.read(id,turn)}
      upcoming=target
      target.task.then(f=>{if (frame.state.round===f.state.round) target.board=f.state.board},()=>{})
      playedAt=performance.now()
    }
    timer.schedule(async ()=>{
      try {
        await show(frame.turn+1)
        if (playing) schedule()
      } catch (err) { failure(err) }
    },1000/rate)
  }
  async function playback() {
    following=false
    if (frame.turn===match.latest) await show(0)
    playing=true
    transport()
    schedule()
  }

  const poll=matchPoll(async ()=>{
    try {
      const raw=await readStatus(()=>get('status'))
      owner=!raw.spectator
      status=viewing(raw)
      const changed=match?.id!==status.id
      match=status.matches.find(m=>m.id===status.id)
      if (!match) throw Error('比赛已删除')
      issue(status.error)
      if (changed || !frame) {
        stop()
        frame=null
        calls=[]
        usage.close()
        identify()
        const demo=match.config.demo && replayId===null
        following=replayId===null && !demo
        await show(demo?0:following?match.latest:replayTurn(match.latest))
        if (!following && !replayPaused && !reduced.matches && frame.turn<match.latest) await playback()
      } else if (following && frame.turn!==match.latest) {
        await show(match.latest)
      } else {
        transport()
        if (following) renderRoster()
      }
      if (!$('shared-usage-modal').hidden) loadUsage(match.id,calls,match.usage.count)
    } catch (err) { failure(err) }
  },()=>replayId!==null && frame ? 0 : status?.running || status?.busy ? 230:2300)

  async function control(body) {
    if (sending) throw Error('操作进行中')
    sending=true
    try {
      const res=await fetch(api+'control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      if (!res.ok) throw Error((await res.json()).error || '操作失败')
      if (body.action!=='speed') {
        stop()
        following=true
      }
      await poll()
    } finally { sending=false; transport() }
  }
  const send = action => control({action}).catch(failure)
  $('btn-play').onclick=()=>active()?send(status.running?'pause':'play'):playing?stop():playback().catch(failure)
  $('btn-first').onclick=()=>seek(0)
  $('btn-prev').onclick=()=>seek(frame.turn-1)
  $('btn-step').onclick=()=>active()&&frame.turn===match.latest?send('step'):seek(frame.turn+1)
  $('btn-live').onclick=()=>{
    stop()
    following=replayId===null
    show(match.latest).catch(failure)
  }
  $('feed').onclick=e=>{
    const target=e.target.closest('[data-at]')
    if(target) seek(Number(target.dataset.at))
  }
  bindScrub($('scrub'),seek,stop)
  $('speed').onclick=()=>{
    const old=active()?status.speed:rate
    const next=old===4?0.5:old*2
    if (active()) return control({action:'speed',speed:next}).catch(failure)
    if (render3d && playing) playedAt=performance.now()-(performance.now()-playedAt)*old/next
    rate=next
    timer.rescale(old,rate)
    transport()
  }
  $('btn-expand').onclick=async()=>{
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await $('theatre').requestFullscreen()
    } catch { issue('当前浏览器不支持全屏') }
  }
  $('btn-expand').hidden=!document.fullscreenEnabled
  if (replayId!==null) {
    $('toolbar').insertAdjacentHTML('beforeend',`<a class="ar-btn" href="${localPath('/games/'+game)}">返回比赛</a>`)
  }
  function paint(now) {
    if (frame && match) {
      const w=canvas.clientWidth,h=canvas.clientHeight, dpr=Math.min(devicePixelRatio,2)
      if (w && h && render3d) {
        const current=frame.state.board, future=playing && !reduced.matches && upcoming?.board
        const from=future ? current : active() && status.running ? previous : null
        const rateNow=active()?status.speed:rate
        const progress=from && !reduced.matches ? Math.min(1,Math.max(0,(now-playedAt)*rateNow/1000)) : 1
        render3d(future || current,{width:w,height:h,now,previous:from,progress})
      } else if (w && h) {
        if(canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)){
          canvas.width=Math.round(w*dpr)
          canvas.height=Math.round(h*dpr)
        }
        ctx.setTransform(dpr,0,0,dpr,0,0)
        const progress = reduced.matches ? 1 : Math.max(0,Math.min(1,(now-playedAt)*(active()?status.speed:rate)/620))
        draw(ctx,frame.state.board,{width:w,height:h,now:reduced.matches?0:now,previous,progress,colors,names})
      }
    }
    requestAnimationFrame(paint)
  }
  requestAnimationFrame(paint)
  setup(hide,()=>status,()=>match,control)
  $('btn-cup').onclick=async()=>{
    try {
      const latest=await windowed.read(match.id,match.latest)
      standings(latest.state,match,names,seek)
    } catch(e) { failure(e) }
  }
  poll()
}

function standings(state,match,names,seek) {
  const seats=[...state.seats].sort((a,b)=>state.standings[b]-state.standings[a])
  const roster=seats.map(s=>`<div>${chip(s)}<span translate="no">${names[s]}</span><b>${state.standings[s]} 分</b></div>`).join('')
  const rows=match.config.schedule.map(({seats,map},i)=>{
    const r=state.results[i]
    const start=r?.start ?? (i+1===state.round?state.start:null)
    const vs=seats.length===2 ? `${seats[0]} 藏 · ${seats[1]} 搜` : `${seats[0]} 队起顺排`
    const validation=r?.reviews || (state.round===i+1 ? state.reviews : {})
    const trials=Object.entries(validation).map(([s,v])=>{
      const error=english?'Error':'出错'
      const result=english?(v.adopted?'Adopted':'Retained original'):(v.adopted?'采用新版':'保留原版')
      return `<div>${s} · ${v.previous??error} → ${v.candidate??error} · ${result}</div>`
    }).join('')
    return `<div class="fixture"><b>${nums(i+1)}</b><span>${vs}<small>种子 ${state.seed+map}</small></span>
      <span>${esc(r?.result || (start!=null?'进行中':'待比赛'))}
      ${r?'<small>'+r.seats.map(s=>s+' +'+r.points[s]).join('　')+'</small>':''}</span>
      ${start!=null?`<button class="ar-btn" data-start="${start}">定位</button>`:''}</div>
      ${trials?`<details class="review"><summary>${english?'Two holdouts · original → revised':'两张留出地图 · 原版与新版得分'}</summary>${trials}</details>`:''}`
  }).join('')
  const panel=$('thought-body')
  panel.innerHTML=`<div class="league">${roster}</div><h4>${state.rounds} 轮 · ${Object.values(match.config.models).every(m=>m==='local')?'本地策略':match.config.evolve?'赛后改版':'固定策略'}${match.config.budget?' · 每次上限 '+match.config.budget+' Token':''}</h4>${rows}`
  panel.onclick=e=>{
    const button=e.target.closest('[data-start]')
    if(!button) return
    $('thought-modal').hidden=true
    seek(Number(button.dataset.start))
  }
  $('thought-modal').hidden=false
}

function setup(hide,status,match,control) {
  const picker=createModelPicker()
  const providers=createProvidersModal({onUpdate:(models,profiles)=>{
    Object.assign(status(),{models,profiles})
    if(!$('new-modal').hidden) render()
  }})
  let cup=true,draft={},seats=[]
  const count=$('count'), rounds=$('rounds'), submit=$('btn-start-match')
  const options = values=>values.map(n=>`<option value="${n}">${n}</option>`).join('')
  count.innerHTML=options(hide?[2,4,6,8]:[8])
  rounds.innerHTML=options([2,4,6,8,12,16])
  const manage=()=>providers.open(status().profiles)
  $('btn-providers').onclick=manage
  const validate=()=>validateLineup(draft,status(),key=>key==='local'?'本地策略':'独立编程')
  function format() {
    $('format').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',(b.dataset.format==='cup')===cup))
    const n=hide&&!cup?2:Number(count.value)
    seats=teams.slice(0,n)
    $('count-label').hidden=!hide||!cup
    $('round-label').hidden=!cup||hide&&n>2
    $('revise').hidden=!cup
    clearLineupUndo()
    render()
  }
  function series() {
    const n=seats.length, league=hide && n>2
    const length = !cup ? 1 : league ? n*(n-1) : Number(rounds.value)
    const evolve = cup && $('evolve').checked
    const writers=seats.filter(s=>draft[s]!=='local').length
    const requests=writers*(evolve ? league ? (n-1)*2 : length : 1)
    $('estimate').textContent=(league?'双循环 · ':'')+length+' 轮 · '+(requests?'预计 '+requests+' 次模型请求，重试另计':'本地策略 · 0 次模型请求')
    return {rounds:league?1:length,evolve}
  }
  function render() {
    $('lineup').innerHTML=lineupRows(seats,draft,status(),colors)
    series()
    validate()
  }
  $('format').onclick=e=>{
    if(!e.target.dataset.format) return
    cup=e.target.dataset.format==='cup'
    format()
  }
  $('lineup').onclick=e=>{
    const seat=e.target.closest('button')?.dataset.pickSeat
    if(seat) openLineupPicker({picker,title:'为 '+seat+' 队选择模型',seat,seats,draft,status:status(),manage,render})
  }
  count.onchange=format
  rounds.onchange=$('evolve').onchange=series
  $('nm-seed').oninput=validate
  $('btn-new').onclick=()=>{
    const cfg=match().config
    draft={...Object.fromEntries(teams.map(s=>[s,'local'])),...cfg.models}
    $('nm-seed').value=Math.floor(Math.random()*1000000)
    $('setup-error').hidden=true
    $('evolve').checked=!!cfg.evolve
    $('limit').value=60
    cup=true
    count.value=cfg.seats.length
    rounds.value=hide?2:8
    $('new-modal').hidden=false
    format()
  }
  submit.onclick=async()=>{
    await providers.settled()
    if (!validate() || $('new-modal').hidden) return
    submit.disabled=true
    submit.setAttribute('aria-busy','true')
    try {
      await control({action:'new',seed:$('nm-seed').valueAsNumber,max_turns:Number($('limit').value),
        models:Object.fromEntries(seats.map(s=>[s,draft[s]])),...series()})
      $('new-modal').hidden=true
    } catch(err) {
      $('setup-error').hidden=false
      $('setup-error').textContent=err.message
    } finally {
      submit.removeAttribute('aria-busy')
      submit.disabled=false
    }
  }
}
