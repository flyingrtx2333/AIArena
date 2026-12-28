// The same syllable weights drive lip movement and the replay scheduler.
// Only public speech can buy extra time. Fast scrubbing keeps the original cadence.
export function measure(text = '') {
  const units = []
  let span = 0
  for (const word of text.match(/[\da-z]+(?:[-.][\da-z]+)*|[^\s]/gi) || []) {
    const rest = /^[，,。！？?!；;：:、.…~—“”「」]$/.test(word)
    const length = rest ? 1.25 : 1 + Math.min(word.length - 1, 5) * .16
    units.push({ word, length, rest })
    span += length
  }
  return { units, span }
}

export function speechTime(span, limit) {
  return Math.min(limit, .16 * span)
}

export const fastReplay = speed => speed >= 3

export function councilSeconds(speech, speed, reduced) {
  const text = speech?.secret ? '' : speech?.text || ''
  const base = Math.min(5.2, 1.4 + text.length * .068)
  if (!text || reduced || fastReplay(speed)) return base / speed
  const { span } = measure(text)
  // Long speeches need room to read. Bound the hold even on a 260-character speech.
  const reading = Math.min(8.6, .117 * span + .44)
  const emphasis = speech.reply_to || speech.suspect || speech.beats?.length
  return (Math.max(base, reading) + (emphasis ? .32 : 0)) / speed
}
