import { escHtml as esc, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { upstreamSource, upstreamVendors } from '/shared/model-text.js'
import { english } from '/shared/locale.js'
import { $, api, tr } from './panels.js'
import { regions } from './series.js'
import { drivingControls, bendCue } from './ghost.js'
import { suitLogos } from './leathers.js'
import { mapTrace } from './hud.js'
import { paints, bikeIndex } from './bike.js'

const name = (key) => shortModelName(key.split('|').pop())
const request = (action, body = {}) =>
  api('duel', { action: 'duel_' + action, ...body }, AbortSignal.timeout(15000))

export function duelMenu(start, pause) {
  const button = $('btn-duel')
  const dialog = document.createElement('dialog')
  dialog.id = 'duel-picker'
  dialog.setAttribute('aria-labelledby', 'duel-title')
  const q = (sel) => dialog.querySelector(sel)
  const title = tr('真人 VS AI', 'Player vs AI')
  dialog.innerHTML = `<form>
    <div class="duel-head"><h3 id="duel-title">${title}</h3>
    <button type="button" aria-label="${tr('关闭', 'Close')}">×</button></div>
    <div class="options">
      <label>${tr('路线', 'Route')}<select name="world">${Object.entries(regions)
        .map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>
      <label>${tr('种子', 'Seed')}<input name="seed" required type="number" min="0" max="2147483647"></label>
    </div>
    <div class="duel-head"><b>${tr('选择对手', 'Opponent')}</b><small>${tr('最佳策略 · 每车每站均分', 'Best strategy · Points per start')}</small></div>
    <div id="duel-options"></div>
    <div class="duel-head"><small>${tr('复用历史代码 · 不消耗 Token', 'Saved code · No tokens')}</small>
      <button class="ar-btn primary" disabled type="submit">${tr('开始对战', 'Start duel')}</button></div></form>`
  document.body.append(dialog)
  const options = q('#duel-options')
  const launch = q('[type=submit]')
  q('[type=button]').onclick = () => dialog.close()
  button.hidden = false
  button.textContent = title
  const seedField = q('[name=seed]')
  let list = [], version = 0
  button.onclick = async () => {
    pause()
    const id = ++version
    launch.disabled = true
    options.textContent = tr('正在读取历史成绩…', 'Loading results…')
    seedField.value = Math.floor(Math.random() * 1000000)
    dialog.showModal()
    try {
      const { opponents } = await request('list')
      if (version !== id || !dialog.open) return
      list = opponents
      if (!list.length) {
        options.textContent = tr('暂无可用策略，请先完成一场 AI 比赛。', 'No saved programs. Finish an AI race first.')
        return
      }
      options.innerHTML = list.map((r, i) => {
        const [provider, route] = r.model.split('|')
        const upstream = upstreamSource(route)
        const source = (!english && upstreamVendors.get(upstream)?.[1]) || upstream || provider
        return `<label title="${esc(r.model)}"><input type="radio" name="opponent" value="${i}" ${i ? '' : 'checked'}>
          ${modelLogoSvg(r.model)}<span><b>${esc(name(r.model))}</b>
          <small>${esc(source)} · ${tr('赛事', 'Race')} #${r.source} · ${r.wins}/${r.runs} ${tr('胜', 'wins')}</small></span>
          <strong>${r.average.toFixed(2)}</strong></label>`
      }).join('')
      options.scrollTop = 0
      launch.disabled = false
    } catch (e) {
      options.textContent = e.message
    }
  }
  q('form').onsubmit = (e) => {
    e.preventDefault()
    if (launch.disabled) return
    const { model, source } = list[+q(':checked[type=radio]').value]
    const world = q('select').value
    const seed = seedField.valueAsNumber
    dialog.close()
    start({ model, source, world, seed })
  }
  const params = new URLSearchParams(location.search)
  if (params.get('duel') === '1') {
    params.delete('duel')
    const clean = location.pathname + (params.toString() ? '?' + params.toString() : '')
    history.replaceState(null, '', clean)
    button.click()
  }
}

const keys = { KeyQ: 'kickLeft', KeyE: 'kickRight', KeyF: 'guard' }
export function duelDriver(options, stage, sound, leave) {
  const panel = document.createElement('section')
  panel.className = 'ghost duel-live'
  const q = (sel) => panel.querySelector(sel)
  const controls = {
    left: '←', right: '→', kickLeft: tr('左踢', 'Kick L'), guard: tr('格挡', 'Guard'),
    kickRight: tr('右踢', 'Kick R'), brake: tr('刹车', 'Brake'), boost: tr('氮气', 'Boost'),
  }
  panel.innerHTML = `<div><b>01 ${tr('你', 'You')}　VS　02 ${esc(name(options.model))}</b>
      <span class="ghost-actions"><button data-assist aria-pressed="true">${tr('弯道辅助：开', 'Corner assist: On')}</button>
      <button data-exit>${tr('退出', 'Exit')}</button></span></div>
    <strong></strong><output></output><span class="duel-gap"></span><span class="duel-bend" hidden></span>
    <button data-restart hidden>${tr('再战一局', 'Rematch')}</button>
    <aside>${Object.entries(controls).map(([key, label]) =>
      `<button data-hold="${key}" class="${key === 'boost' ? 'accent' : ''}">${label}</button>`).join('')}</aside>
    <small>${tr('自动油门 · A/D 或 ←/→ 转向 · W/↑ 全油压弯 · Q/E 踢击 · F 格挡 · S 刹车 · 空格加速',
      'Auto throttle · A/D steer · W/↑ full gas · Q/E kick · F guard · S brake · Space boost')}</small>`
  const shell = $('shell')
  shell.append(panel)
  shell.classList.add('driving')
  const { controller, taps, clear, held, steer: steerDir, steerTap } = drivingControls(panel, leave, keys)
  const title = q('strong'), info = q('output'), gap = q('.duel-gap'), bendEl = q('.duel-bend')
  const retry = q('[data-restart]'), assistBtn = q('[data-assist]')
  const buttons = [...panel.querySelectorAll('[data-hold]')]
  const colors = ['A', 'B'].map((k) => paints[bikeIndex(k)])
  let assist = true
  assistBtn.onclick = () => {
    assist = !assist
    assistBtn.setAttribute('aria-pressed', String(assist))
    assistBtn.textContent = assist ? tr('弯道辅助：开', 'Corner assist: On') : tr('弯道辅助：关', 'Corner assist: Off')
  }
  let frame, events, update, path, session, result, pending, countdown, tick, time, done, cooldown, finishTime
  let rtt = 0.016, started = false
  const disposed = () => controller.signal.aborted
  function exit(key) {
    if (key) request('exit', { session: key }).catch(() => {})
  }
  function finish(label) {
    done = true
    sound.pause()
    title.textContent = label
    q('aside').hidden = q('small').hidden = true
    retry.hidden = false
  }
  function failed(e) {
    exit(session)
    session = null
    finish(tr('对战中断', 'Race stopped'))
    info.textContent = e.message
  }
  async function reset() {
    clear()
    result = frame = path = null
    pending = done = started = false
    time = tick = cooldown = 0
    rtt = 0.016
    finishTime = Infinity
    countdown = 3
    retry.hidden = true
    bendEl.hidden = true
    q('aside').hidden = q('small').hidden = false
    title.textContent = tr('准备发车', 'Preparing')
    info.textContent = regions[options.world] + ' · #' + options.source
    gap.textContent = ''
    try {
      const data = await request('start', { ...options, hz: 20 })
      if (disposed()) return exit(data.session)
      session = data.session
      const [logos, art] = await Promise.all([
        suitLogos({ A: 'local', B: options.model }), stage.environment(data.frame.course),
      ])
      if (disposed()) return
      events = []
      const scene = stage.load(data.frame, events, logos, art)
      update = scene.update
      path = scene.path
      frame = data.frame
      sound.load(frame, events, scene.life)
      $('map-wrap').hidden = false
    } catch (e) {
      if (!disposed()) failed(e)
    }
  }
  async function step() {
    pending = true
    const action = (key) => held(key) || taps.has(key)
    const steer = steerDir() || steerTap()
    const command = {
      session, tick, steer,
      kick: Number(action('kickRight')) - Number(action('kickLeft')),
      guard: action('guard'), brake: held('brake'), boost: held('boost'),
      assist: assist && !held('throttle'),
    }
    taps.clear()
    const sent = performance.now()
    try {
      const packet = await request('step', command)
      if (disposed()) return
      const sampleRtt = Math.min(0.08, (performance.now() - sent) / 1000)
      rtt = rtt * 0.7 + sampleRtt * 0.3
      tick = packet.tick
      cooldown = packet.cooldown
      frame.samples.push(packet.sample)
      frame.course.contacts.push(...packet.contacts)
      for (const [i, car] of Object.entries(packet.cars)) Object.assign(frame.course.traffic[i], car)
      const changed = packet.contacts.length > 0 || Object.keys(packet.events).length > 0
      for (const [i, event] of Object.entries(packet.events)) events[i] = event
      if (packet.done) {
        result = packet.times
        finishTime = Math.min(frame.course.timeLimit, ...Object.values(result))
        session = null
        for (const r of frame.scores[0]) r.time = result[r.seat] ?? null
      }
      update(changed)
    } catch (e) {
      if (!disposed()) failed(e)
    } finally {
      pending = false
    }
  }
  function advance(dt) {
    if (!frame) return
    countdown = Math.max(0, countdown - dt)
    if (countdown > 0) return
    if (!started) {
      started = true
      taps.clear()
    }
    // Stay within a single decision step. Slow connections stall the
    // clock instead of applying unconfirmed inputs or skipping contacts.
    const end = tick * frame.dt
    const lead = Math.max(0.016, Math.min(frame.dt * 0.9, rtt * 1.35 + 0.01))
    time = Math.min(result ? finishTime : end, time + dt)
    if (!result && !pending && end - time < lead) step()
  }
  function draw() {
    if (!frame || done) return
    const riders = stage.draw(time, 0, 0)
    const [me, other] = riders
    if (path) mapTrace(path, riders, 0, frame.course, time, colors)
    const inRange = !countdown && !me.wreck && !other.wreck && !cooldown && Math.abs(other[0] - me[0]) <= 2.8
    const dx = other[1] - me[1]
    for (const button of buttons) {
      const role = button.dataset.hold
      button.classList.toggle('held', held(role))
      button.classList.toggle(
        'ready',
        inRange && ((role === 'kickRight' && dx > 0 && dx <= 2.25) || (role === 'kickLeft' && dx < 0 && dx >= -2.25)),
      )
    }
    if (countdown > 0) {
      title.textContent = Math.ceil(countdown)
      return
    }
    const diff = me[0] - other[0]
    title.textContent = me.wreck ? tr('摔车恢复中', 'Recovering') : Math.round(me[2] * 3.6) + ' km/h'
    info.textContent = `${Math.max(0, Math.ceil(frame.course.length - me[0]))} m · HP ${Math.max(0, me[3])} · N₂O ${Math.round(me[4])}%`
    const distance = `${diff >= 0 ? tr('领先', 'Ahead') : tr('落后', 'Behind')} ${Math.abs(diff).toFixed(1)} m`
    gap.textContent = `${time.toFixed(1)} s · ${distance}` +
      (cooldown ? ` · ${tr('踢击', 'Kick')} ${cooldown.toFixed(1)} s` : '')
    const cue = !me.wreck && bendCue(frame.course, me[0], me[2], tr)
    bendEl.hidden = !cue
    if (cue) {
      bendEl.textContent = cue.text
      bendEl.classList.toggle('danger', cue.danger)
    }
    if (result && time >= finishTime) {
      bendEl.hidden = true
      const { A, B } = result
      finish(!A && !B ? tr('双方超时', 'Time limit') : A === B ? tr('平局', 'Draw') :
        A && (!B || A < B) ? tr('你赢了', 'You win') : tr('AI 获胜', 'AI wins'))
      info.textContent = finishTime.toFixed(A || B ? 4 : 0) + ' s'
      gap.textContent = A && B
        ? tr('冲线时差 ', 'Finish gap ') + Math.abs(A - B).toFixed(4) + ' s'
        : distance
      return
    }
    sound.play({ t: time, rider: me, riders, seat: 0 })
  }
  retry.onclick = reset
  window.addEventListener('pagehide', leave, { once: true, signal: controller.signal })
  reset()
  return {
    live: true, draw, advance,
    get done() { return done },
    dispose() {
      controller.abort()
      exit(session)
      panel.remove()
      shell.classList.remove('driving')
      sound.pause()
    },
  }
}
