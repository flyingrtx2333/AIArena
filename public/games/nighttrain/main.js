import { english, t } from '/shared/locale.js'
import { Duel } from './duel.js'
import { TrainAudio } from './sound.js'
import { FIRE, SHOT_MS } from './direction.js'
import { createTable } from './table.js'

const el = id => document.getElementById(id)
const text = (zh, en) => english ? en : t(zh)
const sound = new TrainAudio()
const sheet = el('sheet')
const controls = [...document.querySelectorAll('[data-action]')]
const canvas = el('table')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const seat = i => i === 1 ? text('列车长', 'Conductor') : text('你', 'You')
const kind = round => round === 'live' ? text('实弹', 'Live') : text('空弹', 'Blank')
const station = n => text('第 ' + n + ' 站', 'Leg ' + n)
let duel, table, busy = false

if (english) {
  for (const label of document.querySelectorAll('[data-en]')) label.textContent = label.dataset.en
  for (const [id, name] of Object.entries({
    home: 'Back to lobby', rules: 'Rules', history: 'Journey log', sound: 'Sound', full: 'Fullscreen'
  })) {
    el(id).title = name
    el(id).setAttribute('aria-label', name)
  }
  sheet.querySelector('button').setAttribute('aria-label', 'Close')
}
el('peek').title = text('从车窗倒影查看下一发', 'See the next round in the window')
el('ring').title = text('将下一发移到最后', 'Move the next round to the back')
el('self').title = text('若是空弹，继续行动', 'Keep your turn on a blank')
el('other').title = text('若是实弹，列车长失去一张车票', 'A live shot costs the conductor one ticket')

function showCue(message = '') {
  el('cue').textContent = message
  el('cue').hidden = !message
}
function log(message, stop = false) {
  const row = document.createElement('li')
  row.textContent = message
  if (stop) row.className = 'stop'
  el('log').append(row)
}
function newLeg(view) {
  log(station(view.leg) + '　' + view.live + ' ' + kind('live') + ' · ' + view.blank + ' ' + kind('blank'), true)
}
function lock() {
  for (const button of controls) button.disabled = true
}
function paint(view) {
  const done = view.winner !== null
  for (const [i, id] of ['player', 'host'].entries()) {
    el(id).classList.toggle('active', !done && view.turn === i)
    el(id).querySelectorAll('i').forEach((ticket, j) => ticket.classList.toggle('lost', j >= view.tickets[i]))
    el(id).querySelector('.tickets').setAttribute('aria-label', text('剩余车票 ', 'Tickets remaining ') + view.tickets[i])
  }
  el('live').textContent = view.live + ' ' + kind('live')
  el('blank').textContent = view.blank + ' ' + kind('blank')
  el('station').textContent = station(view.leg)
  el('turn').hidden = done
  el('turn').textContent = view.turn ? text('列车长行动', 'Rival’s turn') : text('轮到你了', 'Your turn')
  const known = !done && view.known
  el('reflection').hidden = !known
  if (known) el('reflection').textContent = text('下一发 · ', 'Next · ') + kind(known)
  for (const button of controls) {
    const used = view.tools[0][button.id] === false
    button.classList.toggle('used', used)
    button.disabled = busy || done || !!view.turn || used || (button.id === 'ring' && view.live + view.blank < 2)
  }
  table?.update(view)
  sound.update(view)
}
function begin() {
  duel = new Duel()
  el('log').replaceChildren()
  el('ending').hidden = true
  el('actions').hidden = el('readout').hidden = false
  const view = duel.view()
  newLeg(view)
  paint(view)
}

function shotResult(ev) {
  if (ev.round === 'live') return seat(ev.target) + text('失去一张车票', ' −1 ticket')
  if (ev.action === 'other') return text('换手', 'Pass')
  return ev.actor ? text('列车长继续行动', 'Conductor goes again') : text('你继续行动', 'Go again')
}
function resultLine(ev) {
  const who = seat(ev.actor)
  if (ev.action === 'ring') return who + text('鸣铃，将下一发移到最后', ' moved the next round to the back')
  if (ev.action === 'peek') return who + text('查看了倒影', ' inspected the window')
  const target = ev.action === 'self' ? text('自己', 'self') : seat(ev.target)
  return who + ' → ' + target + '　' + kind(ev.round) + ' · ' + shotResult(ev)
}
function playLight(live) {
  if (reduced.matches) return
  const light = document.querySelector('.light')
  light.style.backgroundColor = live ? '#ffe193' : '#5593dd'
  light.animate([{ opacity: live ? .21 : .09 }, { opacity: 0 }], { duration: live ? 240 : 720 })
}
async function sequence(ev, duration, cues) {
  if (table) return table.play(ev,duration,cues)
  let last = 0
  for (const cue of cues) {
    await wait(duration*(cue.at-last))
    cue.run()
    last = cue.at
  }
  await wait(duration*(1-last))
}
async function play(ev) {
  const view = duel.view()
  const message = resultLine(ev)
  const simple = !table || reduced.matches
  if (ev.round) {
    el('reflection').hidden = true
    showCue(seat(ev.actor) + text('瞄准', ev.actor ? ' aims at ' : ' aim at ') +
      (ev.action === 'self' ? text('自己', 'self') : seat(ev.target)))
    const cue = (at, name, source = ev.actor) => ({at, run:()=>sound.play(name,source)})
    const cues = [
      cue(.02,'reach'),
      cue(.162,'grip'),
      cue(.336,'cock'),
      {at:FIRE, run:()=>{
        sound.play(ev.round,ev.actor)
        if (ev.round === 'live') playLight(true)
        showCue(kind(ev.round) + ' · ' + shotResult(ev))
        paint(ev.reload ? { ...view, leg: view.leg - 1, live: 0, blank: 0, known: null } : view)
      }},
    ]
    if (ev.round === 'live') cues.push(cue(.609,'punch',ev.target))
    cues.push(cue(.829,'place'))
    if ((view.winner ?? view.turn) !== ev.actor) cues.push(cue(.86,'pass'))
    await sequence(ev,simple ? 1150 : SHOT_MS,cues)
  } else {
    const inspect = ev.action === 'peek'
    const look = inspect && !ev.actor
    el('reflection').hidden = true
    showCue(message)
    sound.play(inspect ? 'window' : 'reach',ev.actor)
    await sequence(ev,simple ? 820 : inspect ? 1510 : 1220,[
      {at:.41, run:()=>{
        sound.play(ev.action,ev.actor)
        if (inspect) playLight(false)
        if (look) {
          showCue()
          el('reflection').classList.add('inspecting')
        }
        paint(view)
      }}
    ])
    el('reflection').classList.remove('inspecting')
  }
  log(ev.action === 'peek' && !ev.actor ? message + ' · ' + kind(view.known) : message)
  if (ev.reload) {
    newLeg(view)
    showCue(station(view.leg) + text(' · 重新装弹', ' · Reload'))
    await sequence({action:'reload'},simple ? 800 : 1250,[
      {at:.31,run:()=>{
        sound.play('reload',ev.actor,view.live+view.blank)
        paint(view)
      }}
    ])
  }
  showCue()
}
async function move(action) {
  if (busy || el(action).disabled || sheet.open) return
  sound.start()
  busy = true
  lock()
  do {
    await play(duel.act(action))
    const view = duel.view()
    if (view.winner !== null) {
      const won = view.winner === 0
      const title = won ? text('你赢了 · 准予下车', 'You win · Free to leave') : text('车票已尽 · 你输了', 'Out of tickets · You lose')
      log(title)
      sound.play(won ? 'win' : 'loss')
      el('ending').querySelector('h2').textContent = title
      el('actions').hidden = el('readout').hidden = true
      el('ending').hidden = false
      break
    }
    if (!view.turn) break
    await wait(550)
    if (sheet.open) await new Promise(resolve => sheet.addEventListener('close', resolve, { once: true }))
    action = duel.choose()
  } while (true)
  busy = false
  paint(duel.view())
}

// Browsers unlock audio on a gesture. Looking around or opening the rules
// can start the score before the first move, but a mute tap must stay silent.
canvas.addEventListener('pointerdown', () => sound.start())
for (const button of controls) button.onclick = () => move(button.id)
el('again').onclick = () => { sound.start(); sound.play('reload'); begin() }
el('sound').onclick = () => {
  sound.setEnabled(!sound.enabled)
  sound.start()
  el('sound').setAttribute('aria-pressed', String(sound.enabled))
}
for (const id of ['rules', 'history']) {
  el(id).onclick = () => {
    sound.start()
    el('heading').textContent = el(id).title
    el('manual').hidden = id !== 'rules'
    el('log').hidden = id === 'rules'
    sheet.showModal()
    el('log').scrollTop = el('log').scrollHeight
  }
}
sheet.onclick = event => {
  if (event.target !== sheet) return
  const { left, right, top, bottom } = sheet.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) sheet.close()
}
el('full').hidden = !document.fullscreenEnabled
el('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { el('full').hidden = true }
}

function fallback() {
  table = null
  canvas.hidden = true
  el('stage').style.backgroundImage = 'url("/games/nighttrain/still.webp")'
}
lock()
try {
  table = createTable(canvas)
  if (!table) fallback()
  canvas.addEventListener('webglcontextlost', fallback)
  canvas.onpointermove = e => {
    const hit = table?.hit(e.offsetX, e.offsetY)
    canvas.style.cursor = hit && !el(hit).disabled ? 'pointer' : ''
    canvas.title = hit && !el(hit).disabled ? el(hit).title : ''
  }
  canvas.onclick = e => {
    const hit = table?.hit(e.offsetX, e.offsetY)
    if (hit) move(hit)
  }
} catch (error) {
  console.warn('3D table unavailable', error)
  fallback()
}
begin()
