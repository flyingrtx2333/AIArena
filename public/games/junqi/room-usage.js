import { BRAND_META } from '/logos.js'

const actorLabel = key => key === 'openai' ? 'GPT' : BRAND_META[key]?.label || 'AI'

// The room API returns the newest send first. The shared modal expects chronological calls.
export async function roomUsageData(target, seats) {
  async function get(seq, signal) {
    const res = await fetch('/api/rooms', {
      method: 'POST', cache: 'no-store', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'junqi_usage', ...target, seq }),
    })
    if (!res.ok) throw Error(res.status === 403 ? '无查看权限或对局已切换' : '用量读取失败，请重试')
    return res.json()
  }

  const names = Object.fromEntries(Object.entries(seats).map(([key, seat]) => [key, seat.name]))
  async function load() {
    const { calls, details } = await get()
    return {
      match: { id: target.replay, names },
      matches: [],
      currentOnly: true,
      usageOnly: !details,
      models: {},
      calls: calls.reverse().map(c => ({
        seq: c.seq, seat: c.seat, turn: c.turn, phase: c.phase, seconds: c.seconds,
        model: !details ? actorLabel(c.model) : c.platform ? c.platform + '|' + c.model : c.model,
        created: c.created, billing: c.billing, failed: c.error,
        input_tokens: c.input, output_tokens: c.output,
        cached_tokens: c.cached, reasoning_tokens: c.reasoning,
      })),
      loadDetail: details ? get : null,
      refresh: target.match ? load : null,
    }
  }
  return load()
}
