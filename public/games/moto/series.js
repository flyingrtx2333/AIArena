import { english } from '/shared/locale.js'
import { escHtml as esc } from '/shared/providers-modal.js'
const tr = (zh, en) => (english ? en : zh)
export const modes = {
  race: tr('个人竞速', 'Road race'),
  team: tr('双人车队', 'Pairs'),
  knockout: tr('末位淘汰', 'Knockout'),
  bounty: tr('赏金追逐', 'Bounty'),
  wild: tr('狂野格斗', 'Wild'),
  endurance: tr('耐力赛', 'Endurance'),
}
export const regions = {
  coast: tr('滨海长桥', 'Coastal Crossing'),
  city: tr('霓虹都市', 'Neon City'),
  forest: tr('雾松公路', 'Pine Highway'),
  pass: tr('雷雨山路', 'Storm Pass'),
  snow: tr('雪山隘口', 'Alpine Pass'),
  dunes: tr('风沙大漠', 'Desert Run'),
}
const types = { sport: tr('均衡', 'Sport'), light: tr('轻量', 'Light'), power: tr('重型', 'Power') }
const details = {
  team: tr('每队两车共享策略，合计积分。', 'Two riders share code and score together.'),
  knockout: tr(
    '领跑者每过一个淘汰点，末位出局，直至剩两人。',
    'Last place drops at each split until two remain.',
  ),
  bounty: tr(
    '连续领跑 5 秒触发悬赏。击中目标且完赛加 2 分。',
    'Lead for 5 s to become a target. Hit the target and finish to earn 2 points.',
  ),
  wild: tr('可使用棍击和甩链，额外消耗体力。', 'Bats and chains cost extra stamina.'),
  endurance: tr('单站 10–12.4 公里，限时 360 秒，两处维修区。', '10–12.4 km, 360 s, two service zones.'),
}
export const routeName = (world, index) => regions[world] || Object.values(regions)[index % 6]
export function fields(cup = true) {
  const select = (key, title, choices) =>
    `<label>${title}<select id="tour-${key}">${Object.entries(choices)
      .map(([v, name]) => `<option value="${v}">${name}</option>`)
      .join('')}</select></label>`
  return `<div class="tour-fields">
   ${select('mode', tr('玩法', 'Mode'), modes)}
   ${select('world', tr('路线', 'Route'), cup ? { tour: tr('世界巡回', 'World tour'), ...regions } : regions)}
   ${cup ? '' : select('bike', tr('车型', 'Bike'), types)}
  </div><div id="tour-hint" hidden></div>`
}
export function tourSettings() {
  const get = (k) => document.getElementById('tour-' + k)?.value
  const mode = get('mode')
  const hint = document.getElementById('tour-hint')
  hint.textContent = details[mode] || ''
  hint.hidden = !hint.textContent
  return { mode, world: get('world') }
}
export function bikeChoice(i, value) {
  return `<select data-bike="${i}" aria-label="${tr('车型', 'Bike')} ${i + 1}">${Object.entries(types)
    .map(([key, label]) => `<option value="${key}" ${key === value ? 'selected' : ''}>${label}</option>`)
    .join('')}</select>`
}
export const teamOf = (match, k) => match.config.series?.teams?.[k] || k
export function teamBoard(teams, label) {
  if (!teams?.length) return ''
  return `<section class="squad-results"><h4>${tr('车队总积分', 'Team standings')}</h4>${teams.map((r) => `<div><strong>${r.place}</strong><span>${label(r.seat)}</span><small>${r.seats.join(' + ')} · ${r.wins} ${tr('胜', 'wins')}</small><b>${r.points} ${tr('分', 'pts')}</b></div>`).join('')}</section>`
}
export function pressRoom(f, label) {
  if (!f.interviews || !Object.keys(f.interviews).length) return ''
  return `<details class="race-press"><summary>${tr('赛后采访 · 策略生成', 'Post-race · From rider scripts')}</summary>${Object.entries(
    f.interviews,
  )
    .map(([k, text]) => `<p>${label(k)}　${esc(text)}</p>`)
    .join('')}</details>`
}
export const moveLabel = {
  kick: tr('侧踢', 'kick'),
  jab: tr('拳击', 'jab'),
  ram: tr('侧撞', 'ram'),
  grab: tr('抓扯', 'grab'),
  counter: tr('反击', 'counter'),
  bat: tr('棍击', 'bat'),
  chain: tr('甩链', 'chain'),
  feint: tr('假动作', 'feint'),
  pit: tr('进站维修', 'pit stop'),
  claim: tr('拿下赏金', 'bounty won'),
  bounty: tr('被悬赏', 'marked'),
  out: tr('末位淘汰', 'eliminated'),
}
const signals = {
  draft: '跟我配合尾流',
  pass: '准备超车',
  cover: '我来掩护',
  attack: '进攻',
  danger: '注意来车',
  pit: '进站',
  hold: '守住位置',
}
const weather = { rain: '雨夜', wind: '侧风', snow: '降雪', storm: '雷雨', dust: '风沙', fog: '薄雾' }
export function channel(frame, events, names) {
  const el = document.getElementById('radio-line'),
    info = document.getElementById('tour-status')
  el.hidden = info.hidden = true
  if (!frame.series) return () => {}
  const { teams, mode, bikes } = frame.series
  const { course, seats } = frame
  const calls = frame.commentary || []
  const messages = events.filter((e) => e.kind === 'radio')
  const pits = events.filter((e) => e.kind === 'pit')
  const isOut = events.filter((e) => e.kind === 'out')
  const labels = {
    kick: '命中',
    block: '格挡',
    fall: '摔车',
    out: '淘汰',
    claim: '夺得赏金',
    finish: '冲线',
    pit: '进站',
  }
  info.hidden = false
  return (t, i, state) => {
    const seat = seats[i]
    const radio = messages.findLast((e) => e.t <= t && t - e.t < 1.8 && teams?.[seat] === teams?.[e.seat])
    const call = calls.findLast((e) => e.t <= t && t - e.t < 3.6)
    const cue = radio || call
    el.hidden = !cue
    if (cue) {
      const person = names[seats.indexOf(cue.seat)]
      const voice = radio
        ? tr('无线电', 'Radio')
        : cue.voice === 'play'
          ? tr('解说', 'Play')
          : tr('分析', 'Analysis')
      const phrase = radio
        ? person + '　' + tr(signals[cue.signal], cue.signal)
        : !english && cue.text
          ? cue.text
          : [person, tr(labels[cue.kind], cue.kind), cue.other ? names[seats.indexOf(cue.other)] : ''].join(
              ' ',
            )
      el.querySelector('b').textContent = voice
      el.querySelector('span').textContent = phrase
    }
    const parts = [tr(weather[course.weather], course.weather), types[bikes[seat]]]
    const service = pits.find((e) => e.seat === seat && e.t <= t && t < e.end)
    if (service) parts.push(tr('维修 ', 'Service ') + (service.end - t).toFixed(1) + 's')
    else if (state?.length >= 10) {
      parts.push(tr('体力 ', 'STA ') + Math.round(state[7]))
      if (mode === 'endurance')
        parts.push(
          tr('胎耗 ', 'Wear ') + Math.round(state[8]) + '%',
          tr('热度 ', 'Heat ') + Math.round(state[9]),
        )
      if (mode === 'knockout')
        parts.push(seats.length - isOut.filter((e) => e.t <= t).length + tr(' 人在赛', ' left'))
    }
    info.textContent = parts.join(' · ')
  }
}
