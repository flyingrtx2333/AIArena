import { thinkingLabel } from '/shared/thinking.js'
import { brandSvg } from '../../logos.js'
import { names } from './board.js'
import { readOpening } from './tactics.js'
import { actorName, identity, portraitCanvas, thinkingTime } from './cast.js'
import { escHtml as esc, describeModel, shortModelName } from '/shared/providers-modal.js'

const $ = (id) => document.getElementById(id)
const seats = Object.keys(names)

function effortText(model, profiles, saved) {
  if (/^军长[0-9]+[.][0-9]+$/.test(saved)) return saved
  if (saved === 'forced') return '唯一走法'
  if (model === 'local') return '本地策略'
  const level = thinkingLabel(model, profiles, saved)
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

function deploymentError(call) {
  if (call?.failed === 'EmptyReply · 布阵未完成') {
    return call.output_tokens && call.output_tokens === call.reasoning_tokens
      ? '推理过长，未返回阵型'
      : '模型未返回阵型'
  }
  if (call?.failed === 'ValueError · 布阵未完成') return '阵型或换位不合法'
  return call?.failed || '布阵未通过'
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
    const next = match.id + ':' + status.ownerView + ':' + !!match.result
    if (next !== key) {
      key = next
      after = 0
      seen = -1
      calls = []
      $('notes').close()
    }
    if (!status.ownerView || (seen >= turn && calls.length >= match.usage.count)) return
    const result = await api(`calls?id=${match.id}&after=${after}`)
    if (key !== next) return
    calls.push(...result.rows)
    after = calls.at(-1)?.seq || after
    seen = turn
  }

  function info(s) {
    const { st, status, match, following, opening } = data
    const p = st.players[s]
    const live = following && st.turn === match.latest && !st.result
    const engine = match.config.decisionEngine
    const layout = st.layoutEngines?.[s] || match.config.layoutEngine
    const event = st.log.find((e) => e.seat === s)
    // Reactions count toward usage, but are never a move or a failed move.
    const rows = calls.filter((r) => r.seat === s && r.turn <= st.turn &&
      r.purpose !== 'reaction' && r.thought !== '棋桌反应')
    const report = p.report
    const call = rows.at(-1)
    const model = live ? match.config.models[s] : report?.model || call?.model || match.config.models[s]
    const deployment = live && st.phase === 'deploy' && status.deployment
    const ready = deployment && deployment.ready.includes(s)
    const retry = deployment && deployment.failed.includes(s)
    const thinking = live && status.busy && !status.briefing && (deployment ? !ready && !retry : st.active === s)
    const stream = (thinking || deployment) && status.streams?.[s]
    const pending = stream && stream.turn === (deployment ? 0 : st.turn + 1)
    const updated = report?.turn ?? event?.turn ?? call?.turn
    const latest = call?.turn === updated && (engine || call?.model === model) ? call : null
    const first = pending ? streamText(stream.thought) : ''
    const saved =
      live && (pending || model !== report?.model)
        ? status.efforts?.[s]
        : report?.effort || (live ? status.efforts?.[s] : null)
    const failed = deployment
      ? retry
      : !thinking && !!((latest?.turn && latest.failed) || (report?.model === model && report?.source === 'fallback'))
    let text = latest?.reason || latest?.thought || report?.text || (event ? route(event) : '')
    if (failed && report?.text) text = report.text
    if (deployment) {
      if (retry) text = deploymentError(stream?.failed ? stream : latest)
      else if (ready) text = first || latest?.thought || '阵型已锁定'
      else text = first || (thinking ? '正在推演阵型…' : '等待布阵')
    } else if (pending) text = first || '正在评估走法…'
    else if (!engine && live && (report || call) && (report || call).model !== model) text = '模型已更换，等待行动'
    else if (!text) text = !match.latest ? (s === st.active ? '首手' : '待命') : '尚未行动'
    if (!deployment && !pending && report?.turn === 0 && report.model === model) {
      const visible = !$('perspective').value || $('perspective').value === s
      if (!visible) text = '暗棋视角 · 阵型隐藏'
      else if (layout) text = layout + ' 布阵完成'
      else if (!opening) text = '等待行军'
      else if (!latest?.thought || model === 'local') {
        const defense = readOpening(opening, s, 'mines')
        const attack = readOpening(opening, s, 'force')
        if (defense && attack) {
          const goals = [defense.intent, attack.intent].filter(Boolean)
          text = goals.length
            ? '自述「' + goals.join(' ') + '」'
            : defense.title + '。' + attack.title + '。' + attack.reason
        }
      }
    }
    const elapsed = latest?.seconds
      ? engine ? ' · ' + Math.round(latest.seconds * 1000) + 'ms'
        : model !== 'local' ? ' · ' + Number(latest.seconds).toFixed(1) + 's' : ''
      : ''
    const stamp = deployment
      ? ready
        ? '已就绪'
        : retry
          ? '待重试'
          : thinking
            ? '布阵中'
            : ''
      : !p.alive
        ? '已出局'
        : thinking
          ? stream?.done
            ? '已决策'
            : pending && stream.started
              ? thinkingTime(Math.max(0, Math.floor(Date.now() / 1000 - stream.started)))
              : '思考中'
          : failed
            ? '本地接管'
            : updated
              ? '第 ' + updated + ' 步' + elapsed
              : updated === 0
                ? '已布阵'
                : ''
    return {
      model,
      thinking,
      ready,
      rows,
      report,
      pending,
      text,
      stamp,
      failed,
      effort: engine ? layout + ' 布阵 · ' + engine + ' 走棋'
        : saved === 'forced' ? '唯一走法'
        : live && status.decisionEngine ? [status.decisionEngine, layout].filter(Boolean).join(' · ')
        : effortText(model, live ? status.profiles : null, saved),
    }
  }

  function render(st, status, match, following, opening) {
    data = { st, status, match, following, opening }
    for (const [i, s] of seats.entries()) {
      const el = list.children[i]
      const { model, pending, text, stamp, effort, failed, thinking, ready } = info(s)
      models[s] = model
      const id = identity(s, model, status.models[model])
      const engine = match.config.decisionEngine
      const name = model === 'local' ? engine || actorName(id)
        : (engine ? '聊天 · ' : '') + shortModelName(describeModel(model, status.models, status.profiles).model)
      const label = model + ':' + name + ':' + id
      if (el.dataset.person !== label) {
        el.dataset.person = label
        const face = el.querySelector('.seat-face')
        face.dataset.id = id
        if (id) face.innerHTML = portraitCanvas(id)
        else face.textContent = name.slice(0, 1).toUpperCase()
        el.querySelector('.seat-name span').innerHTML = engine && model === 'local' ? '' : brandSvg(id, 'seat-brand', 'currentColor')
        const title = el.querySelector('strong')
        title.textContent = name
        title.title = name
        const read = el.querySelector('.read')
        read.title = engine ? '查看决策记录' : '查看思考记录'
        read.setAttribute('aria-label', names[s] + '军' + (engine ? '决策记录' : '思考记录'))
      }
      const active = thinking || (s === st.active && !st.result)
      el.classList.toggle('deployed', !!ready)
      el.classList.toggle('acting', active)
      el.classList.toggle('out', !st.players[s].alive)
      el.classList.toggle('receiving', !!pending && !!thinking)
      el.classList.toggle('failed', !!failed)
      el.classList.toggle('won', !!st.winner?.split(',').includes(s))
      el.querySelector('.seat-meta span').textContent = effort
      const time = el.querySelector('time')
      time.textContent = stamp
      time.title = stamp
      const swap = el.querySelector('.swap')
      swap.hidden = (!!status.decisionEngine && !engine) || status.spectator || !following || !!match.result
      swap.disabled = status.running || status.busy
      const action = engine ? '换聊天 AI' : '换模型'
      swap.title = swap.disabled ? '暂停并等待当前决策完成后' + action : action
      swap.setAttribute('aria-label', names[s] + '军' + action)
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
      .map((r) => [r.turn, r.reason || r.thought || '未返回文字', r.model])
    if (report && !rows.some((r) => r.turn === report.turn)) records.unshift([report.turn, report.text, report.model])
    for (const move of data.st.log) {
      if (move.seat === s && !records.some(([turn]) => turn === move.turn)) {
        records.push([move.turn, move.report?.text || route(move), move.report?.model])
      }
    }
    records.sort((a, b) => b[0] - a[0])
    if (pending) records.unshift([data.st.phase === 'deploy' ? 0 : data.st.turn + 1, text, model])
    const html = records
      .map(
        ([turn, body, model]) =>
          `<section><b>${turn ? '第 ' + turn + ' 步' : '布阵'} ${esc((turn ? data.match.config.decisionEngine : data.match.config.layoutEngine) || (model && model !== 'local' ? shortModelName(model.split('|').at(-1)) : model === 'local' ? '本地策略' : ''))}</b><p>${esc(body)}</p></section>`,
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
