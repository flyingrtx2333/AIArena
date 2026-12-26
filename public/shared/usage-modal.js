import { escHtml, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US')
}

function fmtSec(n) {
  const v = Number(n || 0)
  return v >= 10 ? `${v.toFixed(1)}s` : `${v.toFixed(2)}s`
}

function modelLabel(models, key) {
  if (!key || key === 'local') return '本地启发式'
  return models?.[key] || key
}

/**
 * Reusable AI Token Usage modal shared by Tetris Arena and Tank Arena.
 */
export function createUsageModal({ seatColors = {} } = {}) {
  let root = document.getElementById('shared-usage-modal')
  if (!root) {
    root = document.createElement('div')
    root.id = 'shared-usage-modal'
    root.className = 'ar-modal'
    root.hidden = true
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-modal', 'true')
    root.setAttribute('aria-label', 'AI 调用与 Token 消耗')
    document.body.appendChild(root)
  }

  let scope = 'current'
  let ctx = { match: null, matches: [], calls: [], models: {} }

  function aggregateCurrent() {
    const calls = ctx.calls || []
    let input = 0
    let output = 0
    let reasoning = 0
    let cached = 0
    let failed = 0
    let missing = 0
    let seconds = 0
    const bySeat = new Map()

    for (const r of calls) {
      const seat = r.seat || '?'
      const key = r.model || 'local'
      const inT = Number.isInteger(r.input_tokens) ? r.input_tokens : null
      const outT = Number.isInteger(r.output_tokens) ? r.output_tokens : null
      const reaT = Number.isInteger(r.reasoning_tokens) ? r.reasoning_tokens : 0
      const caT = Number.isInteger(r.cached_tokens) ? r.cached_tokens : 0
      const sec = Number(r.seconds || 0)

      if (inT !== null) input += inT
      if (outT !== null) output += outT
      reasoning += reaT
      cached += caT
      seconds += sec
      if (r.failed) failed += 1
      if (key !== 'local' && (inT === null || outT === null)) missing += 1

      if (!bySeat.has(seat)) {
        bySeat.set(seat, {
          seat,
          model: key,
          count: 0,
          failed: 0,
          input: 0,
          output: 0,
          reasoning: 0,
          cached: 0,
          missing: 0,
          seconds: 0,
        })
      }
      const s = bySeat.get(seat)
      s.model = key
      s.count += 1
      if (r.failed) s.failed += 1
      if (inT !== null) s.input += inT
      if (outT !== null) s.output += outT
      s.reasoning += reaT
      s.cached += caT
      if (key !== 'local' && (inT === null || outT === null)) s.missing += 1
      s.seconds += sec
    }

    return {
      count: calls.length,
      failed,
      input,
      output,
      reasoning,
      cached,
      tokens: input + output,
      missing,
      seconds,
      seats: [...bySeat.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output) || a.seat.localeCompare(b.seat)),
    }
  }

  function aggregateAll() {
    const matches = ctx.matches || []
    let count = 0
    let failed = 0
    let input = 0
    let output = 0
    let reasoning = 0
    let cached = 0
    let missing = 0
    let seconds = 0

    for (const m of matches) {
      const u = m.usage || {}
      count += Number(u.count || 0)
      failed += Number(u.failed || 0)
      input += Number(u.input || 0)
      output += Number(u.output || 0)
      reasoning += Number(u.reasoning || 0)
      cached += Number(u.cached || 0)
      missing += Number(u.missing || 0)
      seconds += Number(u.seconds || 0)
    }

    return {
      count,
      failed,
      input,
      output,
      reasoning,
      cached,
      tokens: input + output,
      missing,
      seconds,
      matches,
    }
  }

  function render() {
    const m = ctx.match
    const matches = ctx.matches || []
    const models = ctx.models || {}
    const stats = scope === 'all' ? aggregateAll() : aggregateCurrent()
    const avgSec = stats.count > 0 ? stats.seconds / stats.count : 0

    let detailHtml = ''
    if (scope === 'current') {
      const maxTok = Math.max(1, ...stats.seats.map((s) => s.input + s.output))
      const seatRows = stats.seats.length
        ? stats.seats
            .map((s) => {
              const lbl = modelLabel(models, s.model)
              const tot = s.input + s.output
              const pct = Math.max(2, Math.round((tot / maxTok) * 100))
              const dotCol = seatColors[s.seat] || '#38bdf8'
              const icon = s.model === 'local' ? '<span>⚡</span>' : modelLogoSvg(lbl)
              const seatAvg = s.count > 0 ? s.seconds / s.count : 0
              return `
                <tr>
                  <td>
                    <div class="um-model-cell">
                      <i class="mh-seat-dot" style="background:${escHtml(dotCol)}"></i>
                      <strong>${escHtml(m?.names?.[s.seat] || s.seat)}</strong>
                      ${icon}
                      <span title="${escHtml(lbl)}">${escHtml(shortModelName(lbl))}</span>
                    </div>
                  </td>
                  <td class="num">${s.count}${s.failed ? ` <span class="um-err">(${s.failed}败)</span>` : ''}</td>
                  <td class="num">${s.input ? fmtNum(s.input) : s.missing ? '—' : '0'}</td>
                  <td class="num">${s.cached ? `${fmtNum(s.cached)} (${s.input ? Math.round((s.cached / s.input) * 100) : 0}%)` : '0'}</td>
                  <td class="num">${s.output ? fmtNum(s.output) : s.missing ? '—' : '0'}</td>
                  <td class="num">
                    <div class="um-tot-wrap">
                      <span>${tot ? fmtNum(tot) : s.missing ? '未返回' : '0'}</span>
                      <span class="um-bar"><i style="width:${tot ? pct : 0}%;background:${escHtml(dotCol)}"></i></span>
                    </div>
                  </td>
                  <td class="num">${fmtSec(seatAvg)}</td>
                </tr>`
            })
            .join('')
        : '<tr><td colspan="7" class="um-empty">本局暂无 AI 调用记录</td></tr>'

      const recent = (ctx.calls || []).slice(-40).reverse()
      const callItems = recent.length
        ? recent
            .map((r) => {
              const lbl = modelLabel(models, r.model)
              const dotCol = seatColors[r.seat] || '#38bdf8'
              const hasTok = Number.isInteger(r.input_tokens) || Number.isInteger(r.output_tokens)
              const cacheSuffix =
                Number.isInteger(r.cached_tokens) && r.cached_tokens > 0
                  ? `(缓${fmtNum(r.cached_tokens)})`
                  : ''
              const tokText =
                r.model === 'local'
                  ? '本地'
                  : hasTok
                    ? `${fmtNum(r.input_tokens)}${cacheSuffix} → ${fmtNum(r.output_tokens)}`
                    : '未返回'
              return `
                <div class="um-call-row">
                  <span class="um-call-turn">#${r.turn}</span>
                  <span class="um-call-seat"><i class="mh-seat-dot" style="background:${escHtml(dotCol)}"></i>${escHtml(m?.names?.[r.seat] || r.seat)}</span>
                  <span class="um-call-model" title="${escHtml(lbl)}">${escHtml(shortModelName(lbl))}</span>
                  <span class="um-call-tok">${tokText}</span>
                  <span class="um-call-sec">${fmtSec(r.seconds)}</span>
                  <span class="um-call-st ${r.failed ? 'err' : 'ok'}" title="${escHtml(r.failed || 'OK')}">${r.failed ? '降级' : 'OK'}</span>
                </div>`
            })
            .join('')
        : '<div class="um-empty">暂无明细</div>'

      detailHtml = `
        <div class="um-section-title">席位消耗分布</div>
        <div class="um-table-wrap">
          <table class="um-table">
            <thead>
              <tr>
                <th>席位 / 模型</th>
                <th class="num">调用</th>
                <th class="num">输入</th>
                <th class="num">缓存命中</th>
                <th class="num">输出</th>
                <th class="num">合计 Token</th>
                <th class="num">平均耗时</th>
              </tr>
            </thead>
            <tbody>${seatRows}</tbody>
          </table>
        </div>
        <div class="um-section-title" style="margin-top:14px">最近调用明细（最新 ${recent.length} 条）</div>
        <div class="um-calls">${callItems}</div>
      `
    } else {
      const matchRows = stats.matches.length
        ? stats.matches
            .map((item) => {
              const u = item.usage || {}
              const tok = Number(u.tokens || 0)
              return `
                <tr>
                  <td><strong>#${item.id}</strong> ${item.id === m?.id ? '<span class="um-cur-tag">当前</span>' : ''}</td>
                  <td class="num">${item.latest || 0}</td>
                  <td class="num">${u.count || 0}${u.failed ? ` <span class="um-err">(${u.failed}败)</span>` : ''}</td>
                  <td class="num">${tok ? fmtNum(u.input) : u.missing ? '—' : '0'}</td>
                  <td class="num">${u.cached ? `${fmtNum(u.cached)} (${u.input ? Math.round((u.cached / u.input) * 100) : 0}%)` : '0'}</td>
                  <td class="num">${tok ? fmtNum(u.output) : u.missing ? '—' : '0'}</td>
                  <td class="num"><strong>${tok ? fmtNum(tok) : u.missing ? '未返回' : '0'}</strong></td>
                  <td class="num">${fmtSec(u.seconds || 0)}</td>
                </tr>`
            })
            .join('')
        : '<tr><td colspan="8" class="um-empty">暂无对局记录</td></tr>'

      detailHtml = `
        <div class="um-section-title">各对局消耗汇总</div>
        <div class="um-table-wrap">
          <table class="um-table">
            <thead>
              <tr>
                <th>对局</th>
                <th class="num">回合</th>
                <th class="num">调用</th>
                <th class="num">输入</th>
                <th class="num">缓存命中</th>
                <th class="num">输出</th>
                <th class="num">合计 Token</th>
                <th class="num">总耗时</th>
              </tr>
            </thead>
            <tbody>${matchRows}</tbody>
          </table>
        </div>
      `
    }

    const missingNote = stats.missing
      ? `<span class="um-warn-note">含 ${stats.missing} 次未返回用量</span>`
      : ''

    root.innerHTML = `
      <div class="ar-modal-card wide">
        <div class="ar-modal-head">
          <h3>AI 调用与 Token 消耗</h3>
          <button class="ar-modal-close" data-um="close" aria-label="关闭">×</button>
        </div>
        <div class="ar-modal-body">
          <div class="mh-top">
            <div class="mh-stats">${scope === 'current' ? `当前查看：对局 <strong>#${m?.id || '—'}</strong>` : `累计统计：共 <strong>${matches.length}</strong> 场对局`}</div>
            <div class="mh-filters" role="tablist">
              <button class="mh-filter-btn ${scope === 'current' ? 'active' : ''}" data-um-scope="current">当前对局 (#${m?.id || '—'})</button>
              <button class="mh-filter-btn ${scope === 'all' ? 'active' : ''}" data-um-scope="all">全部历史 (${matches.length} 场)</button>
            </div>
          </div>

          <div class="um-kpis">
            <div class="um-kpi">
              <div class="um-kpi-label">总 Token 消耗</div>
              <div class="um-kpi-val">${fmtNum(stats.tokens)}</div>
              <div class="um-kpi-sub">输入 ${fmtNum(stats.input)} · 输出 ${fmtNum(stats.output)}</div>
              <div class="um-kpi-sub">${stats.input > 0 && stats.cached > 0 ? `缓存命中 ${fmtNum(stats.cached)} (${Math.round((stats.cached / stats.input) * 100)}%)` : '缓存命中 0'}</div>
              ${missingNote}
            </div>
            <div class="um-kpi">
              <div class="um-kpi-label">总调用次数</div>
              <div class="um-kpi-val">${fmtNum(stats.count)}</div>
              <div class="um-kpi-sub">${stats.failed ? `失败 / 降级 ${stats.failed} 次` : '全部成功响应'}</div>
            </div>
            <div class="um-kpi">
              <div class="um-kpi-label">平均耗时</div>
              <div class="um-kpi-val">${fmtSec(avgSec)}</div>
              <div class="um-kpi-sub">累计耗时 ${fmtSec(stats.seconds)}</div>
            </div>
            <div class="um-kpi">
              <div class="um-kpi-label">深度思考 Token</div>
              <div class="um-kpi-val">${fmtNum(stats.reasoning)}</div>
              <div class="um-kpi-sub">${stats.reasoning > 0 ? '已计入推理开销' : '未返回 / 未开启'}</div>
            </div>
          </div>

          ${detailHtml}
        </div>
      </div>
    `

    root.querySelector('[data-um="close"]').onclick = () => (root.hidden = true)
    root.querySelectorAll('[data-um-scope]').forEach((btn) => {
      btn.onclick = () => {
        scope = btn.dataset.umScope
        render()
      }
    })
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) root.hidden = true
  })

  return {
    open(nextCtx) {
      ctx = nextCtx || ctx
      render()
      root.hidden = false
    },
    update(nextCtx) {
      ctx = nextCtx || ctx
      if (!root.hidden) render()
    },
    close() {
      root.hidden = true
    },
  }
}
