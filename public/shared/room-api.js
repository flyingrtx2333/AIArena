export async function roomRequest(action, body = {}, signal) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  })
  return roomResult(res)
}

export async function initialRoomIndex() {
  const hint = document.getElementById('room-index')
  if (!hint) return roomRequest('index')
  const res = await fetch(hint.href, { signal: AbortSignal.timeout(12000) })
  return res.status === 404 ? roomRequest('index') : roomResult(res)
}

async function roomResult(res) {
  if (res.status === 403) {
    const denial = await res.json().catch(() => null)
    throw Object.assign(Error(denial?.error || '房间访问验证失败，请重试'), { forbidden: true, code: denial?.code })
  }
  const result = await res.json()
  if (!res.ok) throw Error(result.error || '房间操作失败')
  return result
}
