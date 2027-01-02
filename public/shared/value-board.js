import { tokenHTML } from './token-format.js'
import { english, t } from './locale.js'
import { escHtml as esc, shortModelName, upstreamSource, upstreamVendors } from './model-text.js'
import { matchModelBrand, brandSvg } from '/logos.js'
import { valueRows } from './value-data.js'

const tr = (zh, en) => english ? en : zh
const number = n => n.toLocaleString('en-US')
const reasons = {
  failed: tr('无成功记录', 'No success'),
  missing: tr('用量不全', 'Partial usage'),
  unknown: tr('缺单价', 'No price'),
  free: tr('免费渠道', 'Free route'),
  small: tr('样本较少', 'Small sample'),
  rate: tr('未达标', 'Below target'),
  oneGame: tr('仅参与 1 款游戏', '1 game played'),
  oneComparable: tr('仅 1 款游戏可比', '1 game qualifies'),
  peers: tr('缺少同类对照', 'No peer route'),
}
const headings = {
  name: t('模型'), value: tr('性价比', 'Value'), rate: tr('执行成功率', 'Success'),
  latency: tr('平均耗时', 'Avg time'), tokens: tr('Token / 成功', 'Tok / pass'), price: tr('估价 ¥ / 百次', 'Est. ¥ / 100'),
  calls: tr('成功 / 调用', 'Pass / calls'),
}
const providers = { openai: 'OpenAI', gemini: 'Google AI Studio', openrouter: 'OpenRouter', flyingrtx: 'FlyingRTX' }

function route(key) {
  const [provider, raw] = key.split('|')
  const source = provider === 'flyingrtx' && upstreamSource(raw)
  return source ? t(upstreamVendors.get(source)?.[1] || source) : providers[provider] || provider
}

const rules = tr(
  '合并统计近 7 天公开对局和真人房间的调用，仅计已完结对局，按模型与渠道分组。每条调用记录算一次尝试。格式无效、截断、请求失败、降级均计失败，跳过旁听取消、棋桌表情和未请求模型的回合。成功以游戏校验为准，缺少校验结果的旧房间按请求是否报错统计。平均耗时仅统计有正耗时记录的成功调用。',
  'Calls in the last 7 days from completed public and player-room matches, grouped by route. A pass requires game acceptance. Older rooms without validation records use request status. Invalid, truncated, failed and fallback attempts count against it. Cancelled listeners, table reactions and non-model turns are excluded. Average time uses successful calls with a positive duration.',
) + ' ' + tr(
  '每次成功分摊失败消耗。费用按站内参考价、平均输入长度与已报缓存估算。* 表示部分调用缺用量，均值只用已报记录。',
  'Reported failures contribute to tokens and estimated cost per pass. Estimates use listed rates, mean prompt length and reported cache reads. * Partial usage, averages use metered records only.',
) + ' ' + tr(
  '入榜需达到所选成功率，至少 50 次、2 局，成功用量完整且整体覆盖 ≥95%。同游戏至少两个付费渠道各 ≥30 次，以每次成功的 Token 和费用中位数为基准，两项基准与自身之比取几何平均。总榜至少两个可比游戏，按调用数加权取几何平均。倍数越高越好。',
  'Ranking needs 50 attempts, 2 matches, the selected success rate, all passes metered and ≥95% coverage. For each game with at least two metered paid routes of 30+ attempts, divide median tokens and price per pass by this route’s figures and take the geometric mean. Overall needs two qualifying games and uses the attempt-weighted geometric mean. Higher is better.',
)

function draw(row, max) {
  const { name, value, provider, calls, ok, rate, tokens, price, matches } = row
  const partial = row.metered < calls ? '*' : ''
  const count = number(ok) + ' / ' + number(calls)
  const score = value ? `<span><i style="width:${100 * value / max}%"></i></span><b>${value.toFixed(2)}×</b>` : reasons[row.reason]
  const label = [name, provider, number(matches)].filter(Boolean).join(' · ') + tr(' 局', ' matches')
  return `<tr class="lv-row${value ? ' lv-ranked' : ''}">
    <td class="lv-name" title="${esc(label)}"><div>
      ${brandSvg(matchModelBrand(name), 'model-logo')}
      <div><bdi translate="no">${esc(name)}</bdi><small>${provider ? esc(provider) + ' · ' : ''}${matches}${tr(' 局', ' matches')}</small></div>
    </div><small class="lv-mobile">${score}</small></td>
    <td class="lv-value">${value ? `<div>${score}</div>` : score}</td>
    <td class="lv-rate"><strong>${(rate * 100).toFixed(2)}%</strong>
      <span><i style="width:${100 * rate}%"></i></span><small class="lv-mobile">${ok}/${calls}</small></td>
    <td class="lv-latency" title="${tr('成功调用计时样本', 'Timed successes')} ${number(row.timed)} / ${number(ok)}">${row.latency == null ? '—' : row.latency < 1 ? Math.round(row.latency * 1000) + ' ms' : row.latency.toFixed(2) + ' s'}</td>
    <td class="lv-tokens">${tokens == null ? '—' : tokenHTML(Math.round(tokens)) + partial}</td>
    <td class="lv-price">${price == null ? '—' : price === 0 ? tr('免费', 'Free') : price.toFixed(4) + partial}</td>
    <td class="lv-calls" title="${tr('已报用量', 'Metered')} ${number(row.metered)} / ${number(calls)}">${count}</td>
  </tr>`
}

export function valueBoard(data, titles, normalize) {
  const byGame = new Map()
  let minimum = 98
  function rowsFor(game) {
    if (!byGame.has(game)) {
      const rows = valueRows(data, game, minimum)
      for (const row of rows) {
        row.name = shortModelName(row.model)
        row.provider = data.public ? '' : route(row.model)
        row.search = normalize(data.public ? row.name : [row.name, row.provider, row.model].join(' '))
      }
      byGame.set(game, rows)
    }
    return byGame.get(game)
  }
  let sort = 'value', direction = -1
  return {
    count: game => rowsFor(game).length,
    render(panel, game, query) {
      const rows = rowsFor(game)
      const list = rows.filter(row => row.search.includes(query))
      if (!list.length) {
        const message = rows.length ? t('没有匹配的模型') : tr('近 7 天暂无已完结对局的模型调用', 'No model calls from completed matches in the last 7 days')
        panel.innerHTML = `<p class="lb-empty" role="status">${message}</p>`
        return
      }
      list.sort((a, b) => {
        if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null)
        return direction * (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort])
      })
      const heads = Object.entries(headings).map(([key, title]) => {
        const order = direction === 1 ? 'ascending' : 'descending'
        return `<th scope="col" class="lv-${key}" ${sort === key ? 'aria-sort="' + order + '"' : ''}>
          <button type="button" data-order="${key}">${title}<i aria-hidden="true"></i></button></th>`
      })
      const calls = list.reduce((n, r) => n + r.calls, 0)
      const max = rows[0].value
      const target = tr('成功率', 'Success')
      panel.innerHTML = `<div class="lv-info">
        <span>${tr('近 7 天', '7 days')} · ${number(calls)} ${tr('次调用', 'calls')}</span>
        <label>${target}<select aria-label="${tr('入榜成功率', 'Minimum success rate')}">
          ${[90, 95, 98, 99, 100].map(n => `<option value="${n}" ${n === minimum ? 'selected' : ''}>≥ ${n}%</option>`).join('')}
        </select></label>
        <button type="button" aria-expanded="false" aria-controls="lv-rules">${tr('计分规则', 'Method')}</button>
      </div><p id="lv-rules" hidden>${rules}</p>
      <table class="lb-table lv-table" aria-label="${esc(titles.get(game))} · ${headings.value}">
        <thead><tr>${heads.join('')}</tr></thead>
        <tbody>${list.map(row => draw(row, max)).join('')}</tbody></table>`
    },
    change(event, render) {
      if (!event.target.matches('.lv-info select')) return
      minimum = Number(event.target.value)
      byGame.clear()
      if (sort !== 'latency') {
        sort = 'value'
        direction = -1
      }
      render()
      event.currentTarget.querySelector('select').focus({ preventScroll: true })
    },
    click(event, render) {
      const info = event.target.closest('.lv-info button')
      if (info) {
        const rules = event.currentTarget.querySelector('#lv-rules')
        rules.hidden = !rules.hidden
        info.setAttribute('aria-expanded', String(!rules.hidden))
        return
      }
      const button = event.target.closest('[data-order]')
      if (!button) return
      const key = button.dataset.order
      direction = key === sort ? -direction : ['name', 'price', 'tokens', 'latency'].includes(key) ? 1 : -1
      sort = key
      const panel = event.currentTarget
      render()
      panel.querySelector(`[data-order="${key}"]`).focus({ preventScroll: true })
    },
  }
}
