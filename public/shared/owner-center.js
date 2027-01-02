import { creditReport } from './credit-report.js'
import { cloudModelCount } from './model-text.js'
import { mountVoiceProvider } from './owner-voice.js'
import { confirmAction } from './dialog.js'
import { createProvidersModal, escHtml as esc } from './providers-modal.js'
import { english, localPath, t } from './locale.js'
import { games as gameIcons } from './game-icons.js'
import { roomCode, roomPath } from './room-links.js'

const pages = {
  notices: [english ? "iOS notices" : "公告管理", "M3 9h4l13-5v16L7 15H3zM7 9v6l2 6h4l-2-4"],
  feedback: [english ? 'App feedback' : '软件反馈', 'M4 4h16v12H9l-5 4zM8 8h8M8 12h5'],
  reports: [english ? 'Player reports' : '玩家举报', 'M5 21V4m0 1c5-5 9 4 15-1v10c-6 5-10-4-15 1'],
  home: ['站点概览', 'M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z'],
  users: ['用户管理', 'M15 21v-2a6 6 0 0 0-12 0v2M5 7a4 4 0 1 0 8 0a4 4 0 0 0-8 0M17 4a4 4 0 0 1 0 7m1 3q4 1 4 7'],
  performance: [english ? 'Server performance' : '服务器性能', 'M2 12h5l3-8 4 16 3-8h5'],
  costs: [english ? 'Business dashboard' : '经营看板', 'M3 20h18M5 16v-4m6 4V5m6 11V9'],
  models: ['模型中心', 'M2 6h5m4 0h11M2 17h11m4 0h5M7 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
  gameOptions: [english ? 'Game AI' : '游戏 AI 设置', 'M7 6h10q3 0 4 5l1 6q0 4-4 2l-4-4h-4l-4 4q-4 2-4-2l1-6q1-5 4-5zM6 11h4m-2-2v4m7-1h.5m2-2h.5'],
  cast: ['模型形象', 'M3 8V4h4M17 4h4v4M3 16v4h4M17 20h4v-4M8 18a4 4 0 0 1 8 0M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  slang: [english ? 'Chat vocabulary' : '聊天词库', 'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 4v-4a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3zM7 9h10M7 13h6'],
  usage: ['AI 用量审计', 'M4 20v-9m5 9V4m6 16v-6m5 6V7'],
  library: [english ? 'Asset library' : '素材库', 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10'],
  films: ['精彩集锦', 'M2 4h20v16H2zM10 9l5 3-5 3z'],
  rooms: ['我的房间', 'M3 10l9-7 9 7v11H3zM9 21v-8h6v8'],
  smtp: ['邮件服务', 'M3 5h18v14H3zM3 6l9 7 9-7'],
  owner: ['站长账号设置', 'M12 2l8 4v6q0 6-8 10-8-4-8-10V6zM9 12l2 2 4-5'],
}
const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`
const format = n => n.toLocaleString('zh-CN')
const stat = (name, value) => `<div><small>${name}</small><strong>${format(value)}</strong></div>`
const groups = [
  ['', ['home', 'performance']],
  [english ? 'Operations' : '运营管理', ['users', 'reports', 'feedback', 'costs', 'usage']],
  [english ? 'AI models' : '模型管理', ['models', 'gameOptions', 'cast', 'slang']],
  [english ? 'Content' : '内容管理', ['notices', 'library', 'films', 'rooms']],
  [english ? 'System' : '系统设置', ['smtp', 'owner']],
]
const tr = (zh, en) => english ? en : zh
const actions = { grant: '赠送 Pro', cancelTrial: '取消试用', suspend: '停用', enable: '恢复', revoke: '退出所有会话' }

async function reportQueue(panel, api, kind, view) {
  const feedback = kind === 'feedback'
  const reasons = feedback ? {
    bug: tr('功能异常','Bug'), suggestion: tr('改进建议','Suggestion'), other: tr('其他','Other'),
  } : (await import('./room-social.js')).reportReasons
  const stamp = time => new Date(time * 1000).toLocaleString()
  const decisions = {
    dismiss: tr('驳回','Dismiss'), mute: tr('禁言 24 小时','Mute for 24 hours'), resolve: tr('已处理','Resolved'),
  }
  function card(r) {
    const reason = feedback ? r.category : r.reason
    const context = feedback ? [r.platform === 'ios' ? 'iOS' : tr('网页','Web'), r.version] : [r.game, r.seat]
    const actions = feedback
      ? `<button data-verdict="resolve">${tr('标为已处理','Mark resolved')}</button>`
      : `<button data-verdict="dismiss">${decisions.dismiss}</button>
         <button class="oc-red" data-verdict="mute">${decisions.mute}</button>`
    return `<article class="oc-report" data-report="${r.id}">
      <div><strong translate="no">${esc(r.name || tr('游客','Guest'))}</strong>
        <span>${esc(reasons[reason] || reason)}</span>
        <small>#${r.id} · ${esc(context.filter(Boolean).join(' · '))} · ${stamp(r.created)}</small></div>
      ${r.note ? `<span translate="no">${esc(r.note)}</span>` : ''}
      <div>${r.resolved ? `<span>${decisions[r.decision || 'resolve']} · ${stamp(r.resolved)}</span>` : actions}</div>
    </article>`
  }
  async function load({page = view.page || 1, history = !!view.history, update} = {}) {
    const result = await api('rooms', {
      action: feedback ? 'feedback_list' : 'reports', history, page, ...update,
    })
    const rows = result[kind]
    const pages = Math.ceil(result.total / 50)
    Object.assign(view, {history, page:result.page})
    panel.innerHTML = `<div class="oc-queue">
      <button data-history="false" aria-pressed="${!history}">${tr('待处理','Pending')}</button>
      <button data-history="true" aria-pressed="${history}">${tr('已处理','Resolved')}</button>
      <small>${tr(`共 ${result.total} 条`, `${result.total} total`)}</small></div>
      <div role="alert" class="oc-red"></div>
      ${rows.length ? rows.map(card).join('') : `<p class="oc-status">${tr('暂无记录','No entries')}</p>`}
      ${pages > 1 ? `<div class="oc-pages">
        <button data-turn="-1" ${view.page === 1 ? 'disabled' : ''}>${tr('上一页','Previous')}</button>
        ${view.page} / ${pages}
        <button data-turn="1" ${view.page === pages ? 'disabled' : ''}>${tr('下一页','Next')}</button></div>` : ''}`
    if (!update) panel.scrollTop = 0
  }
  await load()
  panel.onclick = async event => {
    const button = event.target.closest('button')
    if (!button || panel.inert) return
    const {verdict, history, turn} = button.dataset
    let args
    if (verdict) {
      const row = button.closest('[data-report]'), id = Number(row.dataset.report)
      if (!await confirmAction({title:button.textContent, message:row.querySelector('strong').textContent,
        action:button.textContent, danger:verdict === 'mute'}) || !row.isConnected) return
      args = {update:feedback ? {action:'resolve_feedback', feedback:id}
        : {action:'review_report', report:id, decision:verdict}}
    } else if (history !== undefined) args = {history:history === 'true', page:1}
    else if (turn) args = {page:view.page + Number(turn)}
    else return
    panel.inert = true
    try { await load(args) }
    catch (error) {
      panel.querySelector('[role=alert]').textContent = error.message
      panel.scrollTop = 0
    } finally { panel.inert = false }
  }
}

function userManager(panel, api, face, { rows, stats }, initialState, view) {
  panel.innerHTML = `<div class="oc-stats">${stats}</div>

    <div class="oc-filters">
      <input type="search" placeholder="搜索昵称或邮箱" aria-label="搜索昵称或邮箱" maxlength="254" autocomplete="off">
      <select aria-label="用户状态"><option value="all">全部用户</option><option value="enabled">正常</option>
        <option value="signedIn">已登录</option><option value="suspended">已停用</option></select>
      <select aria-label="${tr('排序','Sort')}" class="oc-order">
        <option value="new">${tr('注册时间 ↓','Newest first')}</option>
        <option value="old">${tr('注册时间 ↑','Oldest first')}</option>
        <option value="sessions">${tr('会话数 ↓','Most sessions')}</option>
      </select>
    </div>
    <p role="status" class="oc-status"></p><div class="oc-users"></div><div class="oc-pages"></div>`
  const find = sel => panel.querySelector(sel)
  const search = find('input'), state = find('select'), status = find('.oc-status')
  const list = find('.oc-users'), pagination = find('.oc-pages')
  const refresh = panel.parentElement.querySelector('.oc-head button')
  const order = find('.oc-order')
  if (initialState) Object.assign(view, {state:initialState, query:'', page:1, scroll:0})
  search.value = view.query || ''
  order.value = view.sort || 'new'
  state.value = view.state || 'all'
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
      const params = { query:search.value, state:state.value, sort:order.value, page }
      const data = await api('member/users', params)
      if (id !== request || !panel.isConnected) return
      results = data
      Object.assign(view, params, {page:data.page})
      list.replaceChildren()
      pagination.replaceChildren()
      find('.oc-stats').innerHTML = stat('注册用户', data.total) + stat('已登录用户', data.signedIn)
        + stat('有效会话', data.sessions) + stat('已停用', data.suspended)
      status.textContent = data.found ? '' : data.total ? '没有匹配的用户' : '暂无注册玩家'
      if (!data.found) return
      list.innerHTML = `<div class="oc-user oc-columns"><span>用户</span><span>${tr('积分余额','Balance')}</span><span>${tr('会员','Plan')}</span><span>注册日期</span><span>会话</span><span>状态</span><span>操作</span></div>`
        + data.users.map((u, i) => `<div class="oc-user" data-row="${i}">
          <div translate="no">${face(u.avatar)}<div><b>${esc(u.name)}</b><small>${esc(u.email)}</small></div></div>
          <button class="oc-balance" data-operation="ledger" aria-expanded="false" ${u.credit?'':'disabled'} title="${tr('查看积分流水','Credit activity')}">${u.credit ? format(u.credit.balance) : '—'} <small>${tr('分','cr')}</small> ›</button>
          <em class="oc-plan ${u.credit?.pro?'is-pro':''}">${u.credit?.pro?'Pro':tr('基础','Basic')}</em>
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
  state.onchange = order.onchange = () => { clearTimeout(timer); load() }
  pagination.onclick = e => {
    const jump = e.target.dataset.jump
    if (jump) load(results.page + Number(jump))
  }
  list.onclick = async e => {
    const operation = e.target.closest('button')?.dataset.operation
    if (!operation || saving || !e.target.closest('[data-row]')) return
    const user = results.users[e.target.closest('[data-row]').dataset.row]
    if (operation === 'ledger') return showCredits(e.target.closest('button'), user)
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
  async function showCredits(button, user) {
    const row = button.closest('[data-row]')
    const expanded = button.getAttribute('aria-expanded') === 'true'
    list.querySelector('.oc-wallet')?.remove()
    list.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded','false')
    if (expanded) return
    button.setAttribute('aria-expanded','true')
    const sheet = document.createElement('section')
    sheet.className = 'oc-wallet'
    sheet.innerHTML = `<h3>${tr('积分流水','Credit history')} · ${esc(user.name)}</h3>
      <div></div><button type="button">${tr('加载更多','Load more')}</button>`
    row.after(sheet)
    const more = sheet.querySelector('button'), log = sheet.querySelector('div')
    const kinds = {usage:'模型调用',welcome:'新人赠分',weekly:'每周补给',grant:'赠送试用',revoke:'取消试用',expire:'试用到期',hold:'冻结',settle:'结算',refund:'退款'}
    let before = 0
    more.onclick = async () => {
      more.disabled = true
      more.textContent = tr('读取中…','Loading…')
      try {
        const {entries,more:hasMore} = await api('member/credits', {id:user.id,operation:'read',before})
        if (!sheet.isConnected) return
        for (const entry of entries) {
          const event = english ? entry.kind : kinds[entry.kind] || entry.kind
          const game = entry.game === 'mafia' ? t('狼人杀') : entry.game === 'junqi' ? t('四国军棋') : entry.game
          log.insertAdjacentHTML('beforeend', `<div><time>${new Date(entry.stamp*1000).toLocaleString(english?'en-GB':'zh-CN',{dateStyle:'short',timeStyle:'short'})}</time>
            <span>${esc(event)} ${esc(game || '')}</span><b class="${entry.amount>0?'oc-green':''}">${entry.amount>0?'+':''}${entry.amount}</b></div>`)
          before = entry.seq
        }
        if (!log.children.length) log.textContent = tr('暂无流水','No activity')
        more.hidden = !hasMore
        more.textContent = tr('加载更多','Load more')
      } catch (err) {
        more.textContent = err.message + ' · ' + tr('重试','Retry')
      } finally { more.disabled = false }
    }
    more.click()
  }
  load(view.page || 1).then(() => { if (panel.isConnected) panel.scrollTop = view.scroll || 0 })
  return () => { clearTimeout(timer); request++ }

}

function overview(summary, users, rooms) {
  const games = summary.catalog.filter(g => Number.isInteger(summary.live[g.id]?.matches))
  const total = games.reduce((n, g) => n + summary.live[g.id].matches, 0)
  const active = g => summary.live[g.id].running || summary.live[g.id].busy
  const running = games.filter(active)
  const models = summary.modelCount ?? cloudModelCount(summary.models)
  const d = summary.daily
  const link = (page, label, value, state = '') => `<button data-page="${page}" data-state="${state}">
    ${label}<strong>${value}</strong>${icon('m9 5 7 7-7 7')}</button>`
  const trend = d?.trend ?? []
  const peak = Math.max(.01, ...trend.map(r => r.cost))
  const spend = row => (row.missing ? '≥ ' : '') + '¥' + row.cost.toFixed(2)
  const runningText = tr('运行中','Live')
  return `${d ? `<div class="oc-daily">
    <div class="oc-line"><h3>${tr('今日积分局','Credit games today')}</h3><small>${tr('北京时间','UTC+8')}</small>
      <button data-page="costs" data-state="today">${pages.costs[0]} ↗</button></div>
    <div class="oc-stats">${stat(tr('模型调用','AI calls'), d.calls)}${stat(tr('模型费用','Model cost'), spend(d))}
    ${stat(tr('活跃房主','Active hosts'), d.players)}${stat(tr('调用失败率','Failure rate'), d.calls ? (d.failed*100/d.calls).toFixed(2)+'%' : '—')}</div></div>` : ''}
    <div class="oc-split">
      <section class="oc-widget oc-running"><h3>游戏运行情况<small>${running.length} ${runningText} · ${format(total)} ${tr('场对局','games')}</small><a href="${localPath('/history')}">历史对局 ↗</a></h3>
        ${games.sort((a,b) => Number(!!active(b))-Number(!!active(a))).map(g => {
          const live = summary.live[g.id]
          return `<a class="oc-game" href="${esc(localPath(g.route))}">
            <svg viewBox="0 0 24 24" aria-hidden="true">${gameIcons[g.id] || ''}</svg>
            <b>${esc(g.title)}</b><span class="${active(g)?'oc-green':''}">${live.busy?'处理中':live.running?'进行中':'空闲'}</span>
            <span>${format(live.matches)} 场</span>${icon('m9 5 7 7-7 7')}</a>`
        }).join('')}</section>
      <div class="oc-summary">
        ${trend.length ? `<section class="oc-widget"><h3>${tr('近七日积分局模型费','7-day credit game cost')}<button data-page="costs" data-state="games">${tr('逐局明细','Ledger')} ↗</button></h3>
        <div class="oc-bars">${trend.map((r,i)=>`<div title="${r.label} · ${format(r.calls)} ${tr('次调用','calls')} · ${r.failed} ${tr('失败','failed')}">
          <b>${spend(r).replace('¥','')}</b><i style="height:${Math.max(2,96*r.cost/peak)}px"></i>
          <small>${i===6?tr('今日','Today'):r.label}</small></div>`).join('')}</div></section>` : ''}
        <section class="oc-widget oc-links"><h3>${tr('站点与服务','Site & services')}</h3>
          ${link('users','注册用户',format(users.total))}
          ${link('users','已登录用户',format(users.signedIn),'signedIn')}
          ${link('models','已启用模型',models)}
          ${link('rooms','我的房间',rooms.rooms.length)}
          ${link('smtp','邮件服务',summary.mailReady?'已配置':'未配置')}
          ${link('usage','AI 用量审计',tr('全部调用','All calls'))}</section>
      </div>
    </div>`
}

function roomList(rooms, face, label, account) {
  if (!rooms.length) return '<p class="oc-status">暂无房间</p>'
  const stamp = n => n ? new Date(n*1000).toLocaleString(english?'en-GB':'zh-CN',
    {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '—'
  return `<div class="oc-room-list"><div class="oc-room-row oc-columns">${['游戏 / 房号','房主','人数','创建时间','上局结束','状态']
    .map(s=>`<span>${t(s)}</span>`).join('')}</div>${rooms.map(r=>`<a class="oc-room-row oc-room" href="${esc(roomPath(r))}">
    <b><svg viewBox="0 0 24 24" aria-hidden="true">${gameIcons[r.game]||''}</svg>${esc(t(r.title))}<code translate="no">${esc(roomCode(r))}</code></b>
    <em>${face(r.hostAvatar || (r.host && account.avatar))}<bdi translate="no">${esc(r.hostName || (r.host && account.name) || '—')}</bdi></em>
    <small>${r.count} / ${r.size} ${tr('人','seats')}</small>
    <time><i>${tr('创建','Created')}</i>${stamp(r.createdAt)}</time>
    <time><i>${tr('上局结束','Last ended')}</i>${stamp(r.lastEndedAt)}</time>
    <strong class="${r.paused?'oc-amber':r.phase==='playing'?'oc-green':''}">${label(r)}</strong>
  </a>`).join('')}</div>`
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
  let dispose, castView = {}, slangView = {}, views = {}
  const compact = matchMedia('(max-width: 980px)')
  let menu, cancelMenu
  function toggleMenu(open) {
    if (!menu?.isConnected) return
    content.classList.toggle('oc-open', open)
    menu.setAttribute('aria-expanded', String(open))
    content.querySelector('.oc-pane').inert = open
    if (open) content.querySelector('[aria-current]').focus()
    else if (compact.matches) menu.focus()
  }
  const resize = () => { if (content.classList.contains('oc-open')) toggleMenu(false) }
  function clear() {
    cancelMenu?.()
    dispose?.()
    dispose = null
  }
  async function show(page, state, home) {
    const oldPanel = content.querySelector('.oc-body')
    if (oldPanel && views[oldPanel.dataset.view]) views[oldPanel.dataset.view].scroll = oldPanel.scrollTop
    clear()
    const view = views[page] ??= {}
    const [title] = pages[page]
    const refresh = ['home','rooms','users','reports','feedback','costs','films','notices','gameOptions'].includes(page)
    content.innerHTML = `<aside class="oc-side">
      <div class="oc-identity">${face(summary.account.avatar)}
        <div><b translate="no">${esc(summary.account.name || summary.account.username)}</b><small>站长</small></div></div>
      <nav aria-label="个人中心">${groups.map(([group, keys]) =>
        (group ? `<div class="oc-group">${group}</div>` : '') + keys.map(id =>
          `<button data-page="${id}" ${id===page?'aria-current="page"':''}>${icon(pages[id][1])}${pages[id][0]}</button>`
        ).join('')).join('')}</nav>
      <button id="logout">${icon('M10 4H4v16h6M9 12h12m-5-5 5 5-5 5')}退出登录</button>
    </aside>
    <section class="oc-pane" aria-label="${title}">
      <header class="oc-head"><h2>${title}</h2>
        ${page === 'models' ? '<button class="oc-cast-link" data-page="cast">模型形象 ↗</button>' : ''}
        ${refresh?`<button data-page="${page}" aria-label="刷新" title="刷新">${icon('M20 5v6h-6M4 19v-6h6M4 9a8 8 0 0 1 15.8 1M20 15A8 8 0 0 1 4 14')}</button>`:''}
      </header>
      <section class="oc-body" data-view="${page}"></section>
    </section>
    <button class="oc-window" data-menu-open aria-expanded="false" aria-label="${tr('切换页面','Navigation')}">${icon('M3 6h18M3 12h18M3 18h18')}</button>
    <button class="oc-window" data-expand></button>
    <button class="oc-shade" tabindex="-1" aria-label="${tr('收起菜单','Dismiss navigation')}"></button>`
    menu = content.querySelector('[data-menu-open]')
    const maximize = content.querySelector('[data-expand]')
    function windowButton() {
      const full = dialog.classList.contains('oc-full')
      maximize.title = full ? tr('还原窗口','Restore') : tr('最大化','Maximize')
      maximize.setAttribute('aria-label', maximize.title)
      maximize.innerHTML = icon(full ? 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6' : 'M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6')
    }
    windowButton()
    maximize.onclick = () => { dialog.classList.toggle('oc-full'); windowButton() }
    menu.onclick = () => toggleMenu(true)
    content.querySelector('.oc-shade').onclick = () => toggleMenu(false)
    const onCancel = e => {
      if (!content.classList.contains('oc-open')) return
      e.preventDefault()
      toggleMenu(false)
    }
    dialog.addEventListener('cancel', onCancel)
    compact.addEventListener('change', resize)
    cancelMenu = () => {
      dialog.removeEventListener('cancel', onCancel)
      compact.removeEventListener('change', resize)
      content.classList.remove('oc-open')
    }
    const selected = content.querySelector('[aria-current]')
    if (!compact.matches) selected.scrollIntoView({block:'nearest', inline:'nearest'})
    const panel = content.querySelector('.oc-body')
    if (compact.matches) menu.focus({preventScroll:true})
    else selected.focus({preventScroll:true})
    if (['home', 'usage', 'rooms', 'smtp', 'films', 'reports', 'feedback'].includes(page)) {
      panel.setAttribute('aria-busy', 'true')
      if (page === 'home') panel.innerHTML = loading.overview(summary)
      else if (page === 'films') panel.innerHTML = `<div class="of-loading" aria-hidden="true">
        <i class="ar-skeleton"></i><div class="oc-columns"></div>${loading.rows(4)}</div>`
      else if (page === 'smtp') panel.innerHTML = `<div class="smtp-grid" aria-hidden="true">
        <div>${'<i class="ar-skeleton"></i><i class="ar-skeleton"></i>'.repeat(5)}</div>
        <div class="smtp-activity">${loading.rows(4)}</div></div>`
      else panel.innerHTML = loading.rows(5)
    }
    if (page === 'performance') {
      const controller = new AbortController()
      dispose = () => controller.abort()
      panel.innerHTML = loading.rows(4)
      const { mountPerformance } = await import('./owner-performance.js')
      if (!controller.signal.aborted) mountPerformance(panel, controller.signal, view)
    } else if (page === 'library') {
      panel.style.cssText = 'display:flex;flex:1;min-height:0;padding:0'
      panel.innerHTML = '<iframe title="素材库" style="border:0;width:100%;flex:1" src="/api/library/"></iframe>'
    } else if (page === 'notices') {
      panel.innerHTML = loading.rows(3)
      const [{ mountNotices }, data] = await Promise.all([
        import('./owner-notices.js'), api('notices/manage'), loading.stylesheet('owner-notices'),
      ])
      if (panel.isConnected) mountNotices(panel, api, data)
    } else if (page === 'films') {
      const [{ mountFilms }, data] = await Promise.all([import('./owner-films.js'), api('films/manage')])
      if (panel.isConnected) await mountFilms(panel, api, data, view)
    } else if (page === 'usage') {
      const controller = new AbortController()
      dispose = () => controller.abort()
      const first = usage.page(controller.signal)
      const [{ mountUsageAudit }] = await Promise.all([import('./usage-audit.js'), loading.stylesheet('usage-audit')])
      if (controller.signal.aborted || !panel.isConnected) return
      dispose = mountUsageAudit(summary.catalog, panel.parentElement, loading, usage, { controller, first }, view)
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
      if (panel.isConnected) mountGameOptions(panel, summary, data, api, view)
    } else if (page === 'models') {
      await providers.settled()
      if (!panel.isConnected) return
      const [vendor, model] = state?.split('|') || []
      providers.open(summary.profiles, vendor, panel, model)
      dispose = providers.close
    } else if (page === 'costs') {
      await loading.stylesheet('credit-report')
      if (panel.isConnected) await creditReport(panel, api, view, state)
    } else if (page === 'reports' || page === 'feedback') {
      await reportQueue(panel, api, page, view)
    } else if (page === 'users') {
      dispose = userManager(panel, api, face, loading, state, view)
    } else if (page === 'owner') {
      panel.innerHTML = forms()
    } else if (page === 'smtp') {
      panel.innerHTML = smtpPanel(await api('member/smtp'))
      const filter = panel.querySelector('[data-delivery]')
      filter.value = view.delivery || ''
      filter.onchange = () => {
        view.delivery = filter.value
        const results = panel.querySelectorAll('[data-result]')
        for (const result of results) result.parentElement.hidden = !!filter.value && filter.value !== result.dataset.result
        panel.querySelector('.delivery-log small').hidden = !results.length || !!panel.querySelector('.delivery-log > div:not([hidden])')
      }
      filter.onchange()
    } else if (page === 'rooms') {
      const {rooms,games} = await roomIndex()
      if (!rooms) throw Error('请重新登录站长账号')
      const links = summary.catalog.filter(g => games[g.id]).map(g =>
        `<a href="${esc(localPath(g.route))}?play=new"><svg viewBox="0 0 24 24" aria-hidden="true">${gameIcons[g.id] || ''}</svg>${esc(t(g.title))} ↗</a>`)
      panel.innerHTML = (links.length ? `<div class="oc-create">${tr('新建房间','New room')} ${links.join('')}</div>` : '') +
        roomList(rooms, face, roomLabel, summary.account)
    } else {
      const [users, rooms, response] = await home
      if (!response.ok) throw Error('站点概览加载失败，请刷新重试')
      const latest = await response.json()
      if (latest.spectator !== false) throw Error('请重新登录站长账号')
      if (!panel.isConnected) return
      panel.innerHTML = overview({...latest, catalog:summary.catalog}, users, rooms)
    }
    panel.removeAttribute('aria-busy')
    if (view.scroll && !state && panel.isConnected) panel.scrollTop = view.scroll
  }
  function close() {
    clear()
    castView = {}
    slangView = {}
    views = {}
    dialog.classList.remove('oc-full')
    usage.snapshot = null
  }
  return { show, clear: close }
}
