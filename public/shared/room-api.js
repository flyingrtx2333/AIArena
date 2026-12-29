export async function roomRequest(action, body = {}, signal) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  })
  if (res.status === 403) throw Object.assign(Error('邀请已失效或你已离开房间'), { expired: true })
  const result = await res.json()
  if (!res.ok) throw Error(result.error || '房间操作失败')
  return result
}
