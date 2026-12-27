import { escHtml as esc } from '/shared/providers-modal.js'
import { stage } from './stage.js'
import { colors, portrait, textFor } from './cast.js'

const $ = (id) => document.getElementById(id)
const landmarks = {
  天门: [50, 34, '化神修士在此渡劫。仙府降世时，亦可争夺唯一传承。'],
  藏剑峰: [21, 50, '可得惊鸿剑、太虚经、剑意残卷或寒铁。'],
  碧灵潭: [82, 48, '可得青莲灯、千年灵芝、玉髓或朱果。'],
  丹霞谷: [27, 79, '采药可得灵草与灵石。炼丹后服下一颗，另一颗送去云中坊。'],
  云中坊: [74, 78, '用三枚灵石购买其他修士的灵丹，服下可增十一点修为。'],
}
const treasures = {
  惊鸿剑: '斗法、夺宝战力加三',
  太虚经: '闭关额外获得两点修为',
  青莲灯: '免受秘境凶险，劫力加三',
  山河印: '战力加三，劫力加四',
}
const weather = {
  上古仙府: '天门现出一份仙府传承，可争山河印、九转金丹或仙人遗蜕。',
  灵气枯竭: '闭关收益减半，灵丹药力如常。',
  魔修入侵: '伏魔者得灵石与修为。若无人迎战，四席皆损四点修为。',
  天降灵雨: '两处秘境各添一宝，闭关额外获得三点修为。',
  风平浪静: '四方灵气平稳，各凭机缘。',
}
const priority = [
  'ascend',
  'end',
  'betray',
  'interrupt',
  'thunder',
  'world',
  'fight',
  'ally',
  'loot',
  'trade',
  'realm',
]
const seats = [...'ABCD']
const tokens = {}
const xx = (n) => String(n).padStart(2, '0')
export const reduced = matchMedia('(prefers-reduced-motion: reduce)')
export function highlight(events) {
  return priority.map((k) => events.find((e) => e.type === k)).find(Boolean) || events[0]
}

export function panel(title, html) {
  $('title').textContent = title
  const node = $('detail')
  node.onclick = null
  node.innerHTML = html
  node.scrollTop = 0
  if (!$('sheet').open) $('sheet').showModal()
  return node
}
$('close').onclick = () => $('sheet').close()
$('sheet').onclick = (e) => {
  if (e.target === $('sheet')) $('sheet').close()
}
$('rules').onclick = () =>
  panel(
    '问道法则',
    `
  <h3>炼气 · 筑基 · 金丹 · 元婴 · 化神</h3>
  <p>四席同时行动。修为达到 12、28、48、72 时依次破境。化神后以两枚灵石引雷，劫力达到 10 即可飞升。同轮多人成功，取劫力最高者，同分由种子裁定。到期无人飞升则平局。</p>
  <h3>修炼与交易</h3>
  <p>闭关耗两枚灵石，修为加八。采药得三石一草，修为加二。炼丹耗一草，修为加七，另售一丹。其他修士可付三石购丹，修为加十一。</p>
  <h3>夺宝与天象</h3>
  <p>每处秘境每轮只有一人可取宝，依据战力和机缘分胜负，遇险亦会耗去一宝。每四轮天象变幻，持续两轮。</p>
  <h3>盟约与斗法</h3>
  <p>可随行动邀盟，互邀或下一轮应邀即结盟。盟友护法加防，合击更强。攻击盟友会背盟，首击有突袭加成。斗法先于渡劫，落败损修为、失灵石，跌出化神或不足两石便会中断渡劫。</p>
  <h3>九霄雷劫</h3><p>基础劫力 5，每超出 3 修为加 1，另有机缘 1–10 及法宝加成。渡劫失败损失 5 修为，后续劫力加 2。</p>`,
  )
for (const [name, [x, y]] of Object.entries(landmarks)) {
  const marker = document.createElement('button')
  marker.dataset.site = name
  marker.style.cssText = `left:${x}%;top:${y}%`
  $('sites').append(marker)
}
for (const s of seats) {
  const button = (tokens[s] = document.createElement('button'))
  button.dataset.seat = s
  button.style.setProperty('--seat', colors[s])
  $('tokens').append(button)
}
export const arena = stage($('duel'))
$('map').classList.toggle('flat', !arena)
$('camera').hidden = !arena
$('compat').hidden = !!arena
if (arena) for (const b of $('sites').children) b.style.cssText = ''
const purposes = { 天门: '渡劫', 藏剑峰: '夺宝', 碧灵潭: '夺宝', 丹霞谷: '炼丹', 云中坊: '购丹' }

function plot(state, team) {
  const { players, sites } = state

  for (const marker of $('sites').children) {
    const site = marker.dataset.site
    const [x, y, info] = landmarks[site]
    const count = sites[site]
    const note =
      site === '天门' ? (count ? '仙府开启' : '') : count != null ? (count ? '余 ' + count : '已竭') : ''
    const caption =
      site === '天门' && count
        ? '仙府开启'
        : purposes[site] + (site !== '天门' && count != null ? (count ? ' ×' + count : ' · 竭') : '')
    marker.innerHTML = `${site}<small>${caption}</small>`
    marker.onclick = () => {
      const visitors = seats.filter((s) => players[s].location === site).map((s) => esc(team[s].name))
      panel(
        site,
        `<p>${info}</p><h3>${note || (site === '云中坊' ? '在售灵丹 ' + seats.reduce((n, s) => n + players[s].stock, 0) : '')}</h3>
        <p>${visitors.length ? visitors.join('、') + ' 在此' : '此处暂无修士'}</p>`,
      )
    }
    const here = seats.filter((s) => players[s].location === site)
    here.forEach((s, i) => {
      const token = tokens[s],
        p = players[s],
        name = textFor(team[s].alias, team)
      let action = move(p, team)
      if (p.move === site) action = '夺宝'
      if (p.move === '入世') action = ''
      if (state.winner === s) action = '飞升'
      token.title = team[s].name + ' · ' + site + ' · ' + p.realm + '期'
      token.dataset.actor = team[s].id
      if (arena) {
        token.innerHTML = `<b data-art="${team[s].id}">${esc(name)}</b>${action ? `<small>${esc(action)}</small>` : ''}`
      } else {
        const gap = 9
        token.style.left = x + (i - (here.length - 1) / 2) * gap + '%'
        token.style.top = y - 13 + '%'
        token.innerHTML = portrait(team[s].id)
      }
    })
  }
}

function move(p, team) {
  if (p.failed) return '本地接管'
  if (/^攻/.test(p.move)) return '攻 ' + textFor(team[p.move[1]].alias, team)
  if (/^买/.test(p.move)) return '购丹'
  if (p.move === p.location) return '夺宝'
  return p.move
}

export function character(state, team, s, change, call) {
  const p = state.players[s],
    actor = team[s]
  const html = `<div class="person">${portrait(actor.id, true)}<div>
    <h3>${actor.alias} · ${p.realm}期</h3>
    <p>${actor.local ? '本地策略' : esc(actor.name)} · ${p.location}</p>
    ${arena ? '<button id="focus">跟拍修士</button>' : ''}
    ${change ? '<button id="skin">更换形象</button>' : ''}
    </div></div>
    <dl>${[
      ['修为', p.score],
      ['灵石', p.stones],
      ['灵草', p.herbs],
      ['在售灵丹', p.stock],
      ['盟友', team[p.ally]?.name || '无'],
      ['邀盟', team[p.invite]?.name || '无'],
    ]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`)
      .join('')}</dl>
    ${p.gear.map((item) => `<p><b>${item}</b>　${treasures[item]}</p>`).join('')}
    <h3>${esc(move(p, team))}</h3>
    <p>${state.news
      .filter((e) => e.turn === state.turn && (e.seat === s || e.target === s || e.group?.includes(s)))
      .map((e) => esc(textFor(e.text, team)))
      .join('。')}</p>
    ${call?.thought ? `<p class="thought">${esc(textFor(call.thought, team))}</p>` : ''}`
  panel(s + ' · ' + actor.name, html)
  if (arena)
    $('focus').onclick = () => {
      $('sheet').close()
      arena.focus(s)
    }
  if (change) $('skin').onclick = change
}

export function draw(frame, team) {
  const { state, events } = frame
  const { players, weather: sky, turn, forecast, result, winner } = state
  plot(state, team)
  $('map').dataset.weather = sky
  $('sky').textContent = sky
  const next = forecast.turn <= state.max_turns && !result
  $('forecast').textContent = next
    ? `第 ${forecast.turn} 回合 · ${forecast.name}`
    : result
      ? '本局已终'
      : '天门将闭'
  $('omen').onclick = () =>
    panel(
      '天象',
      `<h3>${sky}</h3><p>${weather[sky]}</p>${next ? `<h3>第 ${forecast.turn} 回合 · ${forecast.name}</h3><p>${weather[forecast.name]}</p>` : ''}`,
    )
  const order = [...seats].sort(
    (a, b) => Number(b === winner) - Number(a === winner) || players[b].score - players[a].score,
  )
  $('players').innerHTML = order
    .map((s, i) => {
      const p = players[s],
        a = team[s]
      const ally = p.ally ? '盟 · ' + textFor(team[p.ally].alias, team) : '未结盟'
      return `<button class="rank" data-seat="${s}" style="--seat:${colors[s]}" title="${esc(a.name)} · ${p.score} 修为">
      <span class="art">${portrait(a.id)}</span><span class="number">${xx(i + 1)}</span>
      <span class="facts">
        <span class="who"><b>${esc(a.name)}</b><strong>${s === winner ? '飞升' : p.realm}</strong></span>
        <span class="alias"><em>${s === winner ? '已飞升' : p.score >= 72 ? (p.stones >= 2 ? '可渡劫' : '缺灵石') : `修为 ${p.score}/72`}</em><span>${esc(move(p, team))}</span></span>
        <span class="progress"><i style="width:${Math.min(100, (p.score / 72) * 100)}%"></i></span>
        <span class="items"><span class="${p.gear.length ? '' : 'empty'}">${p.gear.join(' · ') || '无法宝'}</span><span class="${p.ally ? 'ally' : ''}">${esc(ally)}</span></span>
      </span></button>`
    })
    .join('')
  const featured = highlight(events)
  $('turn').textContent = turn ? `第 ${turn} 回合` : '序章'
  const clash = events.find((e) => e.type === 'fight')
  const interrupt = events.find((e) => e.type === 'interrupt' && e.seat === clash?.target)
  const summary = interrupt
    ? clash.group.map((k) => textFor(team[k].alias, team)).join('、') +
      ' 出手，打断 ' +
      textFor(team[clash.target].alias, team) +
      ' 渡劫'
    : ''
  $('story').textContent =
    summary || (featured ? textFor(featured.text, team) : '四位 AI 从炼气期出发，争夺唯一仙位。')
  const news = [...state.news].reverse()
  $('news').innerHTML = news.length
    ? news
        .map(
          (e) =>
            `<div class="entry" data-type="${e.type}"><time>${xx(e.turn)}</time><span>${esc(textFor(e.text, team))}</span></div>`,
        )
        .join('')
    : '<div class="entry"><time>序</time><span>秘境每轮只出一宝。修为领先的修士也可能遭到围攻。</span></div>'
  $('news').scrollTop = 0
  $('ending').hidden = !result
  $('victor').innerHTML = winner ? portrait(team[winner].id) : ''
  $('verdict').textContent = textFor(result, team)
}

export function resizeMap(frame, team) {
  if (frame && !arena) plot(frame.state, team)
}
