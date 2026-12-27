import { escHtml as esc } from '/shared/providers-modal.js'
import { textFor } from './cast.js'
import { highlight } from './world.js'

// Build each chapter only from events the viewer has already reached.
const titles = {
  ascend: '天门一席',
  end: '仙路已尽',
  betray: '盟书成灰',
  interrupt: '雷劫生变',
  thunder: '劫后余生',
  fight: '剑指同道',
  ally: '两心一契',
  trade: '灵丹易主',
  loot: '秘境奇缘',
  realm: '一朝破境',
  trap: '误入杀阵',
  gather: '采药归山',
  brew: '一炉双丹',
  slay: '仗剑伏魔',
  contest: '失之交臂',
  train: '洞中岁月',
}
const ambient = {
  天降灵雨: '一场灵雨洗过群山，连枯竭的灵脉也生出新芽。',
  上古仙府: '云海向两侧散开，天门内现出上古仙府的檐角。',
  灵气枯竭: '洞中灵气忽然淡了，往日半日的功夫，如今要苦修一日。',
  魔修入侵: '魔修踏破山门，四方灵脉岌岌可危。',
}
export function chapter({ events, state }, previous, team) {
  const main = highlight(events)
  const title = main.type === 'world' ? state.weather : titles[main.type] || '山中一日'
  const lines = []
  if (state.turn === 1) lines.push('天门之下，四人同日入道。')
  if (events.some((e) => e.type === 'world')) lines.push(ambient[state.weather])
  const special = events.filter((e) =>
    ['betray', 'ally', 'fight', 'interrupt', 'thunder', 'ascend', 'near', 'end', 'invasion'].includes(e.type),
  )
  const turningPoints = events.filter((e) => ['loot', 'realm', 'trap', 'trade', 'slay'].includes(e.type))
  const focus = special.length
    ? special
    : turningPoints.length
      ? turningPoints
      : events.filter((e) => e.type !== 'world')
  const seen = new Set()
  for (const e of focus) {
    if (seen.has(e)) continue
    let phrase = e.text
    if (['train', 'slay', 'brew', 'realm', 'gather'].includes(e.type)) {
      const same = focus.filter(
        (other) =>
          other.type === e.type &&
          other.text.slice(state.players[other.seat].name.length) ===
            e.text.slice(state.players[e.seat].name.length),
      )
      if (same.length > 1) {
        const names = same.map((other) => state.players[other.seat].name)
        phrase = names.join('、') + '一同' + e.text.slice(names[0].length)
        same.forEach((other) => seen.add(other))
      }
    }
    if (e.type === 'betray') {
      const pact = previous.findLast((f) =>
        f.events.some(
          (a) => a.type === 'ally' && [a.seat, a.target].includes(e.seat) && [a.seat, a.target].includes(e.target),
        ),
      )
      if (pact) phrase = `第${pact.state.turn}回合立下的誓言，只守了${state.turn - pact.state.turn}轮。` + phrase
    }
    if (e.type === 'ascend') {
      const retries = state.players[e.seat].tribulations
      if (retries) phrase = `先前${retries}度雷劫未过，此番` + phrase
    }
    lines.push(phrase + '。')
  }
  const quiet = events.find(
    (e) =>
      e.type === 'realm' &&
      !focus.includes(e) &&
      !focus.some((a) => a.seat === e.seat || a.target === e.seat || a.group?.includes(e.seat)),
  )
  if (quiet && !state.result) lines.push('与此同时，' + quiet.text + '。')
  const text = textFor(lines.join(''), team)
  return { heading: `第 ${state.turn} 回合　${title}`, text, turn: state.turn }
}

export function renderBook(detail, chapters, introduction, seed, jump) {
  const html = chapters
    .map(
      (c) =>
        `<button class="chapter" data-turn="${c.turn}"><b>${esc(c.heading)}</b><span>${esc(c.text)}</span></button>`,
    )
    .join('')
  detail.innerHTML = `<div class="intro"><span>${esc(introduction)}</span><button id="save-book">保存纪事</button></div>${html}`
  detail.onclick = (e) => {
    const turn = e.target.closest('[data-turn]')?.dataset.turn
    if (turn) return jump(+turn)
    if (e.target.id !== 'save-book') return
    const content = [
      '天道争锋 · 种子 ' + seed,
      introduction,
      ...chapters.map((c) => c.heading + '\n' + c.text),
    ].join('\n\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
    link.download = '天道争锋-' + seed + '.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
}
