import { avatarStyle } from '/shared/avatars.js'
import { characters } from '/shared/model-names.js'
import { escHtml as esc } from '/shared/model-text.js'
import { english, t } from '/shared/locale.js'
import { createScene } from './scene.js'
import { icon } from './icons.js'
import { styles } from './home.js'
import {
  actions,
  advance,
  available,
  buy,
  clock,
  command,
  dayOf,
  mood,
  needs,
  residents,
  restore,
  skills,
  start,
  stop,
} from './simulation.js'

const $ = (id) => document.getElementById(id)
const dialog = document.querySelector('dialog'),
  content = $('content')
const tags = [...$('tags').children]
const speedButtons = document.querySelectorAll('[data-speed]')
const names = ['DeepSeek', 'Claude']
const storageKey = 'arena.life.sunnybay.1'
const places = {
  kitchen: '厨房',
  dining: '餐桌',
  sofa: '沙发',
  bed: '双人床',
  desk: '书桌',
  easel: '画架',
  plants: '花箱',
  friends: '室友互动',
}
const symbols = {
  cook: 'food',
  wash: 'clean',
  snack: 'food',
  nap: 'moon',
  read: 'book',
  sleep: 'moon',
  paint: 'art',
  work: 'desk',
  water: 'garden',
  chat: 'social',
  joke: 'joy',
}
const panels = {
  actions: '安排行动',
  decor: '家居布置',
  diary: '生活记录',
  settings: '设置',
  model: '模型决策',
  reset: '重新开始',
  go: '走到这里',
}
const bar = '<div class="track"><i></i></div>'
let state,
  speed = 1,
  lastSpeed = 1,
  scene,
  selection = -1,
  daylight,
  toastTimer,
  lastSave = 0,
  point
// A reload restores the household, never permission to start more paid requests.
const orders = [null, null],
  chosenModels = ['', '']
let pending = null
const who = () => state.people[state.selected]
const dayText = (v) => (english ? 'Day ' + dayOf(v) : '第 ' + dayOf(v) + ' 天')
const minutes = (v) => Math.ceil(v) + (english ? ' min' : ' 分钟')
const bond = () => t(state.bond < 40 ? '室友' : state.bond < 75 ? '朋友' : '挚友')
const img = (id) => avatarStyle(residents[id]) + ';background-color:' + (id ? '#ffddaa' : '#a5dfff')
function notify(text) {
  clearTimeout(toastTimer)
  $('toast').textContent = t(text)
  $('toast').hidden = false
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2700)
}
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state))
    return true
  } catch {
    notify('无法保存，请检查浏览器存储空间')
    return false
  }
}
try {
  state = restore(localStorage.getItem(storageKey))
} catch {
  state = start()
  notify('无法保存，请检查浏览器存储空间')
}
function setSpeed(value) {
  speed = value
  if (value) lastSpeed = value
  for (const btn of speedButtons) btn.setAttribute('aria-pressed', String(Number(btn.dataset.speed) === speed))
}
function select(id) {
  state.selected = id
  if (scene.following >= 0) scene.focus(id)
  refresh()
}
function act(key) {
  const problem = command(state, state.selected, key, point)
  if (problem) {
    dialog.close()
    notify(problem)
    return false
  }
  orders[state.selected] = null
  if (scene.following >= 0) scene.focus(state.selected)
  dialog.close()
  if (!speed) setSpeed(lastSpeed)
  refresh()
  save()
  return true
}
function choose(hit, x, y) {
  if (pending) return
  if (hit.id != null) {
    if (hit.id === state.selected) panel('profile')
    else select(hit.id)
  } else if (hit.place) panel(hit.place, x, y)
  else if (hit.point) {
    point = hit.point
    panel('go', x, y)
  }
}

const conversation = [
  ['早餐吃什么？', '你先选，我来做。'],
  ['我把海画成蓝色了。', '那我往哪儿躲？'],
  ['今天这束花开得真好。', '给它画张像吧。'],
  ['下次一起去看海？', '带上便当就行。'],
]
function speech(p) {
  const job = p.job
  if (!job) return ''
  const action = actions[job.key]
  if (job.say && job.left > action.time - 16) return job.say
  if (job.route.length || !action?.bond) return ''
  const turn = Math.floor((action.time - job.left) / 8)
  if (turn >= 2) return ''
  const line = job.key === 'joke' ? 1 : state.bond === 24 ? 0 : 2 + (dayOf(state.time) % 2)
  return (turn + line) % 2 === p.id ? t(conversation[line][turn]) : ''
}
const meters = needs.map((name, i) => {
  const el = document.createElement('div')
  el.className = 'meter'
  el.innerHTML = icon(['food', 'energy', 'clean', 'joy', 'social'][i]) + t(name) + bar
  $('needs').append(el)
  return el
})
const relation = document.createElement('button')
relation.className = 'relation'
relation.dataset.panel = 'friends'
relation.innerHTML = icon('heart') + '<span></span>'
$('needs').append(relation)

function refresh() {
  const p = who(),
    job = p.job,
    data = actions[job?.key]
  $('cash').textContent = state.money.toLocaleString('en-US')
  $('time').textContent = clock(state.time)
  $('day').textContent = dayText(state.time)
  const day = state.time % 1440 >= 360 && state.time % 1440 < 1110
  if (day !== daylight) {
    daylight = day
    $('sun').innerHTML = icon(day ? 'sun' : 'moon')
    $('sun').classList.toggle('night', !day)
  }
  if (selection !== p.id) {
    selection = p.id
    $('name').textContent = names[selection]
    $('active').style.cssText = img(selection)
    $('other').style.cssText = img(1 - selection)
    $('other').title = names[1 - selection]
    $('other').setAttribute('aria-label', names[1 - selection])
  }
  $('mood').textContent = t(mood(p))
  const moving = job?.route.length
  $('task').textContent = job
    ? moving
      ? t('步行') + (data ? ' · ' + t(data.label) : '')
      : t(data.label) + ' · ' + minutes(job.left)
    : t('自由活动')
  $('progress').style.width = (data ? 100 * (1 - job.left / data.time) : 0) + '%'
  $('cancel').disabled = !job
  const order = orders[p.id]
  document.querySelector('.commands [data-panel=model]').textContent = order ? 'AI · ' + order.left : 'AI'
  relation.lastChild.textContent = bond() + ' ' + state.bond
  meters.forEach((el, i) => {
    const v = Math.round(p.needs[i])
    el.querySelector('.track i').style.width = v + '%'
    el.classList.toggle('low', v < 30)
    el.title = t(needs[i]) + ' ' + v + '/100'
    el.setAttribute('aria-label', el.title)
  })
  tags.forEach((tag, i) => {
    tag.classList.toggle('chosen', i === p.id)
    const line = speech(state.people[i])
    if (tag.firstChild.textContent !== line) tag.firstChild.textContent = line
  })
}
function options(place) {
  return Object.entries(actions)
    .filter(([, a]) => !place || a.place === place)
    .map(([key, a]) => {
      const error = available(state, state.selected, key)
      const money = a.pay ? Math.floor(a.pay * (1 + who().skills[a.skill] * 0.12)) : a.cost ? -a.cost : 0
      const prize = money ? ' · ' + (money > 0 ? '+' : '') + money : a.bond ? ' · ♥ +' + a.bond : ''
      return (
        '<button class="line" data-act="' +
        key +
        '" ' +
        (error ? 'disabled' : '') +
        '>' +
        icon(symbols[key]) +
        t(a.label) +
        '<small>' +
        (error ? t(error) : minutes(a.time) + prize) +
        '</small></button>'
      )
    })
    .join('')
}
function diary() {
  return (
    state.log
      .map((e) => {
        const text =
          e.style != null
            ? t('家居布置') + ' · ' + t(styles[e.style].name)
            : (actions[e.key].bond ? names.join(' & ') : names[e.id]) + ' · ' + t(actions[e.key].label)
        return (
          '<div class="line"><time>' +
          dayText(e.time) +
          '<br>' +
          clock(e.time) +
          '</time><span>' +
          text +
          '</span><small>' +
          (e.amount ? (e.amount > 0 ? '+' : '') + e.amount : '') +
          '</small></div>'
        )
      })
      .join('') || '<p>' + t('完成行动后会记在这里') + '</p>'
  )
}
function profile(id) {
  return (
    '<div class="profile"><i class="portrait" style="' +
    img(id) +
    '"></i><span>' +
    names[id] +
    ' · ' +
    t(mood(state.people[id])) +
    '<br><small>' +
    t(characters[residents[id]].personality) +
    '</small></span></div>'
  )
}
function renderPanel(key) {
  if (key === 'friends')
    return profile(1 - state.selected) + '<p>' + bond() + ' · ♥ ' + state.bond + '/100</p>' + options(key)
  if (key === 'profile')
    return (
      profile(state.selected) +
      Object.entries(skills)
        .map(([id, label]) => {
          const v = who().skills[id]
          return (
            '<div class="meter">' +
            t(label) +
            '<div class="track"><i style="width:' +
            v * 10 +
            '%"></i></div>' +
            v +
            '/10</div>'
          )
        })
        .join('') +
      '<button class="primary" data-follow>' +
      t('跟随视角') +
      '</button>'
    )
  if (key === 'actions') return options()
  if (key === 'go')
    return '<button class="primary" data-act="go">' + names[state.selected] + ' · ' + t('走到这里') + '</button>'
  if (key === 'decor')
    return styles
      .map(({ name, colors }, i) => {
        const swatch = colors.map((c) => '<i style="background:#' + c.toString(16).padStart(6, '0') + '"></i>').join('')
        const owned = state.owned.includes(i)
        return (
          '<button class="line" data-buy="' +
          i +
          '" ' +
          (state.style === i || (!owned && state.money < 240) ? 'disabled' : '') +
          '><span class="swatch">' +
          swatch +
          '</span>' +
          t(name) +
          '<small>' +
          (state.style === i ? t('使用中') : owned ? t('换上') : t('购买') + ' 240') +
          '</small></button>'
        )
      })
      .join('')
  if (key === 'settings')
    return (
      '<p>' +
      t(
        matchMedia('(pointer:coarse)').matches
          ? '单指拖动画面，双指缩放或转动。轻点家具安排行动，点头像跟随。'
          : '拖动平移，右键拖动旋转，滚轮或双指缩放。空格暂停，点住户头像跟随。',
      ) +
      '</p>' +
      '<div class="row"><small>' +
      t('本机自动存档') +
      '</small><span id="language"></span></div>' +
      '<button data-save class="primary">' +
      t('保存进度') +
      '</button><button class="danger" data-panel="reset">' +
      t('重新开始') +
      '</button>'
    )
  if (key === 'reset')
    return (
      '<p>' +
      t('将覆盖本机当前的家庭和进度。') +
      '</p><button class="primary" data-reset>' +
      t('确认重新开始') +
      '</button>'
    )
  if (key === 'diary') return diary()
  if (key === 'model') {
    const order = orders[state.selected]
    if (order)
      return (
        '<p>' +
        esc(order.label) +
        ' · ' +
        t('剩余次数') +
        ' ' +
        order.left +
        '</p>' +
        '<button class="danger" data-end>' +
        t('停止连续决策') +
        '</button>'
      )
    return '<div id="models">' + t('正在读取模型') + '</div>'
  }
  return options(key)
}
function panel(key, x, y) {
  dialog.classList.toggle('context', x != null)
  dialog.style.cssText = ''
  dialog.querySelector('h2').textContent =
    key === 'profile'
      ? names[state.selected]
      : t(places[key] || panels[key]) + (key === 'actions' || key === 'model' ? ' · ' + names[state.selected] : '')
  returnLocale()
  content.innerHTML = renderPanel(key)
  if (key === 'settings') $('language').append(...$('locale').childNodes)
  if (!dialog.open) dialog.showModal()
  content.scrollTop = dialog.scrollTop = 0
  if (x != null) {
    dialog.style.left = Math.max(12, Math.min(innerWidth - dialog.offsetWidth - 12, x + 15)) + 'px'
    dialog.style.top = Math.max(12, Math.min(innerHeight - dialog.offsetHeight - 12, y - 45)) + 'px'
  }
  if (key === 'model' && $('models')) loadModels()
}

async function loadModels() {
  const box = $('models')
  try {
    const res = await fetch('/api/hub/navigation', { cache: 'no-store' })
    const { models } = await res.json()
    const options = Object.entries(models).filter(([key]) => key.includes('|') && !key.split('|')[0].includes('@'))
    if (!options.length) throw Error()
    box.innerHTML =
      '<select aria-label="' +
      t('选择模型') +
      '">' +
      options
        .map(
          ([key, label]) =>
            '<option value="' +
            esc(key) +
            '" ' +
            (key === chosenModels[state.selected] ? 'selected' : '') +
            '>' +
            esc(label) +
            '</option>',
        )
        .join('') +
      '</select><p>' +
      t('发送当前状态和近期活动，每步请求一次，计入站长 AI 用量。手动改派或请求失败时停止。') +
      '</p>' +
      '<button class="primary" data-request="1">' +
      t('决定下一步') +
      '</button>' +
      '<button data-request="5">' +
      t('连续决策 · 最多 5 次') +
      '</button>'
  } catch {
    box.textContent = t('暂无可用模型。可在站长模型中心启用，本地自主生活不受影响。')
  }
}
function begin(count) {
  const id = state.selected,
    select = content.querySelector('select')
  chosenModels[id] = select.value
  orders[id] = { model: select.value, label: select.selectedOptions[0].textContent, left: count }
  dialog.close()
  setSpeed(speed || lastSpeed)
  plan(id)
}
function abortPlan() {
  if (!pending) return
  orders[pending.id] = null
  pending.controller.abort()
  pending = null
  $('waiting').hidden = true
  refresh()
}
async function plan(id) {
  const p = state.people[id],
    order = orders[id]
  const body = {
    model: order.model,
    actor: residents[id],
    time: Math.floor(state.time),
    money: state.money,
    bond: state.bond,
    needs: p.needs.map(Math.round),
    skills: p.skills,
    history: p.history,
    choices: Object.keys(actions).filter((k) => !available(state, id, k)),
  }
  const controller = new AbortController()
  pending = { id, controller }
  $('waiting').hidden = false
  $('waiting').querySelector('span').textContent = names[id] + ' · ' + t('等待模型决定')
  const timeout = setTimeout(() => controller.abort(), 90000)
  try {
    const res = await fetch('/api/games/life/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    })
    const data = await res.json()
    if (controller.signal.aborted) throw Error(t('模型未返回可用行动'))
    if (!res.ok || !body.choices.includes(data.action)) throw Error(data.error || t('模型未返回可用行动'))
    const problem = command(state, id, data.action)
    if (problem) throw Error(t(problem))
    p.job.say = data.say
    if (--order.left <= 0) orders[id] = null
    save()
    notify(names[id] + ' · ' + t(actions[data.action].label))
  } catch (error) {
    if (pending?.controller !== controller) return
    orders[id] = null
    notify(error instanceof SyntaxError || controller.signal.aborted ? t('模型未返回可用行动') : error.message)
  } finally {
    clearTimeout(timeout)
    if (pending?.controller === controller) {
      pending = null
      $('waiting').hidden = true
      refresh()
    }
  }
}
function returnLocale() {
  if ($('language')) $('locale').append(...$('language').childNodes)
}
dialog.onclose = returnLocale
dialog.onclick = (e) => {
  if (e.target !== dialog) return
  const r = dialog.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
}
document.addEventListener('click', (e) => {
  if (!scene) return
  const b = e.target.closest('button')
  if (b?.id === 'abort') return abortPlan()
  if (!b || pending) return
  const d = b.dataset
  if (d.panel) panel(d.panel)
  if (d.speed != null) setSpeed(Number(d.speed))
  if (d.close != null) dialog.close()
  if (d.act) act(d.act)
  if (d.cam) {
    if (d.cam === 'home') scene.reset()
    else if (['in', 'out'].includes(d.cam)) scene.magnify(d.cam === 'in' ? 1.24 : 1 / 1.24)
    else scene.rotate(d.cam === 'left' ? -1 : 1)
  }
  if (b.id === 'other') select(1 - state.selected)
  if (b.id === 'active' || d.follow != null) {
    if (scene.following === state.selected && d.follow == null) scene.reset()
    else scene.focus(state.selected)
    dialog.close()
  }
  if (b.id === 'cancel') {
    orders[state.selected] = null
    stop(state, state.selected)
    refresh()
    save()
  }
  if (d.buy != null && buy(state, Number(d.buy))) {
    save()
    refresh()
    dialog.close()
  }
  if (d.request != null) begin(Number(d.request))
  if (d.end != null) {
    orders[state.selected] = null
    dialog.close()
    refresh()
  }
  if (d.save != null) {
    dialog.close()
    if (save()) notify('已自动保存到本机')
  }
  if (d.reset != null) {
    orders.fill(null)
    state = start()
    scene.reset()
    setSpeed(1)
    dialog.close()
    save()
    refresh()
  }
})
document.addEventListener('keydown', (e) => {
  if (!scene || dialog.open || pending || e.repeat || e.ctrlKey || e.metaKey) return
  if (e.code === 'Space' && !e.target.closest('button')) {
    e.preventDefault()
    setSpeed(speed ? 0 : lastSpeed)
  }
  if (e.key === 'Escape') scene.reset()
  if (e.key === '1' || e.key === '2') select(Number(e.key) - 1)
})
window.addEventListener('pagehide', () => {
  abortPlan()
  orders.fill(null)
  save()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save()
})
for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon)
for (const node of document.querySelectorAll('[title]')) node.setAttribute('aria-label', node.title)
setSpeed(1)
let last = 0,
  lastUI = 0
function frame(ms) {
  const elapsed = last ? Math.min((ms - last) / 1000, 0.25) : 0
  last = ms
  const dt = dialog.open || pending || document.hidden || !speed ? 0 : elapsed
  if (dt) {
    advance(state, dt * speed * 2.6, orders)
    const next = orders.findIndex((order, i) => order && !state.people[i].job)
    if (next >= 0) plan(next)
  }
  if (ms - lastUI > 130) {
    refresh()
    lastUI = ms
  }
  if (ms - lastSave > 4500 && dt) {
    save()
    lastSave = ms
  }
  scene.draw(state, dt, tags)
  requestAnimationFrame(frame)
}
async function init() {
  try {
    scene = await createScene($('view'), choose)
    refresh()
    scene.draw(state, 0, tags)
    $('loading').hidden = true
    requestAnimationFrame(frame)
  } catch (error) {
    console.error(error)
    $('loading').textContent = t(
      error.message === '人物模型加载失败，请刷新重试' ? error.message : '加载失败，请检查 WebGL 2 支持并刷新',
    )
  }
}
init()
