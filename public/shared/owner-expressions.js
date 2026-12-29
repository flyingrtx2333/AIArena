import { expressionNames } from './actors/expressions.js'
import { english } from './locale.js'

const faces = {
  wink:['眨眼','Wink'], laugh:['开怀','Laugh'], fury:['炸毛','Furious'],
  startle:['吃惊','Surprise'], star:['佩服','Admire'],
  agree:['赞同','Agree'], ponder:['思考','Ponder'], wary:['警惕','Wary'],
  hesitate:['犹豫','Hesitate'], annoyed:['不悦','Annoyed'],
  relief:['释然','Relief'], squeeze:['憋气','Hold breath'], pout:['委屈','Pout'],
  sigh:['无奈','Sigh'], cackle:['笑出泪','Cackle'],
  cry:['泪目','Tears'], sweat:['心虚','Nervous'], doubt:['质疑','Doubt'],
  smug:['得意','Smug'], fierce:['认真','Serious'],
  love:['心动','Love'], dizzy:['晕眩','Dizzy'], blank:['石化','Stunned'],
  bashful:['害羞','Blush'], grit:['咬牙','Grit'], neutral:['平静','Calm'],
}
const order = Object.keys(faces).filter(name => expressionNames.includes(name))
const loopText = active => active ? (english ? 'Stop' : '停止') : (english ? 'Cycle' : '轮播')

export function expressionControls() {
  return `<div class="mc-expressions">
    <button type="button" data-faces aria-expanded="false" aria-controls="mc-faces">
      ${english ? 'Expressions' : '表情预览'}<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    </button>
    <div id="mc-faces" role="group" aria-label="${english ? 'Expressions' : '表情'}">
      ${order.map(name=>`<button type="button" data-expression="${name}" aria-pressed="false">${faces[name]?.[+english] || name}</button>`).join('')}
    </div>
    <button type="button" data-cycle aria-pressed="false">${loopText(false)}</button>
    <div class="mc-animation-error" role="alert"></div>
  </div>`
}

// Preview uses the same pose clock as a directed line in a match. It never
// submits a game action, synthesizes speech or persists a setting.
export function mountExpressions(panel, actor, idle, wake) {
  const controls = panel.querySelector('.mc-expressions')
  const toggle = controls.querySelector('[data-faces]')
  const loop = controls.querySelector('[data-cycle]')
  const buttons = [...controls.querySelectorAll('[data-expression]')]
  const error = controls.querySelector('[role=alert]')
  const expand = panel.querySelector('.mc-expand')
  let active = -1, cycling = false
  function select(index, cycle = false) {
    active = index
    cycling = cycle
    loop.textContent = loopText(cycle)
    loop.setAttribute('aria-pressed', String(cycle))
    buttons.forEach((b,i) => b.setAttribute('aria-pressed', String(i === index)))
    if (actor.current.audio) panel.querySelector('[data-play]').click()
    if (active < 0) {
      actor.current = idle
    } else {
      const expression = order[index]
      // Keep the idle clock and posture. A facial cue is not a new game turn.
      actor.current = {...idle, duration:2.25,
        poses:[{at:0, expression, intensity:1}]}
    }
    wake()
  }
  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      if (getComputedStyle(expand).display !== 'none' && expand.getAttribute('aria-expanded') === 'false') expand.click()
      panel.querySelector('.mc-stage').scrollIntoView({block:'start'})
    } else if (active >= 0) select(-1)
  }
  toggle.onclick = () => setOpen(toggle.getAttribute('aria-expanded') !== 'true')
  loop.onclick = () => {
    if (cycling) return select(-1)
    setOpen(true)
    select((active+1) % order.length, true)
  }
  buttons.forEach((b,i) => b.onclick = () => select(i))
  return {
    get playing() { return active >= 0 },
    reset() { if (active >= 0) select(-1) },
    collapse() { setOpen(false) },
    fallback() {
      if (active < 0) return
      select(-1)
      error.textContent = english ? 'Animation unavailable. Check WebGL support.' : '动画暂不可用，请检查 WebGL 支持'
    },
    advance(now) {
      if (active < 0) return
      error.textContent = ''
      const cue = actor.current
      cue.start ??= now
      if (now - cue.start >= cue.duration * 1000) {
        if (!cycling) return select(-1)
        select((active+1) % order.length, true)
        actor.current.start = now
      }
    },
  }
}
