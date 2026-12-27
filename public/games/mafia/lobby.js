import { describeModel, escHtml as esc, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { estimate, costLabel } from '/shared/pricing.js'
import { randomLineup, roster } from './cast.js'
import { icon } from './icons.js'
import { portraitFor } from '/shared/portraits.js'
import { avatarStyle } from '/shared/avatars.js'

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
const describe = d => {
  const source = { dashscope:'阿里云', tencent_tokenhub:'腾讯云', nvidia:'NVIDIA', volcengine_ark:'火山引擎' }
  const name = { flyingrtx:'FlyingRTX', openai:'OpenAI', gemini:'Google AI Studio' }
  return d.isLocal ? '本地模拟' :
    [name[d.provider] || d.providerLabel, source[d.source] || d.source].filter(Boolean).join(' · ')
}
export function setup({ status, match, picker, manage, send }) {
  const modal = byId('new-modal'), body = byId('new-body'), start = byId('btn-start-match')
  const warn = byId('setup-error')
  let count, seed, draft, rule, freeInterruption = false, pending = false, replaced
  const options = () => Object.keys(status().models).filter(key => key.includes('|'))
  const seats = () => slots.slice(0, count)
  const names = () => roster(Object.fromEntries(seats().map(s => [s, draft[s]])))
  const valid = key => key === 'local' || options().includes(key)
  function error(message) {
    warn.hidden = !message
    warn.textContent = message
  }

  function validate() {
    const missing = seats().filter(s => !valid(draft[s]))
    const problem = !Number.isSafeInteger(seed) || seed < 1 || seed > 2147483647
      ? '请输入 1 到 2147483647 之间的整数种子'
      : missing.length ? missing.map(s => names()[s]).join('、') + ' 的模型已停用，请重新选择'
      : status().busy || status().running ? '请暂停当前对局，等待阶段结算' : ''
    error(problem || (replaced.some(s => seats().includes(s)) ? replaced.filter(s => seats().includes(s)).map(s => names()[s]).join('、') + ' 的原模型已停用，已换为本地模拟' : ''))
    start.disabled = !!problem || pending
    return !problem
  }

  function render() {
    if (modal.hidden) return
    const nick = names()
    const keys = seats().map(s => draft[s])
    const local = keys.every(k => k === 'local')
    body.innerHTML = `
      <div class="modes">${(status().seat_counts || [6,8]).map(n => `<button data-count="${n}" aria-pressed="${n === count}">
        <strong>${boards[n][0]}</strong>
        ${n === 6 && status().council_version >= 4 ? '<small class="self-save">首夜双药自救</small>' : ''}
        ${n === 12 ? '<small class="self-save">警长竞选</small>' : ''}
        <span>${boards[n][1]}</span>
        </button>`).join('')}</div>
      ${count === 12 ? '<div class="board-summary">预言家 · 女巫 · 猎人 · 愚者　<span>首日上警 · 警长 1.5 票</span></div>' : ''}
      <div class="rule-choices" role="group" aria-label="胜利条件">
        ${Object.entries(winRules).filter(([id]) => status().win_rules?.[id] || id === 'parity')
          .map(([id, r]) => `<button data-rule="${id}" aria-pressed="${id === rule}" title="${r.goal}">
            <b>${r.name}</b><span>${r.hint}</span></button>`).join('')}
      </div>
      <div class="speech-rules"><span><b>自由插话</b><small>${freeInterruption ? '允许申请插话与续言' : '按顺序发言 · AI 仍会旁听并更新判断'}</small></span>
        <button data-interruption role="switch" aria-checked="${freeInterruption}" aria-label="自由插话">${freeInterruption ? '开启' : '关闭'}</button></div>
      <div class="lineup"><b>参赛阵容</b><button data-preset="local">${icon('bolt')}全员本地</button>
        <button data-preset="random" ${options().length ? '' : 'disabled'}>${icon('shuffle')}随机模型</button></div>
      <div class="assign" data-size="${count}">${seats().map(s => {
        const k = draft[s], m = describeModel(k, status().models, status().profiles)
        const art = portraitFor(k, m.model, slots.indexOf(s))
        return `<button data-pick-seat="${s}" title="${esc(k)}" class="${valid(k) ? '' : 'invalid'}">
          ${art ? '<div class="face" style="' + avatarStyle(art) + '"></div>' : icon('people')}
          <span><b>${m.isLocal ? '' : modelLogoSvg(m.model)}${esc(nick[s])}</b><small>${valid(k) ? esc(m.isLocal ? describe(m) : shortModelName(m.model) + ' · ' + describe(m)) : '模型不可用'}</small></span>
          ${icon('next')}</button>`
      }).join('')}</div>
      <div class="seed"><label>随机种子 <input id="nm-seed" type="number" min="1" max="2147483647" value="${seed}"></label>
      <button data-preset="seed" title="随机种子">${icon('shuffle')}</button>
      <button data-preset="manage">管理模型 →</button></div>`
    const forecast = byId('forecast')
    forecast.hidden = local
    if (!local) {
      const remote = keys.filter(k => k !== 'local')
      // Each active seat can listen to every other speaker as well as speak.
      const requests = count * remote.length
      const cost = estimate(remote.map(model => ({model,input:1600*count,output:300*count,cached:0,created:Date.now()/1000})))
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
    if (btn.hasAttribute('data-interruption')) {
      freeInterruption = !freeInterruption
      render()
      body.querySelector('[data-interruption]')?.focus()
      return
    }
    if (btn.dataset.rule) {
      rule = btn.dataset.rule
      for (const b of body.querySelectorAll('[data-rule]')) b.setAttribute('aria-pressed', String(b === btn))
      return
    }
    if (n) count = Number(n)
    if (s) {
      const set = (list, key) => {
        for (const x of list) draft[x] = key
        replaced = replaced.filter(x => !list.includes(x))
        render()
      }
      const nick = names()
      return picker.open({
        title: '为' + nick[s] + '选择模型', current: draft[s], models: status().models, profiles: status().profiles,
        assignments: modelSeats(draft, nick, s),
        applyAllLabel: '全员使用当前模型',
        onManage: manage, pick: k => set([s], k), pickAll: k => set(seats(), k),
      })
    }
    if (preset === 'manage') return manage()
    if (preset === 'seed') seed = roll()
    if (preset === 'local' || preset === 'random') {
      const pool = preset === 'local' ? slots.map(() => 'local') : randomLineup(options(), slots.length)
      slots.forEach((s, i) => { draft[s] = pool[i] })
      replaced = []
    }
    render()
  }
  byId('btn-new').onclick = () => {
    const last = match()?.config?.models || {}
    count = boards[Object.keys(last).length] ? Object.keys(last).length : 6
    rule = status().default_rule || 'parity'
    freeInterruption = false
    seed = roll()
    draft = {}
    replaced = []
    for (const s of slots) {
      if (last[s] && !valid(last[s])) replaced.push(s)
      draft[s] = valid(last[s]) ? last[s] : 'local'
    }
    modal.hidden = false
    render()
    body.querySelector('[aria-pressed=true]').focus()
  }
  start.onclick = async () => {
    if (pending || !validate()) return
    pending = start.disabled = true
    error('')
    start.textContent = '开局中…'
    try {
      await send({ action:'new', count, seed, win_rule:rule, free_interruption:freeInterruption, models: Object.fromEntries(seats().map(s => [s, draft[s]])), max_days:count === 12 ? 12 : 8 })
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
