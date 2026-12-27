// Both model centers receive the full profile list after each write. Serialize
// writes across providers so a late response never rolls another provider back.
export function providerSync(notify) {
  const pending = new Map()
  const errors = new Map()
  let tail = Promise.resolve()

  function enqueue(run) {
    const task = tail.then(run)
    tail = task.catch(() => {})
    return task
  }

  function save(snapshot) {
    const { platform } = snapshot
    // Switching tabs clears the password field. Carry a pending key forward
    // when a later model edit supersedes that write.
    const key = snapshot.key || pending.get(platform)?.key || ''
    const body = JSON.stringify({ ...snapshot, key, action: 'save' })
    const task = enqueue(async () => {
      // A newer snapshot already includes all changes to this provider.
      if (pending.get(platform)?.task !== task) return
      let result
      try {
        const response = await fetch('/api/providers', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body, keepalive: true, signal: AbortSignal.timeout(15000),
        })
        result = await response.json()
        if (!response.ok) throw Error(result.error || '保存失败，请重试')
        if (!result.profiles?.[platform] || !result.models) throw Error('未能确认配置已保存')
      } catch (error) {
        if (pending.get(platform)?.task === task) errors.set(platform, error.message || '保存失败，请重试')
        result = null
      }
      if (pending.get(platform)?.task === task) pending.delete(platform)
      notify(platform, result, key)
    })
    pending.set(platform, { task, key })
    errors.delete(platform)
    notify(platform)
  }

  return {
    save, saving: v => pending.has(v), error: v => errors.get(v),
    settled: () => tail, enqueue, clearError: v => errors.delete(v),
  }
}

// Only model IDs are cached here. Keys are sent directly to the owner API.
export function cachedModels(vendor) {
  try {
    const items = JSON.parse(localStorage.getItem('arena.pm.catalog.' + vendor) || '[]')
    return Array.isArray(items) ? items.filter(id => typeof id === 'string' && id.trim()) : []
  } catch { return [] }
}

export function cacheModels(vendor, ids) {
  try { localStorage.setItem('arena.pm.catalog.' + vendor, JSON.stringify([...new Set(ids)])) }
  catch { /* The saved provider remains usable without browser storage. */ }
}
