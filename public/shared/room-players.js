import { brandSvg } from '/logos.js'
import { localCast } from './model-names.js'
import { portraitFor } from './portraits.js'
import { escHtml as esc, providerIconSvg } from './providers-modal.js'

// Reserve model portraits first so a human or local stand-in doesn't
// accidentally mirror a selected model. Everyone sees the same lineup.
export function roomPlayers(seats) {
  const players = Object.values(seats)
  const brands = players.map((p) => !p.human && p.model !== 'local' && portraitFor(p.model))
  const humanCast = ['baichuan', 'yi', 'stepfun', 'cohere', 'mistral', 'meta']
  const free = new Set([...humanCast, ...localCast].filter((art) => !brands.includes(art)))
  return Object.fromEntries(
    Object.entries(seats).map(([seat, p], i) => {
      const preferred = p.human ? p.avatar || humanCast[i] : localCast[i]
      const art = p.avatar || brands[i] || (free.has(preferred) ? preferred : free.values().next().value)
      free.delete(art)
      const local = p.model === 'local'
      const detail = p.human ? '' : local ? '本地模拟' : p.model
      return [seat, { ...p, art, brand: local ? art : brands[i], detail }]
    }),
  )
}

export function portrait(p) {
  return `<i class="portrait" aria-hidden="true" style="background-image:url('/games/tetris/${p.art}.webp')"></i>`
}

export function logo(p) {
  if (p.human) return ''
  return p.brand ? brandSvg(p.brand, 'model-logo') : providerIconSvg('other')
}

export function playerName(p) {
  return `<span class="player-name" title="${esc([p.name, p.detail].filter(Boolean).join(' · '))}">${logo(p)}<span>${esc(p.name)}</span></span>`
}

export function pickerAttrs(seat, player) {
  return `data-model="${seat}" aria-haspopup="dialog" aria-label="选择模型 · ${esc(player.name)}，当前${esc(player.detail)}"`
}
