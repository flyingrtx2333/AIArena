import { english, t } from '/shared/locale.js'
import { escHtml as esc } from '/shared/providers-modal.js'

const $ = id => document.getElementById(id)
const tr = (zh, en) => english ? en : zh
const paths = {
  杀: 'M6 37 29 14m-6 1 10-9 3 1-2 7-8 7-3-6Zm-12 10 8 8M5 32l6 6M8 9l7 2 5 6-4 4-7-7ZM24 29l9 9m-9-4 6-7',
  闪: 'M21 4 36 10v11q0 10-15 17Q6 31 6 21V10L21 4Zm0 6 9 4v7q0 6-9 11-9-5-9-11v-7Zm0 0v22',
  桃: 'M21 14C8 5-2 26 16 36Q21 39 26 36C44 26 34 5 21 14ZM21 14Q26 3 37 5Q32 15 21 14ZM20 14Q19 7 14 5M11 20Q8 26 15 31',
  战鼓: 'M5 24a16 9 0 1 0 32 0 16 9 0 1 0-32 0ZM5 24v5a16 9 0 0 0 32 0v-5M7 5l14 17M35 5 23 20M10 31v4m22-4v4',
  skill: 'M21 3 26 15 39 21 26 26 21 39 16 26 3 21 16 15 21 3Zm0 13 5 5-5 5-5-5 5-5ZM9 9l3 3m18 18 3 3M9 33l3-3m18-18 3-3',
}
const icon = card => `<svg viewBox="0 0 42 42" aria-hidden="true"><path d="${paths[card] || paths.skill}"/></svg>`
const portrait = (name, skills) => {
  const i = Object.keys(skills).indexOf(name)
  return `<i class="portrait" style="--x:${i % 3 * 50}%;--y:${i > 2 ? 100 : 0}%"></i>`
}

export function sheet(title, html) {
  $('sheet-title').textContent = t(title)
  $('sheet-body').innerHTML = html
  $('sheet-body').scrollTop = 0
  if (!$('sheet').open) $('sheet').showModal()
}

export function chooseHero(rules, start) {
  const roles = ['', ...Object.keys(rules.goals)]
  sheet('选择武将', `<div id="roles" role="group" aria-label="${t('身份')}">${roles.map(role =>
    `<button data-role="${role}" aria-pressed="${!role}">${t(role || '随机')}</button>`).join('')}</div>
    <div id="heroes">${Object.entries(rules.skills).map(([hero, skill]) =>
    `<button data-hero="${hero}">${portrait(hero, rules.skills)}<b>${t(hero)}</b><strong>${t(skill)}</strong><small>${t(rules.cards[skill])}</small></button>`
  ).join('')}</div>`)
  let role
  for (const button of $('roles').children) button.onclick = () => {
    role = button.dataset.role || undefined
    for (const el of $('roles').children) el.setAttribute('aria-pressed', String(el === button))
  }
  for (const button of $('heroes').children) button.onclick = () => {
    $('sheet').close()
    start(button.dataset.hero, role)
  }
}

export function howTo(rules) {
  const lines = [
    tr('主公亮明身份，忠臣一人、反贼两人、内奸一人暗置，出局亮明。主公阵亡时，若仅内奸存活则内奸独胜，否则反贼胜。', 'The Lord is public. One Loyalist, two Rebels and one Spy reveal on elimination. If the Lord falls, Rebels win unless the Spy is the sole survivor.'),
    tr(`每轮依次补至四张手牌，出一张牌、发动武将技或蓄势。第 ${rules.rounds} 轮结束仍未分胜负则平局。`, `Refill to four, then play a card, use a skill or regroup. Draw after ${rules.rounds} rounds.`),
    tr('杀可用闪抵消。体力归零时，从本人起按座次询问有桃的武将。无人出桃则出局。响应不占下次行动。', 'Dodge cancels a Strike. At zero health, Peach holders may rescue in seat order, starting with the victim. Without rescue the victim falls. Responses are extra actions.'),
    tr('打出手牌或蓄势获得 1 点战意，最多 2 点。消耗 2 点发动武将技，无法用闪抵挡。战鼓标记全场只保留一个。', 'Playing a card or regrouping gains 1 spirit, up to 2. Spend 2 to use an undodgeable skill. Only one Drum mark can be active.'),
  ]
  const row = (key, desc) => `<div class="rule"><b>${key}</b><span>${t(desc)}</span></div>`
  sheet('玩法', Object.entries(rules.goals).map(([role, goal]) => row(t(role), goal)).join('') +
    lines.map(line => `<p>${line}</p>`).join('') + Object.entries(rules.cards).map(([card, desc]) => {
      const hero = Object.keys(rules.skills).find(name => rules.skills[name] === card)
      return row((hero ? t(hero) + ' · ' : '') + t(card), desc)
    }).join(''))
}

export function report(text) {
  if (!english) return esc(text)
  return esc(text.replace(/赵云|曹操|孙尚香|诸葛亮|黄忠|周瑜|出局|主公|忠臣|反贼|内奸|杀|闪|桃|战鼓|蓄势|承受|不救|银骑|夺粮|穿云|照影|裂甲|焚书/g,
    word => ' ' + t(word) + ' '))
}

export function render(st, { me, labels, rules, moves, paused, onPlay, onAgain }) {
  const mine = me || st.active || st.seats[0]
  const general = st.players[mine]
  const options = Object.entries(moves || {}).map(([key, move]) => ({ ...move, key }))
  const name = s => t(st.players[s].name)
  const interactive = options.length > 0
  const fallback = { order:'蓄势', defend:'承受', rescue:'不救' }[st.phase]
  const winners = st.winner.split(',')
  $('board').hidden = false
  $('round').textContent = tr('第 ' + st.round + ' / ' + rules.rounds + ' 轮', 'Round ' + st.round + ' / ' + rules.rounds)
  $('sequence').innerHTML = st.seats.map(s =>
    `<span class="${!st.players[s].alive ? 'out' : s === st.active ? 'now' : ''}">${name(s)}</span>`).join('')
  function actor(s) {
    const p = st.players[s]
    const subtitle = labels[s] || ''
    const rank = p.role || '未明'
    const info = [subtitle, name(s), t(rank), t('手牌') + ' ' + p.count, t('战意') + ' ' + p.spirit, t(p.skill), t(rules.cards[p.skill])]
    return `<button data-target="${s}" class="general ${st.active === s ? 'active' : ''} ${p.alive ? '' : 'out'}" title="${esc(info.filter(Boolean).join(' · '))}">
      ${portrait(p.name, rules.skills)}<span class="camp" data-camp="${rank}">${t(rank)}</span>
      ${st.mark === s ? `<span class="mark">${t('战鼓')} ×2</span>` : ''}
      <div class="identity"><strong>${name(s)}</strong><b class="spirit" aria-label="${t('战意')} ${p.spirit}/2">${p.alive ? '◆'.repeat(p.spirit) + '◇'.repeat(2 - p.spirit) : t('出局')}</b>
      <div class="hp" aria-label="${t('体力')} ${p.hp}/${p.max_hp}">${Array.from({length:p.max_hp}, (_, i) => `<i class="${p.hp > i ? 'full' : ''}"></i>`).join('')}</div>
      ${subtitle ? `<small translate="no">${esc(subtitle)}</small>` : ''}</div></button>`
  }
  const i = st.seats.indexOf(mine)
  $('rivals').innerHTML = [...st.seats.slice(i + 1), ...st.seats.slice(0, i)].map(actor).join('')
  $('commander').innerHTML = actor(mine)
  const role = general.role
  const last = st.log[0]
  const pending = st.attack
  const action = pending || last
  const identity = tr('你的身份', 'Your role')
  const lineup = Object.keys(rules.goals).map(r => t(r) + (r === '反贼' ? ' ×2' : '')).join('　')
  if (st.result) {
    $('clash').innerHTML = `<div class="edict"><strong>${t(st.result)}</strong></div>`
  } else if (!action) {
    $('clash').innerHTML = `<div class="edict"><small>${me ? identity : t('五人身份局')}</small>
      <strong>${me ? t(role) : t('主公') + ' · ' + name(st.seats.find(s => st.players[s].role === '主公'))}</strong>
      <span>${lineup}</span></div>`
  } else {
    const by = pending ? pending.source : last.seat
    const other = action.target && action.target !== by ? name(action.target) : ''
    $('clash').innerHTML = `<div class="exchange ${other ? '' : 'single'}"><b>${name(by)}</b><strong>${t(action.card)}</strong>
      ${other ? `<b>${other}</b>` : ''}</div>`
  }
  let message = me ? t(rules.goals[role]) : t('五人身份局')
  if (st.result) message = st.seats.filter(s => winners.includes(s)).map(name).join(' · ') || t('平局')
  else if (paused) message = t('已暂停 · 等待房主恢复')
  else if (st.phase === 'defend') message = tr(`${name(st.active)} 可出闪，抵消 ${pending.damage} 点伤害`, `${name(st.active)} can dodge ${pending.damage} damage`)
  else if (st.phase === 'rescue') message = tr(`${name(pending.target)} 濒死，${name(st.active)} 可出桃救援`, `${name(st.active)} can rescue ${name(pending.target)} with a Peach`)
  else if (last) message = report(last.text)
  $('message').innerHTML = message
  $('transport').hidden = !!me
  $('command').hidden = !me
  $('rest').hidden = !interactive
  $('rest').textContent = fallback ? t(fallback) : ''
  $('commit').hidden = !interactive && !(st.result && onAgain)
  $('commit').disabled = false
  $('commit').textContent = t('再来一局')
  $('commit').onclick = st.result ? onAgain : null
  $('hint').textContent = st.result ? (!st.winner ? t('平局') : winners.includes(me) ? t('胜利') : t('惜败'))
    : paused ? t('已暂停') : name(st.active) + ' · ' + t({order:'出牌', defend:'是否出闪', rescue:'是否出桃'}[st.phase])
  const hand = [...general.hand, general.skill]
  $('hand').innerHTML = hand.map(card => {
    const skill = card === general.skill
    const label = skill ? t('战意') + ' ' + general.spirit + '/2' : t({杀:'进攻', 闪:'防御', 桃:'治疗', 战鼓:'标记'}[card])
    return `<button class="card ${skill ? 'skill' : ''}" data-card="${card}" title="${t(rules.cards[card])}"
      ${options.some(m => m.card === card) ? '' : 'disabled'}><small>${label}</small>${icon(card)}<b>${t(card)}</b></button>`
  }).join('')
  if (st.result) {
    $('hand').innerHTML = `<div id="reveals">${st.seats.map(s => `<div class="${winners.includes(s) ? 'won' : ''}"><b>${t(st.players[s].role)}</b>
      <span>${name(s)}</span></div>`).join('')}</div>`
  }
  const targets = [...$('board').querySelectorAll('[data-target]')]
  const cards = [...$('hand').querySelectorAll('[data-card]'), $('rest')]
  $('rest').dataset.card = fallback
  for (const el of targets) el.disabled = true
  if (!interactive) return

  function select(button, target = '') {
    const card = button.dataset.card
    const legal = options.filter(move => move.card === card)
    const pick = legal.find(move => move.target === target)
    for (const el of cards) el.setAttribute('aria-pressed', String(el === button))
    for (const el of targets) {
      const id = el.dataset.target
      el.disabled = !legal.some(move => move.target === id)
      el.setAttribute('aria-pressed', String(id === target))
      el.onclick = () => select(button, id)
    }
    $('hint').textContent = t(rules.cards[card])
    $('commit').disabled = !pick
    const verb = card === fallback ? tr('确认', 'Confirm') : card === general.skill ? tr('发动', 'Use') : t('打出')
    const recipient = card === '桃' && pending ? name(pending.target) : target && name(target)
    $('commit').textContent = pick ? [verb, t(card), recipient].filter(Boolean).join(' · ') : t('选择武将')
    $('commit').onclick = pick ? () => onPlay(pick.key) : null
  }
  for (const button of cards) button.onclick = () => select(button)
  select(cards.find(b => b.dataset.card === options[0].card))
}
