import { brandSvg } from '../../logos.js'
import { names } from './board.js'
import { actorName, identity, portraitCanvas } from './cast.js'
import { escHtml as esc, describeModel, shortModelName } from '/shared/providers-modal.js'

const $ = (id) => document.getElementById(id)
const seats = Object.keys(names)

export function effortText(model, profiles, saved) {
  if (saved === 'forced') return '唯一走法'
  if (model === 'local') return '本地策略'
  const [provider, name] = model.split('|')
  const config = profiles?.[provider]?.options?.[name]
  const mode = saved || (config?.mode === 'on' ? config.effort : config?.mode)
  const level = { low: '低', medium: '中', high: '高', max: '极高', off: '关', auto: '自动' }[mode]
  return level ? '思考 · ' + level : '强度未记录'
}

function route(e) {
  const to = e.path.at(-1)
  const destination = e.enemy
    ? names[e.enemy] + '军'
    : to >= 120
      ? '中央'
      : names[seats[Math.floor(to / 30)]] + '方阵地'
  return '第 ' + e.turn + ' 步 · ' + (e.enemy ? '进攻' : '前往') + destination + ' · ' + e.outcome
}

function streamText(text) {
  return String(text || '')
    .replace(/^[A-J]\s*(?:[|｜]|$)/, '')
    .trim()
}

export function createInsights(changeModel) {
  let key = '',
    after = 0,
    seen = -1,
    data,
    calls = []
  const models = {}
  const list = $('rail-list')
  list.innerHTML = seats
    .map(
      (s) => `<article data-side="${s}">
    <div class="seat-face" aria-hidden="true"></div>
    <div class="seat-name"><b>${names[s]}军</b><span></span><strong></strong></div>
    <div class="seat-meta"><span></span><time></time></div>
    <button class="swap" title="换模型" aria-label="${names[s]}军换模型" hidden>
      <svg viewBox="0 0 24 24"><path d="M3 7h17l-4-4M21 17H4l4 4"/></svg>
    </button>
    <button class="read" aria-label="${names[s]}军思考记录" title="查看思考记录"><p></p></button>
  </article>`,
    )
    .join('')

  // The owner ledger is separate from public match frames. Never reuse it after
  // a role change, and do not let a later decision appear while scrubbing back.
  async function sync(api, status, match, turn) {
    const next = match.id + ':' + status.ownerView
    if (next !== key) {
      key = next
      after = 0
      seen = -1
      calls = []
      $('notes').close()
    }
    if (!status.ownerView || !turn || seen >= turn) return
    const result = await api(`calls?id=${match.id}&after=${after}`)
    if (key !== next) return
    calls.push(...result.rows)
    after = calls.at(-1)?.seq || after
    seen = turn
  }

  function info(s) {
    const { st, status, match, following } = data
    const p = st.players[s]
    const live = following && st.turn === match.latest && !st.result
    const event = st.log.find((e) => e.seat === s)
    const rows = calls.filter((r) => r.seat === s && r.turn <= st.turn)
    const report = p.report
    const call = rows.at(-1)
    const model = live ? match.config.models[s] : report?.model || call?.model || match.config.models[s]
    const thinking = live && status.busy && st.active === s
    const stream = thinking && status.streams?.[s]
    const pending = stream && stream.turn === st.turn + 1
    const updated = report?.turn || event?.turn || call?.turn
    const latest = call?.turn === updated && call?.model === model ? call : null
    const first = pending ? streamText(stream.thought) : ''
    const saved =
      live && (pending || model !== report?.model)
        ? status.efforts?.[s]
        : report?.effort || (live ? status.efforts?.[s] : null)
    const failed = !thinking && !!(latest?.failed || (report?.model === model && report?.source === 'fallback'))
    let text = latest?.thought || report?.text || (event ? route(event) : '')
    if (failed && report?.text) text = report.text
    if (pending) text = first || '正在评估走法…'
    else if (live && (report || call) && (report || call).model !== model) text = '模型已更换，等待行动'
    else if (!text) text = !match.latest ? (s === st.active ? '首手' : '待命') : '尚未行动'
    const stamp = !p.alive
      ? '已出局'
      : thinking
        ? stream?.done
          ? '已决策'
          : '思考中'
        : failed
          ? '本地接管'
          : updated
            ? '第 ' +
              updated +
              ' 步' +
              (latest?.seconds && model !== 'local' ? ' · ' + Number(latest.seconds).toFixed(1) + 's' : '')
            : ''
    return {
      model,
      rows,
      report,
      pending,
      text,
      stamp,
      failed,
      effort: effortText(model, live ? status.profiles : null, saved),
    }
  }

  function render(st, status, match, following) {
    data = { st, status, match, following }
    for (const [i, s] of seats.entries()) {
      const el = list.children[i]
      const { model, pending, text, stamp, effort, failed } = info(s)
      models[s] = model
      const id = identity(s, model, status.models[model])
      const name =
        model === 'local' ? actorName(id) : shortModelName(describeModel(model, status.models, status.profiles).model)
      const label = model + ':' + name + ':' + id
      if (el.dataset.person !== label) {
        el.dataset.person = label
        const face = el.querySelector('.seat-face')
        face.dataset.id = id
        if (id) face.innerHTML = portraitCanvas(id)
        else face.textContent = name.slice(0, 1).toUpperCase()
        el.querySelector('.seat-name span').innerHTML = brandSvg(id, 'seat-brand', 'currentColor')
        const title = el.querySelector('strong')
        title.textContent = name
        title.title = name
      }
      const active = s === st.active && !st.result
      el.classList.toggle('acting', active)
      el.classList.toggle('out', !st.players[s].alive)
      el.classList.toggle('receiving', !!pending)
      el.classList.toggle('failed', !!failed)
      el.classList.toggle('won', !!st.winner?.split(',').includes(s))
      el.querySelector('.seat-meta span').textContent = effort
      const time = el.querySelector('time')
      time.textContent = stamp
      time.title = stamp
      const swap = el.querySelector('.swap')
      swap.hidden = status.spectator || !following || !!match.result
      swap.disabled = status.running || status.busy
      swap.title = swap.disabled ? '暂停并等待当前决策完成后换模型' : '换模型'
      const line = el.querySelector('p')
      if (line.textContent !== text) {
        line.textContent = text
        line.scrollTop = pending ? line.scrollHeight : 0
      }
    }
    if ($('notes').open) showNotes($('notes').dataset.side)
  }

  function showNotes(s) {
    const { rows, report, text, pending, model } = info(s)
    const dialog = $('notes')
    const records = rows
      .slice()
      .reverse()
      .map((r) => [r.turn, r.thought || '未返回文字', r.model])
    if (report && !rows.some((r) => r.turn === report.turn)) records.unshift([report.turn, report.text, report.model])
    for (const move of data.st.log) {
      if (move.seat === s && !records.some(([turn]) => turn === move.turn)) {
        records.push([move.turn, move.report?.text || route(move), move.report?.model])
      }
    }
    records.sort((a, b) => b[0] - a[0])
    if (pending) records.unshift([data.st.turn + 1, text, model])
    const html = records
      .map(
        ([turn, body, model]) =>
          `<section><b>第 ${turn} 步 ${esc(model && model !== 'local' ? shortModelName(model.split('|').at(-1)) : model === 'local' ? '本地策略' : '')}</b><p>${esc(body)}</p></section>`,
      )
      .join('')
    if (!dialog.open || dialog.dataset.side !== s) {
      dialog.dataset.side = s
      const name = list.querySelector('[data-side="' + s + '"] strong').textContent
      $('notes-title').textContent = names[s] + '军 · ' + name
      $('notes-list').scrollTop = 0
      dialog.showModal()
    }
    const markup = html || '<p>暂无行动记录</p>'
    if ($('notes-list').innerHTML !== markup) $('notes-list').innerHTML = markup
  }

  list.onclick = (e) => {
    const el = e.target.closest('article')
    if (!el || !data) return
    if (e.target.closest('.swap')) changeModel(el.dataset.side)
    else showNotes(el.dataset.side)
  }
  $('notes-close').onclick = () => $('notes').close()
  $('notes').onclick = (e) => {
    if (e.target === $('notes')) $('notes').close()
  }
  return { render, sync, model: (s) => models[s] }
}
