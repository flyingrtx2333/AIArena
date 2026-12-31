import { mixer } from './mix.js'
import { soundscape } from './soundscape.js'

const storageKey = 'moto-levels-v1'
const defaults = { master: 81, engine: 76, ambient: 72, fx: 86, music: 54 }

export function motor(render, $, tr) {
  const button = $('sound'),
    menu = $('mix-button'),
    panel = $('levels')
  const levels = { ...defaults }
  let ctx,
    mix,
    stage,
    bank,
    enabled = false,
    timer
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    for (const id in levels)
      if (Number.isFinite(saved?.[id])) levels[id] = Math.max(0, Math.min(100, saved[id]))
  } catch {}
  const names = {
    master: tr('主音量', 'Master'),
    engine: tr('引擎', 'Engines'),
    ambient: tr('环境', 'Ambience'),
    fx: tr('动作音效', 'Effects'),
    music: tr('背景音乐', 'Music'),
  }
  const status = $('mix-status')
  function feedback(message = '') {
    status.textContent = message
    status.hidden = !message
    button.title = message || tr('声音开关', 'Toggle sound')
  }
  function show(open) {
    panel.hidden = !open
    menu.setAttribute('aria-expanded', String(open))
  }
  for (const [id, name] of Object.entries(names)) {
    const label = document.createElement('label'),
      input = document.createElement('input'),
      readout = document.createElement('span')
    input.type = 'range'
    input.id = 'mix-' + id
    input.setAttribute('aria-label', name)
    input.min = 0
    input.max = 100
    input.value = readout.textContent = levels[id]
    input.oninput = () => {
      readout.textContent = input.value
      levels[id] = Number(input.value)
      mix?.levels(levels)
      try {
        localStorage.setItem(storageKey, JSON.stringify(levels))
      } catch {}
    }
    label.append(name, input, readout)
    panel.insertBefore(label, status)
  }
  menu.setAttribute('aria-label', tr('调音台', 'Audio mixer'))
  menu.title = menu.getAttribute('aria-label')
  button.setAttribute('aria-label', tr('声音', 'Sound'))
  menu.onclick = () => show(panel.hidden)
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !menu.contains(e.target)) show(false)
  })
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !panel.hidden) {
        e.stopPropagation()
        show(false)
        menu.focus()
      }
    },
    true,
  )

  function pressed(value) {
    enabled = value
    button.setAttribute('aria-pressed', String(value))
    $('speaker').setAttribute('d', value ? 'M16 9q3 3 0 6m3-9q6 6 0 12' : 'M17 9l5 6m0-6-5 6')
  }
  function prepare() {
    if (!stage || !enabled) return
    bank ??= soundscape(mix, ...stage)
    const current = bank
    mix.prepare(bank.track, bank.world).then((results) => {
      if (!enabled || bank !== current) return
      const failed = results.some((r) => r.status === 'rejected')
      feedback(
        failed ? tr('部分声音加载失败，重新开启可重试', 'Some sounds failed. Toggle sound to retry.') : '',
      )
      if (failed) show(true)
    })
  }
  button.onclick = async () => {
    clearTimeout(timer)
    if (enabled) {
      pressed(false)
      bank?.pause()
      timer = setTimeout(() => ctx.suspend().catch(() => {}), 96)
      return
    }
    try {
      ctx ??= new AudioContext({ latencyHint: 'interactive' })
      mix ??= mixer(ctx)
      mix.levels(levels)
      pressed(true)
      feedback()
      const resumed = ctx.resume()
      prepare()
      await resumed
      if (enabled) render()
    } catch {
      pressed(false)
      feedback(tr('无法开启声音，请检查浏览器权限', 'Check the browser’s audio permissions.'))
      show(true)
    }
  }
  window.addEventListener('pagehide', () => bank?.pause())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) bank?.pause()
  })
  return {
    load(...data) {
      bank?.pause()
      bank = null
      stage = data
      prepare()
    },
    pause() {
      bank?.pause()
    },
    play(state) {
      if (!enabled || !bank) return
      if (document.hidden || document.querySelector('.ar-modal:not([hidden])')) bank.pause()
      else bank.draw(state)
    },
  }
}
