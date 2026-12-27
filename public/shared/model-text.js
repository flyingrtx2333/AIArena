// Model names and escaping are also used on public pages without the editor.
export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const MODEL_TAG_RE = /^(?:\d[\w.-]*|q\d[\w.-]*|fp\d+|bf\d+|int\d+|latest|free|beta|alpha|nitro|online|exacto|thinking|extended|floor|instruct|chat|base|it)$/i
const UPSTREAM_PREFIX_RE = /^[a-z]+(?:_[a-z0-9]+)*$/

export function shortModelName(label) {
  const s = String(label || '本地启发式').trim()
  const noPipe = s.includes('|') ? s.split('|').pop() : s
  const afterSlash = (noPipe.includes('/') ? noPipe.split('/').pop() : noPipe).trim()
  const colon = afterSlash.indexOf(':')
  if (colon <= 0) return afterSlash
  const left = afterSlash.slice(0, colon)
  const right = afterSlash.slice(colon + 1)
  if (UPSTREAM_PREFIX_RE.test(left) && right && !MODEL_TAG_RE.test(right)) {
    return right
  }
  return afterSlash
}
