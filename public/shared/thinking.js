import { routeKey } from './model-names.js'
const labels = {
  off: '关', auto: '自动', on: '开启', minimal: '最低', low: '低',
  medium: '中', high: '高', xhigh: '极高', max: '最高',
}

export function reasoningNote(profile, model, mode, effort) {
  const level = profile?.reasoning?.[model]
  const saved = profile?.options?.[model]
  if (!labels[level] || mode !== (saved?.mode || 'auto') || effort !== (saved?.effort || 'low')) return ''
  if (mode === 'off') return level === 'off' ? '' : '强制推理 · ' + labels[level]
  if (level === 'auto') return '平台默认'
  if (level === 'on') return '仅支持开关'
  return level === effort ? '' : '实际档位 · ' + labels[level]
}

export function thinkingLabel(key, profiles, recorded) {
  const [vendor, model] = routeKey(key).split('|')
  const profile = profiles?.[vendor]
  const cfg = profile?.options?.[model]
  const level = recorded || profile?.reasoning?.[model] || (cfg?.mode === 'on' ? cfg.effort : cfg?.mode)
  return labels[level]
}

export function thinkingBadge(key, profiles, tokens) {
  const label = thinkingLabel(key, profiles)
  const [vendor, model] = routeKey(key).split('|')
  const cfg = profiles?.[vendor]?.options?.[model]
  const measured = Number.isFinite(tokens) && tokens >= 0
  const active = tokens > 0 || (label && label !== labels.off)
  const base = label === labels.off && tokens > 0 ? '隐式思考' : label ? `思考 · ${label}` : '思考'
  const details = []
  if (cfg && labels[cfg.mode]) {
    const effort = cfg.mode !== 'off' && labels[cfg.effort]
    details.push(`模型中心 · ${labels[cfg.mode]}${effort ? `（${effort}）` : ''}`)
  }
  if (label) details.push(`当前策略 · ${label}`)
  details.push(measured ? `最近一次思考用量 · ${tokens} tok` : '尚未返回思考用量')
  return {
    cls: active ? 'on' : 'off',
    text: measured ? `${base} · ${tokens} tok` : label ? base : '思考 · 未记录',
    title: details.join('\n'),
  }
}
