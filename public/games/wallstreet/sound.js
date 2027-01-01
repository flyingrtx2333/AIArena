import { marketCue, sampleRate, synth } from './effects.js'

const $ = id => document.getElementById(id)
const key = 'arena.wallstreet.audio'
const prefs = { music:32, fx:55, muted:false }
try {
  const saved = JSON.parse(localStorage.getItem(key))
  for (const channel of ['music','fx']) {
    if (Number.isFinite(saved?.[channel])) prefs[channel] = Math.max(0, Math.min(100, saved[channel]))
  }
  prefs.muted = saved?.muted === true
} catch {}

const button = $('btn-sound'), panel = $('sound-panel')
const clips = new Map(), voices = new Set(), loaded = new Set()
let ctx, music, fx, pulse, bed, duck, origin, loading = false
let playing = false, intensity = 0, backing = 1, away = document.hidden

function available() {
  return playing && !away && !prefs.muted && (prefs.music || prefs.fx)
}

function mix() {
  if (!ctx) return
  const now = ctx.currentTime
  const active = available()
  music.gain.setTargetAtTime(active ? prefs.music / 100 : 0, now, .018)
  fx.gain.setTargetAtTime(active ? prefs.fx / 100 : 0, now, .012)
  pulse.gain.setTargetAtTime(intensity, now, .28)
  bed.gain.setTargetAtTime(backing, now, .28)
  if (!active || !prefs.fx) {
    for (const source of voices) source.stop()
    voices.clear()
  }
}

// Both loops are 32 bars at 96 BPM. Start whichever part is ready first.
// A slower download joins the same beat, even after a loop or a tab suspension.
async function loadPart(file, bus) {
  if (loaded.has(file)) return
  const res = await fetch('/games/wallstreet/audio/'+file+'.mp3', {signal:AbortSignal.timeout(20000)})
  if (!res.ok) throw Error('music '+res.status)
  const buffer = await ctx.decodeAudioData(await res.arrayBuffer())
  const source = ctx.createBufferSource(), fade = ctx.createGain()
  source.buffer = buffer
  source.loop = true
  source.loopEnd = 80
  const start = ctx.currentTime + .04
  origin ??= start
  fade.gain.setValueAtTime(0,start)
  fade.gain.linearRampToValueAtTime(1,start+.48)
  source.connect(fade).connect(bus)
  source.start(start,(start-origin)%80)
  loaded.add(file)
}

async function score() {
  if (loading || !prefs.music || !available() || loaded.size===2) return
  loading = true
  $('sound-retry').hidden = true
  await Promise.allSettled([loadPart('after-hours',bed), loadPart('tape',pulse)])
  $('sound-retry').hidden = loaded.size===2
  loading = false
}

function startAudio() {
  if (!available()) return
  try {
    if (!ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext
      ctx = new Audio()
      const out = ctx.createDynamicsCompressor()
      out.threshold.value = -9
      out.ratio.value = 5
      out.connect(ctx.destination)
      music = ctx.createGain()
      fx = ctx.createGain()
      duck = ctx.createGain()
      pulse = ctx.createGain()
      bed = ctx.createGain()
      music.gain.value = fx.gain.value = pulse.gain.value = 0
      pulse.connect(duck)
      bed.connect(duck).connect(music).connect(out)
      fx.connect(out)
      mix()
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => { $('sound-error').hidden = false })
    $('sound-error').hidden = true
    if ($('sound-retry').hidden) score()
  } catch {
    $('sound-error').hidden = false
  }
}

function play(cue) {
  if (!cue || !available() || !prefs.fx || ctx?.state !== 'running') return
  if (!clips.has(cue)) {
    const pcm = synth(cue)
    const buffer = ctx.createBuffer(1,pcm.length,sampleRate)
    buffer.getChannelData(0).set(pcm)
    clips.set(cue,buffer)
  }
  const source = ctx.createBufferSource()
  source.buffer = clips.get(cue)
  source.connect(fx)
  voices.add(source)
  source.onended = () => voices.delete(source)
  const now = ctx.currentTime
  if (source.buffer.duration >= .7) {
    duck.gain.cancelScheduledValues(now)
    duck.gain.setTargetAtTime(.43,now,.025)
    duck.gain.setTargetAtTime(1,now+source.buffer.duration*.64,.28)
  }
  source.start()
}

function sync(unlock = false) {
  if (unlock && !ctx) return startAudio()
  mix()
  if (!ctx) return
  if (available()) startAudio()
  else ctx.suspend().catch(() => {})
}

export function marketSound(before, after, seat, paused) {
  playing = !!after
  const quiet = paused || !after || after.result
  backing = quiet ? .55 : 1
  intensity = quiet ? 0 : (after.phase==='trade' ? .8 : .22) + (after.day >= 10 ? .2 : 0)
  sync()
  if (!paused) play(marketCue(before,after,seat))
}

function display(save) {
  const off = prefs.muted || (!prefs.music && !prefs.fx)
  button.classList.toggle('muted',off)
  button.title = off ? '声音设置 · 已静音' : '声音设置'
  $('sound-mute').checked = prefs.muted
  for (const ch of ['music','fx']) {
    const slider = $('sound-'+ch)
    slider.value = prefs[ch]
    slider.nextElementSibling.value = prefs[ch]+'%'
  }
  if (save) {
    try { localStorage.setItem(key,JSON.stringify(prefs)) } catch {}
    sync(true)
  }
}

display(false)
button.onclick = () => panel.showModal()
panel.querySelector('header button').onclick = () => panel.close()
panel.onclick = e => { if (e.target===panel) panel.close() }
$('sound-mute').onchange = e => {
  prefs.muted = e.target.checked
  display(true)
  if (!prefs.muted) play('select')
}
for (const ch of ['music','fx']) {
  $('sound-'+ch).oninput = e => {
    prefs[ch] = e.target.valueAsNumber
    display(true)
  }
}
$('sound-fx').onchange = () => play('message')
$('sound-retry').onclick = () => { startAudio(); if (ctx) score() }

const floor = $('floor')
floor.addEventListener('pointerdown',startAudio,{passive:true})
floor.addEventListener('keydown',e => { if (!e.repeat) startAudio() })
floor.addEventListener('click',e => {
  startAudio()
  const target = e.target.closest('button')
  if (!target || target.getAttribute('aria-pressed')==='true') return
  if (target.matches('[data-stock]')) play('select')
  else if (target.matches('[data-tab],[data-chart],[data-pct],[data-direction],[data-side],#flatten')) play('tap')
},true)
floor.addEventListener('submit',e => {
  if (e.target.id==='trade-form' || $('public')?.value.trim() || $('dm')?.value.trim()) play('submit')
},true)
document.addEventListener('visibilitychange',() => { away = document.hidden; sync() })
window.addEventListener('pagehide',() => { away = true; sync() })
window.addEventListener('pageshow',() => { away = document.hidden; sync() })
