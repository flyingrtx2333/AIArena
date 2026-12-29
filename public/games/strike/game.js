import { tokenHTML } from '../../shared/token-format.js'
import { gameReady } from '/shared/game-loading.js'
import { bindSpeedMenu } from '/shared/speed-menu.js'
import { roster, byId, guide, styles, keys } from './roster.js'
import { Stage } from './stage.js'
import { loadActor, portrait } from './actors.js'
import { AudioBus } from './sound.js'
import { Match, history, modes, player, short } from './match.js'
import { controls } from './control.js'
import { drills, demo } from './lessons.js'

const $ = (id) => document.getElementById(id),
  stage = new Stage($('ring')),
  controls1 = controls(),
  audio = new AudioBus()
const sheet = $('sheet'),
  content = sheet.querySelector('section'),
  foot = sheet.querySelector('footer')
const settings = {
  mode: 'watch',
  team: false,
  level: 1,
  teams: [
    ['openai', 'deepseek', 'claude'],
    ['gemini', 'zhipu', 'qwen'],
  ],
  coaches: ['', ''],
}

const pad = matchMedia('(any-pointer:coarse)')
let match,
  phase = 'loading',
  elapsed = 0,
  speed = 1,
  paused = false,
  token = 0,
  aiModels = [],
  dummy = 0,
  lesson = [],
  demoLeft = 0
const busy = () => ['intro', 'play', 'round', 'waiting'].includes(phase)
const hasCoach = () =>
  settings.mode !== 'lab' && settings.coaches.some((key, i) => key && !player(settings.mode, i))
function button(text, run, cls = '') {
  const b = document.createElement('button')
  b.textContent = text
  b.className = cls
  b.onclick = run
  return b
}
function menu(title) {
  controls1.clear()
  sheet.querySelector('h2').textContent = title
  content.replaceChildren()
  foot.replaceChildren()
  if (!sheet.open) sheet.showModal()
}
function overlay(heading, sub, action, run) {
  $('overlay').hidden = false
  $('headline').textContent = heading
  $('detail').textContent = sub
  $('again').textContent = action
  $('again').onclick = run
  $('leave').hidden = phase === 'ready'
}
function togglePause() {
  if (!busy() || phase === 'waiting' || sheet.open) return
  paused = !paused
  controls1.clear()
  if (paused) overlay('暂停', '第 ' + match.round + ' 回合', '继续', togglePause)
  else $('overlay').hidden = true
  sync()
}
function sync() {
  const running = busy(),
    mode = match?.replay && running ? match.settings.mode : settings.mode
  document.body.classList.toggle('playing', running && !paused)
  $('pause').hidden = !running || paused || phase === 'waiting'
  $('lab').hidden = !running || mode !== 'lab' || paused
  $('slow').textContent = speed + '×'
  $('start').disabled = ['loading', 'waiting'].includes(phase)
  $('start').textContent = running
    ? paused
      ? '继续'
      : '暂停'
    : mode === 'lab'
      ? '进入训练'
      : '开始对战'
  $('config').textContent = running ? '结束对局' : '阵容与赛制'
  $('info').textContent =
    match?.replay && running
      ? '回放 · ' + speed + '×'
      : mode === 'lab'
        ? '无限气量'
        : settings.team
          ? '3v3 接力'
          : '1v1 · 两胜制'
  document.querySelector('.touch').hidden =
    !pad.matches || !running || mode === 'watch' || match?.replay || paused
  const buttons = $('modes')
  buttons.replaceChildren()
  if (!running) {
    for (const [key, val] of Object.entries(modes)) {
      const item = button(
        val,
        () => {
          settings.mode = key
          preview()
        },
        key === mode ? 'on' : '',
      )
      item.dataset.mode = key
      buttons.append(item)
    }
  } else if (mode === 'watch' || match.replay) {
    buttons.append(speedButton)
    speedButton.textContent = speed + '×'
    if (paused)
      buttons.append(
        button('前进一帧', () => {
          if (phase === 'play') {
            tick()
            paint()
          }
        }),
      )
  } else buttons.append(button('查看连段', openGuide))
  let tip = ''
  if (mode !== 'watch' && !(match?.replay && running)) {
    tip = '<kbd>WASD</kbd> 移动  <kbd>J K</kbd> 轻拳脚  <kbd>U I</kbd> 重拳脚  <kbd>L</kbd> 闪避  <kbd>O</kbd> 超杀'
    if (mode === 'versus') tip += '　 2P 方向键 + 数字键 1 / 2 / 4 / 5 / 3 / 6'
    if (pad.matches)
      tip = mode === 'versus' ? '2P 使用外接键盘方向键与数字键' : '摇杆后拉防御　·　同时按重拳重脚可吹飞'
    if (mode === 'lab' && demoLeft > 0) tip = '连招演示中 · 按任意方向或招式接管'
  }
  $('tips').innerHTML = tip
}
async function attach(current) {
  await Promise.all(
    current.sim.players.map(async (p) => {
      p.atlas = await loadActor(p.char.id)
    }),
  )
}
async function preview() {
  const v = ++token
  paused = false
  phase = 'loading'
  speed = 1
  elapsed = 0
  lesson = []
  demoLeft = 0
  $('overlay').hidden = true
  controls1.clear()
  const pick = new Match(settings)
  sync()
  try {
    await pick.prepare(true)
    await attach(pick)
    if (v !== token) return
    stage.reset()
    match = pick
    phase = 'ready'
    sync()
    gameReady()
  } catch {
    if (v === token) {
      gameReady()
      overlay('角色加载失败', '请检查游戏资源', '重试', preview)
    }
  }
}
async function start(replay = null, drill = -1) {
  if (phase === 'waiting') return
  audio.unlock()
  audio.play('select')
  const v = ++token
  paused = false
  if (settings.mode !== 'lab' || replay) speed = 1
  controls1.clear()
  match = new Match(settings, replay)
  const current = match
  lesson = []
  demoLeft = 0
  if (drill >= 0) {
    dummy = 0
    $('dummy').textContent = '木桩'
    lesson = demo(drill, [match.current(0), match.current(1)]).frames
    demoLeft = lesson.length + 75
  }
  await prepare(current, v, false)
}
async function prepare(current, v, next) {
  phase = 'waiting'
  sync()
  overlay(
    current.lab ? '训练场' : '准备入场',
    !current.replay && hasCoach() ? '等待模型选择战术…' : '加载角色…',
    '取消',
    preview,
  )
  try {
    if (next) await current.advance()
    else await current.prepare()
    await attach(current)
  } catch {
    if (v === token) {
      phase = 'error'
      overlay('无法载入这一局', '请重新选择阵容', '返回', preview)
      sync()
    }
    return
  }
  if (v !== token) return
  controls1.clear()
  stage.reset()
  elapsed = 0
  phase = match.lab ? 'play' : 'intro'
  $('overlay').hidden = true
  sync()
}
function finish() {
  const current = match
  phase = 'over'
  paused = false
  const winner = current.winner
  const name =
    winner < 0 ? '平局' : (current.team ? (winner ? '红队' : '蓝队') : current.title.names[winner]) + ' 胜出'
  const best = Math.max(...current.sim.players.map((p) => p.high))
  const spent = current.data.rounds
    .flatMap((r) => r.decisions)
    .reduce((sum, c) => sum + (Number(c.tokens) || 0), 0)
  overlay(
    name,
    current.wins.join('  :  ') +
      '　·　末局最高 ' +
      best +
      ' 连击' +
      (current.noStorage ? '　·　回放保存失败' : ''),
    current.replay ? '重新播放' : '再来一局',
    () => start(current.replay),
  )
  if (spent) $('detail').insertAdjacentHTML('beforeend', `　·　${tokenHTML(spent)} Token`)
  sync()
}
function tick() {
  if (!match || phase === 'waiting' || phase === 'loading') return
  const f = match.sim
  if (phase === 'ready') {
    f.frame++
    return
  }
  if (phase === 'over' || phase === 'error') return
  elapsed++
  if (phase === 'intro') {
    if (elapsed === 38) audio.play('go')
    if (elapsed >= 66) {
      phase = 'play'
      elapsed = 0
    }
    return
  }
  if (phase === 'round') {
    f.frame++
    for (const p of f.players) {
      p.y = Math.max(0, p.y - elapsed * 1.2)
      p.blink = 0
    }
    f.events = []
    stage.feed(f)
    if (elapsed >= 81) {
      if (match.done) finish()
      else if (!paused) prepare(match, token, true)
    }
    return
  }
  let masks = controls1.get()
  if (demoLeft > 0) {
    if (masks[0]) {
      demoLeft = 0
      lesson = []
      sync()
    } else {
      masks[0] = lesson.shift() || 0
      if (!--demoLeft) sync()
    }
  }
  match.step(masks, dummy)
  stage.feed(f)
  for (const e of f.events) audio.play(e.type, e.heavy || e.rank >= 3)
  if (f.result) {
    phase = 'round'
    elapsed = 0
  }
}
function paint() {
  if (!match || phase === 'waiting' || phase === 'loading' || phase === 'error') return
  const title = { ...match.title, boxes: match.lab && $('boxes').getAttribute('aria-pressed') === 'true' }
  if (phase === 'intro') title.banner = elapsed < 38 ? 'ROUND ' + match.round : 'FIGHT'
  if (phase === 'round') {
    title.banner = match.sim.result.reason
    const i = match.sim.result.winner
    title.sub = i < 0 ? '平局' : title.names[i] + ' 拿下本回合'
  }
  stage.render(match.sim, title)
}
let last = 0,
  debt = 0
function frame(now) {
  if (!document.hidden && !sheet.open && !paused) {
    debt += (Math.min(100, now - (last || now)) * 60 * speed) / 1000
    if (debt >= 1) {
      while (debt >= 1) {
        tick()
        debt--
      }
      paint()
    }
  }
  last = now
  requestAnimationFrame(frame)
}

function select(items, value, change) {
  const el = document.createElement('select')
  for (const [k, label] of items) el.add(new Option(label, k))
  el.value = value
  el.onchange = () => change(el.value)
  return el
}
function setup() {
  if (busy()) {
    menu('结束当前对局？')
    content.textContent = '未完成的对局不会保存回放。'
    foot.append(
      button('取消', () => sheet.close()),
      button(
        '结束对局',
        () => {
          sheet.close()
          preview()
        },
        'primary',
      ),
    )
    return
  }
  menu('阵容与赛制')
  const draft = structuredClone(settings),
    lab = draft.mode === 'lab'
  let side = 0,
    slot = 0
  function rosterView() {
    const size = draft.team && !lab ? 3 : 1
    content.innerHTML =
      '<div id="slots"><div class="tabs"></div></div><div class="picks"></div><div id="cast"></div><div class="legend"></div><div class="pilots"></div>'
    if (lab) $('slots').hidden = true
    const tabs = $('slots').querySelector('.tabs')
    for (const [team, text] of [
      [false, '单挑 · 两胜制'],
      [true, '三人接力'],
    ])
      tabs.append(
        button(
          text,
          () => {
            draft.team = team
            slot = 0
            rosterView()
          },
          team === draft.team ? 'on' : '',
        ),
      )
    if (draft.mode !== 'versus')
      $('slots').append(
        select(
          [
            [0, '难度 · 新手'],
            [1, '难度 · 标准'],
            [2, '难度 · 高手'],
          ],
          draft.level,
          (n) => (draft.level = +n),
        ),
      )
    for (let i = 0; i < 2; i++) {
      const el = document.createElement('div')
      el.style.setProperty('--p', 'var(--p' + i + ')')
      for (let j = 0; j < size; j++) {
        const b = button(
          '',
          () => {
            side = i
            slot = j
            rosterView()
          },
          side === i && slot === j ? 'on' : '',
        )
        b.innerHTML =
          (i === 0 ? '蓝' : '红') +
          '方' +
          (size > 1 ? ' ' + (j + 1) : '') +
          '<strong>' +
          byId[draft.teams[i][j]].name +
          '</strong>'
        el.append(b)
      }
      content.querySelector('.picks').append(el)
      if (!lab && !player(draft.mode, i) && aiModels.length) {
        const wrap = document.createElement('label')
        wrap.textContent = (i ? '红' : '蓝') + '方教练'
        wrap.append(
          select([['', '本地 AI'], ...aiModels.map((k) => [k, short(k)])], draft.coaches[i], (v) => {
            draft.coaches[i] = v
          }),
        )
        content.querySelector('.pilots').append(wrap)
      }
    }
    const picked = draft.teams[side][slot],
      active = byId[picked]
    $('cast').style.setProperty('--p', 'var(--p' + side + ')')
    for (const ch of roster) {
      const item = button(
        '',
        () => {
          const team = draft.teams[side],
            old = team.indexOf(ch.id)
          if (old !== -1) team[old] = picked
          team[slot] = ch.id
          audio.play('select')
          rosterView()
        },
        ch.id === picked ? 'on' : '',
      )
      item.style.setProperty('--hue', ch.cloth)
      item.innerHTML = '<canvas width="158" height="158"></canvas><span>' + ch.name + '</span>'
      $('cast').append(item)
      const ctx = item.firstChild.getContext('2d')
      loadActor(ch.id).then((a) => portrait(ctx, a, 80, 96, 155, !!side))
    }
    content.querySelector('.legend').innerHTML =
      '<b>' +
      styles[active.style][0] +
      '</b><strong>' +
      active.art +
      '　·　' +
      active.finisher +
      '</strong><small>' +
      styles[active.style][3] +
      '</small>'
  }
  rosterView()
  foot.append(
    button(
      '确定阵容',
      () => {
        Object.assign(settings, draft)
        sheet.close()
        preview()
      },
      'primary',
    ),
  )
}
function openGuide() {
  if (!match?.sim || phase === 'waiting' || phase === 'loading') return
  menu('出招表')
  let i = 0
  function draw() {
    const char = match.sim.players[i].char
    content.innerHTML = '<div class="tabs"></div><div class="detail-row"></div>'
    for (const p of match.sim.players)
      content.firstChild.append(
        button(
          p.i + 1 + 'P · ' + p.char.name,
          () => {
            i = p.i
            draw()
          },
          p.i === i ? 'on' : '',
        ),
      )
    content.querySelector('.detail-row').textContent =
      (i ? '方向键' : 'W A S D') +
      ' 移动　' +
      keys[i].join(' / ') +
      '　轻拳、轻脚、重拳、重脚、闪避、超杀。方向以面朝右为准。'
    const translate = (s) => (i ? s.replace(/[JKUILO]/g, (x) => keys[1][keys[0].indexOf(x)]) : s)
    for (const [n, [name, seq]] of drills.entries()) {
      const row = document.createElement('div')
      row.className = 'list-line'
      row.innerHTML = '<b>' + name + '</b><code>' + translate(seq) + '</code>'
      if (!busy() || match.lab)
        row.append(
          button('训练演示  ▷', () => {
            if (i) {
              settings.teams.reverse()
              settings.coaches.reverse()
            }
            settings.mode = 'lab'
            sheet.close()
            start(null, n)
          }),
        )
      else row.append(document.createTextNode('训练场可演示'))
      content.append(row)
    }
    for (const [name, seq, help] of guide(char)) {
      const row = document.createElement('div')
      row.className = 'list-line'
      row.innerHTML = '<b>' + name + '</b><code>' + translate(seq) + '</code><small>' + help + '</small>'
      content.append(row)
    }
  }
  draw()
}
function replays() {
  menu('本机回放')
  const records = history()
  if (!records.length) content.textContent = '打完一场后，这里会保留最近 12 场回放。'
  for (const record of records) {
    const row = document.createElement('div')
    row.className = 'replay'
    const desc = document.createElement('div')
    desc.textContent = record.settings.teams
      .map((team) =>
        team
          .slice(0, record.settings.team ? 3 : 1)
          .map((id) => byId[id].name)
          .join(' / '),
      )
      .join('　VS　')
    const date = document.createElement('small')
    date.textContent = new Date(record.when).toLocaleString() + ' · ' + modes[record.settings.mode]
    desc.append(date)
    const score = document.createElement('strong')
    score.textContent = record.wins.join(' : ')
    const play = button('回放', () => {
      sheet.close()
      start(record)
    })
    play.disabled = busy()
    row.append(desc, score, play)
    content.append(row)
  }
  if (busy()) foot.textContent = '请先结束当前对局'
}
$('moves').onclick = openGuide
$('config').onclick = setup
$('history').onclick = replays
$('start').onclick = () => (busy() ? togglePause() : start())
$('pause').onclick = togglePause
$('leave').onclick = () => preview()
$('close').onclick = () => sheet.close()
sheet.addEventListener('close', () => {
  controls1.clear()
  last = performance.now()
})
const speedButton = document.createElement('button')
speedButton.id = 'btn-speed'
function changeSpeed(next) {
  speed = next
  sync()
}
bindSpeedMenu(speedButton, () => speed, changeSpeed)
bindSpeedMenu($('slow'), () => speed, changeSpeed, () => [0.25, 0.5, 0.75, 1])
$('boxes').onclick = () => {
  const el = $('boxes')
  el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'))
}
$('reset').onclick = () => start()
$('dummy').onclick = () => {
  dummy = (dummy + 1) % 4
  $('dummy').textContent = ['木桩', '站防', '蹲防', '跳跃'][dummy]
}
$('sound').onclick = () => {
  audio.enabled = !audio.enabled
  audio.unlock()
  if (audio.bus) audio.bus.gain.value = audio.enabled ? 0.44 : 0
  $('sound').setAttribute('aria-pressed', String(audio.enabled))
  audio.play('select')
}
if (!document.fullscreenEnabled) $('full').hidden = true
$('full').onclick = () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
document.addEventListener('keydown', (e) => {
  if (sheet.open || e.altKey || e.metaKey || e.ctrlKey) return
  if (['Space', 'Escape'].includes(e.code) && busy()) {
    e.preventDefault()
    if (!e.repeat) togglePause()
  } else if (e.key === 'Enter' && phase === 'ready' && e.target === document.body) start()
  else if (busy() && !paused) controls1.key(e, true)
})
document.addEventListener('keyup', (e) => controls1.key(e, false))
window.addEventListener('blur', () => {
  controls1.clear()
  if (phase === 'play' && !paused && !sheet.open) togglePause()
})
pad.addEventListener('change', sync)
fetch('/api/hub/summary')
  .then((r) => r.json())
  .then((data) => {
    if (data.live?.strike?.coach) aiModels = Object.keys(data.models).filter((k) => k.includes('|'))
  })
  .catch(() => {})
preview().then(() => {
  if (new URLSearchParams(location.search).has('replays')) replays()
})
requestAnimationFrame(frame)
