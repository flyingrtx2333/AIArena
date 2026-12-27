const platform = 'qwen-tts'
const games = {tetris:'俄罗斯方块', tank:'坦克大战', junqi:'四国军棋', mafia:'狼人杀'}

export function mountVoiceProvider(panel, api) {
  panel.innerHTML = `
    <header><strong>千问 TTS</strong><span class="pm-pill" data-health>读取中</span>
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
      <select class="ar-select" aria-label="试听音色"><option value="vivian">Vivian</option><option value="serena">Serena</option></select>
      <button type="button" class="ar-btn" data-play>试听</button>
    </div>
    <footer><span role="status"></span><button type="button" class="ar-btn primary" data-save disabled>保存配置</button></footer>`
  const get = selector => panel.querySelector(selector)
  const info = get('[role=status]'), health = get('[data-health]')
  const test = get('[data-test]'), play = get('[data-play]'), save = get('[data-save]')
  const toggle = get('[name=enable]'), checks = [...panel.querySelectorAll('[name=game]')]
  const read = () => ({enabled:toggle.checked, games:checks.filter(c => c.checked).map(c => c.value)})
  const request = (action, fields) => api('providers', {platform, action, ...fields})
  const stop = new AbortController()
  let ctx, source, pending, loaded = false
  function update() {
    for (const check of checks) check.disabled = !toggle.checked
    save.disabled = !loaded || get('fieldset').disabled || (toggle.checked && !read().games.length)
    info.textContent = toggle.checked && !read().games.length ? '请至少选择一款游戏' : ''
  }
  get('fieldset').onchange = update
  async function check(action) {
    test.disabled = true
    health.textContent = '检测中'
    health.classList.remove('ok')
    try {
      const data = await request(action)
      if (stop.signal.aborted) return
      if (!loaded) {
        toggle.checked = data.enabled
        for (const c of checks) c.checked = data.games.includes(c.value)
        get('fieldset').disabled = false
        loaded = true
        update()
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
  save.onclick = async () => {
    const data = read()
    get('fieldset').disabled = save.disabled = true
    let result
    try {
      await request('save', data)
      result = data.enabled ? '已保存 · ' + data.games.length + ' 款游戏已启用' : '已关闭角色配音'
      if (data.enabled && !test.disabled) check('test')
    } catch (error) { result = error.message }
    finally {
      get('fieldset').disabled = false
      update()
      info.textContent = result
    }
  }
  function reset() {
    pending?.abort()
    pending = null
    if (source) { source.onended = null; source.stop(); source = null }
    play.textContent = '试听'
    get('select').disabled = false
  }
  play.onclick = async () => {
    if (source || pending) return reset()
    const abort = pending = new AbortController()
    play.textContent = '取消'
    info.textContent = ''
    get('select').disabled = true
    try {
      ctx ??= new AudioContext()
      await ctx.resume()
      const response = await fetch('/api/providers', {method:'POST',headers:{'Content-Type':'application/json'},
        signal:AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        body:JSON.stringify({platform,action:'preview',voice:get('select').value})})
      if (!response.ok) throw Error(response.status === 429 ? '设备繁忙，请稍后试听' :
        response.status === 403 ? '请重新登录站长账号' : '配音服务不可用')
      const samples = new Int16Array(await response.arrayBuffer())
      if (abort.signal.aborted) return
      const buffer = ctx.createBuffer(1, samples.length, 24000)
      buffer.copyToChannel(Float32Array.from(samples, n => n/32768), 0)
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.onended = () => { source = null; reset() }
      source.start()
      play.textContent = '停止'
    } catch (error) {
      if (abort.signal.aborted) return
      info.textContent = error.name === 'TimeoutError' ? '试听超时' : error.message
      reset()
    }
  }
  check('status')
  return () => { stop.abort(); reset(); ctx?.close() }
}
