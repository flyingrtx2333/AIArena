import { english, t, localPath } from './locale.js'
import { startNavigation, filmCover, revealCovers } from './navigation.js'
import { avatarStyle } from './avatars.js'
import { confirmAction } from './dialog.js'
import { games } from './game-icons.js'
import { brandSvg, matchModelBrand } from '/logos.js'

const $ = id => document.getElementById(id)
const clock = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(n => String(n).padStart(2, '0')).join(':')
const number = value => value.toLocaleString(english ? 'en' : 'zh-CN')
const element = (tag, text = '') => {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
const video = $('film')
startNavigation()
if (video) {
  const film = JSON.parse($('film-data').textContent)
  const poster = filmCover(film)
  if (video.getAttribute('poster') !== poster) video.poster = poster
  const game = Object.keys(games).find(key => film.id.startsWith(key + '-'))
  if (game) $('film-game').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${games[game]}</svg>`
  $('film-game').append(t(film.game || '俄罗斯方块'))
  $('episode').textContent = t(film.episode)
  if (!$('recommendations').children.length) $('related').hidden = true
  revealCovers($('recommendations'))
  player(film)
  sharing(film)
  discussion(film.id)
}

function player(film) {
  const play = () => video.play().catch(() => {}) // Native controls stay available when autoplay is denied.
  const start = $('start-film')
  const time = Number(new URLSearchParams(location.search).get('t'))
  const from = time > 0 && time < film.duration ? time : 0
  const { chapters } = film
  const menu = $('chapter-menu')
  menu.open = !matchMedia('(max-width: 900px)').matches
  menu.hidden = !chapters.length
  const buttons = chapters.map(([at, a, b]) => {
    const button = element('button')
    const names = element('span')
    if (b) {
      for (const name of [a, b]) {
        const row = element('span')
        row.innerHTML = brandSvg(matchModelBrand(name), 'model-logo')
        row.append(name)
        names.append(row)
      }
    } else names.textContent = t(a)
    button.append(element('time', clock(at)), names)
    button.onclick = () => {
      video.currentTime = at
      play()
    }
    $('chapters').append(button)
    return button
  })
  let current = -1
  function select(time) {
    const index = chapters.findLastIndex(([at]) => at <= time)
    if (index === current) return
    buttons[current]?.removeAttribute('aria-current')
    buttons[index]?.setAttribute('aria-current', 'true')
    $('position').textContent = (index + 1) + ' / ' + buttons.length
    current = index
  }
  select(from)
  video.ontimeupdate = () => select(video.currentTime)
  start.querySelector('time').textContent = clock(film.duration)
  start.hidden = !!from
  video.controls = !!from
  start.onclick = play
  video.onplay = () => {
    start.hidden = true
    video.controls = true
  }
  video.onerror = () => {
    start.hidden = true
    $('film-error').hidden = false
  }
  video.parentElement.style.setProperty('--cover', 'url("' + video.poster + '")')
  if (video.error) return video.onerror()
  // Direct links can show the poster without spending bandwidth on video.
  // Keep the real frame for timestamp links and portrait previews.
  const portraitPreview = film.vertical && !from && matchMedia('(max-width: 900px)').matches
  if (from || portraitPreview) video.preload = 'metadata'
  // The catalog cover is always landscape. Keep it until the portrait title frame is ready.
  if (portraitPreview) {
    const reveal = () => {
      if (!start.hidden && video.paused && !video.seeking && !video.currentTime) video.currentTime = 0
    }
    if (video.readyState >= 2) reveal()
    else video.addEventListener('loadeddata', reveal, { once: true })
  }
  if (from) video.currentTime = from
  if (document.referrer.startsWith(location.origin + '/') && !document.hidden) play()
}

function sharing(film) {
  const modal = $('sharing')
  const url = modal.querySelector('[readonly]')
  const at = modal.querySelector('[type=checkbox]')
  const status = modal.querySelector('[role=status]')
  const base = document.querySelector('[rel=canonical]')?.href || location.origin + localPath('/watch/' + film.id)
  let seconds = 0
  function update() {
    status.textContent = ''
    url.value = base + (at.checked ? '?t=' + seconds : '')
  }
  $('share').onclick = () => {
    seconds = Math.floor(video.currentTime)
    at.checked = false
    at.disabled = seconds <= 0 || seconds >= film.duration
    modal.querySelector('time').textContent = clock(seconds)
    update()
    modal.showModal()
  }
  at.onchange = update
  url.onclick = () => url.select()
  $('copy-link').onclick = async () => {
    try {
      await navigator.clipboard.writeText(url.value)
      status.textContent = t('链接已复制')
    } catch {
      url.select()
      status.textContent = t('已选中链接，请手动复制')
    }
  }
}

function identity(person) {
  return english && !person.avatar ? person.name.replace(/^游客 /, 'Guest ').replace(/^站长$/, 'Owner') : person.name
}

function portrait(face, person) {
  face.className = 'portrait'
  face.setAttribute('aria-hidden', 'true')
  if (person.avatar) face.style.cssText = avatarStyle(person.avatar)
  else face.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/></svg>'
}

function discussion(id) {
  const endpoint = '/api/films/discussion'
  const like = $('like'), more = $('more-comments'), list = $('comments'), feedback = $('feedback')
  const form = $('composer'), text = form.querySelector('textarea'), send = form.querySelector('button')
  const zone = form.closest('section')
  let next, busy = false, views = 0
  function showViews(count) {
    views = Math.max(views, count)
    $('views').textContent = english ? number(views) + (views === 1 ? ' view' : ' views') : number(views) + ' 次播放'
  }
  video.addEventListener('playing', () => {
    const opening = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
    fetch('/api/films/play', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ id, opening }), keepalive: true })
      .then(async response => { if (response.ok) showViews((await response.json()).plays) }).catch(() => {})
  }, { once: true })
  function comment(item) {
    const row = element('article'), face = element('i'), content = element('div'), info = element('header')
    portrait(face, item)
    const name = element('b', identity(item))
    name.translate = false
    info.append(name)
    if (item.owner) info.append(element('small', t('站长')))
    const date = new Date(item.created * 1000)
    const stamp = element('time', date.toLocaleString(english ? 'en' : 'zh-CN', { dateStyle:'medium', timeStyle:'short' }))
    stamp.dateTime = date.toISOString()
    info.append(stamp)
    if (item.removable) {
      const remove = element('button', t('删除'))
      remove.onclick = async () => {
        if (await confirmAction({ title: '删除这条评论？', message: '删除后无法恢复。', action: '删除' }))
          request(remove, {action:'delete', comment:item.id}, row)
      }
      info.append(remove)
    }
    const message = element('p', item.message)
    message.translate = false
    content.append(info, message)
    row.append(face, content)
    return row
  }
  function update(data, trigger, deleted) {
    showViews(data.plays)
    like.disabled = text.disabled = false
    like.setAttribute('aria-pressed', String(data.liked))
    like.querySelector('span').textContent = t(data.liked ? '已赞' : '点赞')
    like.querySelector('b').textContent = data.likes ? number(data.likes) : ''
    $('total').textContent = number(data.total)
    $('viewer').textContent = identity(data.viewer)
    portrait(form.querySelector('i'), data.viewer)
    if (trigger === like) return
    if (deleted) deleted.remove()
    else {
      if (trigger !== more) list.replaceChildren()
      list.append(...data.comments.map(comment))
      next = data.next
    }
    more.hidden = !next
    if (!data.total) list.replaceChildren(element('p', t('暂无评论')))
    if (trigger === send) {
      text.value = ''
      resize()
    }
  }
  async function request(trigger, change, deleted) {
    if (busy) return
    busy = true
    feedback.hidden = true
    trigger?.setAttribute('aria-busy', 'true')
    if (trigger === send) text.readOnly = true
    try {
      const url = change ? endpoint : endpoint + '?id=' + id + (trigger === more ? '&before=' + next : '')
      const options = change ? { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id,...change}) } : {}
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) })
      const data = await response.json()
      if (!response.ok) throw Error(t(data.error || '操作失败'))
      update(data, trigger, deleted)
    } catch (error) {
      feedback.textContent = error.name === 'Error' ? error.message : t('加载失败，请重试')
      feedback.hidden = false
      if (text.disabled) {
        const retry = element('button', t('重试'))
        retry.onclick = () => request(retry)
        list.replaceChildren(retry)
      }
    } finally {
      text.readOnly = false
      busy = false
      zone.removeAttribute('aria-busy')
      trigger?.removeAttribute('aria-busy')
    }
  }
  function resize() {
    const length = text.value.length
    send.disabled = !text.value.trim()
    $('length').hidden = !length
    $('length').textContent = length + ' / 300'
    text.style.height = 'auto'
    text.style.height = (text.scrollHeight + 2) + 'px'
  }
  text.oninput = resize
  form.onsubmit = event => {
    event.preventDefault()
    if (!send.disabled) request(send, { action:'comment', message:text.value })
  }
  like.onclick = () => request(like, { action:'like', liked:like.getAttribute('aria-pressed') !== 'true' })
  more.onclick = () => request(more)
  const initial = $('initial-discussion')
  if (initial) update(JSON.parse(initial.textContent))
  else request()
}
