import { publicCast } from './model-names.js'

// Account presets are also the keys of the animated character sheets.
export const avatars = [
  'baichuan', 'yi', 'cohere', 'mistral', 'meta', 'stepfun',
  'qwen', 'deepseek', 'gemini', 'openai', 'claude', 'doubao',
  'minimax', 'grok', 'hunyuan', 'nvidia', 'kimi', 'zhipu', 'mimo', 'solar', 'inkling',
]

export function customAvatarUrl(id) {
  return /^custom-[0-9a-f]{32}$/.test(id) ? `/api/avatars/${id}.png` : ''
}

export function avatarStyle(id) {
  const photo = customAvatarUrl(id)
  if (photo) return `background-image:url(${photo});background-size:cover;background-position:center`
  // Small faces use a single portrait instead of the six-pose animation sheet.
  if (id === 'unassigned') return 'background-image:url(/mark.svg);background-size:70%;background-position:center;background-repeat:no-repeat'
  return `background-image:url(/shared/actors/faces/${avatars.includes(id) || publicCast.includes(id) ? id : avatars[0]}.webp);background-size:cover;background-position:center`
}
