import { escHtml as esc } from '/shared/providers-modal.js'
import { seatText } from '/shared/model-names.js'

const labels = {
  persona:'性格', voice:'说话习惯', emotion:'心情', beliefs:'身份判断', relations:'关系',
  self:'我的说法', intent:'表达意图', plan:'打算', watch:'关注玩家', focus:'关注事件', pending:'想说的事', remember:'记下的事',
}
export const phases = {
  whisper:'狼队密议', night:'夜间行动', signup:'上警', listen:'观察',
  farewell:'遗言', direction:'发言方向', day_speech:'发言', day_vote:'投票', badge:'移交警徽', hunter_shot:'猎人开枪',
}

export function noteFields(changes, names, faces = {}) {
  const expand = seatText(names)
  const player = s => `<span class="note-player" translate="no">${faces[s] || ''}${esc(names[s] || '未知玩家')}</span>`
  return Object.entries(labels).flatMap(([key,label]) => {
    const value = changes?.[key]
    if (value === undefined) return []
    if (!value || Array.isArray(value) && !value.length) return ['<dt>' + label + '</dt><dd>已清除</dd>']
    if (Array.isArray(value)) return ['<dt>' + label + '</dt><dd>' + esc(value.map(n => '#' + n).join(' · ')) + '</dd>']
    const body = key === 'watch' ? player(value) : typeof value === 'string' ? esc(expand(value))
      : Object.entries(value).map(([s,note]) =>
        `<div class="note-relation">${player(s)} ${note === null ? '已清除' : esc(expand(note))}</div>`).join('')
    return body ? [`<dt>${label}</dt><dd>${body}</dd>`] : []
  }).join('')
}

function noteDetail({note, changes}, names, faces) {
  return note ? '<dt>当时的判断</dt><dd>' + esc(note) + '</dd>' : noteFields(changes, names, faces)
}

export function seatNotes(state, names, seat, turn, line = null) {
  const rows = (state.notebooks?.[seat] || []).filter(r =>
    r.turn < turn || r.turn === turn && line == null)
  return rows.slice().reverse().map(entry => {
    const {day,phase,turn} = entry
    const detail = noteDetail(entry,names)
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

// Only use entries supplied for this frame. Historical profile changes are deltas.
export function notebooks(panel, state, names, faces) {
  panel.replaceChildren()
  if (!state.result || !state.notebooks) return false
  const seats = state.seats.filter(s => state.notebooks[s]?.length)
  if (!seats.length) return false
  const roster = document.createElement('nav')
  roster.setAttribute('aria-label','选择玩家档案')
  const page = document.createElement('div')
  page.className = 'notebook-page'
  roster.innerHTML = seats.map(s => `<button data-player="${s}" translate="no">${faces[s]}${esc(names[s])}</button>`).join('')
  panel.append(roster,page)
  const fields = changes => noteFields(changes,names,faces)
  function select(s) {
    for (const item of roster.children) item.setAttribute('aria-pressed',String(item.dataset.player === s))
    const profile = {beliefs:{},relations:{}}
    const entries = state.notebooks[s].map(entry => {
      const {changes,day,phase,turn} = entry
      for (const [key,value] of Object.entries(changes || {})) {
        if (!value || Array.isArray(value) && !value.length) delete profile[key]
        else if (key === 'beliefs' || key === 'relations') {
          const notes = profile[key] ??= {}
          for (const [seat,note] of Object.entries(value)) {
            if (note === null) delete notes[seat]
            else notes[seat] = note
          }
        }
        else if (key !== 'remember') profile[key] = value
      }
      const detail = noteDetail(entry,names,faces)
      if (!detail) return ''
      return `<article><h4>第 ${day} 天 · ${phases[phase] || '记录'} <small>回合 ${turn}</small></h4><dl>${detail}</dl></article>`
    })
    page.innerHTML = `<div class="note-profile"><h3>${faces[s]}<span translate="no">${esc(names[s])}</span>
      <b class="${esc(state.players[s].role)}">${esc(state.players[s].role_name)}</b></h3>
      <dl>${fields(profile)}</dl></div>
      <div class="note-history"><h3>判断变化</h3>${entries.reverse().join('')}</div>`
    page.scrollTop = 0
  }
  roster.onclick = e => {
    const button = e.target.closest('button')
    const s = button?.dataset.player
    if (!seats.includes(s)) return
    select(s)
    button.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  select(seats[0])
  return true
}
