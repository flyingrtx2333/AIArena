// Account presets are also the keys of the animated character sheets.
export const avatars = [
  'baichuan', 'yi', 'cohere', 'mistral', 'meta', 'stepfun',
  'qwen', 'deepseek', 'gemini', 'openai', 'claude', 'doubao',
  'minimax', 'grok', 'hunyuan', 'nvidia', 'kimi', 'zhipu',
]

export function avatarStyle(id) {
  if (/^custom-[0-9a-f]{32}$/.test(id))
    return `background-image:url(/api/avatars/${id}.png);background-size:cover;background-position:center`
  // Small faces use a single portrait instead of the six-pose animation sheet.
  return `background-image:url(/games/tetris/faces/${avatars.includes(id) ? id : avatars[0]}.webp);background-size:cover;background-position:center`
}
