import { escHtml as esc } from '/shared/model-text.js'
import { clearLineupUndo, openLineupPicker, seatModel } from '/shared/lineup.js'
import { estimate, costLabel } from '/shared/pricing.js'
import { portraitSlots, randomLineup, roster } from './cast.js'
import { icon } from './icons.js'

const byId = id => document.getElementById(id)
const roll = () => 1 + Math.floor(Math.random() * 999999)
const slots = [...'ABCDEFGHIJKL']
export function modelSeats(models, names, current) {
  return slots.filter(s => names[s]).map(s => ({
    key: models[s], position: (slots.indexOf(s) + 1) + ' 号', name: names[s], current: s === current,
  }))
}

const boards = {
  6: ['六人经典局','2 狼 · 2 民 · 预巫'],
  8: ['八人猎人局','2 狼 · 3 民 · 预巫猎'],
  12: ['十二人标准场','4 狼 · 4 民 · 预巫猎白'],
}
export const specialNames = { seer:'预言家', witch:'女巫', hunter:'猎人', fool:'愚者' }
export function defaultLineup(size) {
  const wolves = size === 12 ? 4 : 2
  const specials = Object.keys(specialNames).slice(0, size === 12 ? 4 : size === 8 ? 3 : 2)
  return { wolves, villagers: size - wolves - specials.length, specials }
}
export function boardName(size, deck) {
  const standard = defaultLineup(size)
  return deck.wolves === standard.wolves && deck.villagers === standard.villagers &&
    deck.specials.length === standard.specials.length && deck.specials.every(role => standard.specials.includes(role))
    ? boards[size][0] : ''
}
export function lineup(size, config = defaultLineup(size)) {
  const { wolves, villagers, specials } = config
  return [wolves + ' 狼人', villagers + ' 村民', ...specials.map(r => specialNames[r])].join(' · ')
}
export const winRules = {
  edge: { name:'屠边', hint:'神或民全灭', goal:'神职或村民任一方全出局，狼人胜。狼与好人人数相同仍继续。' },
  city: { name:'屠城', hint:'好人全灭', goal:'全部好人出局，狼人胜。' },
  parity: { name:'人数判胜', hint:'狼人 ≥ 好人', goal:'存活狼人数达到或超过存活好人数，狼人胜。' },
}
export function winReason(t) {
  if (!t.result) return ''
  return t.win_reason || ({ good:'全狼出局', wolf:'人数达标' })[t.winner_team] || ''
}
export function setup({ status, match, picker, manage, settled, send }) {
  const modal = byId('new-modal'), body = byId('new-body'), start = byId('btn-start-match')
  const warn = byId('setup-error')
  let count, seed, draft, pending = false
  const options = () => Object.keys(status().models).filter(key => key.includes('|'))
  const seats = () => slots.slice(0, count)
  const names = () => roster(Object.fromEntries(seats().map(s => [s, draft[s]])))
  const valid = key => options().includes(key)
  function error(message) {
    warn.hidden = !message
    warn.textContent = message
  }

  function validate() {
    const missing = seats().filter(s => !valid(draft[s]))
    const problem = !Number.isSafeInteger(seed) || seed < 1 || seed > 2147483647
      ? '请输入 1 到 2147483647 之间的整数种子'
      : !options().length ? '暂无可用大模型，请先管理模型'
      : missing.some(s => draft[s]) ? '模型已停用，请重新选择'
      : missing.length ? '请为所有席位选择可用大模型'
      : status().busy || status().running ? '请暂停当前对局，等待阶段结算' : ''
    error(problem)
    start.disabled = !!problem || pending
    return !problem
  }

  function render() {
    if (modal.hidden) return
    const nick = names()
    const slots = portraitSlots(Object.fromEntries(seats().map(s => [s, draft[s]])))
    const keys = seats().map(s => draft[s])
    const selected = keys.filter(valid)
    body.innerHTML = `
      <div class="modes">${(status().seat_counts || [6,8]).map(n => `<button data-count="${n}" aria-pressed="${n === count}">
        <strong>${boards[n][0]}</strong>
        ${n === 6 && status().council_version >= 4 ? '<small class="self-save">首夜双药自救</small>' : ''}
        ${n === 12 ? '<small class="self-save">警长竞选</small>' : ''}
        <span>${boards[n][1]}</span>
        </button>`).join('')}</div>
      ${count === 12 ? '<div class="board-summary">预言家 · 女巫 · 猎人 · 愚者　<span>首日上警 · 警长 1.5 票</span></div>' : ''}
      <div class="board-summary">标准暗牌 · 屠边　<span>顺序发言 · 出局不翻牌</span></div>
      <div class="lineup"><b>参赛阵容</b>
        <button data-preset="random" ${options().length ? '' : 'disabled'}>${icon('shuffle')}随机模型</button></div>
      <div class="assign" data-size="${count}">${seats().map((s,i) => {
        const k = draft[s], m = seatModel(k, status(), slots[s] ?? i)
        return `<button data-pick-seat="${s}" title="${valid(k) ? m.title : '请选择大模型'}" aria-haspopup="dialog" class="${valid(k) ? '' : 'invalid'}">
          ${m.face}
          <span><b>${esc(nick[s])}</b>${valid(k) ? `<em>${m.effort}</em>` : ''}
            <small>${valid(k) ? m.name : k ? '模型不可用' : '请选择大模型'}</small></span>
        </button>`
      }).join('')}</div>
      <div class="seed"><label>随机种子 <input id="nm-seed" type="number" min="1" max="2147483647" value="${seed}"></label>
      <button data-preset="seed" title="随机种子">${icon('shuffle')}</button>
      <button data-preset="manage">管理模型 →</button></div>`
    const forecast = byId('forecast')
    forecast.hidden = selected.length !== count
    if (!forecast.hidden) {
      // Each active seat can listen to every other speaker as well as speak.
      const requests = count * selected.length
      const cost = estimate(selected.map(model => ({model,input:1600*count,output:300*count,cached:0,created:Date.now()/1000})))
      forecast.textContent = '全员旁听约 ' + requests + ' 次调用' + (cost.unpriced ? ' · 部分缺价' : ' · ' + costLabel(cost))
      forecast.title = '按每人发言一次，每次输入 1600、输出 300 Token 估算。插话、夜间、投票、额外思考另计。'

    }
    byId('nm-seed').oninput = e => { seed = Number(e.target.value); validate() }
    validate()
  }

  body.onclick = e => {
    const btn = e.target.closest('button')
    if (!btn || pending) return
    const { count: n, preset, pickSeat: s } = btn.dataset
    if (n && Number(n) !== count) {
      clearLineupUndo()
      count = Number(n)
    }
    if (s) {
      const nick = names()
      return openLineupPicker({
        picker, localName: '', title: '为' + nick[s] + '选择模型', seat:s, seats:seats(), draft, status:status(), manage,
        assignments: modelSeats(draft, nick, s),
        render,
      })
    }
    if (preset === 'manage') return manage()
    if (preset === 'seed') {
      seed = roll()
      byId('nm-seed').value = seed
      return validate()
    }
    if (preset === 'random' && options().length) {
      clearLineupUndo()
      const pool = randomLineup(options(), slots.length)
      slots.forEach((s, i) => { draft[s] = pool[i] })
    }
    render()
  }
  byId('btn-new').onclick = () => {
    clearLineupUndo()
    const last = match()?.config?.models || {}
    count = boards[Object.keys(last).length] ? Object.keys(last).length : 6
    seed = roll()
    draft = {}
    for (const s of slots) {
      draft[s] = valid(last[s]) ? last[s] : ''
    }
    modal.hidden = false
    render()
    body.querySelector('[aria-pressed=true]').focus()
  }
  start.onclick = async () => {
    await settled()
    if (modal.hidden || pending || !validate()) return
    pending = start.disabled = true
    error('')
    start.textContent = '开局中…'
    try {
      await send({ action:'new', count, seed, models: Object.fromEntries(seats().map(s => [s, draft[s]])) })
      modal.hidden = true
    } catch (e) {
      error(e.message)
    } finally {
      pending = false
      start.disabled = !!(status().busy || status().running || seats().some(s => !valid(draft[s])))
      start.innerHTML = icon('play') + '开局'
    }
  }
  return render
}
