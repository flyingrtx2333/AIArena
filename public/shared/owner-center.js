import { creditReport } from './credit-report.js'
import { cloudModelCount } from './model-text.js'
import { mountVoiceProvider } from './owner-voice.js'
import { confirmAction } from './dialog.js'
import { createProvidersModal, escHtml as esc } from './providers-modal.js'
import { english, localPath, t } from './locale.js'
import { games as gameIcons } from './game-icons.js'
import { roomCode, roomPath } from './room-links.js'

const pages = {
  home: ['站点概览', 'M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z'],
  users: ['用户管理', 'M15 21v-2a6 6 0 0 0-12 0v2M5 7a4 4 0 1 0 8 0a4 4 0 0 0-8 0M17 4a4 4 0 0 1 0 7m1 3q4 1 4 7'],
  costs: [english ? 'Business dashboard' : '经营看板', 'M3 20h18M5 16v-4m6 4V5m6 11V9'],
  models: ['模型中心', 'M2 6h5m4 0h11M2 17h11m4 0h5M7 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
  gameOptions: [english ? 'Game AI' : '游戏 AI 设置', 'M7 6h10q3 0 4 5l1 6q0 4-4 2l-4-4h-4l-4 4q-4 2-4-2l1-6q1-5 4-5zM6 11h4m-2-2v4m7-1h.5m2-2h.5'],
  cast: ['模型形象', 'M3 8V4h4M17 4h4v4M3 16v4h4M17 20h4v-4M8 18a4 4 0 0 1 8 0M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  slang: [english ? 'Chat vocabulary' : '聊天词库', 'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 4v-4a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3zM7 9h10M7 13h6'],
  usage: ['AI 用量审计', 'M4 20v-9m5 9V4m6 16v-6m5 6V7'],
  films: ['精彩集锦', 'M2 4h20v16H2zM10 9l5 3-5 3z'],
  rooms: ['我的房间', 'M3 10l9-7 9 7v11H3zM9 21v-8h6v8'],
  smtp: ['邮件服务', 'M3 5h18v14H3zM3 6l9 7 9-7'],
  owner: ['站长账号设置', 'M12 2l8 4v6q0 6-8 10-8-4-8-10V6zM9 12l2 2 4-5'],
}
const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`
const format = n => n.toLocaleString('zh-CN')
const stat = (name, value) => `<div><small>${name}</small><strong>${format(value)}</strong></div>`
const actions = { grant: '赠送 Pro', cancelTrial: '取消试用', suspend: '停用', enable: '恢复', revoke: '退出所有会话' }

function userManager(panel, api, face, { rows, stats }, initialState = 'all') {
  panel.innerHTML = `<div class="oc-stats">${stats}</div>
    <button class="cr-link" data-page="costs">${english ? 'Business dashboard' : '经营看板'} ↗</button>
    <div class="oc-filters">
      <input type="search" placeholder="搜索昵称或邮箱" aria-label="搜索昵称或邮箱" maxlength="254" autocomplete="off">
      <select aria-label="用户状态"><option value="all">全部用户</option><option value="enabled">正常</option>
        <option value="signedIn">已登录</option><option value="suspended">已停用</option></select>
    </div>
    <p role="status" class="oc-status"></p><div class="oc-users"></div><div class="oc-pages"></div>`
  const find = sel => panel.querySelector(sel)
  const search = find('input'), state = find('select'), status = find('.oc-status')
  const list = find('.oc-users'), pagination = find('.oc-pages')
  const refresh = panel.parentElement.querySelector('.oc-head button')
  state.value = initialState
  let timer, request = 0, results, saving = false
  function showPending() {
    if (list.hasAttribute('aria-busy')) return
    status.textContent = ''
    list.setAttribute('aria-busy', 'true')
    if (!list.childElementCount) list.innerHTML = rows(5)
    list.inert = pagination.inert = true
    refresh.setAttribute('aria-busy', 'true')
  }
  async function load(page = 1) {
    const id = ++request
    showPending()
    try {
      const data = await api('member/users', { query:search.value, state:state.value, page })
      if (id !== request || !panel.isConnected) return
      results = data
      list.replaceChildren()
      pagination.replaceChildren()
      find('.oc-stats').innerHTML = stat('注册用户', data.total) + stat('已登录用户', data.signedIn)
        + stat('有效会话', data.sessions) + stat('已停用', data.suspended)
      status.textContent = data.found ? '' : data.total ? '没有匹配的用户' : '暂无注册玩家'
      if (!data.found) return
      list.innerHTML = `<div class="oc-user oc-columns"><span>用户</span><span>注册日期</span><span>会话</span><span>状态</span><span>操作</span></div>`
        + data.users.map((u, i) => `<div class="oc-user" data-row="${i}">
          <div translate="no">${face(u.avatar)}<div><b>${esc(u.name)}</b><small>${esc(u.email)}</small><small>${u.credit?.pro ? "Pro · " : ""}${u.credit?.balance ?? 0} 积分</small></div></div>
          <time>${new Date(u.created*1000).toLocaleDateString(english ? 'en-US' : 'zh-CN')}</time>
          <span>${u.devices}<span class="oc-mobile">${english ? (u.devices === 1 ? ' session' : ' sessions') : ' 个会话'}</span></span>
          <span class="${u.suspended?'oc-red':'oc-green'}">${u.suspended?'已停用':'正常'}</span>
          <div>${u.credit ? '<button data-operation="' + (u.credit.pro?'cancelTrial':'grant') + '">' + (u.credit.pro?'取消试用':'赠送 Pro') + '</button>' : ''}${u.devices ? '<button data-operation="revoke">退出会话</button>' : ''}
            ${u.suspended?'<button data-operation="enable">恢复</button>':'<button class="oc-red" data-operation="suspend">停用</button>'}
          </div></div>`).join('')
      const last = Math.ceil(data.found / data.size)
      pagination.innerHTML = `共 ${format(data.found)} 人 <button data-jump="-1" ${data.page===1?'disabled':''}>上一页</button>
        ${data.page} / ${last}<button data-jump="1" ${data.page===last?'disabled':''}>下一页</button>`
    } catch (e) {
      if (id !== request) return
      list.replaceChildren()
      pagination.replaceChildren()
      if (!results) find('.oc-stats').replaceChildren()
      status.textContent = e.message
    } finally {
      if (id === request) {
        list.removeAttribute('aria-busy')
        list.inert = pagination.inert = false
        refresh.removeAttribute('aria-busy')
      }
    }
  }
  search.oninput = () => {
    request++
    clearTimeout(timer)
    showPending()
    timer = setTimeout(() => load(), 200)
  }
  state.onchange = () => { clearTimeout(timer); load() }
  pagination.onclick = e => {
    const jump = e.target.dataset.jump
    if (jump) load(results.page + Number(jump))
  }
  list.onclick = async e => {
    const operation = e.target.dataset.operation
    if (!operation || saving) return
    const user = results.users[e.target.closest('[data-row]').dataset.row]
    const trial = operation === 'grant' || operation === 'cancelTrial'
    const consequence = trial ? (operation === 'grant' ? '发放 30 天 Pro 试用和 3000 试用积分。' : '收回剩余试用积分，已开局的阵容不受影响。')
      : operation === 'suspend' ? '该用户将退出所有登录会话，恢复前不能登录。'
      : operation === 'revoke' ? '用户需要重新登录。' : '该用户可以重新登录。'
    const question = trial ? actions[operation] + ' · ' + user.name + ' · ' + user.email + '？' : english
      ? `${t(actions[operation])} · ${user.name}?`
      : operation === 'revoke' ? `让「${user.name}」退出所有登录会话？` : `确定${actions[operation]}「${user.name}」的账号？`
    if (!await confirmAction({
      title: question, message: consequence, action: actions[operation], danger: operation !== 'enable',
    })) return
    saving = true
    panel.inert = true
    e.target.setAttribute('aria-busy', 'true')
    try {
      if (trial) await api('member/credits', {operation:operation === 'grant' ? 'grant' : 'revoke', id:user.id})
      else await api('member/users', {operation, id:user.id})
      if (panel.isConnected) await load(results.page)
    } catch (e) { status.textContent = e.message }
    finally { saving = false; panel.inert = false; e.target.removeAttribute('aria-busy') }
  }
  load()
  return () => { clearTimeout(timer); request++ }
}

function overview(summary, users, rooms) {
  const games = summary.catalog.filter(g => Number.isInteger(summary.live[g.id]?.matches))
  const total = games.reduce((n, g) => n + summary.live[g.id].matches, 0)
  const models = summary.modelCount ?? cloudModelCount(summary.models)
  return `<div class="oc-stats">${stat('注册用户', users.total)}${stat('已登录用户', users.signedIn)}
      ${stat('历史对局', total)}${stat('已启用模型', models)}</div>
    <div class="oc-split">
      <section class="oc-widget"><h3>游戏运行情况<a href="${localPath('/history')}">历史对局 ↗</a></h3>
        ${games.map(g => {
          const live = summary.live[g.id]
          return `<a class="oc-game" href="${esc(localPath(g.route))}">
            <svg viewBox="0 0 24 24" aria-hidden="true">${gameIcons[g.id] || ''}</svg>
            <b>${esc(g.title)}</b><span class="${live.running || live.busy ? 'oc-green':''}">${live.busy?'处理中':live.running?'进行中':'空闲'}</span>
            <span>${format(live.matches)} 场</span>›</a>`
        }).join('')}
      </section>
      <div>
        <section class="oc-widget"><h3>站点服务</h3>
          <button data-page="rooms">我的房间<small>${rooms.rooms.length} 间</small>›</button>
          <button data-page="smtp">邮件服务<small>${summary.mailReady?'已配置':'未配置'}</small>›</button>
          <button data-page="models">模型中心<small>${models} 个模型</small>›</button>
          <button data-page="usage">AI 用量审计<small>用量与费用</small>›</button>
        </section>
        <section class="oc-widget"><h3>账号与安全</h3>
          <button data-page="users" data-state="signedIn">有效会话<small>${users.sessions} 个</small>›</button>
          <button data-page="users" data-state="suspended">已停用用户<small>${users.suspended} 人</small>›</button>
          <button data-page="owner">站长账号设置<span>›</span></button>
        </section>
      </div>
    </div>`
}

export function ownerCenter({ dialog, content, summary, api, face, forms, smtpPanel, roomLabel, loading }) {
  const providers = createProvidersModal({
    embedded: true,
    voicePanel: panel => mountVoiceProvider(panel, api),
    onUpdate(models, profiles) {
      Object.assign(summary, { models, profiles, modelCount: cloudModelCount(models) })
      dialog.dispatchEvent(new Event('models-updated'))
    },
  })
  const roomIndex = () => summary.roomGames?.length ? api('rooms', { action: 'index' }) : { rooms: [], games: {} }
  // One in-memory snapshot per open dialog. Revalidate as owner before every reuse.
  const usage = {
    snapshot: null,
    page(signal, cursor = '') {
      const tag = !cursor && usage.snapshot?.tag
      const url = '/api/hub/usage?snapshot=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')
      return fetch(url, {
        cache: 'no-store',
        headers: tag ? { 'If-None-Match': tag } : {},
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      }).catch(() => null) // The first request can fail before the panel module is ready.
    },
  }
  let dispose, castView = {}, slangView = {}
  function clear() {
    dispose?.()
    dispose = null
  }
  async function show(page, state, home) {
    clear()
    const [title] = pages[page]
    const refresh = ['home','rooms','users','costs','films','gameOptions'].includes(page)
    content.innerHTML = `<aside class="oc-side">
      <div class="oc-identity">${face(summary.account.avatar)}
        <div><b translate="no">${esc(summary.account.name || summary.account.username)}</b><small>站长</small></div></div>
      <nav aria-label="个人中心">${Object.entries(pages).map(([id,[name,path]]) =>
        `<button data-page="${id}" ${id===page?'aria-current="page"':''}>${icon(path)}${name}</button>`).join('')}</nav>
      <button id="logout">${icon('M10 4H4v16h6M9 12h12m-5-5 5 5-5 5')}退出登录</button>
    </aside>
    <section class="oc-pane" aria-label="${title}">
      <header class="oc-head"><h2>${title}</h2>
        ${page === 'models' ? '<button class="oc-cast-link" data-page="cast">模型形象 ↗</button>' : ''}
        ${refresh?`<button data-page="${page}" aria-label="刷新" title="刷新">${icon('M20 5v6h-6M4 19v-6h6M4 9a8 8 0 0 1 15.8 1M20 15A8 8 0 0 1 4 14')}</button>`:''}
      </header>
      <section class="oc-body" data-view="${page}"></section>
    </section>`
    const selected = content.querySelector('[aria-current]')
    selected.scrollIntoView({block:'nearest', inline:'nearest'})
    const panel = content.querySelector('.oc-body')
    if (['home', 'usage', 'rooms', 'smtp', 'films'].includes(page)) {
      panel.setAttribute('aria-busy', 'true')
      if (page === 'home') panel.innerHTML = loading.overview(summary)
      else if (page === 'films') panel.innerHTML = `<div class="of-loading" aria-hidden="true">
        <i class="ar-skeleton"></i><div class="oc-columns"></div>${loading.rows(4)}</div>`
      else if (page === 'smtp') panel.innerHTML = `<div class="smtp-grid" aria-hidden="true">
        <div>${'<i class="ar-skeleton"></i><i class="ar-skeleton"></i>'.repeat(5)}</div>
        <div class="smtp-activity">${loading.rows(4)}</div></div>`
      else panel.innerHTML = loading.rows(5)
    }
    if (page === 'films') {
      const [{ mountFilms }, data] = await Promise.all([import('./owner-films.js'), api('films/manage')])
      if (panel.isConnected) await mountFilms(panel, api, data)
    } else if (page === 'usage') {
      const controller = new AbortController()
      dispose = () => controller.abort()
      const first = usage.page(controller.signal)
      const [{ mountUsageAudit }] = await Promise.all([import('./usage-audit.js'), loading.stylesheet('usage-audit')])
      if (controller.signal.aborted || !panel.isConnected) return
      dispose = mountUsageAudit(summary.catalog, panel.parentElement, loading, usage, { controller, first })
    } else if (page === 'cast') {
      panel.innerHTML = loading.rows(6)
      const [{ mountCast }, traits] = await Promise.all([
        import('./owner-cast.js'), api('providers', {action:'characters'}), loading.stylesheet('owner-cast'),
      ])
      if (!panel.isConnected) return
      dispose = mountCast(panel, summary, dialog, providers, castView, traits, api)
    } else if (page === 'slang') {
      panel.innerHTML = loading.rows(5)
      const [{ mountSlang }, snapshot] = await Promise.all([
        import('./owner-slang.js'), api('providers', {action:'slang'}), loading.stylesheet('owner-slang'),
      ])
      if (panel.isConnected) dispose = mountSlang(panel, summary.catalog, snapshot, slangView, api)
    } else if (page === 'gameOptions') {
      panel.innerHTML = loading.rows(6)
      await providers.settled()
      const [{ mountGameOptions }, data] = await Promise.all([
        import('./owner-game-options.js'), api('providers', {action:'game-options'}),
      ])
      if (panel.isConnected) mountGameOptions(panel, summary, data, api)
    } else if (page === 'models') {
      await providers.settled()
      if (!panel.isConnected) return
      const [vendor, model] = state?.split('|') || []
      providers.open(summary.profiles, vendor, panel, model)
      dispose = providers.close
    } else if (page === 'costs') {
      await loading.stylesheet('credit-report')
      if (panel.isConnected) await creditReport(panel, api)
    } else if (page === 'users') {
      dispose = userManager(panel, api, face, loading, state)
    } else if (page === 'owner') {
      panel.innerHTML = forms()
    } else if (page === 'smtp') {
      panel.innerHTML = smtpPanel(await api('member/smtp'))
    } else if (page === 'rooms') {
      const {rooms,games} = await roomIndex()
      if (!rooms) throw Error('请重新登录站长账号')
      const links = summary.catalog.filter(g => games[g.id]).map(g =>
        `<a href="${esc(localPath(g.route))}?play=new"><svg viewBox="0 0 24 24" aria-hidden="true">${gameIcons[g.id] || ''}</svg>${esc(t(g.title))} ↗</a>`)
      panel.innerHTML = (links.length ? `<div class="oc-create">进入游戏开房 ${links.join('')}</div>` : '') + (rooms.length ? rooms.map(r => `<a class="oc-room"
        href="${esc(roomPath(r))}">
        <b>${esc(r.title)} <code translate="no">${esc(roomCode(r))}</code></b><small>${r.host?'房主':'已加入'} · ${r.count}/${r.size} 人</small>
        <span>${roomLabel(r)} ›</span></a>`).join('') : '<p class="oc-status">暂无房间</p>')
    } else {
      const [users, rooms, response] = await home
      if (!response.ok) throw Error('站点概览加载失败，请刷新重试')
      const latest = await response.json()
      if (latest.spectator !== false) throw Error('请重新登录站长账号')
      if (!panel.isConnected) return
      panel.innerHTML = overview({...latest, catalog:summary.catalog}, users, rooms)
    }
    panel.removeAttribute('aria-busy')
  }
  function close() {
    clear()
    castView = {}
    slangView = {}
    usage.snapshot = null
  }
  return { show, clear: close }
}
