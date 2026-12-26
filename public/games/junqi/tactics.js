import { names } from './board.js'

// Left and right are relative to each army looking toward the central stations.
// For rotated armies, also indicate which edge of the screen to look at.
const left = { A: '左', B: '上', C: '右', D: '下' }
const right = { A: '右', B: '下', C: '左', D: '上' }
const sideName = (s, wing, noun) =>
  (wing < 0 ? '左' : '右') + noun + (s === 'A' ? '' : '（图' + (wing < 0 ? left : right)[s] + '）')
const wingOf = (i) => Math.sign((i % 5) - 2)
const strong = ['司令', '军长', '师长']

function mines(seat, pieces) {
  const flag = pieces.indexOf('旗')
  const mines = pieces.flatMap((p, i) => (p === '地雷' ? [i] : []))
  const guard = ['正前', '左侧', '右侧'].filter((_, i) => mines.includes([flag - 5, flag - 1, flag + 1][i]))
  const rail = mines.filter((i) => i === 20 || i === 24)
  const title =
    sideName(seat, wingOf(flag), '营') + ' · ' + ['外围设雷', '单雷护旗', '双雷护旗', '三面封旗'][guard.length]
  let reason
  if (guard.length === 3) reason = '旗前和两侧全有雷，攻旗要先排雷，也限制了己方回防。'
  else if (!guard.length) reason = '三雷封外围，旗旁没有贴身雷。敌军绕过后，要靠活子护旗。'
  else {
    const defense = guard.join('和') + '有雷，'
    if (!guard.includes('正前')) reason = defense + '旗前没有雷，得靠活子挡住正面突击。'
    else if (rail.length)
      reason = defense + (rail.length === 2 ? '两翼' : rail[0] === 20 ? '左路' : '右路') + '铁路口也埋了雷，防绕后。'
    else
      reason =
        defense +
        (guard.length === 1 ? '两侧' : guard.includes('右侧') ? '左侧' : '右侧') +
        '留给活子回防，也可能被绕开。'
  }
  return { title, reason, marks: [...mines, flag] }
}

function force(seat, pieces) {
  const marks = pieces.flatMap((p, i) => (strong.includes(p) ? [i] : []))
  const mobile = marks.filter((i) => i !== 26 && i !== 28)
  const commander = pieces.indexOf('司令')
  const general = pieces.indexOf('军长')
  const location = (i) => (wingOf(i) ? sideName(seat, wingOf(i), '翼') : '中路')
  const groups = [-1, 0, 1].map((w) => mobile.filter((i) => wingOf(i) === w)).sort((a, b) => b.length - a.length)
  const main = groups[0]
  const title =
    main.length > groups[1].length
      ? location(main[0]) + ' · ' + main.length + ' 枚强子'
      : groups[0].length === 1
        ? '三路分兵'
        : ['左翼', '中路', '右翼'].filter((_, i) => mobile.some((p) => wingOf(p) === i - 1)).join('、') + '各两枚'
  let reason
  if (mobile.length < marks.length) {
    reason = pieces[marks.find((i) => !mobile.includes(i))] + '进了大本营，无法出击。其余三枚强子承担机动任务。'
  } else if (wingOf(commander) === wingOf(general)) {
    const flank = ['左翼', '中路', '右翼'][wingOf(commander) + 1]
    reason = '司令、军长同守' + flank + '，能接力压进，也要提防炸弹换子。'
  } else if (commander < 5 || general < 5) {
    const front = commander < 5 ? commander : general
    reason = pieces[front] + '顶在首排，能抢先夺路，也更容易被试出身份。'
  } else if (commander >= 15 && general >= 15) {
    reason = '司令和军长都留在后半阵，方便反击，但前线支援较慢。'
  } else if (wingOf(commander) * wingOf(general) === -1) {
    reason = '司令、军长分守两翼，可以同时牵制两边，中路要防穿插。'
  } else {
    const center = wingOf(commander) === 0 ? commander : general
    reason = pieces[center] + '居中接应，' + (center === general ? '司令' : '军长') + '在侧翼，能分头应对两路进攻。'
  }
  return { title, reason, marks }
}

export function readOpening(state, seat, topic) {
  const start = Object.keys(names).indexOf(seat) * 30
  const pieces = state.board.slice(start, start + 30).map((p) => p.slice(1))
  if (!pieces.includes('旗') || pieces.includes('?')) return null
  const info = topic === 'mines' ? mines(seat, pieces) : force(seat, pieces)
  return { ...info, marks: info.marks.map((i) => i + start), intent: state.plans?.[seat]?.[topic] }
}

export function createTactics() {
  const $ = (id) => document.getElementById(id)
  const field = $('field')
  const key = $('plan-key')
  const rail = $('rail-list')
  let focused = ''
  function focus(seat) {
    focused = seat
    for (const el of rail.children) {
      const matches = el.dataset.side === seat
      el.classList.toggle('studying', matches)
      el.querySelector('.plan').setAttribute('aria-pressed', String(matches))
    }
    for (const el of field.querySelectorAll('.marked')) {
      el.classList.toggle('subdued', !!seat && el.dataset.side !== seat)
    }
  }
  for (const el of rail.children) {
    const plan = document.createElement('button')
    plan.className = 'plan'
    plan.innerHTML = '<b></b><span></span><q></q>'
    plan.onclick = (e) => {
      e.stopPropagation()
      focus(focused === el.dataset.side ? '' : el.dataset.side)
    }
    el.append(plan)
  }

  function draw(state, topic, perspective) {
    key.hidden = !topic
    field.dataset.topic = rail.dataset.topic = topic
    if (!topic) {
      focus('')
      for (const el of rail.querySelectorAll('.plan')) {
        for (const line of el.children) line.textContent = ''
      }
      return
    }
    for (const button of key.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(topic === button.dataset.layer))
    }
    for (const el of rail.children) {
      const seat = el.dataset.side
      const info = (!perspective || perspective === seat) && readOpening(state, seat, topic)
      const plan = el.querySelector('.plan')
      const tally = $('roster').querySelectorAll('[data-side="' + seat + '"] .tally span')
      tally[0].textContent = !info
        ? '暗棋'
        : topic === 'mines'
          ? info.title.split(' · ').at(-1)
          : info.title.replace(/（图.）/, '').replace(/ · |强子| /g, '')
      tally[1].textContent = ''
      plan.disabled = !info
      plan.querySelector('b').textContent = info ? info.title : '暗棋视角'
      plan.querySelector('span').textContent = info ? info.reason : '此军部署不可见'
      const quote = plan.querySelector('q')
      quote.textContent = info?.intent || ''
      quote.hidden = !info?.intent
      if (!info) continue
      for (const index of info.marks) {
        const cell = $('cells').children[index]
        cell.classList.add('marked')
        cell.tabIndex = 0
        cell.title += ' · ' + info.title + '。' + info.reason
        cell.setAttribute('aria-label', cell.title)
      }
    }
    if (perspective && perspective !== focused) focused = ''
    focus(focused)
  }
  function select(index) {
    const cell = $('cells').children[index]
    const seat = cell.classList.contains('marked') ? cell.dataset.side : ''
    focus(focused === seat ? '' : seat)
  }
  return { draw, select }
}
