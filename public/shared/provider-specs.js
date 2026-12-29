// Standard API rates, USD per million tokens. Only match published IDs and
// snapshots. Never infer a price from a model family or an unknown suffix.
// https://developers.openai.com/api/docs/pricing/
// https://aistudio.google.com/docs/pricing
const text = new Map()
const media = new Map()
const asOf = Date.parse('2026-12-29') / 1000

function add(provider, names, rates, options = {}) {
  const entry = { rates, asOf, ...options }
  for (const name of names.split(' ')) text.set(provider + '|' + name, entry)
}

// Order: input, cached input, output. A dash in the sheet is not free caching.
function gpt(names, input, cache, output, long = false) {
  const extra = long ? { threshold: 272000, long: [2 * input, cache == null ? null : 2 * cache, 1.5 * output] } : {}
  add('openai', names, [input, cache, output], extra)
}
gpt('gpt-6.3-astra gpt-6.2-astra gpt-6.3-astra-healthcare gpt-6.2-astra-healthcare', 8, 0.4, 40, true)
gpt('gpt-6-astra gpt-6-astra-healthcare', 10, 1, 50, true)
gpt('gpt-6.2-sol gpt-6.1-sol gpt-6.2-sol-healthcare gpt-6.1-sol-healthcare', 2, 0.1, 10, true)
gpt('gpt-6-sol', 2, 0.2, 10, true)
gpt('gpt-6.1-terra gpt-6.1-terra-healthcare', 1, 0.05, 5, true)
gpt('gpt-6-luna gpt-6-luna-healthcare', 0.1, 0.01, 0.5, true)
gpt('gpt-5.6-sol gpt-5.5 gpt-5.5-2026-04-23', 5, 0.5, 30, true)
gpt('gpt-5.6-terra', 2, 0.2, 12, true)
gpt('gpt-5.6-luna', 0.2, 0.02, 1.2, true)
gpt('gpt-5.5-pro gpt-5.5-pro-2026-04-23 gpt-5.4-pro gpt-5.4-pro-2026-03-05', 30, null, 180, true)
gpt('gpt-5.4 gpt-5.4-2026-03-05', 2.5, 0.25, 15, true)
gpt('gpt-5.4-mini gpt-5.4-mini-2026-03-17', 0.75, 0.075, 4.5)
gpt('gpt-5.4-nano gpt-5.4-nano-2026-03-17', 0.2, 0.02, 1.25)
gpt('gpt-5.3-codex gpt-5.2 gpt-5.2-2025-12-11', 1.75, 0.175, 14)
gpt('gpt-5.2-pro gpt-5.2-pro-2025-12-11', 21, null, 168)
gpt('gpt-5.1 gpt-5.1-2025-11-13 gpt-5-search-api gpt-5-search-api-2025-10-14', 1.25, 0.125, 10)
gpt('gpt-4.1 gpt-4.1-2025-04-14', 2, 0.5, 8)
gpt('gpt-4.1-mini gpt-4.1-mini-2025-04-14', 0.4, 0.1, 1.6)
gpt('gpt-4o gpt-4o-2024-08-06 gpt-4o-2024-11-20', 2.5, 1.25, 10)
gpt('gpt-4o-mini gpt-4o-mini-2024-07-18', 0.15, 0.075, 0.6)
gpt('chat-latest', 5, 0.5, 30)

const promo = { halfUntil: Date.parse('2027-01-01T00:00:00Z') / 1000 }
add('gemini', 'gemini-4-carbon', [4, 0.2, 20])
add('gemini', 'gemini-4-neon', [3, 0.15, 15])
add('gemini', 'gemini-helium gemini-4-hydrogen', [1.5, 0.075, 7.5])
// The catalog also exposes this ID separately. Retain the existing estimate
// and identify it as such until Google publishes a separate line item.
add('gemini', 'gemini-4-helium', [1.5, 0.075, 7.5], { reference: 'gemini-helium' })
add('gemini', 'gemini-3.8-flash gemini-3.6-flash', [1.5, 0.15, 7.5], promo)
add('gemini', 'gemini-3.5-flash-lite', [0.3, 0.03, 2.5])
// The preview launch also quoted $0.25 in / $1.50 out, but no cache rate.
add('gemini', 'gemini-3.1-flash-lite-preview', [0.25, null, 1.5])
add('gemini', 'gemini-3.1-flash-lite', [0.25, 0.025, 1.5])
add('gemini', 'gemini-3.1-pro-preview gemini-3.1-pro-preview-customtools', [2, 0.2, 12],
  { threshold: 200000, long: [4, 0.4, 18] })
add('gemini', 'gemini-3-flash-preview', [0.5, 0.05, 3])
add('gemini', 'gemini-2.5-flash-lite', [0.1, 0.01, 0.4])
add('gemini', 'gemini-robotics-er-2-preview gemini-robotics-er-2-streaming-preview', [2, 0.2, 10], promo)
add('gemini', 'gemma-4-26b-a4b-it gemma-4-31b-it', [0, 0, 0])

export function providerSpec(id) {
  return text.get(id)
}

// Display-only prices. A text usage record cannot establish audio duration,
// image output tokens or character count, so never feed these into charge().
function special(provider, names, unit, value, sale = false) {
  for (const name of names.split(' ')) media.set(provider + '|' + name, { unit, value, sale })
}
const open = (...args) => special('openai', ...args)
const google = (...args) => special('gemini', ...args)
open('text-embedding-3-small', 'input', 0.02)
open('text-embedding-3-large', 'input', 0.13)
open('text-embedding-ada-002', 'input', 0.1)
open('gpt-image-2 gpt-image-2-2026-04-21 gpt-image-2.5-sunburst gpt-image-2.5-sunburst-2026-09-08 gpt-image-2.5-flare gpt-image-2.5-flare-2026-09-08 gpt-image-2.6-sunburst gpt-image-2.6-flare', 'images', 15)
open('gpt-4o-mini-tts gpt-4o-mini-tts-2025-03-20 gpt-4o-mini-tts-2025-12-15', 'audio', 12)
open('tts-1 tts-1-1106', 'characters', 15)
open('tts-1-hd tts-1-hd-1106', 'characters', 30)
open('gpt-audio gpt-audio-1.5 gpt-audio-2025-08-28 gpt-realtime gpt-realtime-2025-08-28 gpt-realtime-1.5 gpt-realtime-2 gpt-realtime-2.1', 'audioPair', [32, 64])
open('gpt-audio-mini gpt-audio-mini-2025-12-15 gpt-realtime-mini gpt-realtime-mini-2025-12-15 gpt-realtime-2.1-mini', 'audioPair', [10, 20])
open('gpt-live-1 gpt-live-1.1 gpt-live-1.2', 'voice', 0.05)
open('gpt-realtime-translate', 'minute', 0.034)
open('gpt-live-transcribe gpt-realtime-whisper', 'minute', 0.017)
open('gpt-transcribe', 'minute', 0.0045)
open('gpt-4o-transcribe gpt-4o-transcribe-diarize whisper-1', 'estimate', 0.006)
open('gpt-4o-mini-transcribe gpt-4o-mini-transcribe-2025-03-20 gpt-4o-mini-transcribe-2025-12-15', 'estimate', 0.003)
open('omni-moderation-2024-09-26 omni-moderation-latest', 'free', 0)
google('gemini-decision-1 gemini-decision-2', 'input', 0.1)
// The AI Studio sheet omits several older IDs. These are display-only
// references from https://cloud.google.com/model-garden/pricing (Global).
google('gemini-4-argon', 'cloud', [4, 20])
google('gemini-3.7-flash', 'cloud', [1.5, 7.5], true)
google('gemini-2.5-pro gemini-2.5-computer-use-preview-10-2025', 'short', [1.25, 10])
google('gemini-2.5-flash', 'cloud', [0.3, 2.5])
google('gemini-flash-latest gemini-flash-lite-latest gemini-pro-latest', 'alias')
google('deep-research-max-preview-04-2026 deep-research-preview-04-2026 antigravity-preview-05-2026 antigravity-preview-09-2026 antigravity-preview-latest', 'agent')
google('gemini-embedding-001', 'input', 0.15)
google('gemini-embedding-2', 'input', 0.2)
google('gemini-3.8-flash-tts', 'audio', 18, true)
google('gemini-3.8-flash-lite-tts', 'audio', 12, true)
google('gemini-3.1-flash-tts-preview gemini-2.5-pro-preview-tts', 'audio', 20)
google('gemini-2.5-flash-preview-tts', 'audio', 10)
google('gemini-3.5-transcribe', 'estimate', 0.005)
google('gemini-3.5-transcribe-live', 'estimate', 0.009)
google('gemini-transcribe-1', 'estimate', 0.0032)
google('gemini-transcribe-live-1', 'estimate', 0.0064)
google('gemini-live-duplex-1', 'voice', 0.09)
google('gemini-4-live-translate gemini-3.5-live-translate-preview', 'audioPair', [3.5, 21])
google('gemini-live-1 gemini-4-live gemini-3.8-live gemini-3.8-live-extended-thinking gemini-3.1-flash-live-preview', 'audioPair', [3, 12])
google('gemini-2.5-flash-native-audio-latest gemini-2.5-flash-native-audio-preview-09-2025 gemini-2.5-flash-native-audio-preview-12-2025', 'audioPair', [3, 12])
google('gemini-nano-banana-3 gemini-nano-banana-2.1 gemini-3.1-flash-lite-image', 'images', 30)
google('gemini-3.1-flash-image gemini-3.1-flash-image-preview', 'images', 60)
google('gemini-3-pro-image gemini-3-pro-image-preview nano-banana-pro-preview', 'images', 120)
google('gemini-2.5-flash-image', 'image', 0.039)
google('gemini-omni-1.2-flash', 'video', 12)
google('genie-4', 'video', 17.5)
google('lyria-4', 'song', 0.1)
google('lyria-3.5 lyria-3-pro-preview', 'song', 0.08)
google('lyria-3-clip-preview', 'song', 0.04)

export function specialPrice(key, time, en) {
  const item = media.get(key.replace(/^gemini\|models\//, 'gemini|'))
  if (!item) return ''
  const { unit, value, sale } = item
  if (unit === 'alias') return en ? 'Billed by resolved model' : '按实际指向的模型计费'
  if (unit === 'agent') return en ? 'Model usage + tools' : '按底层模型和工具用量计费'
  const usd = n => '$' + (sale && time < promo.halfUntil ? n / 2 : n)
  if (Array.isArray(value)) {
    const pair = value.map(usd).join(' → ') + ' / 1M Token'
    if (unit === 'audioPair') return (en ? 'Audio in → out ' : '音频输入 → 输出 ') + pair
    return (en ? 'Google Cloud estimate ' : 'Google Cloud 参考价 ') + pair + (unit === 'short' ? ' (≤200K)' : '')
  }
  const price = usd(value)
  const per = price + ' / 1M Token'
  const min = price + (en ? ' / min' : ' / 分钟')
  return {
    free: en ? 'Free' : '免费',
    input: (en ? 'Text input ' : '文本输入 ') + per,
    images: (en ? 'Image output ' : '图片输出 ') + per,
    image: price + (en ? ' / image' : ' / 张'),
    audio: (en ? 'Audio output ' : '音频输出 ') + per,
    video: (en ? 'Video output ' : '视频输出 ') + per,
    characters: price + (en ? ' / 1M chars' : ' / 百万字符'),
    song: price + (en ? ' / song' : ' / 首'),
    estimate: '≈ ' + min,
    voice: (en ? 'Voice ' : '语音 ') + min,
    minute: min,
  }[unit]
}
