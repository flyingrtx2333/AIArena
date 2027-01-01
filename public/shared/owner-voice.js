import { english } from './locale.js'

const platform = 'qwen-tts'
const games = {tetris:'俄罗斯方块', tank:'坦克大战', junqi:'四国军棋', mafia:'狼人杀'}
let voiceWrites = Promise.resolve()

export function mountVoiceProvider(panel, api) {
  panel.innerHTML = `
    <header><strong>VoxCPM2</strong><span class="pm-pill" data-health>读取中</span>
      <button type="button" class="ar-btn" data-test>检测连接</button></header>
    <dl>
      <dt>语音模型</dt><dd data-model translate="no">—</dd>
      <dt>服务节点</dt><dd data-node translate="no">—</dd>
      <dt>设备</dt><dd data-gpu translate="no">—</dd>
    </dl>
    <fieldset disabled>
      <label class="ov-toggle"><b>角色配音</b><input type="checkbox" role="switch" name="enable"></label>
      <div class="ov-games">${Object.entries(games).map(([id, title]) =>
        `<label><input type="checkbox" name="game" value="${id}">${title}</label>`).join('')}</div>
      <small>服务离线或繁忙时，跳过配音，继续对局。</small>
    </fieldset>
    <div class="ov-sample"><b>音色试听</b>
      <select class="ar-select" aria-label="试听音色">
        <option value="host">主持人</option>
        <option value="doubao">${english ? 'Doubao' : '豆包'} · Vivi</option>
        <option value="xiaoyan">小烟</option>
        <option value="deepseek-calm">蓝色大肥鱼</option>
      </select>
      <button type="button" class="ar-btn" data-play>试听</button>
    </div>
    <footer><span role="status"></span></footer>`
  const get = selector => panel.querySelector(selector)
  const info = get('[role=status]'), health = get('[data-health]')
  const test = get('[data-test]'), play = get('[data-play]')
  const toggle = get('[name=enable]'), checks = [...panel.querySelectorAll('[name=game]')]
  const read = () => ({enabled:toggle.checked, games:checks.filter(c => c.checked).map(c => c.value)})
  const request = (action, fields) => api('providers', {platform, action, ...fields})
  const stop = new AbortController()
  let saved
  function show(data) {
    toggle.checked = data.enabled
    for (const c of checks) {
      c.checked = data.games.includes(c.value)
      c.disabled = !data.enabled
    }
  }
  async function check(action) {
    test.disabled = true
    health.textContent = '检测中'
    health.classList.remove('ok')
    try {
      await voiceWrites
      if (stop.signal.aborted) return
      const data = await request(action)
      if (stop.signal.aborted) return
      if (!saved) {
        saved = data
        show(saved)
        get('fieldset').disabled = false
      }
      get('[data-model]').textContent = data.model
      get('[data-node]').textContent = data.node
      get('[data-gpu]').textContent = data.gpu || '—'
      health.classList.toggle('ok', !!data.online && !data.busy)
      health.textContent = data.online == null ? '未检测' : !data.online ? '离线' :
        data.busy ? '繁忙' : '在线 · ' + data.latency + ' ms'
    } catch (error) {
      health.textContent = '检测失败'
      info.textContent = error.message
    } finally { test.disabled = false }
  }
  test.onclick = () => check('test')
  get('fieldset').onchange = ({ target }) => {
    const data = read()
    if (data.enabled && !data.games.length) {
      if (target === toggle) data.games = Object.keys(games)
      else {
        target.checked = true
        info.textContent = '请至少选择一款游戏'
        return
      }
    }
    show(data)
    info.textContent = '正在保存…'
    const write = voiceWrites.then(async () => {
      try {
        saved = await request('save', data)
        if (write === voiceWrites) info.textContent = '已保存'
      } catch (error) {
        if (write !== voiceWrites) return
        show(saved)
        info.textContent = '未保存 · ' + error.message
      }
    })
    voiceWrites = write
  }
  const select = get('select')
  const dispose = mountSample(play, info, () => select.value === 'doubao'
    ? {actor:'doubao'} : {voice:select.value}, {select})
  check('status')
  return () => { stop.abort(); dispose() }
}

export function mountSample(play, info, fields, {select, onStart, onStop} = {}) {
  let ctx, source, pending
  function reset() {
    pending?.abort()
    pending = null
    if (source) { source.onended = null; source.stop(); source = null }
    play.textContent = '试听'
    if (select) select.disabled = false
    onStop?.()
  }
  play.onclick = async () => {
    if (source || pending) return reset()
    const abort = pending = new AbortController()
    play.textContent = '取消'
    info.textContent = ''
    if (select) select.disabled = true
    try {
      ctx ??= new AudioContext()
      await ctx.resume()
      const response = await fetch('/api/providers', {method:'POST',headers:{'Content-Type':'application/json'},
        signal:AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        body:JSON.stringify({platform,action:'preview',...fields()})})
      if (!response.ok) throw Error(response.status === 429 ? '设备繁忙，请稍后试听' :
        response.status === 403 ? '请重新登录站长账号' : '配音服务不可用')
      if (response.headers.get('content-type') !== 'application/octet-stream') throw Error('配音服务不可用')
      const samples = new Int16Array(await response.arrayBuffer())
      if (abort.signal.aborted) return
      const buffer = ctx.createBuffer(1, samples.length, 24000)
      buffer.copyToChannel(Float32Array.from(samples, n => n/32768), 0)
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.onended = () => { source = null; reset() }
      source.start()
      onStart?.(ctx, buffer, abort.signal)
      play.textContent = '停止'
    } catch (error) {
      if (abort.signal.aborted) return
      info.textContent = error.name === 'TimeoutError' ? '试听超时' : error.message
      reset()
    }
  }
  return () => { play.onclick = null; reset(); ctx?.close() }
}
