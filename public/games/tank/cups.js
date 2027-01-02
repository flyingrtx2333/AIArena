import { confirmAction } from '/shared/dialog.js'
import {
  describeModel, escHtml as esc, modelLogoSvg, pickerIdentity, pickerSearchKey, pickerSeries, providerIconSvg, shortModelName, showModelPrices,
} from '/shared/providers-modal.js'
import { english, localPath, t } from '/shared/locale.js'
import { family, modelSearchTerms, routeKey, standIn } from '/shared/model-names.js'
import { upstreamVendors } from '/shared/model-text.js'
import { drawArena } from './ricochet.js'

const api = '/api/games/tank/cups'
const trophy = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="M6 3h12v6a6 6 0 0 1-12 0zM6 5H2v2a5 5 0 0 0 5 5m11-7h4v2a5 5 0 0 1-5 5M12 15v5m-5 1h10"/></svg>'
const searchIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>'
const states = {waiting:english ? 'Awaiting owner' : '待确认', running:'进行中', paused:'已暂停', failed:'待处理', finished:'已结束'}
const phases = {pending:'等待编程', writing:'编写中', repairing:'自修中', ready:'就绪', failed:'失败', skipped:'已跳过'}
const entrants = c => c.players.filter(p => p.phase !== 'skipped')
const failures = c => c.players.filter(p => p.phase === 'failed')
const trialCount = c => c.preparation?.trialCount ?? 2
const canRevise = (c,p) => p.phase === 'ready' && p.trial?.reports.length === trialCount(c) && !p.trial.revision
const revisable = c => c.players.filter(p => canRevise(c,p))
const date = time => new Date(time * 1000).toLocaleString(english ? 'en-GB' : 'zh-CN', {hour12:false, dateStyle:'short', timeStyle:'short'})
const defaultTitle = id => t('坦克锦标赛') + ' #' + id
const title = cup => esc(cup.name || defaultTitle(cup.id))
const duelNo = n => english ? 'Game ' + n : `第 ${n} 局`
const qty = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
const sizeText = (n, m) => english ? qty(n,'model') + ' · ' + qty(m,'map') : `${n} 个模型 · ${m} 张地图`
const gameCount = n => english ? qty(n,'game') : `共 ${n} 局`
const status = (value, text = states[value]) => `<span class="cup-status ${value}">${text}</span>`
const pct = (n, d) => d ? (100 * n / d).toFixed(1).replace(/\.0$/, '') + '%' : '—'
const avg = (n, d) => d ? (n / d).toFixed(1) : '—'
const tokenCount = p => p.tokens?.toLocaleString() ?? '—'
const randomSeed = () => Math.floor(Math.random() * 1000000)
const root = document.createElement('main')
const find = selector => root.querySelector(selector)

async function request(url, body) {
  const response = await fetch(url, body ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body),
  } : {cache:'no-store', signal: AbortSignal.timeout(15000)})
  const data = await response.json()
  if (!response.ok) throw Error(data.error || (response.status === 404 ? '找不到赛事' : '读取赛事失败'))
  return data
}
const post = body => request('/api/games/tank/control', body)

function ballistics({shell_speed, speed_cap, max_bounces}) {
  return `<div class="cup-ballistics">
            <label>${english ? 'Start speed' : '初始弹速'}
              <input type="number" id="cup-speed" min="2" max="8" step="0.1" value="${shell_speed}" required>
            </label>
            <label>${english ? 'Speed cap' : '弹速上限'}
              <input type="number" id="cup-cap" min="${shell_speed}" max="8" step="0.1" value="${speed_cap}" required>
            </label>
            <label>${english ? 'Max bounces' : '反弹上限'}
              <input type="number" id="cup-bounces" min="0" max="99" step="1" value="${max_bounces}" required>
            </label>
          </div>`
}

function error(message) {
  const el = find('#cup-error')
  if (el.textContent === (message || '')) return
  el.hidden = !message
  el.textContent = message || ''
}

function header(label, action = '') {
  document.title = t(label) + ' · ' + t('坦克大战')
  root.innerHTML = `<header class="cup-top">
    <a class="cup-brand" href="${localPath('/')}" aria-label="返回大厅">
      <img src="/logos/ai-arena.svg" alt="AI Arena" width="147" height="32">
    </a>
    <a href="?">坦克大战</a><a href="?cup" aria-current="page">锦标赛</a>
    <a class="cup-history-link" href="${localPath('/history')}" aria-label="历史对局">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v5h5M3.5 9a9 9 0 1 1 .5 7M12 7v5l3 2"/></svg>
      <span>历史对局</span>
    </a>
    <button type="button" data-theme-toggle aria-label="${document.documentElement.dataset.theme === 'light' ? (english ? 'Switch to dark mode' : '切换深色模式') : (english ? 'Switch to light mode' : '切换浅色模式')}" title="${document.documentElement.dataset.theme === 'light' ? (english ? 'Switch to dark mode' : '切换深色模式') : (english ? 'Switch to light mode' : '切换浅色模式')}" aria-pressed="${document.documentElement.dataset.theme === 'light'}">
      <svg class="theme-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>
      <svg class="theme-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>
    </button>
    ${action}
    </header>
    <div id="cup-error" role="alert" hidden></div><div id="cup-content">
    <div class="cup-empty" role="status">加载中</div></div>`
}

function listing(data) {
  header('锦标赛', data.owner ? '<a class="cup-primary" href="?cup=new">＋ 新建锦标赛</a>' : '')
  find('#cup-content').innerHTML = `<div class="cup-heading"><h1>赛事大厅</h1><span>${english ? qty(data.cups.length,'tournament') : data.cups.length+' 届赛事'}</span></div>
    <section class="cup-archive">
      ${data.cups.map(c => `<a href="?cup=${c.id}">
        <i>${trophy}</i><div class="cup-grow"><strong>${title(c)}</strong>
        <small>${date(c.created)} · ${sizeText(c.size,c.seeds.length)}</small></div>
        <div class="cup-track"><progress value="${c.done}" max="${c.total}"></progress><small>${c.done} / ${c.total} ${english ? 'games' : '局'}</small></div>
        ${status(c.status)}<b>›</b></a>`).join('') || '<p class="cup-empty">暂无锦标赛</p>'}
    </section>`
}

function renderArena(canvas, state, label) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = canvas.clientWidth, h = canvas.clientHeight
  if (!w || !h) return
  canvas.width = Math.round(w*dpr)
  canvas.height = Math.round(h*dpr)
  const ctx = canvas.getContext('2d')
  ctx.scale(dpr, dpr)
  drawArena(ctx, state, w, h, 1, label, [], performance.now())
}

// Repaint the original board at its displayed size when a column changes width.
const boards = new WeakMap()
const mapResize = new ResizeObserver(entries => {
  for (const {target} of entries) {
    const {state, label} = boards.get(target)
    renderArena(target, state, label)
  }
})
function preview(canvas, state, label = seat => seat) {
  const painted = boards.has(canvas)
  boards.set(canvas, {state, label})
  if (painted) renderArena(canvas, state, label)
  else mapResize.observe(canvas)
}
window.addEventListener('arena-theme-change', () => {
  for (const canvas of root.querySelectorAll('canvas')) {
    const entry = boards.get(canvas)
    if (entry) renderArena(canvas, entry.state, entry.label)
  }
})

const standInLabel = english ? 'Stand-in' : '代演'
function cupModels(data) {
  const keys = Object.keys(data.models).filter(key => key.includes('|') && Object.hasOwn(data.models, routeKey(key)))
  return keys.map((key, index) => {
    const { provider, providerLabel, model, source } = describeModel(key, data.models, data.profiles)
    const { brand, label, name, actor } = pickerIdentity(key, model)
    const vendors = [[provider, providerLabel]]
    if (source) vendors.push(upstreamVendors.get(source) || [source, source])
    const terms = [key, label, t(label), ...vendors.flatMap(([id, text]) => [id, text, t(text)]), ...modelSearchTerms(key)]
    if (actor) terms.push(standInLabel, ...modelSearchTerms(actor))
    return { key, index, route:routeKey(key), brand, label, name, actor, provider, vendors, search:terms.map(pickerSearchKey).join('\n') }
  })
}

async function setup() {
  header('新建锦标赛')
  const data = await request('/api/games/tank/status')
  if (data.spectator) throw Error('请以站长身份登录后创建锦标赛')
  const models = cupModels(data)
  const routeCount = new Set(models.map(m => m.route)).size
  const selected = new Map(), maps = new Map()
  const history = data.matches.filter(m => m.config.seats?.length <= 4 && Number.isSafeInteger(m.seed))
  const current = history.find(m => m.id === data.id)
  find('#cup-content').innerHTML = `<form id="cup-form">
      <section class="cup-roster">
        <h1>新建锦标赛</h1>
        <div class="cup-row">
          <h2>参赛模型 <small id="player-count"></small></h2>
          <label class="cup-search">${searchIcon}
            <input type="search" id="cup-search" placeholder="搜索形象或模型" aria-label="搜索形象或模型">
          </label>
          <button type="button" id="cup-all">全选</button>
          <button type="button" id="cup-clear">清空</button>
        </div>
        <div class="cup-models">${pickerSeries(models, m => `
          <label title="${esc(m.key)}"><input type="checkbox" value="${m.index}">
            <span><strong>${m.actor ? `<b class="cup-standin">${standInLabel}</b> ${modelLogoSvg(m.route)}` : ''}${esc(m.name)}</strong>
              <small>${m.vendors.map(([id, text]) => `<span>${providerIconSvg(id)}${esc(t(text))}</span>`).join('')}</small>
              <small class="cup-price" data-model-price="${esc(m.route)}" hidden></small>
              <small class="cup-alternate" hidden></small>
            </span>
          </label>`)}</div>
        <p class="cup-empty" role="status" id="cup-none" hidden>没有匹配的模型</p>
        ${models.length ? '' : '<p class="cup-empty">暂无可用模型，请先在模型中心启用。</p>'}
      </section>
      <section class="cup-settings">
        <div class="cup-field">
          <label for="cup-name">赛事名称</label>
          <input id="cup-name" placeholder="坦克锦标赛" autocomplete="off" maxlength="60">
        </div>
        <details class="cup-rules" open><summary>比赛规则<span>${english ? '1v1 double round robin' : '1v1 双循环'}</span></summary>
          ${ballistics({shell_speed:2.6,speed_cap:4.6,max_bounces:10})}
          <p>${english ? 'Each model writes one draft with one technical fix. Only selected models get one revision. Start locks all strategies.' : '初稿可自修一次技术错误。选中的模型各可修改一次，正式开赛后策略冻结。'}</p>
          <p>每对选手在每张图交换出生位置打两局。每局最多 80 回合，一击淘汰。胜 3 分，平 1 分，负 0 分。</p>
          <p>同分依次比较相互交手积分、胜场、主动击杀和更少的自伤。仍相同则并列。比赛中脚本出错判技术负，双方出错均不得分。</p>
        </details>
        <div class="cup-row"><h2>比赛地图 <small id="map-count"></small></h2>
          <button type="button" id="cup-random">＋ 随机地图</button></div>
        <div class="cup-map-picker">
          <input type="number" step="1" id="cup-seed" aria-label="地图种子" placeholder="输入种子">
          <button type="button" id="cup-add">添加</button>
          <select id="cup-history" aria-label="从历史对局添加地图">
            <option value="">历史地图</option>${history.map(m => `<option value="${m.seed}">${duelNo(m.id)} · ${m.seed}</option>`).join('')}
          </select>
        </div>
        <div id="cup-maps"></div>
        <footer><div class="cup-grow" role="status"><strong id="cup-total"></strong><small id="cup-cost"></small></div>
          <button type="submit" class="cup-primary" disabled>${english ? "Generate drafts" : "生成初稿"}</button></footer>
      </section>
    </form>`
  const form = find('#cup-form'), submit = find('[type=submit]'), seed = find('#cup-seed')
  const speed = find('#cup-speed'), cap = find('#cup-cap')
  speed.oninput = () => {
    cap.min = speed.validity.valid ? speed.value : '2'
  }
  form.addEventListener('invalid', e => {
    const rules = e.target.closest('.cup-rules')
    if (rules) rules.open = true
  }, true)
  const roster = find('.cup-models')
  const boxes = [...roster.querySelectorAll('input')]
  showModelPrices(roster, data.profiles?.openrouter?.prices)
  let saving = false
  function update() {
    const n = selected.size, m = maps.size
    find('#map-count').textContent = m + ' / 10'
    find('#player-count').textContent = n + ' / ' + routeCount
    find('#cup-total').textContent = sizeText(n,m) + ' · ' + gameCount(n * (n-1) * m)
    find('#cup-cost').textContent = english ? `${n} drafts · Fixes and retries extra` : `初始请求 ${n} 次 · 自修、重试另计`
    submit.disabled = saving || n < 2 || n > 32 || !m || [...maps.values()].includes(null)
    for (const box of boxes) {
      const choice = selected.get(models[box.value].route)
      box.checked = choice?.index === Number(box.value)
      box.disabled = !choice && n >= 32
      const alternate = box.parentElement.querySelector('.cup-alternate')
      alternate.hidden = !choice || box.checked
      if (!alternate.hidden) alternate.textContent = english ? `Selected as ${t(choice.label)}` : `同一模型已选 ${t(choice.label)}`
    }
  }
  const list = find('#cup-maps')
  async function add(value) {
    error('')
    if (!Number.isSafeInteger(value)) return error('请输入整数种子')
    if (maps.has(value) || maps.has(-value)) return error('这张地图已经添加')
    if (maps.size >= 10) return error('每届最多 10 张地图')
    const figure = document.createElement('figure')
    figure.innerHTML = `<canvas aria-label="${t('地图')} ${value}" aria-busy="true"></canvas>
      <figcaption>#${value}</figcaption>
      <button type="button" data-remove="${value}" aria-label="${english ? 'Remove map' : '移除地图'} ${value}">×</button>`
    list.append(figure)
    maps.set(value, null)
    if (seed.valueAsNumber === value) seed.value = ''
    update()
    try {
      const state = await request('/api/games/tank/opening?count=2&seed=' + value)
      if (!figure.isConnected) return
      maps.set(value, state)
      const canvas = figure.querySelector('canvas')
      canvas.removeAttribute('aria-busy')
      preview(canvas, state)
    } catch (e) {
      if (!figure.isConnected) return
      figure.remove()
      maps.delete(value)
      error(e.message)
    }
    update()
  }
  find('#cup-add').onclick = () => add(seed.valueAsNumber)
  find('#cup-random').onclick = () => add(randomSeed())
  find('#cup-history').onchange = e => {
    if (e.target.value) add(Number(e.target.value))
    e.target.value = ''
  }
  seed.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); add(seed.valueAsNumber) }
  }
  find('#cup-maps').onclick = e => {
    const button = e.target.closest('[data-remove]')
    if (!button) return
    const figure = button.closest('figure')
    const next = figure.nextElementSibling || figure.previousElementSibling
    maps.delete(Number(button.dataset.remove))
    mapResize.unobserve(figure.querySelector('canvas'))
    figure.remove()
    update()
    error('')
    const target = next?.querySelector('button') || find('#cup-random')
    target.focus({preventScroll:true})
  }
  find('#cup-search').oninput = e => {
    const q = pickerSearchKey(e.target.value)
    boxes.forEach(box => { box.parentElement.hidden = !models[box.value].search.includes(q) })
    for (const row of roster.children) row.hidden = !row.querySelector('label:not([hidden])')
    roster.scrollTop = 0
    find('#cup-none').hidden = !boxes.length || boxes.some(box => !box.parentElement.hidden)
  }
  find('#cup-all').onclick = () => {
    // Prefer the native portrait, preserving any explicit choice already made.
    const visible = boxes.filter(b => !b.parentElement.hidden).map(b => models[b.value])
    for (const model of visible.sort((a,b) => Boolean(a.actor) - Boolean(b.actor))) {
      if (selected.size >= 32) break
      if (!selected.has(model.route)) selected.set(model.route, model)
    }
    update()
  }
  find('#cup-clear').onclick = () => { selected.clear(); update() }
  roster.onchange = e => {
    const model = models[e.target.value]
    if (e.target.checked) selected.set(model.route, model)
    else selected.delete(model.route)
    update()
  }
  find('#cup-search').onkeydown = e => {
    if (e.key === 'Enter') e.preventDefault()
  }
  form.onsubmit = async e => {
    e.preventDefault()
    if (submit.disabled) return
    saving = true
    update()
    try {
      const created = await post({action:'cup_new', name:find('#cup-name').value.trim(),
        shell_speed:speed.valueAsNumber, speed_cap:cap.valueAsNumber, max_bounces:find('#cup-bounces').valueAsNumber,
        seeds:[...maps.keys()], models:[...selected.values()].map(m => m.key)})
      location.replace('?cup=' + created.cup)
    } catch (ex) { saving = false; update(); error(ex.message) }
  }
  await add(current?.seed ?? randomSeed())
}


function name(p) {
  const actor = standIn(p.model)
  const model = shortModelName(p.label)
  if (!actor) return model
  const role = family(actor)
  if (model === role) return role + ' · ' + standInLabel
  return english ? `${role} via ${model}` : `${role}（${model} 代演）`
}

function player(p, compact = false) {
  return `<span class="cup-player" title="${esc(p.label)}">${modelLogoSvg(standIn(p.model) || p.model)}
    <span>${compact ? '' : esc(name(p))} <em>#${p.id + 1}</em></span></span>`
}

function table(headers, rows, cls = '') {
  return `<div class="cup-scroll"><table class="${cls}"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`
}

function rankings(c) {
  return table(['排名','参赛模型','场次','胜','平','负','胜率','击杀','自伤','积分'],
    c.standings.map(r => `<tr>
      <td><b class="rank r${r.played ? r.rank : 0}">${r.played ? r.rank : '–'}</b></td>
      <td>${player(c.players[r.id])}<small class="cup-record">${r.wins} ${t('胜')} · ${r.draws} ${t('平')} · ${r.losses} ${t('负')}</small></td><td>${r.played}</td>
      <td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
      <td>${pct(r.wins,r.played)}</td><td>${r.kills}</td><td>${r.self}</td>
      <td class="cup-points">${r.points}</td></tr>`), 'cup-ranks') +
    '<p class="cup-note">胜 3 分 · 平 1 分 · 负 0 分。同分依次比较相互交手积分、胜场、主动击杀和更少的自伤。</p>'
}

function matrix(c) {
  const active = entrants(c)
  const cells = c.players.map(() => c.players.map(() => [0,0,0]))
  for (const g of c.games) {
    if (!g.result) continue
    for (const s of ['A','B']) {
      const opp = s === 'A' ? 'B' : 'A'
      cells[g[s]][g[opp]][s === g.winner ? 0 : g.winner || g.fault ? 2 : 1]++
    }
  }
  return table(['胜 / 平 / 负', ...active.map(p => player(p,true))], active.map(p =>
    `<tr><td>${player(p)}</td>${active.map(({id:i}) => {
      const [w,d,l] = cells[p.id][i]
      if (p.id === i) return '<td>—</td>'
      const cls = w > l ? 'better' : w < l ? 'worse' : ''
      return `<td><button class="${cls}" data-pair="${p.id},${i}" title="${esc(name(p))} vs ${esc(name(c.players[i]))}">${w+d+l ? [w,d,l].join(' / ') : '待赛'}</button></td>`
    }).join('')}</tr>`), 'cup-matrix')
}

function skipButton(c, p) {
  if (!c.owner || !c.preparation || c.preparation.stage === 'frozen' ||
      p.phase === 'skipped' || entrants(c).length <= 2) return ''
  const label = english ? 'Skip' : '跳过'
  return `<button class="cup-row-skip" data-skip-player="${p.id}" aria-label="${label} ${esc(name(p))} #${p.id+1}">${label}</button>`
}

const chosen = (p,filter) => filter.versions.get(p.id) || 'revision'
const versionName = v => v === 'draft' ? (english ? 'Draft' : '初稿') : (english ? 'Revision' : '修改稿')

function compareTrials(c,filter) {
  const count = trialCount(c)
  const finished = entrants(c).filter(p => p.trial?.retest?.length === count)
  if (!finished.length) return ''
  const selection = c.owner && c.status === 'waiting' && c.preparation.stage === 'review'
  const checks = c.preparation.validationCount
  const points = reports => reports.reduce((s,r) =>
    s + (r.outcome === '胜' ? 3 : ['平','平局'].includes(r.outcome) ? 1 : 0),0)
  const metrics = (reports,extra) => {
    const total = key => reports.reduce((sum,r) => sum + r[key], 0)
    return [
      reports.filter(r => r.outcome === '胜').length + '/' + count,
      ...(c.owner ? [reports.filter(r => r.kill).length] : []),
      reports.filter(r => r.selfHit || r.outcome.endsWith('自伤')).length,
      pct(total('shots'), total('turns')),
      reports.filter(r => r.outcome === '执行失败').length,
      ...(checks ? [extra.length === checks ? points(extra) : '—'] : []),
    ]
  }
  const labels = english ? ['Draft → Revision','Wins','Kills','Self-hits','Fire rate','Errors'] :
    ['初稿 → 修改稿','胜场','主动击杀','自伤','开火率','执行失败']
  if (!c.owner) labels.splice(2,1)
  if (checks) labels.push(english ? 'Validation pts' : '验证积分')
  if (selection || c.preparation.stage === 'frozen') labels.push(english ? 'Tournament' : '正式赛用稿')
  return table(labels, finished.map(p => {
    const {reports,retest,validation=[],selected} = p.trial
    const before = metrics(reports,validation.filter((_,i)=>i%2===0))
    const after = metrics(retest,validation.filter((_,i)=>i%2===1))
    let choice = ''
    if (selection) {
      const options = ['draft','revision'].map(v =>
        `<option value="${v}" ${chosen(p,filter)===v ? 'selected' : ''}>${versionName(v)}</option>`).join('')
      choice = `<select data-version="${p.id}" aria-label="${esc(name(p))} ${labels.at(-1)}">${options}</select>`
    } else if (selected) choice = versionName(selected)
    return `<tr><td>${player(p)}</td>${before.map((v,i) =>
      `<td data-label="${labels[i+1]}">${v}<span> → </span><b>${after[i]}</b></td>`).join('')}${choice ? `<td data-label="${labels.at(-1)}">${choice}</td>` : ''}</tr>`
  }), 'cup-detail cup-comparison')
}

function trials(c,filter) {
  const select = c.owner && c.status === 'waiting' && c.preparation.stage === 'review'
  const labels = english
    ? {queued:'Queued',sending:'Revising',changed:'Revised',kept:'Unchanged',fallback:'Draft kept'}
    : {queued:'等待修改',sending:'修改中',changed:'已修改',kept:'沿用初稿',fallback:'修改失败 · 保留初稿'}
  const count = trialCount(c)
  const styles = {'强攻':'Rush', '防守':'Defense', '反弹':'Bank shot'}
  const layouts = {'开阔地':'Open', '窄道':'Pass', '多掩体':'Cover', '迷宫':'Maze', '长廊':'Corridor', '密墙':'Dense'}
  const outcomes = {'新弹自伤':'Own new shot','旧弹自伤':'Own old shot','执行失败':'Script error','被对手击毁':'Killed','胜':'Win','负':'Loss','平':'Draw','平局':'Draw'}
  const outcomeTone = outcome => outcome === '胜' ? 'is-win' : ['新弹自伤','旧弹自伤','执行失败'].includes(outcome) ? 'is-bad' : ''
  return compareTrials(c,filter) + `<div class="cup-trials" data-trial-count="${count}">` + c.players.map(p => {
    const trial = p.trial
    const duration = trial && p.seconds != null ? ` · ${p.seconds}s` : ''
    const meta = `<small>${p.attempts} ${english ? 'calls' : '次请求'}${duration} · ${tokenCount(p)} Token</small>`
    if (!trial) return `<div class="is-${p.phase}"><div>${player(p)}${meta}</div><div class="cup-trial-empty"></div><div class="cup-trial-choice is-${p.phase}">${phases[p.phase]}</div></div>`
    const {reports,revision,elapsed,retest,turn,validation} = trial
    const running = c.status === 'running'
    const time = elapsed == null || !running || (turn == null && revision !== 'sending') ? '' : ' · ' + elapsed + 's'
    const outcome = r => esc(english ? outcomes[r.outcome] || r.outcome : r.outcome)
    const result = reports.map((r,i) => {
      const style = r.style && (english ? styles[r.style] || r.style : r.style)
      const map = r.layout && (english ? layouts[r.layout] : r.layout)
      const label = [style, map || r.seat].filter(Boolean).join(' ')
      const next = retest?.[i]
      const stats = english ? qty(r.turns,'turn')+' · '+qty(r.shots,'shot') : r.turns+' 回合 · '+r.shots+' 炮'
      const text = retest ? outcome(r) + ' → ' + (next ? outcome(next) : '…') : stats
      return `<span class="${outcomeTone((next || r).outcome)}">${esc(label)}${retest ? '' : ' · ' + outcome(r)}
        <small>${text}</small></span>`
    }).join('')
    const pending = retest && retest.length < count
    const checkCount = 2*c.preparation.validationCount
    const checking = validation && validation.length < checkCount
    const local = checking || pending || reports.length < count
    const phase = !running ? (c.status === 'paused' ? t('已暂停') : '') :
      turn == null ? (english ? 'Queued' : '排队中') :
      turn === 0 ? (english ? 'Warming up' : '预热中') :
      english ? 'Turn ' + turn : '第 ' + turn + ' 回合'
    const state = checking ? (english ? 'Validating ' : '验证 ') + validation.length + ' / ' + checkCount :
      trial.selected ? versionName(trial.selected) :
      pending ? (english ? 'Retest ' : '复测 ') + retest.length + ' / ' + count :
      labels[revision] || (reports.length < count ? `${reports.length} / ${count}` : english ? 'Draft' : '初稿')
    const stateTone = pending ? 'is-pending' : revision ? 'is-' + revision : reports.length < count ? 'is-pending' : 'is-draft'
    const canPick = select && canRevise(c,p)
    const info = `<div class="cup-trial-games">${result || (english ? 'Local trial' : '本地试跑')}</div>`
    const details = () => reports.map((r,i) => {
      const next = retest?.[i]
      if (!next) return `<p>${esc(r.report)}</p>`
      return `<p><b>${english ? 'Draft' : '初稿'}</b> ${esc(r.report)}<br><b>${english ? 'Revision' : '修改稿'}</b> ${esc(next.report)}</p>`
    }).join('') + (validation || []).map((r,i) => `<p><b>${versionName(i%2 ? 'revision' : 'draft')}</b> ${esc(r.report)}</p>`).join('')
    return `<div><div>${player(p)}${skipButton(c,p)}${meta}</div>
      ${c.owner && reports.length === count ? `<details data-trial="${p.id}"><summary>${info}</summary>${details()}</details>` : info}
      <div class="cup-trial-choice ${canPick ? '' : stateTone}">${canPick ? `<label><input data-pick="${p.id}" type="checkbox"
        aria-label="${esc(name(p))} ${english ? 'Revise' : '修改策略'}">${english ? 'Revise' : '修改'}</label>` : state + time}
        ${local && phase ? `<b>${phase}</b>` : ''}
        ${trial.error ? `<small>${esc(trial.error)}</small>` : ''}</div></div>`
  }).join('') + '</div>'
}

function programming(c,filter) {
  if (c.players.some(p => p.trial)) return trials(c,filter)
  // The API counts receipts. A writing or repairing player also has one open request.
  const requests = p => p.attempts + Number(p.phase === 'writing' || p.phase === 'repairing')
  const retry = c.owner && !c.done && (c.status === 'running' || !c.players.some(p => p.phase === 'pending'))
  return table(['参赛模型','策略状态','生成耗时','请求次数','首次通过','技术自修','Token'],
    c.players.map(p => `<tr><td>${player(p)}</td>
      <td>${status(p.phase, phases[p.phase])}${retry && p.phase === 'failed' ?
        `<button class="cup-retry" data-retry="${p.id}" aria-label="重试 ${esc(name(p))}">重试</button>` : ''}
        ${skipButton(c,p)}
        ${p.error ? `<small>${esc(p.error)}</small>` : ''}</td>
      <td>${p.elapsed != null ? p.elapsed+'s' : p.attempts ? p.seconds+'s' : '—'}</td>
      <td>${requests(p)}</td>
      <td>${p.attempts ? p.attempts === 1 && p.phase === 'ready' ? '是' : '否' : '—'}</td>
      <td>${p.repaired ? '是' : '—'}</td><td>${tokenCount(p)}</td></tr>`), 'cup-detail cup-code')
}

function statistics(c) {
  return table(['参赛模型','场均击杀','场均存活','获胜回合均值','开火率','自伤率','擦弹回合','技术负','沙盒均耗时'],
    c.standings.map(r => `<tr><td>${player(c.players[r.id])}</td>
      <td>${r.played ? (r.kills/r.played).toFixed(2) : '—'}</td><td>${avg(r.turns,r.played)}</td>
      <td>${avg(r.winTurns,r.combatWins)}</td><td>${pct(r.shots,r.turns)}</td>
      <td>${pct(r.self,r.played)}</td><td>${r.grazes}</td><td>${r.faults}</td>
      <td>${r.turns ? avg(r.ms,r.turns)+' ms' : '—'}</td></tr>`), 'cup-detail') +
    '<p class="cup-note">仅统计已结束的比赛。沙盒耗时包含独立进程启动。</p>'
}

const link = (c,g) => `?cup=${c.id}&duel=${g.number}`
const clash = (c,g) => `${player(c.players[g.A])}<i>VS</i>${player(c.players[g.B])}`
function highlights(c) {
  if (!c.highlights.length) return `<p class="cup-empty">${english ? 'No qualifying exchanges yet' : '暂无符合条件的精彩对局'}</p>`
  return `<div class="cup-highlights">${c.highlights.map(({number,passes}) => {
    const g = c.games[number - 1]
    const {A,B,bounces} = g.stats
    const finish = bounces ? (english ? qty(bounces,'bounce') : `${bounces} 次反弹击杀`) : (english ? 'Direct hit' : '直击取胜')
    return `<a href="${link(c,g)}">
      <small>${duelNo(number)} · ${english ? qty(g.turn,'turn') : g.turn + ' 回合'} <b>↗</b></small>
      <div>${clash(c,g)}</div>
      <strong>${english ? 'Shots' : '开火'} ${A.shots} / ${B.shots}</strong>
      <small>${english ? 'Enemy near misses' : '敌弹擦身'} ${passes[0]} / ${passes[1]} · ${finish}</small>
    </a>`
  }).join('')}</div>`
}

function schedule(c, filter) {
  const winnerMark = `<span class="cup-victor" role="img" aria-label="${t('胜者')}" title="${t('胜者')}">${trophy}</span>`
  const contestant = (g, side) => player(c.players[g[side]]) + (g.result && g.winner === side ? winnerMark : '')
  const games = c.games.filter(g => (!filter.pair || filter.pair.every(id => g.A === id || g.B === id)) &&
    (filter.seed === '' || g.seed === Number(filter.seed)))
  const start = filter.page * 40
  return `<div class="cup-filters">
    ${filter.pair ? `<button data-clear>#${filter.pair[0]+1} vs #${filter.pair[1]+1}　×</button>` : ''}
    <select aria-label="按地图筛选" id="cup-filter"><option value="">全部地图</option>
      ${c.seeds.map(s => `<option ${String(s) === filter.seed ? 'selected' : ''} value="${s}">${t('地图')} #${s}</option>`).join('')}</select>
    <span>${gameCount(games.length)}</span>
    ${games.length>40 ? `<button data-page="-1" ${start ? '' : 'disabled'}>上一页</button>
      ${filter.page+1} / ${Math.ceil(games.length/40)}
      <button data-page="1" ${start+40>=games.length ? 'disabled' : ''}>下一页</button>` : ''}
    </div>` +
    table(['场次','地图','蓝方','红方','回合','结果',''], games.slice(start,start+40).map(g => {
      const active = c.playing.includes(g.number)
      const winner = g.winner === 'A' ? '蓝胜' : '红胜'
      const result = g.fault ? (g.winner ? (g.fault === 'A' ? '蓝方技术负' : '红方技术负') : '双方技术负') :
        g.result ? (g.winner ? winner : '平局') : active || g.turn ? states[c.status] : '待赛'
      return `<tr><td>${duelNo(g.number)}<small>${english ? 'Round '+g.round : '第 '+g.round+' 轮'}</small></td>
        <td>#${g.seed}</td><td>${contestant(g,'A')}</td><td>${contestant(g,'B')}</td>
        <td data-unit="${g.turn ? ' ' + t('回合') : ''}">${g.turn || '—'}</td><td class="side-${g.winner}">${result}</td>
        <td>${active || g.turn || g.result ? `<a class="cup-link" href="${link(c,g)}">${active ? '观战' : '回放'} ↗</a>` : '—'}</td></tr>`
    }), 'cup-schedule')
}

const tabs = {rank:'积分榜',matrix:'对战矩阵',games:'全部赛程',stats:'数据统计',code:'编程记录',best:'精彩对局'}
const views = {rank:rankings, matrix, games:schedule, stats:statistics, code:programming, best:highlights}

async function showUsage(c, modal) {
  const {rows} = await request('/api/games/tank/calls?id=-' + c.id)
  const models = Object.fromEntries(c.players.map(p => [routeKey(p.model),p.label]))
  const seats = Object.fromEntries(c.players.map(p => [String(p.id+1),routeKey(p.model)]))
  modal.open({
    match:{id:-c.id, config:{models:seats}}, models, calls:rows, matches:[], currentOnly:true,
    loadDetail:async (seq,signal) => {
      const res = await fetch(`/api/games/tank/traces?id=-${c.id}&seq=${seq}`, {cache:'no-store',signal})
      if (!res.ok) throw Error('读取调用详情失败')
      return res.json()
    },
  })
}


async function showCup(id, modal) {
  const filter = {pair:null, page:0, seed:'', picks:new Set(), versions:new Map()}
  let c, tab, timer, transition, busy = false, pending = false, userTab = false, lastView = ''
  header('赛事详情')
  const content = find('#cup-content')
  content.innerHTML = `<section id="cup-hero">
    <div class="cup-grow"><h1></h1><div class="cup-info"></div></div>
    <div class="cup-progress"><div></div><progress aria-label="赛事详情"></progress></div>
    <div class="cup-actions"></div>
    </section>
    <form id="cup-rewrite" class="cup-rules" hidden></form>
    <div class="cup-layout">
    <section class="cup-results">
    <nav class="cup-tabs">${Object.entries(tabs).map(([key,label]) =>
      `<button data-tab="${key}">${label}</button>`).join('')}</nav>
    <div id="cup-report"><div class="cup-empty" role="status">加载中</div></div></section>
    <aside class="cup-aside">
      <div id="cup-feature"></div>
      <h2>比赛地图</h2><div id="cup-index"></div>
    </aside></div>`
  const rewrite = find('#cup-rewrite')
  function editRules() {
    const version = c.preparation.version
    const n = entrants(c).length
    rewrite.innerHTML = ballistics(c.rules) + `
      <p>${english ? `Reset trials and request ${n} new strategies. Technical repairs may cost extra. Previous usage is retained.` :
        `清空试跑和复测结果，重新请求 ${n} 个模型编写策略。技术自修可能产生额外用量，历史用量保留。`}</p>
      <div class="cup-actions">
        <button type="submit" class="cup-primary">${english ? 'Apply and rewrite all' : '确认改规则并全部重写'}</button>
        <button type="button" id="cup-cancel-edit">${english ? 'Cancel' : '取消'}</button>
      </div>`
    rewrite.hidden = false
    const speed = find('#cup-speed'), cap = find('#cup-cap')
    speed.oninput = () => { cap.min = speed.validity.valid ? speed.value : '2' }
    speed.focus()
    find('#cup-cancel-edit').onclick = () => { rewrite.hidden = true }
    rewrite.onsubmit = async event => {
      event.preventDefault()
      if (busy || rewrite.hidden) return
      const submit = rewrite.querySelector('[type=submit]')
      busy = submit.disabled = true
      try {
        await post({action:'cup_rewrite', cup:id, version, shell_speed:speed.valueAsNumber,
          speed_cap:cap.valueAsNumber, max_bounces:find('#cup-bounces').valueAsNumber})
        rewrite.hidden = true
        filter.versions.clear()
        clearTimeout(timer)
        timer = setTimeout(refresh, 100)
      } catch (e) { error(e.message) }
      finally { busy = submit.disabled = false }
    }
  }
  function displayReport() {
    const panel = find('#cup-report')
    const switched = panel.dataset.view !== tab
    for (const button of root.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab))
    }
    if (switched) {
      const active = find('[aria-pressed=true]')
      const nav = active.parentElement
      nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2
      panel.dataset.view = tab
      find('.cup-layout').classList.toggle('wide', tab === 'matrix' || tab === 'stats')
    }
    const html = views[tab](c,filter)
    // SVG gradient IDs change on each render. Keep open reports and checkbox
    // focus when polling returns the same review data.
    const view = tab === 'code' && c.preparation?.stage === 'review'
      ? JSON.stringify([c.owner, c.status, c.preparation, c.players]) : html
    if (view === lastView) return
    const prev = switched ? 0 : find('.cup-scroll')?.scrollLeft || 0
    const focus = panel.contains(document.activeElement) ? document.activeElement : null
    const expanded = [...panel.querySelectorAll('details[open][data-trial]')].map(el => el.dataset.trial)
    lastView = view
    panel.innerHTML = html
    for (const details of panel.querySelectorAll('details[data-trial]')) {
      if (expanded.includes(details.dataset.trial)) details.open = true
    }
    if (tab === 'code') updatePicks()
    if (find('.cup-scroll')) find('.cup-scroll').scrollLeft = prev
    if (switched) {
      transition?.cancel()
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        transition = panel.animate([{opacity:.55, transform:'translateY(3px)'}, {opacity:1, transform:'none'}], {duration:165, easing:'ease-out'})
    } else if (focus) {
      const selector = focus.id ? '#' + focus.id : focus.dataset.pair ? `[data-pair="${focus.dataset.pair}"]` : null
      if (selector) find(selector)?.focus({preventScroll:true})
    }
  }

  function mapIndex() {
    const index = find('#cup-index')
    index.innerHTML = c.seeds.map(seed => `<button data-seed="${seed}">
      <canvas aria-hidden="true"></canvas><span>#${seed}</span>
      <small></small><span aria-hidden="true">›</span></button>`).join('')
    for (const button of index.children) {
      const game = c.games.find(g => g.seed === Number(button.dataset.seed))
      // Load the frozen map once per seed, even if future map generation changes.
      request(linkAPI(game, 0))
        .then(({state}) => preview(button.querySelector('canvas'), state))
        .catch(() => { button.querySelector('canvas').hidden = true })
    }
  }
  const linkAPI = (game, turn) => `${api}?id=${id}&duel=${game.number}&turn=${turn}`
  async function showBoard(feature, game) {
    let anchor = feature.querySelector(`[data-duel="${game.number}"]`)
    if (!anchor) {
      anchor = document.createElement('a')
      anchor.className = 'cup-live'
      anchor.dataset.duel = game.number
      anchor.href = link(c,game)
      anchor.innerHTML = `<canvas aria-label="当前战场"></canvas>
        <span><small></small>${clash(c,game)}</span><strong>进入观战 ↗</strong>`
      feature.append(anchor)
    }
    if (anchor.dataset.turn === String(game.turn)) return
    const {state} = await request(linkAPI(game, game.turn))
    anchor.querySelector('small').textContent = `${duelNo(game.number)} · ${english ? 'Turn ' + game.turn : '第 ' + game.turn + ' 回合'}`
    preview(anchor.querySelector('canvas'), state, s => name(c.players[game[s]]))
    anchor.dataset.turn = game.turn
  }

  function updatePicks() {
    const revise = find('#cup-revise')
    if (!revise) return
    const all = find('#cup-pick-all')
    const n = filter.picks.size
    all.checked = n === revisable(c).length
    all.indeterminate = n > 0 && !all.checked
    for (const input of root.querySelectorAll('[data-pick]')) {
      input.checked = filter.picks.has(Number(input.dataset.pick))
    }
    revise.disabled = !n
    revise.textContent = english ? 'Revise (' + n + ')' : '确认修改（' + n + '）'
    find('#cup-start').disabled = n > 0
    if (find('#cup-validate')) find('#cup-validate').disabled = n > 0
  }

  let lastAction
  async function render() {
    const done = c.done
    const live = c.playing.map(n => c.games[n - 1])
    const playing = live.length ? (english ? qty(live.length,'game') + ' live' : `${live.length} 局进行中`) : '进行中'
    const size = entrants(c).length
    const ready = c.players.filter(p => p.phase === 'ready').length
    const stage = c.preparation?.stage
    const perPlayer = trialCount(c)
    const prepared = ready === size && (!stage || stage === 'frozen')
    const waiting = c.status === 'waiting'
    const testing = stage === 'testing'
    const revising = stage === 'revising'
    const retesting = stage === 'retesting'
    const validating = stage === 'validating'
    const phase = validating ? (english ? 'Validation' : '独立验证') : retesting ? (english ? 'Local retest' : '本地复测') : testing ? (english ? 'Local trials' : '本地试跑') : revising ? (english ? 'Revising' : '修改策略') : '编写策略'
    const failed = failures(c).length
    const skip = (c.status === 'failed' || c.status === 'paused') && failed > (stage ? 1 : 0) && ready >= 2 &&
      ready + failed === size && !c.done && !c.games.some(g => g.turn)
    const finished = c.status === 'finished'
    const progress = status(c.status, c.status !== 'running' ? states[c.status] :
      !c.active ? '排队中' : prepared ? playing : phase)
    const control = c.status === 'running' ? '暂停' : failed ? '重试全部失败' : '继续'
    const editable = c.owner && ['draft','review'].includes(stage) && ['waiting','failed','paused'].includes(c.status)
      && !done && !c.games.some(g => g.turn) && !c.players.some(p => ['writing','repairing'].includes(p.phase))
    if (!editable) rewrite.hidden = true
    const action = c.owner ? (finished ? 'new' : waiting ? stage + c.preparation.version : control + skip + editable) : ''
    const eligible = stage === 'review' && revisable(c).length > 0
    const canCheck = c.preparation?.validationCount && entrants(c).some(p=>p.trial?.retest && !p.trial.validation)
    if (lastAction !== action && !busy) {
      lastAction = action
      find('.cup-actions').innerHTML = !c.owner ? '' : `<button id="cup-usage">AI 用量</button>
        ${editable ? `<button id="cup-edit-rules">${english ? 'Edit rules' : '修改规则'}</button>` : ''}
        ${skip ? `<button id="cup-skip">${stage ? (english ? 'Skip failed' : '跳过失败模型') : '跳过失败模型并开赛'}</button>` : ''}
        ${waiting ? `
          ${stage === 'draft' ? `<button id="cup-trial" class="cup-primary">${english ? perPlayer + ' local trials' : '试跑 ' + perPlayer + ' 局'}</button>` :
            eligible ? `<span class="cup-trial-choice"><label><input id="cup-pick-all" type="checkbox"
              aria-label="${english ? 'Select all eligible strategies' : '全选可修改的策略'}">${english ? 'Select all' : '全选'}</label></span>
              <button disabled id="cup-revise"></button>` : ''}
          ${canCheck ? `<button id="cup-validate">${english ? 'Validate' : '独立验证'}</button>` : ''}
          <button id="cup-start" class="${stage === 'draft' ? '' : 'cup-primary'}">${english ? 'Start tournament' : '正式开赛'}</button>` :
          finished ? '<a class="cup-primary" href="?cup=new">＋ 新建锦标赛</a>' :
          `<button class="cup-primary" id="cup-control">${control}</button>`}`
    }
    updatePicks()
    if (!find('#cup-index').children.length) {
      document.title = (c.name || defaultTitle(c.id)) + ' · ' + t('坦克大战')
      find('#cup-hero h1').textContent = c.name || defaultTitle(c.id)
      find('.cup-info').title = date(c.created)
      mapIndex()
    }
    const {shell_speed, speed_cap, max_bounces} = c.rules
    find('.cup-info').textContent = `${sizeText(size,c.seeds.length)} · ${english ? '1v1 double round robin' : '1v1 双循环'} · ${gameCount(c.games.length)}` +
      ` · ${english ? 'Speed' : '弹速'} ${shell_speed}→${speed_cap} · ${english ? 'Max bounces' : '反弹上限'} ${max_bounces}`
    const bar = find('.cup-progress progress')
    const trials = entrants(c).map(p => p.trial).filter(Boolean)
    const tested = trials.reduce((n,p) => n + p.reports.length, 0)
    const requested = trials.filter(p => p.revision)
    const revised = requested.filter(p => !['queued','sending'].includes(p.revision))
    const retests = trials.filter(p => p.retest)
    const checks = trials.filter(p => p.validation)
    const [count, max, label] = prepared ? [done, c.games.length, ''] :
      validating ? [checks.reduce((n,p) => n + p.validation.length,0), checks.length * 2 * c.preparation.validationCount, english ? 'Validated' : '已验证局数'] :
      retesting ? [retests.reduce((n,p) => n + p.retest.length, 0), retests.length * perPlayer, english ? 'Retested' : '已复测局数'] :
      revising ? [revised.length, requested.length, ''] :
      testing || stage === 'review' ? [tested, size * perPlayer, english ? 'Trials played' : '已试跑局数'] :
      [ready, size, t('策略就绪')]
    bar.max = max
    bar.value = count
    find('.cup-progress div').innerHTML = `${progress}<strong>${label} ${count} / ${max}</strong>`
    const counts = new Map()
    for (const game of c.games) {
      if (game.result) counts.set(game.seed, (counts.get(game.seed) || 0) + 1)
    }
    for (const button of find('#cup-index').children) {
      const seed = Number(button.dataset.seed)
      button.querySelector('small').textContent = `${counts.get(seed) || 0} / ${c.games.length / c.seeds.length}`
      button.classList.toggle('current', live.some(g => g.seed === seed))
    }
    if (!userTab) tab = prepared ? 'rank' : 'code'
    displayReport()
    const feature = find('#cup-feature')
    for (const anchor of feature.querySelectorAll('.cup-live')) {
      if (!c.playing.includes(Number(anchor.dataset.duel))) {
        mapResize.unobserve(anchor.querySelector('canvas'))
        anchor.remove()
      }
    }
    if (finished && !feature.children.length) {
      const leaders = c.standings.filter(r => r.rank === 1).map(r => name(c.players[r.id]))
      feature.innerHTML = `<div class="cup-winner">${trophy}<div><small>${leaders.length > 1 ? '并列冠军' : '冠军'}</small>
        <strong>${esc(leaders.join('、'))}</strong></div></div>`
    }
    await Promise.all(live.map(g => showBoard(feature, g)))
  }
  async function refresh() {
    if (pending) return
    clearTimeout(timer)
    pending = true
    try {
      let data = await request(api + '?id=' + id + (c ? '&after=' + c.done : ''))
      if (c && data.total != null && data.total !== c.games.length) {
        // Skipping entrants replaces the entire schedule, including unplayed pairings.
        data = await request(api + '?id=' + id)
        filter.pair = null
        filter.page = 0
      } else if (c) {
        for (const game of data.games) c.games[game.number - 1] = game
        data.games = c.games
        data.standings ??= c.standings
        data.highlights ??= c.highlights
        data.rules ??= c.rules
      }
      if (data.preparation?.version !== c?.preparation?.version) {
        filter.picks.clear()
        rewrite.hidden = true
      }
      c = data
      await render()
      error(c.error)
    } catch (e) {
      error(e.message)
      if (!c) find('#cup-content').innerHTML = '<a class="cup-link" href="">重新加载</a>'
    } finally {
      pending = false
      if (c && c.status !== 'finished' && !document.hidden) timer = setTimeout(refresh, c.status === 'running' ? (['testing','retesting','validating'].includes(c.preparation?.stage) ? 750 : 1500) : 5000)
    }
  }
  root.onclick = async event => {
    const b = event.target.closest('button')
    if (!b || busy || !c) return
    if (b.id === 'cup-edit-rules') return editRules()
    if (rewrite.contains(b)) return
    if (['cup-trial','cup-revise','cup-start','cup-validate'].includes(b.id) || b.id === 'cup-control' || b.id === 'cup-usage' || b.id === 'cup-skip' || b.hasAttribute('data-retry') || b.hasAttribute('data-skip-player')) {
      busy = b.disabled = true
      try {
        if (b.id === 'cup-usage') await showUsage(c,modal)
        else {
          const body = {action:c.status === 'running' ? 'cup_pause' : 'cup_resume', cup:c.id}
          const ask = message => confirmAction({
            title: english ? 'Tank tournament' : '坦克锦标赛',
            message, action: b.textContent.trim() || (english ? 'Confirm' : '确认'),
            danger: b.hasAttribute('data-skip-player') || b.id === 'cup-skip',
          })
          if (b.hasAttribute('data-skip-player')) {
            body.version = c.preparation.version
            const p = c.players[Number(b.dataset.skipPlayer)]
            const size = entrants(c).length - 1
            const total = size * (size - 1) * c.seeds.length
            const pending = ['writing','repairing'].includes(p.phase) || p.trial?.revision === 'sending'
            const who = name(p) + ' #' + (p.id + 1)
            const message = english ? `Skip ${who} for this tournament? ${size} entrants, ${total} games. This cannot be undone.` :
              `本届跳过 ${who}？剩余 ${size} 人，将重排为 ${total} 局。本届无法撤销。`
            const warning = english ? 'An existing request may still incur usage.' : '已发出的请求仍可能产生用量。'
            if (!await ask(message + (pending ? '\n' + warning : ''))) return
            Object.assign(body, {action:'cup_skip', player:p.id})
          } else if (c.status === 'waiting') {
            body.version = c.preparation.version
            if (b.id === 'cup-trial') body.action = 'cup_trial'
            else if (b.id === 'cup-validate') {
              const n = entrants(c).filter(p=>p.trial?.retest && !p.trial.validation).length * 2 * c.preparation.validationCount
              if (!await ask(english ? `Compare both versions on unseen maps? ${n} local games, no model requests.` :
                `让初稿和修改稿在 ${c.preparation.validationCount} 张新地图上各打一遍？共 ${n} 局本地验证，不请求模型。`)) return
              Object.assign(body,{action:'cup_trial',mode:'validation'})
            }
            else if (b.id === 'cup-revise') {
              body.action = 'cup_revise'
              body.players = [...filter.picks]
              const n = body.players.length
              const names = body.players.map(i => name(c.players[i])).join('、')
              const extra = c.preparation.retest ? (english ? ' Changed strategies replay all six maps locally for free.' : '改动过的策略将自动在原 6 张图上免费复测。') : ''
              if (!n || !await ask((english ? `Revise ${names}? ${n} model requests, one per entrant. Failed revisions keep the draft. No automatic retries.` :
                `让 ${names} 根据试跑结果修改策略？将新增 ${n} 次模型请求，每人仅一次。失败保留初稿，不自动重试。`) + extra)) return
            } else if (b.id === 'cup-start') {
              body.action = 'cup_start'
              const drafts = entrants(c).filter(p=>p.trial?.retest?.length === trialCount(c) && chosen(p,filter)==='draft')
              if (drafts.length) body.drafts = drafts.map(p=>p.id)
              const versions = drafts.length ? (english ? 'Use drafts for ' : '以下选手沿用初稿：') + drafts.map(p=>name(p)+' #'+(p.id+1)).join('、') + '\n' : ''
              if (!await ask(versions + (english ? 'Freeze the selected strategies and start the tournament?' :
                (c.preparation.stage === 'draft' ? '跳过试跑，' : '') + '冻结所选策略并正式开赛？开赛后无法再修改。'))) return
            } else return
          } else if (b.id === 'cup-skip') {
            const failed = failures(c)
            const size = entrants(c).length - failed.length
            const total = size * (size - 1) * c.seeds.length
            if (!await ask(`跳过 ${failed.length} 个失败模型，用 ${size} 个就绪模型重排 ${total} 局${c.preparation ? '' : '并开赛'}？本届无法再加入已跳过的模型。`)) return
            body.action = 'cup_skip'
            body.failed = failed.map(p => p.id)
          } else if (b.hasAttribute('data-retry')) {
            body.action = 'cup_retry'
            body.player = Number(b.dataset.retry)
          }
          await post(body)
          clearTimeout(timer)
          timer = setTimeout(refresh, 100)
        }
      } catch (e) { error(e.message) }
      finally { busy = b.disabled = false }
      return
    }
    userTab = true
    if (b.dataset.seed) {
      tab = 'games'
      filter.pair = null
      filter.seed = b.dataset.seed
      filter.page = 0
    } else if (b.dataset.tab) {
      tab = b.dataset.tab
      filter.pair = null
      filter.page = 0
    } else if (b.dataset.pair) {
      tab = 'games'
      filter.pair = b.dataset.pair.split(',').map(Number)
      filter.seed = ''
      filter.page = 0
    } else if (b.dataset.page) filter.page += Number(b.dataset.page)
    else if (b.hasAttribute('data-clear')) { filter.pair = null; filter.page = 0 }
    displayReport()
    if (b.dataset.seed) {
      find('#cup-filter').focus({preventScroll:true})
      find('.cup-tabs').scrollIntoView({block:'nearest'})
    }
  }
  root.onchange = e => {
    if (e.target.hasAttribute('data-version')) {
      filter.versions.set(Number(e.target.dataset.version),e.target.value)
      return
    }
    if (e.target.id === 'cup-pick-all') {
      filter.picks.clear()
      if (e.target.checked) {
        for (const p of revisable(c)) filter.picks.add(p.id)
      }
      updatePicks()
      return
    }
    if (e.target.hasAttribute('data-pick')) {
      const i = Number(e.target.dataset.pick)
      if (e.target.checked) filter.picks.add(i)
      else filter.picks.delete(i)
      updatePicks()
      return
    }
    if (e.target.id !== 'cup-filter') return
    filter.seed = e.target.value
    filter.page = 0
    displayReport()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer)
    else if (c && c.status !== 'finished') refresh()
  })
  await refresh()
}

export async function openCups(modal) {
  const id = new URLSearchParams(location.search).get('cup')
  root.id = 'cup-hall'
  document.body.appendChild(root)
  header('锦标赛')
  try {
    if (id === 'new') await setup()
    else if (id) await showCup(Number(id), modal)
    else {
      const data = await request(api)
      if (!data.cups.length && data.owner) await setup()
      else listing(data)
    }
  } catch (e) {
    error(e.message)
    find('#cup-content').innerHTML = '<a class="cup-link" href="?cup">赛事大厅</a>'
  }
}
