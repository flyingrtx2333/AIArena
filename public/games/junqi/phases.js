import { colors, names } from './board.js'
import { t } from '/shared/locale.js'

// Only explicit transitions trigger these effects. Stream updates redraw the
// board frequently, and must not restart a banner or replay a sound.
export function createPhases(board, sound, reduced) {
  const ribbon = document.createElement('div')
  ribbon.id = 'orders'
  ribbon.hidden = true
  ribbon.setAttribute('role', 'status')
  ribbon.innerHTML = '<span></span><strong></strong><span></span><small></small>'
  const title = ribbon.querySelector('strong')
  const detail = ribbon.querySelector('small')
  board.append(ribbon)
  let animations = []

  function clear() {
    for (const anim of animations) anim.cancel()
    animations = []
    ribbon.hidden = true
  }

  function banner(kind, label, caption, duration, color) {
    clear()
    ribbon.dataset.phase = kind
    ribbon.style.setProperty('--army', color || '#ffe3a1')
    ribbon.hidden = false
    title.textContent = label
    detail.textContent = caption
    const frames = reduced.matches
      ? [{ opacity: 1 }, { opacity: 1, offset: 0.87 }, { opacity: 0 }]
      : [
          { opacity: 0, transform: 'scaleX(.52) scaleY(.94)' },
          { opacity: 1, transform: 'scaleX(1.035)', offset: 0.15 },
          { opacity: 1, transform: 'none', offset: 0.26 },
          { opacity: 1, transform: 'none', offset: 0.76 },
          { opacity: 0, transform: 'translateY(-7%) scaleX(1.055)' },
        ]
    const anim = ribbon.animate(frames, { duration, easing: 'linear', fill: 'both' })
    anim.onfinish = () => {
      if (animations.includes(anim)) ribbon.hidden = true
    }
    animations.push(anim)
    if (!reduced.matches) {
      animations.push(
        title.animate(
          [
            { opacity: 0, transform: 'scale(1.6)' },
            { opacity: 1, transform: 'scale(.95)', offset: 0.68 },
            { transform: 'scale(1)' },
          ],
          { duration: duration * 0.26, fill: 'backwards' },
        ),
      )
    }
  }

  function deploy(speed, solo = false) {
    const duration = 1340 / Math.max(1, speed)
    banner('deploy', '排兵布阵', solo ? '南军布阵' : '四军列阵', duration)
    sound.cue('deploy', 1.1, 0.87)
    return duration
  }

  function ready(seat, count) {
    sound.cue('place', 0.36, 1.06 + count * 0.115, { A: 0, B: -0.46, C: 0, D: 0.46 }[seat])
  }

  function start(st, speed, mine = false) {
    const duration = 1180 / Math.max(1, speed)
    banner('start', '开战', mine ? t('你的回合') : names[st.active] + '军先行', duration)
    sound.duck(duration / 2100)
    sound.cue('march', 0.65, Math.min(1.35, Math.max(1, speed)))
    if (!reduced.matches) {
      for (const piece of board.querySelectorAll('.cell .piece')) {
        const row = Math.floor((Number(piece.parentElement.dataset.index) % 30) / 5)
        animations.push(
          piece.animate(
            [
              { transform: 'perspective(8cqw) rotateX(88deg)', opacity: 0 },
              { transform: 'perspective(8cqw) rotateX(-12deg)', opacity: 1, offset: 0.72 },
              { transform: 'translateY(-.18cqw)' },
            ],
            { delay: (5 - row) * duration * 0.055, duration: duration * 0.27, fill: 'backwards' },
          ),
        )
      }
    }
    return duration
  }

  function turn(st, speed, mine = false) {
    const last = st.log[0]
    if (st.result) {
      const [result, reason] = st.result.split(' · ')
      banner('end', result, reason || '战局已定', 2450)
      return
    }
    const out = Object.entries(last.out).map(([s, why]) => names[s] + '军' + why)
    const highlights = out.length ? out : last.reveal.map((s) => names[s] + '军亮旗')
    const caption = mine ? t('轮到你了') : names[st.active] + '军行棋'
    const duration = (highlights.length ? 810 : 480) / Math.max(1, speed)
    const color = colors[st.active]
    if (mine) sound.cue('pick', 0.62, 1.25)
    banner(
      'turn',
      highlights[0] || caption,
      highlights.length ? caption : '第 ' + (st.turn + 1) + ' 手',
      mine ? 1050 : duration,
      mine ? '#ffe099' : color,
    )
  }

  return { clear, deploy, ready, start, turn }
}
