import { BRAND_META, brandSvg } from '/logos.js'
import { avatars, avatarStyle } from './avatars.js'
import { characters, localCast, routeKey } from './model-names.js'
import { portraitFor } from './portraits.js'
import { escHtml as esc, providerIconSvg } from './providers-modal.js'

// Reserve model portraits first so a human or local stand-in doesn't
// accidentally mirror a selected model. Everyone sees the same lineup.
export function roomPlayers(seats, canManageModels = false) {
  const players = Object.values(seats)
  const brands = players.map((p) => !p.human && p.model !== 'local' && portraitFor(p.avatar || p.model))
  const humanCast = ['baichuan', 'yi', 'stepfun', 'cohere', 'mistral', 'meta']
  const taken = new Set([...brands, ...players.map(p => p.avatar)])
  const free = new Set([...humanCast, ...localCast].filter((art) => !taken.has(art)))
  return Object.fromEntries(
    Object.entries(seats).map(([seat, p], i) => {
      if (!p.human && p.avatar === 'unassigned') {
        return [seat, {...p, art:p.avatar, brand:'', detail:'AI 席位'}]
      }
      // A photo is used on badges only. Animated seats still need a real character sheet.
      const preset = avatars.includes(p.avatar) ? p.avatar : null
      const preferred = p.human ? humanCast[i] : localCast[i]
      const art = preset || brands[i] || (free.has(preferred) ? preferred : free.values().next().value)
      free.delete(art)
      const local = p.model === 'local'
      const masked = !p.human && p.model && !local && (p.model === 'ai' || Object.hasOwn(characters, p.model))
      const detail = p.human ? '' : !p.model ? '待选模型' : local ? (canManageModels ? '本地模拟' : 'AI 选手') : masked ? (p.model === 'openai' ? 'GPT' : p.model === 'mimo' ? '小米 MiMo' : BRAND_META[p.model]?.label || 'AI 选手') : routeKey(p.model)
      return [seat, { ...p, art, brand: local ? art : preset || brands[i], detail }]
    }),
  )
}

export function portrait(p) {
  return `<i class="portrait" aria-hidden="true" style="${avatarStyle(p.avatar || p.art)}"></i>`
}

export function logo(p) {
  if (p.human || p.avatar === 'unassigned') return ''
  return p.brand ? brandSvg(p.brand, 'model-logo') : providerIconSvg('other')
}

export function playerName(p) {
  return `<span class="player-name" title="${esc([p.name, p.detail].filter(Boolean).join(' · '))}">${logo(p)}<span>${esc(p.name)}</span></span>`
}

export function pickerAttrs(seat, player) {
  return `data-model="${seat}" aria-haspopup="dialog" aria-label="选择模型 · ${esc(player.name)}${player.detail ? '，当前' + esc(player.detail) : ''}"`
}
