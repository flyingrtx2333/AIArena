import { escHtml as esc } from '/shared/providers-modal.js'

const labels = {
  persona:'性格', voice:'说话习惯', emotion:'心情', beliefs:'身份判断', relations:'关系',
  self:'我的说法', intent:'表达意图', plan:'打算', focus:'关注记录', pending:'想说的事', remember:'记下的事',
}
const phases = {
  whisper:'狼队密议', night:'夜间行动', signup:'上警', listen:'观察',
  farewell:'遗言', direction:'发言方向', day_speech:'发言', day_vote:'投票', badge:'移交警徽', hunter_shot:'猎人开枪',
}

export function noteFields(changes, names) {
  return Object.entries(labels).flatMap(([key,label]) => {
    const value = changes?.[key]
    if (value === undefined) return []
    if (!value || Array.isArray(value) && !value.length) return ['<dt>' + label + '</dt><dd>已清除</dd>']
    if (Array.isArray(value)) return ['<dt>' + label + '</dt><dd>' + esc(value.map(n => '#' + n).join(' · ')) + '</dd>']
    const text = typeof value === 'string' ? value : Object.entries(value).map(([s,note]) =>
      [s,names[s],note].join(' · ')).join('\n')
    return text ? [`<dt>${label}</dt><dd>${esc(text)}</dd>`] : []
  }).join('')
}

export function seatNotes(state, names, seat, turn, line = null) {
  const rows = (state.notebooks?.[seat] || []).filter(r =>
    r.turn < turn || r.turn === turn && line == null)
  return rows.slice().reverse().map(({day,phase,turn,changes}) => {
    const detail = noteFields(changes,names)
    return detail ? `<section class="record"><small>第 ${day} 天 · ${phases[phase] || '记录'} · 阶段 ${turn}</small><dl>${detail}</dl></section>` : ''
  }).join('')
}

export function seatActivity(state, seat, turn, line = null) {
  return (state.review_activity || []).filter(r => r.seat === seat &&
    (r.turn < turn || r.turn === turn && line == null)).slice().reverse().map(r => {
    const tokens = [['input','输入'],['output','输出'],['reasoning','推理'],['cached','缓存']]
      .filter(([key]) => Number.isInteger(r[key])).map(([key,label]) => label + ' ' + r[key])
    const details = [r.model,Number.isFinite(r.seconds) ? r.seconds.toFixed(2) + 's' : '', ...tokens]
      .filter(Boolean).join(' · ')
    return `<section class="record"><small>第 ${r.day} 天 · ${phases[r.phase] || '行动'} · 阶段 ${r.turn}</small><p>${esc(details)}</p></section>`
  }).join('')
}

// Normal live/fog views only reveal these volunteered notes at the final frame. They are deltas,
// so reconstruct the latest profile without backfilling earlier entries.
export function notebooks(panel, state, names) {
  panel.replaceChildren()
  if (!state.result || !state.notebooks) return false
  const seats = state.seats.filter(s => state.notebooks[s]?.length)
  if (!seats.length) return false
  const roster = document.createElement('nav')
  roster.setAttribute('aria-label','选择玩家档案')
  const page = document.createElement('div')
  roster.innerHTML = seats.map(s => `<button data-player="${s}">${s} · ${esc(names[s])}</button>`).join('')
  panel.append(roster,page)
  const fields = changes => noteFields(changes,names)
  function select(s) {
    for (const item of roster.children) item.setAttribute('aria-pressed',String(item.dataset.player === s))
    const profile = {beliefs:{},relations:{}}
    const entries = state.notebooks[s].map(({changes,day,phase,turn}) => {
      for (const [key,value] of Object.entries(changes)) {
        if (key === 'beliefs' || key === 'relations') Object.assign(profile[key],value)
        else if (key !== 'remember') profile[key] = value
      }
      const detail = fields(changes)
      if (!detail) return ''
      return `<article><h4>第 ${day} 天 · ${phases[phase] || '记录'} <small>回合 ${turn}</small></h4><dl>${detail}</dl></article>`
    })
    page.innerHTML = `<h3>${esc(names[s])} · ${esc(state.players[s].role_name)}</h3>
      <dl>${fields(profile)}</dl><h3>判断变化</h3>${entries.reverse().join('')}`
    panel.scrollTop = 0
  }
  roster.onclick = e => {
    const s = e.target.closest('button')?.dataset.player
    if (seats.includes(s)) select(s)
  }
  select(seats[0])
  return true
}
