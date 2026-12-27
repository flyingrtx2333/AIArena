export { textFor } from './dialogue.js'
import { characterFor, cast } from '../bubble/characters.js'
import { describeModel, escHtml as esc } from '/shared/providers-modal.js'

export const atlas = [
  ['deepseek', 'claude', 'openai', 'gemini', 'hunyuan', 'zhipu'],
  ['qwen', 'grok', 'doubao', 'kimi', 'minimax', 'nvidia'],
  ['mistral', 'meta', 'baichuan', 'cohere', 'yi', 'stepfun'],
]
export const colors = { A: '#74cdec', B: '#ffab63', C: '#e4cbff', D: '#f39ccb' }
const original = { A: 'deepseek', B: 'claude', C: 'openai', D: 'gemini' }
const aliases = { A: '听澜', B: '明焰', C: '霁月', D: '星遥' }
const skins = { ...original }
try {
  const saved = JSON.parse(localStorage.getItem('tiandao.cast'))
  for (const s in skins) if (atlas.flat().includes(saved?.[s])) skins[s] = saved[s]
} catch {}

export function identity(s, key, status) {
  const local = !key || key === 'local'
  const id = !key ? skins[s] : local ? original[s] : characterFor(key, status.models[key]) || original[s]
  const name = local ? cast[id].name : describeModel(key, status.models, status.profiles).model
  return { s, id, name, key, local, alias: aliases[s] }
}

export function portrait(id, detail = false) {
  const i = atlas.flat().indexOf(id)
  const file = `cast-${1 + Math.floor(i / 6)}.webp`
  const small = `url(/games/tiandao/compact/${file})`
  const image = detail ? `image-set(${small} 1x, url(/games/tiandao/${file}) 2x)` : small
  return `<i class="portrait" data-art="${id}" style="background-image:${image};background-position:${(i % 3) * 50}% ${(Math.floor(i / 3) % 2) * 100}%"></i>`
}

export function wardrobe(s, open, redraw) {
  const grid = atlas
    .flat()
    .map(
      (id) =>
        `<button data-choose="${id}" aria-pressed="${skins[s] === id}">${portrait(id)}${esc(cast[id].name)}</button>`,
    )
    .join('')
  const detail = open('选择形象 · ' + s + ' 席', `<div id="wardrobe">${grid}</div>`)
  detail.onclick = (e) => {
    const id = e.target.closest('[data-choose]')?.dataset.choose
    if (!id) return
    const conflict = Object.keys(skins).find((t) => skins[t] === id)
    if (conflict) skins[conflict] = skins[s]
    skins[s] = id
    try {
      localStorage.setItem('tiandao.cast', JSON.stringify(skins))
    } catch {}
    detail.closest('dialog').close()
    redraw()
  }
}
