// Model names and escaping are also used on public pages without the editor.
export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function modelId(key) {
  key = key.replace(/:(?:free|floor|nitro|exacto|online|tee|batch)$/i, '')
  return key.replace(/:(?:latest|\d+(?:\.\d+)?[bm]\b.*)$/i, '').split(/[|/:]/).pop().trim()
}

// Count provider endpoints once even when several actors use the same one.
export function cloudModelCount(models) {
  return Object.keys(models).filter(key => /^[^@|]+[|]/.test(key)).length
}

const MODEL_TAG_RE = /^(?:\d[\w.-]*|q\d[\w.-]*|fp\d+|bf\d+|int\d+|latest|free|beta|alpha|nitro|online|exacto|thinking|extended|floor|tee|batch|instruct|chat|base|it)$/i
const UPSTREAM_PREFIX_RE = /^[a-z]+(?:_[a-z0-9]+)*$/

export const upstreamVendors = new Map([
  ['tencent_tokenhub', ['tencent', '腾讯云 TokenHub']],
  ['volcengine_ark', ['volcengine', '火山方舟']],
  ['dashscope', ['bailian', '阿里百炼']],
  ['deepseek_official', ['deepseek', 'DeepSeek 官方']],
  ['openai_official', ['openai', 'OpenAI']],
  ['workbuddy_4080', ['workbuddy', 'WorkBuddy 4080']],
  ['nvidia', ['nvidia', 'NVIDIA']],
  ['zhipu', ['zhipu', '智谱']],
])

export function upstreamSource(id) {
  const colon = id.indexOf(':')
  if (colon <= 0) return ''
  const left = id.slice(0, colon)
  const right = id.slice(colon + 1)
  return UPSTREAM_PREFIX_RE.test(left) && right && !MODEL_TAG_RE.test(right) ? left : ''
}

export function shortModelName(label) {
  const s = String(label || '本地启发式').trim()
  const noPipe = s.includes('|') ? s.split('|').pop() : s
  const afterSlash = (noPipe.includes('/') ? noPipe.split('/').pop() : noPipe).trim()
  const source = upstreamSource(afterSlash)
  return source ? afterSlash.slice(source.length + 1) : afterSlash
}
