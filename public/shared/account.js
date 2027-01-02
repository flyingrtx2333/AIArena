import { creditBadge, memberCredits } from './credits.js'
import { finishApple, mountCloud } from './member-cloud.js'
import { escHtml as esc } from './model-text.js'
import { avatars, avatarStyle } from './avatars.js'
import { english, localPath } from './locale.js'
import { roomCode, roomPath } from './room-links.js'

const $ = (id) => document.getElementById(id)
const face = (id) => `<i class="account-face" aria-hidden="true" style="${avatarStyle(id)}"></i>`
const facePicker = (selected = avatars[0]) =>
  `<div class="avatar-grid" role="group" aria-label="头像">${avatars.map((id, i) => `<button aria-label="头像 ${i + 1}" type="button" data-face="${id}" aria-pressed="${id === selected}">${face(id)}</button>`).join('')}</div>`
const titles = {
  login: '登录 / 注册',
  'password-login': '密码登录',
  reset: '找回密码',
  home: '个人中心',
  credits: english ? 'Credits' : '我的积分',
  blocks: english ? 'Blocked players' : '已屏蔽玩家',
  feedback: english ? 'App feedback' : '软件反馈',
  profile: '编辑资料',
  security: '登录与安全',
  password: '修改密码',
  email: '更换邮箱',
  setup: '设置站主账号',
  owner: '账号设置',
  smtp: '邮件服务',
}
const go = (page, text = titles[page]) => `<button type="button" data-page="${page}">${text}</button>`
const icons = {
  edit: 'm15 5 4 4M4 20l4-1L21 6l-4-4L4 15z',
  shield: 'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5z M8.5 12l2.5 2.5 5-5',
  exit: 'M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5',
  back: 'm14 5-7 7 7 7',
  next: 'm10 6 6 6-6 6',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3M12 15v2',
  mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
  rooms: 'M8 6h8q4 0 5 6l1 5q0 4-4 2l-3-3H9l-3 3q-4 2-4-2l1-5q1-6 5-6z M6 11h4m-2-2v4m7-1h.1m2-2h.1',
  saved: 'm12 3 2.8 5.8 6.5 1-4.7 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.7-4.5 6.5-1z',
  recent: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
}
const icon = name => `<svg class="member-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`
function memberHome(profile, hasRooms) {
  const tab = (id, label, active = false) =>
    `<button type="button" data-library="${id}" aria-pressed="${active}">${icon(id)}${label}</button>`
  return `<div class="account-id">${face(profile.avatar)}
    <div>
      <button type="button" data-page="profile" aria-label="编辑资料" title="编辑资料">
        <strong translate="no">${esc(profile.name)}</strong>${icon('edit')}
      </button>
      ${profile.email ? `<small translate="no" title="${esc(profile.email)}">${esc(profile.email)}</small>` : ''}
      <small><span>加入于 ${new Date(profile.created * 1000).toLocaleDateString(english ? 'en' : 'zh-CN')}</span><span class="apple-linked" hidden></span></small>
    </div></div>
    <div class="member-credits" aria-live="polite"></div>
    <div class="library-nav" role="group" aria-label="个人中心">
      ${hasRooms ? tab('rooms', '我的房间', true) : ''}
      ${tab('saved', english ? 'Saved' : '收藏', !hasRooms)}
      ${tab('recent', english ? 'History' : '观看记录')}
    </div>
    <section id="my-rooms" ${hasRooms ? '' : 'hidden'}><div aria-busy="true">${rows(3)}</div></section>
    <section class="member-cloud" ${hasRooms ? 'hidden' : ''}><article aria-busy="true">${rows(3)}</article></section>
    <div class="member-footer">
      ${go('security', icon('shield') + titles.security)}
      ${go('feedback')}
      <button type="button" id="logout">${icon('exit')}退出登录</button>
    </div>`
}

const primary = (text) => `<button type="submit">${text}</button>`
const rows = count => `<div class="ar-rows" aria-hidden="true">${'<i></i>'.repeat(count)}</div>`
const stats = '<div class="oc-stat-loading"><i class="ar-skeleton"></i><i class="ar-skeleton"></i></div>'.repeat(4)
function overviewLoading(summary) {
  const games = summary.catalog.filter(g => !summary.live || Number.isInteger(summary.live[g.id]?.matches))
  const group = n => `<div class="oc-widget oc-loading"><i class="ar-skeleton"></i>${rows(n)}</div>`
  return `<div class="oc-stats">${stats}</div>
    <div class="oc-split">${group(games.length)}<div>${group(4)}${group(3)}</div></div>`
}

const styles = new Map()
function stylesheet(name) {
  if (!styles.has(name)) {
    styles.set(name, new Promise((resolve, reject) => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = '/shared/' + name + '.css'
      link.onload = resolve
      link.onerror = () => {
        styles.delete(name)
        link.remove()
        reject(Error('加载失败，请重试'))
      }
      document.head.append(link)
    }))
  }
  return styles.get(name)
}
const loadCenter = () => Promise.all([import('./owner-center.js'), stylesheet('owner-center')])
const loading = { rows, stats, overview: overviewLoading, stylesheet }
const input = (id, label, attrs, value = '') =>
  `<label for="${id}">${label}</label><input id="${id}" name="${id}" ${attrs} value="${esc(value)}">`
const emailField = (value = '', label = '邮箱') =>
  input(
    'email',
    label,
    'type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required maxlength="254" placeholder="name@example.com"',
    value,
  )
const nickField = (value, label = '昵称') =>
  input(
    'nickname',
    label,
    'autocomplete="nickname" required maxlength="12" placeholder="在游戏中显示的名字"',
    value,
  )
const passField = (id, label, isNew = false, optional = false) => `<label for="${id}">${label}</label>
  <div class="password-field"><input id="${id}" type="password" name="${id}" ${optional ? '' : 'required'} ${isNew ? 'minlength="15"' : ''} autocomplete="${isNew ? 'new' : 'current'}-password" maxlength="256" placeholder="${isNew ? '15 至 128 个字符' : ''}">
  <button type="button" aria-label="显示密码" data-reveal="${id}" aria-pressed="false">
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg></button></div>`
const pair = (optional = false) =>
  passField('new-password', optional ? '新密码（选填）' : '新密码', true, optional) +
  passField('confirm-password', '确认新密码', true, optional)
const current = () => passField('login-password', '当前密码')
const roomLabel = (r) => (r.paused ? '暂停中' : { lobby: '选人中', playing: '游戏中', finished: '已结束' }[r.phase])
const key = 'arena.mail.cooldown'
const read = () => {
  try {
    return JSON.parse(sessionStorage.getItem(key)) || {}
  } catch {
    return {}
  }
}

async function api(action, body = {}) {
  const response = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  if (response.status === 413 && body.pixels)
    throw Error('头像超过服务器上传限制，裁剪已保留')
  const data = (await response.json().catch(() => null)) ?? {}
  if (!response.ok)
    throw Object.assign(
      new Error(
        data.error ||
          { 401: '账号或密码不正确', 403: '请重新登录', 429: '操作频繁，请稍后再试' }[response.status] ||
          '操作失败，请重试',
      ),
      { retry: data.retry },
    )
  return data
}

function smtpPanel({ settings: s, today, recent }) {
  const ready = !!s.host
  const limit = s.daily || 50
  return `<div class="smtp-grid">
    <form id="smtp-settings">
    <h3>${english ? 'Sender settings' : '发信配置'}</h3>
    ${input('smtp-host', 'SMTP 服务器', 'required placeholder="smtp.example.com" autocomplete="off"', s.host)}
    <div class="account-row">
      <div><label for="smtp-port">加密端口</label><select id="smtp-port"><option value="465">465 · TLS</option><option value="587" ${s.port === 587 ? 'selected' : ''}>587 · STARTTLS</option></select></div>
      <div>${input('smtp-daily', '每日上限（封）', 'type="number" required min="1" max="10000"', s.daily || 50)}</div>
    </div>
    ${input('smtp-sender', '发件邮箱', 'type="email" required autocomplete="off"', s.sender)}
    ${input('smtp-user', 'SMTP 用户名', 'required autocomplete="off"', s.user)}
    ${input('smtp-secret', 'SMTP 授权码', `type="password" autocomplete="off" ${ready ? 'placeholder="留空保留已保存的授权码"' : 'required'}`)}
    ${primary('保存发信配置')}</form>
    <div class="smtp-activity">
      <div class="mail-usage"><b>${ready ? '已配置' : '未配置'}</b><span>今日已用 ${today} / ${limit} 封 · ${Math.round(100 * today / limit)}%</span></div>
      <progress max="${limit}" value="${Math.min(today, limit)}" aria-label="今日发信量"></progress>
      <form id="smtp-test">
        <label for="test-email">测试收件邮箱</label>
        <div class="verify-row"><input id="test-email" type="email" name="recipient" required autocomplete="off" ${ready ? '' : 'disabled placeholder="请先保存发信配置"'}>
        <button type="submit" ${ready ? '' : 'disabled'}>发测试邮件</button></div>
      </form>
      <div class="delivery-log"><h3>最近发信
        <select aria-label="${english ? 'Delivery status' : '发信状态'}" data-delivery>
          <option value="">${english ? 'All' : '全部状态'}</option>
          <option value="failed">失败</option><option value="accepted">已提交</option><option value="pending">发送中</option>
        </select></h3><small hidden>${english ? 'No matching emails' : '暂无匹配的发信记录'}</small>${recent.length ? recent.map((r) => `<div><time>${new Date(r.ts * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time><span>${esc(r.masked)}</span><b data-result="${r.status}">${{ accepted: '已提交', failed: '失败', pending: '发送中' }[r.status]}</b></div>`).join('') : '<small>暂无发信记录</small>'}</div>
    </div>
  </div>`
}

export function refreshCreditBadge() {
  api('member/credits', {}).then(w => {
    if (!$('login').open) creditBadge($('account'), w)
  }).catch(() => {})
}

export function account(summary, loadNavigation) {
  const button = $('account'),
    dialog = $('login'),
    content = $('account-content')
  const profile = summary.account
  const firstPassword = profile?.hasPassword === false
  const passwordTitle = firstPassword ? '设置密码' : titles.password
  const admin = profile && !profile.member
  const ownerView = admin && !profile.setup && summary.spectator === false
  let center, crop
  const label = profile ? '个人中心' : '登录 / 注册'
  button.hidden = !summary.can_login
  if (button.hidden) return
  button.title = label
  button.setAttribute('aria-label', label)
  function updateIdentity() {
    const name = profile?.name || profile?.username
    if (name) button.querySelector('span').setAttribute('translate', 'no')
    button.querySelector('span').textContent = name || label
    if (profile?.member || ownerView) {
      button.querySelector('svg,.account-face').outerHTML = face(profile.avatar)
    }
    const side = content.querySelector('.oc-identity')
    if (side) {
      side.querySelector('b').textContent = name
      side.querySelector('.account-face').outerHTML = face(profile.avatar)
    }
  }
  updateIdentity()
  if (profile?.member) {
    dialog.classList.add('member-center')
    refreshCreditBadge()
  }
  if (ownerView) {
    dialog.classList.add('owner-center')
    const warm = () => loadCenter().catch(() => {}) // Opening the dialog handles errors.
    button.addEventListener('pointerenter', warm, { once: true })
    button.addEventListener('focus', warm, { once: true })
  }
  let page,
    currentMail = profile?.email || '',
    countdown,
    busy = false,
    version = 0,
    initial = '',
    cooldown = read()
  function message(text = '', ok = false) {
    $('account-error').hidden = ok || !text
    $('account-ok').hidden = !ok || !text
    const node = ok ? $('account-ok') : $('account-error')
    node.textContent = text
    if (text) node.scrollIntoView({ block: 'nearest' })
  }
  function updateTimer() {
    const send = $('send-code')
    if (!send) return
    const same = $('email').value.trim().toLowerCase() === cooldown.email
    const seconds = same ? Math.ceil((cooldown.until - Date.now()) / 1000) : 0
    send.disabled = busy || seconds > 0 || !summary.mailReady
    if (busy) return
    send.textContent = seconds > 0 ? seconds + ' 秒后重发' : same ? '重新发送' : '发送验证码'
  }
  function verification() {
    return `<label for="mail-code">邮箱验证码</label>
      <div class="verify-row"><input id="mail-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6 位数字" required>
      <button id="send-code" type="button">发送验证码</button></div>
      ${summary.mailReady ? '' : '<div class="mail-unavailable">邮件服务尚未配置，请联系站主。</div>'}`
  }
  const signInButton = `<button type="submit">登录<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>`
  function forms() {
    if (page === 'login')
      return `<form class="sign-in" novalidate>${emailField(currentMail, '邮箱或站主账号')}${verification()}
      <div class="sign-in-options"><span>首次登录自动注册</span>${go('password-login')}</div>
      ${signInButton}</form><div class="guest-feedback">${go('feedback')}</div>`
    if (page === 'password-login')
      return `<form class="sign-in">${input('login-name', '邮箱或站主账号', 'required autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" placeholder="name@example.com"', currentMail)}
      ${passField('login-password', '密码')}
      <div class="sign-in-options">${go('reset', '忘记密码？')}${go('login', '验证码登录')}</div>
      ${signInButton}</form><div class="guest-feedback">${go('feedback')}</div>`
    if (page === 'feedback')
      return `<form class="app-feedback">
        <label for="feedback-kind">${english ? 'Category' : '类型'}</label>
        <select id="feedback-kind">
          <option value="bug">${english ? 'Bug' : '功能异常'}</option>
          <option value="suggestion">${english ? 'Suggestion' : '改进建议'}</option>
          <option value="other">${english ? 'Other' : '其他'}</option>
        </select>
        <label for="feedback-note">${english ? 'Describe your issue or idea' : '描述遇到的问题或建议'}</label>
        <textarea id="feedback-note" rows="6" maxlength="1000" required></textarea>
        <small>${english ? 'Only the site owner can read this. Leave out passwords, codes and sensitive information.' : '仅站长可见。请勿填写密码、验证码或个人敏感信息。'}</small>
        ${primary(english ? 'Send feedback' : '提交反馈')}</form>`
    if (page === 'reset' || page === 'email')
      return `<form>${emailField(page === 'email' ? '' : currentMail, page === 'email' ? '新邮箱' : '邮箱')}${verification()}
      ${page === 'email' ? current() : pair()}
      ${primary(page === 'email' ? '确认更换' : '重置密码')}</form>`
    if (page === 'password' && firstPassword)
      return `<form>${emailField(profile.email)}${verification()}${pair()}${primary('保存新密码')}</form>`
    if (page === 'password') return `<form>${current()}${pair()}${primary('保存新密码')}</form>`
    if (page === 'profile')
      return `<form class="member-profile"><div>${face(profile.avatar)}<div>${nickField(profile.name)}</div></div>
        <h3>头像</h3>${facePicker(profile.avatar)}${primary('保存资料')}</form>`
    if (page === 'owner')
      return `<div class="oc-settings">
        <form id="owner-profile" aria-labelledby="owner-public-title">
          <h3 id="owner-public-title">个人资料</h3>
          <div class="oc-preview">${face(profile.avatar)}<div>${nickField(profile.name || '房主', '游戏昵称')}</div></div>
          <div class="avatar-toolbar">
            <h4>头像</h4>
            <button type="button" id="upload-avatar">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>
              上传图片
            </button>
            <input type="file" id="avatar-file" accept="image/jpeg,image/png,image/webp" aria-label="上传图片" hidden>
          </div>
          ${facePicker(profile.avatar)}
          <div class="oc-save">${primary('保存资料')}<span role="status"></span></div>
        </form>
        <form id="owner-credentials" aria-labelledby="owner-login-title">
          <h3 id="owner-login-title">登录与安全</h3>
          ${input('login-name', '登录用户名', 'required autocomplete="username" maxlength="32" autocapitalize="none" spellcheck="false"', profile.username)}
          ${current()}${pair(true)}
          <div class="oc-save">${primary('保存修改')}</div>
        </form>
      </div>`
    if (page === 'setup')
      return `<form>${input('login-name', '站主账号名', 'required autocomplete="username" maxlength="32"', profile?.username || 'arena')}
      ${initial ? '' : current()}${pair()}${primary('保存并进入大厅')}</form>`
    if (page === 'credits') return '<div class="member-credits" aria-live="polite"></div>'
    if (page === 'blocks') return '<div class="account-menu" id="member-blocks" aria-live="polite"></div>'
    if (page === 'home') return memberHome(profile, !!summary.roomGames?.length)
    if (page === 'security')
      return `<div class="account-menu">
        ${profile.email ? go('password', icon('lock') + passwordTitle + icon('next')) : ''}
        ${go('blocks', icon('shield') + titles.blocks + icon('next'))}
        ${firstPassword ? '' : go('email', icon('mail') + titles.email + icon('next'))}
        <button type="button" id="logout-all">${icon('exit')}退出所有设备<small>${profile.devices} 个登录会话</small></button>
      </div>`
    return ''
  }
  function loadOverview() {
    return Promise.all([
      api('member/users', { operation: 'summary' }),
      summary.roomGames?.length ? api('rooms', { action: 'index' }) : { rooms: [], games: {} },
      fetch('/api/hub/overview', { cache: 'no-store', signal: AbortSignal.timeout(15000) }),
    ])
  }
  async function render(mode, state) {
    clearCrop()
    page = mode
    const token = ++version
    clearInterval(countdown)
    message()
    if (ownerView) {
      $('login-title').textContent = titles.home
      try {
        // Start only on click. Hover should warm code, never account data.
        const overview = mode === 'home' ? loadOverview() : null
        overview?.catch(() => {}) // The dialog may close before the module arrives.
        if (!center) {
          content.innerHTML = `<aside class="oc-boot" aria-hidden="true">
            <div>${face(profile.avatar)}<b translate="no">${esc(profile.name || profile.username)}</b></div>
            <div>${'<i class="ar-skeleton"></i>'.repeat(7)}</div></aside>
            <section class="oc-pane" aria-busy="true"><header class="oc-head"><h2>站点概览</h2></header>
              <section class="oc-body">${overviewLoading(summary)}</section></section>`
          const [{ ownerCenter }] = await loadCenter()
          if (token !== version) return
          center = ownerCenter({ dialog, content, summary, api, face, forms, smtpPanel, roomLabel, loading })
        }
        await center.show(mode, state, overview)
      } catch (e) {
        if (token !== version) return
        if (!center) {
          content.innerHTML = '<div class="oc-failed"><a href="">重新加载</a></div>'
          return
        }
        const panel = content.querySelector('.oc-body')
        if (panel) {
          panel.removeAttribute('aria-busy')
          panel.textContent = e.message
          panel.insertAdjacentHTML('beforeend', go(mode, '重新加载'))
        } else message(e.message)
      }
      return
    }
    $('login-title').textContent = page === 'password' ? passwordTitle : titles[page]
    let back = ''
    if (profile?.member) {
      dialog.classList.toggle('member-home', page === 'home')
      if (page !== 'home') {
        const parent = ['password','email','blocks'].includes(page) ? 'security' : 'home'
        back = `<button type="button" data-page="${parent}" aria-label="返回">${icon('back')}</button>`
      }
    } else if (page === 'reset') back = go('password-login', '‹ 返回登录')
    else if (page === 'feedback') back = go(summary.mailReady ? 'login' : 'password-login', english ? '‹ Back' : '‹ 返回登录')
    content.innerHTML = back + forms()
    if (page === 'blocks') {
      const list = $('member-blocks')
      const paint = ({blocks}) => {
        list.innerHTML = blocks.length ? blocks.map((row,i) =>
          `<button type="button" data-unblock="${i}"><span translate="no">${esc(row.name)}</span><small>${english?'Unblock':'取消屏蔽'}</small></button>`
        ).join('') : (english ? 'No blocked players' : '没有已屏蔽的玩家')
        list.onclick = e => {
          const item = e.target.closest('[data-unblock]')
          if (item) run(item, async () => paint(await api('rooms', {action:'unblock', token:blocks[item.dataset.unblock].token})))
        }
      }
      return run(null, async () => paint(await api('rooms', {action:'blocks'})))
    }
    const credits = content.querySelector('.member-credits')
    if (credits) memberCredits(credits, api, button, page === 'credits')
    mountCloud({ page, content, api, reload, run }).catch(e => {
      if (token === version) message(e.message)
    })
    dialog.scrollTop = 0
    if ($('send-code')) {
      if (page === 'password') $('email').readOnly = true
      if (!summary.mailReady) content.querySelector('[type=submit]').disabled = true
      $('email').oninput = updateTimer
      updateTimer()
      countdown = setInterval(updateTimer, 500)
    }
    if (page !== 'home') return
    if (!summary.roomGames?.length) return
    const list = $('my-rooms').lastElementChild
    try {
      const data = await api('rooms', { action: 'index' })
      if (token !== version) return
      list.innerHTML = data.rooms.length
        ? data.rooms
            .map(
              (r) =>
                `<a class="room-entry" href="${esc(roomPath(r))}">
                  <img src="/game-previews/${esc(r.game)}.webp" width="56" height="40" alt="">
                  <span>${esc(r.title)}<small><code translate="no">${esc(roomCode(r))}</code> · <span>${r.host ? '房主' : '已加入'}</span></small></span>
                  <b data-phase="${r.paused ? 'paused' : esc(r.phase)}">${roomLabel(r)}</b>${icon('next')}
                </a>`,
            )
            .join('')
        : `<div class="library-empty">${icon('rooms')}暂无房间<a href="${localPath('/rooms#lobby')}">房间大厅${icon('next')}</a></div>`
    } catch (e) {
      if (token === version) list.innerHTML = `<small>${esc(e.message)}</small> ${go('home', '重新加载')}`
    } finally {
      list.removeAttribute('aria-busy')
    }
  }
  function reload(center = false) {
    try {
      sessionStorage.removeItem(key)
      if (center) sessionStorage.setItem('arena.center', '1')
    } catch {}
    location.reload()
  }
  async function run(action, task) {
    if (busy) return
    const token = version
    busy = true
    message()
    content.inert = true
    action?.setAttribute('aria-busy', 'true')
    try {
      return await task()
    } catch (e) {
      if (token === version) message(e.message || '操作失败，请稍后再试')
    } finally {
      busy = false
      action?.removeAttribute('aria-busy')
      content.inert = false
      updateTimer()
    }
  }
  async function sendCode() {
    const field = $('email')
    if (!field.reportValidity()) return
    const email = field.value.trim().toLowerCase()
    const wait = (seconds) => {
      cooldown = { email, until: Date.now() + seconds * 1000, purpose: page }
      try {
        sessionStorage.setItem(key, JSON.stringify(cooldown))
      } catch {}
    }
    $('send-code').textContent = '发送中…'
    try {
      const result = await api('member/code', { email, purpose: page })
      wait(result.retry)
      message('验证码已发送，5 分钟内有效。', true)
      return field.isConnected ? $('mail-code') : null
    } catch (e) {
      if (e.retry) wait(e.retry)
      throw e
    }
  }
  const val = (id) => $(id)?.value || ''
  function clearCrop() {
    crop?.dispose()
    crop = null
  }
  function selectedFace(form) {
    return form.querySelector('[data-face][aria-pressed=true]')?.dataset.face || profile.avatar
  }
  content.addEventListener('change', (e) => {
    if (e.target.id !== 'avatar-file' || !ownerView) return
    const input = e.target, file = input.files[0], form = input.form
    input.value = ''
    if (!file) return
    run($('upload-avatar'), async () => {
      const { prepareCrop } = await import('./avatar-crop.js')
      const mount = await prepareCrop(file)
      clearCrop()
      crop = mount(form)
    }).then(() => form.querySelector('.avatar-crop canvas')?.focus({ preventScroll: true }))
  })
  async function submit(form) {
    if (page === 'feedback') {
      const note = val('feedback-note').trim()
      if (!note) throw Error(english ? 'Enter your feedback.' : '请填写反馈内容')
      const result = await api('rooms', {
        action: 'submit_feedback', platform: 'web', category: val('feedback-kind'), note,
      })
      if (!result.submitted) throw Error(english ? 'Try again later.' : '提交失败，请重试')
      if (form.isConnected) {
        form.reset()
        message(english ? 'Feedback sent' : '反馈已提交', true)
      }
      return
    }
    if (page === 'owner' && form.id === 'owner-profile') {
      const saved = await api('member/owner-profile', {
        name: val('nickname').trim(),
        avatar: crop ? 'custom' : selectedFace(form),
        pixels: crop?.pixels(),
      })
      if (!saved.name || !saved.avatar) throw Error('未能确认资料已保存，请重试')
      clearCrop()
      Object.assign(profile, saved)
      updateIdentity()
      form.querySelector('.oc-preview .account-face').outerHTML = face(saved.avatar)
      form.querySelectorAll('[data-face]').forEach((n) => n.setAttribute('aria-pressed', String(n.dataset.face === saved.avatar)))
      form.elements.nickname.value = saved.name
      form.querySelector('[role=status]').textContent = '已保存'
      return
    }
    const password = val('login-password'),
      new_password = val('new-password'),
      code = val('mail-code'),
      email = val('email').trim()
    if (new_password !== val('confirm-password')) throw Error('两次输入的新密码不一致')
    if (page === 'login') {
      await api('member/login', { email, code })
      return reload()
    }
    if (page === 'password-login') {
      const user = val('login-name').trim()
      const data = user.includes('@')
        ? await api('member/login', { email: user, password })
        : await api('login', { username: user, password })
      if (data.setup) {
        initial = password
        return render('setup')
      }
      return reload()
    }
    if (page === 'owner' || page === 'setup') {
      await api('account', { username: val('login-name').trim(), password: initial || password, new_password })
      initial = ''
      return reload(page === 'owner')
    }
    if (page === 'smtp') {
      const test = form.id === 'smtp-test'
      if (test) await api('member/smtp-test', { email: val('test-email') })
      else {
        await api('member/smtp-save', {
          host: val('smtp-host'),
          port: +val('smtp-port'),
          daily: +val('smtp-daily'),
          sender: val('smtp-sender'),
          user: val('smtp-user'),
          secret: val('smtp-secret'),
        })
        summary.mailReady = true
      }
      await render('smtp')
      return message(test ? '邮件服务器已接收，请检查收件箱。' : '发信配置已保存。', true)
    }
    await api('member/' + page, {
      password,
      new_password,
      code,
      email,
      name: val('nickname'),
      avatar: content.querySelector('[data-face][aria-pressed=true]')?.dataset.face,
    })
    if (page === 'reset') {
      cooldown = {}
      try {
        sessionStorage.removeItem(key)
      } catch {}
      currentMail = email
      await render('password-login')
      return message('密码已重置，请用新密码登录。', true)
    }
    reload(true)
  }
  content.addEventListener('input', (e) => {
    if (e.target.form?.id === 'owner-profile') e.target.form.querySelector('[role=status]').textContent = ''
    if (e.target.form?.id === 'smtp-settings') {
      const field = $('test-email')
      field.value = ''
      field.placeholder = '请先保存发信配置'
      field.disabled = field.form.querySelector('button').disabled = true
    }
  })
  function promptForPassword() {
    if (page !== 'login' || busy) return false
    const user = val('email').trim()
    if (!user || user.includes('@')) return false
    currentMail = user
    render('password-login')
    $('login-password').focus()
    return true
  }
  content.onsubmit = (e) => {
    e.preventDefault()
    // On the combined entry form, choose the login method before validating
    // the email and one-time code. Passwords are never sent as codes.
    if (page === 'login' && (promptForPassword() || !e.target.reportValidity())) return
    if (!e.target.closest('#usage-audit')) run(e.submitter || e.target.querySelector('[type=submit]'), () => submit(e.target))
  }
  content.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b || busy) return
    if (b.hasAttribute('data-retry-account')) {
      dialog.addEventListener('close', () => openAccount(), { once: true })
      return dialog.close()
    }
    if (b.dataset.page) {
      if (page === 'password-login') currentMail = val('login-name').includes('@') ? val('login-name') : ''
      else if (!profile) currentMail = val('email')
      return render(b.dataset.page, b.dataset.state)
    }
    if (b.dataset.reveal) {
      const input = $(b.dataset.reveal),
        show = input.type === 'password'
      input.type = show ? 'text' : 'password'
      b.setAttribute('aria-pressed', String(show))
      b.setAttribute('aria-label', show ? '隐藏密码' : '显示密码')
      input.focus()
    }
    if (b.dataset.face) {
      content.querySelectorAll('[data-face]').forEach((n) => n.setAttribute('aria-pressed', String(n === b)))
      if (page === 'profile') b.form.querySelector('.account-face').outerHTML = face(b.dataset.face)
      if (b.form.id === 'owner-profile') {
        message()
        b.form.querySelector('.oc-preview .account-face').outerHTML = face(b.dataset.face)
        b.form.querySelector('[role=status]').textContent = ''
      }
    }
    if (b.id === 'upload-avatar') $('avatar-file').click()
    if (b.id === 'cancel-crop') {
      const form = b.form
      clearCrop()
      form.querySelector('.oc-preview .account-face').outerHTML = face(selectedFace(form))
      message()
      $('upload-avatar').focus()
    }
    // Focus as soon as run() clears inert. Waiting a frame can steal focus
    // from the next input when the browser autofills a verification code.
    if (b.id === 'send-code' && !promptForPassword()) run(b, sendCode).then(field => field?.focus())
    if (b.id === 'logout' || b.id === 'logout-all')
      run(b, async () => {
        await api(b.id === 'logout' ? 'logout' : 'member/logout-all')
        reload()
      })
  }
  async function openAccount(error = '') {
    if (busy || dialog.open) return
    // A guest document can outlive a sign-in elsewhere, or arrive without
    // the Strict cookie that same-origin requests will send.
    if (!profile) {
      busy = true
      button.setAttribute('aria-busy', 'true')
      try {
        const latest = await loadNavigation()
        // Refresh the rest of the page's permissions and private data too.
        if (latest.account) return reload(true)
        summary.mailReady = latest.mailReady
      } catch {
        $('login-title').textContent = titles.home
        content.innerHTML = '<button type="button" data-retry-account>重新加载</button>'
        dialog.showModal()
        message('加载失败，请重试')
        return
      } finally {
        busy = false
        button.removeAttribute('aria-busy')
      }
    }
    const resume = !profile && cooldown.until > Date.now() && ['login', 'reset'].includes(cooldown.purpose)
    if (resume) currentMail = cooldown.email
    const signIn = resume ? cooldown.purpose : summary.mailReady ? 'login' : 'password-login'
    render(profile ? (profile.setup ? 'setup' : 'home') : signIn)
    dialog.showModal()
    if (error) message(error)
    content.querySelector('input')?.focus({ preventScroll: true })
  }
  button.onclick = () => openAccount()
  dialog.addEventListener('close', () => {
    clearCrop()
    version++
    center?.clear()
    clearInterval(countdown)
    content.replaceChildren()
    initial = ''
    message()
  })
  if (!profile) finishApple(api, openAccount, reload)
  if (ownerView) window.addEventListener('pagehide', () => dialog.close())
  try {
    if (sessionStorage.getItem('arena.center') && profile) {
      sessionStorage.removeItem('arena.center')
      button.click()
    }
  } catch {}
}
