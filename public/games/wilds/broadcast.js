// A viewer consumes settled public actions and never drives the simulation.
const api = '/api/games/wilds/continuity?after='
// The reason for an empty slot belongs to the viewer. Leave replay inputs unchanged.
const rejected = new WeakSet()
export const isRejected = (action) => rejected.has(action)
async function read(n) {
  const response = await fetch(api + n, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error(String(response.status))
  const data = await response.json()
  if (!data.total && !n && data.status === 'waiting') return data
  if (
    data.version !== 'wilds-continuity-4216-v1' ||
    data.total !== n + data.turns.length ||
    data.total > 500 ||
    data.turns.some((row) => row.length !== 6)
  )
    throw new Error('直播时段不符')
  for (const [turn, seat] of data.rejected || []) {
    if (turn <= n) continue
    const action = data.turns[turn - n - 1]?.[seat]
    if (action?.act !== 'idle') throw new Error('无效动作标记不符')
    rejected.add(action)
  }
  return data
}

export async function connect(explicit, label) {
  for (;;) {
    try {
      const data = await read(0)
      if (data.total && (explicit || data.status === 'running' || data.status === 'retry')) {
        data.decisions = data.turns.map((row) => row.map(() => true))
        return data
      }
      if (!explicit) return null
      label.textContent = '六人 Kimi · 等待第一轮决定'
    } catch (error) {
      if (!explicit) return null
      label.textContent = error.message === '403' ? '请先在大厅登录站长账号' : '直播连接中断，正在重连'
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
}

export function subscribe(data, append) {
  let status = data.status
  const refresh = async () => {
    try {
      const next = await read(data.decisions.length)
      status = next.status
      for (const row of next.turns) data.decisions.push(row.map(() => true))
      append(next.turns, status)
    } catch (error) {
      status = error.message === '403' ? 'login' : 'offline'
      append([], status)
    }
    schedule()
  }
  function schedule() {
    if (status !== 'finished') setTimeout(refresh, document.hidden ? 10000 : 2300)
  }
  schedule()
}
