import { environments, instruments } from './instruments.js'
import { songs, score, salvo, snapshot } from './soundtrack.js'

const key = 'starorbit.audio'
const prefs = { music: 36, fx: 56, ambient: 32, muted: false, track: 'auto' }
const zero = () => !prefs.music && !prefs.fx && !prefs.ambient
try {
  const saved = JSON.parse(localStorage.getItem(key))
  if (saved) {
    for (const k of ['music', 'fx', 'ambient']) if (Number.isFinite(saved[k])) prefs[k] = Math.max(0, Math.min(100, saved[k]))
    if (!prefs.music && !prefs.fx && saved.ambient == null) prefs.ambient = 0
    prefs.muted = saved.muted === true
    if (Object.hasOwn(songs, saved.track)) prefs.track = saved.track
  }
} catch {}

const Audio = window.AudioContext || window.webkitAudioContext
let ctx, music, duck, fx, play, changeTrack, status
let theme = 'atlas', view = '', lastDay, lastCue, lastAccent = -10, lastDuck = -1
let ambient, enter, space = ''

export function soundSpace(scene) {
  space = scene
  if (ctx?.state === 'running') enter(prefs.muted || !prefs.ambient ? '' : space)
}

function syncTrack(immediate = false) {
  if (!ctx || ctx.state !== 'running' || document.hidden) return
  soundSpace(space)
  const scene = theme === 'coda' ? theme : view || theme
  const track = prefs.track === 'auto' ? scene : prefs.track
  changeTrack(!prefs.muted && prefs.music ? track : null, immediate || scene === 'coda')
}

function levels() {
  if (!ctx) return
  for (const [k, bus] of [['fx', fx], ['music', music], ['ambient', ambient]]) {
    bus.gain.setTargetAtTime(prefs.muted ? 0 : prefs[k] / 100, ctx.currentTime, .014)
  }
}

function unlock() {
  if (document.hidden || prefs.muted || zero() || !Audio) return
  if (!ctx) {
    try { ctx = new Audio() } catch { status('音频设备不可用'); return }
    const out = ctx.createDynamicsCompressor()
    out.threshold.value = -11
    out.ratio.value = 5
    out.connect(ctx.destination)
    music = ctx.createGain()
    duck = ctx.createGain()
    fx = ctx.createGain()
    ambient = ctx.createGain()
    music.gain.value = fx.gain.value = ambient.gain.value = 0
    duck.connect(music).connect(out)
    fx.connect(out)
    ambient.connect(out)
    enter = environments(ctx, ambient)
    play = instruments(ctx, fx)
    changeTrack = score(ctx, duck, status)
    levels()
    ctx.onstatechange = () => syncTrack()
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => status('点按页面以开启声音'))
  else syncTrack()
}

const foreground = new Set(['lance', 'death', 'collapse', 'rescue', 'cannon', 'victory', 'fall', 'alliance', 'war', 'crisis', 'betrayal'])
function cue(kind, pan = 0) {
  if (!kind || ctx?.state !== 'running' || document.hidden || prefs.muted || !prefs.fx) return
  const t = ctx.currentTime + .008
  if (foreground.has(kind) && t - lastDuck > .26) {
    lastDuck = t
    const g = duck.gain
    const level = g.value
    g.cancelScheduledValues(t)
    g.setValueAtTime(level, t)
    g.linearRampToValueAtTime(.58, t + .048)
    g.setTargetAtTime(1, t + .31, .32)
  }
  play(kind, t, pan)
}

export function soundView(panel, political) {
  const next = panel === 'mail' || political ? 'council' : ''
  if (view !== next) {
    view = next
    syncTrack(!!next)
  }
}

// Use the same visibility filter as the displayed event log. Polls, scrubbing,
// changes of perspective and historical frame loads must not trigger new cues.
export function soundDay(id, s, events, animate, seat) {
  const crisis = s.age?.history?.at(-1)
  const state = snapshot(s.result, events, !!s.age?.crisis, crisis?.resolved === s.turn && crisis?.success)
  const same = lastDay?.id === id && lastDay.seat === seat
  if (!same) {
    lastCue = null
    lastAccent = -10
  }
  theme = state.theme
  syncTrack(!same)
  if (animate && same && lastDay.turn + 1 === s.turn && ctx && state.cue) {
    const t = ctx.currentTime
    const gap = lastCue === state.cue ? 3.6 : foreground.has(state.cue) ? .4 : .74
    if (s.result || t - lastAccent >= gap) {
      cue(state.cue)
      lastCue = state.cue
      lastAccent = t
    }
  }
  lastDay = { id, turn: s.turn, seat }
}

export function combatSound(action, project) {
  const ticks = salvo(action)
  let previous = -1, last = -1
  return (time, moving) => {
    const tick = Math.floor(time)
    if (moving && tick > previous && tick - previous <= 4 && ctx?.state === 'running' &&
        prefs.fx && !prefs.muted && !document.hidden && ctx.currentTime - last >= .085) {
      for (const channel of ['launch', 'impact']) {
        let top
        for (let i = previous + 1; i <= tick; i++) {
          const event = ticks.get(i)?.[channel]
          if (event && (!top || event.priority > top.priority)) top = event
        }
        if (top) {
          const x = project(top.id, tick)
          cue(top.kind, Number.isFinite(x) ? Math.max(-.85, Math.min(.85, x * .81)) : 0)
          last = ctx.currentTime
        }
      }
    }
    previous = tick
  }
}

export function bindSound() {
  const panel = document.getElementById('sound-panel')
  const mute = document.getElementById('sound-mute')
  const current = document.getElementById('sound-now')
  const select = document.getElementById('sound-track')
  const main = document.querySelector('.sound-toggle')
  const local = main.cloneNode(true)
  document.getElementById('local-tags').after(local)
  const buttons = [main, local]
  for (const [key, label] of Object.entries(songs)) select.add(new Option(label, key))
  select.value = prefs.track
  status = (text, retry = false) => {
    current.textContent = text
    current.disabled = !retry
  }
  current.onclick = () => syncTrack(true)
  function update() {
    const silent = prefs.muted || zero()
    for (const b of buttons) {
      b.classList.toggle('silent', silent)
      b.title = silent ? '声音设置 · 已静音' : '声音设置'
      b.setAttribute('aria-label', b.title)
    }
    mute.setAttribute('aria-pressed', String(silent))
    mute.textContent = silent ? '开启声音' : '全部静音'
    for (const slider of panel.querySelectorAll('input')) {
      slider.value = prefs[slider.name]
      slider.nextElementSibling.value = slider.value
    }
    if (!prefs.music || silent) status('音乐已关闭')
  }
  function save(immediate = false) {
    try { localStorage.setItem(key, JSON.stringify(prefs)) } catch {}
    update()
    levels()
    if (ctx?.state !== 'running') unlock()
    else syncTrack(immediate)
  }
  function toggle(button) {
    panel.hidden = !button
    for (const b of buttons) b.setAttribute('aria-expanded', String(b === button))
    if (!button) return
    const rect = button.getBoundingClientRect()
    panel.style.top = Math.max(8, Math.min(rect.bottom + 9, innerHeight - panel.offsetHeight - 8)) + 'px'
    panel.style.left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
  }
  for (const b of buttons) {
    b.onclick = () => toggle(panel.hidden ? b : null)
    b.disabled = !Audio
  }
  select.onchange = () => { prefs.track = select.value; save(true) }
  for (const slider of panel.querySelectorAll('input')) {
    slider.oninput = () => {
      prefs[slider.name] = +slider.value
      prefs.muted = false
      save()
    }
    if (slider.name === 'fx') slider.onchange = () => cue('mail')
  }
  mute.onclick = () => {
    if (zero()) {
      for (const slider of panel.querySelectorAll('input')) prefs[slider.name] = +slider.defaultValue
      prefs.muted = false
    } else prefs.muted = !prefs.muted
    save()
  }
  window.addEventListener('pointerdown', e => {
    if (!panel.hidden && !e.target.closest('.sound-toggle, #sound-panel')) toggle(null)
    if (ctx?.state !== 'running') unlock()
  }, true)
  window.addEventListener('pointerup', () => {
    if (ctx?.state !== 'running') unlock()
  }, true)
  window.addEventListener('keydown', e => {
    if (!panel.hidden && e.key === 'Escape') {
      buttons.find(b => b.getAttribute('aria-expanded') === 'true')?.focus()
      toggle(null)
      e.stopPropagation()
    }
    if (ctx?.state !== 'running') unlock()
  }, true)
  document.addEventListener('click', e => {
    const b = e.target.closest('button:not(:disabled)')
    if (!b || b.closest('#sound-panel, .sound-toggle')) return
    if (b.matches('#close,#local-back,#home')) cue('close')
    else if (b.matches('[data-open=star],[data-act=star],#local-fleet')) cue('enter')
    else cue('select')
  }, true)
  window.addEventListener('resize', () => toggle(null))
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) ctx.suspend().catch(() => {})
    else unlock()
  })
  update()
}
