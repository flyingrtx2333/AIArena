export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
export function makeRouter(walls, { limit, north, shore, pier = 0, end = shore, halfWidth = 0, scale = 1 }) {
  const edge = 0.35
  const barriers = walls.map(([x, z, w, d]) => [x - w - edge, x + w + edge, z - d - edge, z + d + edge])
  function clear(x, z) {
    if (
      !(
        (Math.abs(x) < limit && z > -north && z < shore - edge) ||
        (Math.abs(x - pier) < halfWidth - edge && z >= shore - edge && z < end - edge)
      )
    )
      return false
    for (const [l, r, t, b] of barriers) if (x > l && x < r && z > t && z < b) return false
    return true
  }

  function visible(a, b) {
    const dx = b[0] - a[0],
      dz = b[1] - a[1]
    if (Math.max(a[1], b[1]) >= shore - edge && Math.min(a[1], b[1]) < shore - edge) {
      const crossing = a[0] + (dx * (shore - edge - a[1])) / dz
      if (Math.abs(crossing - pier) >= halfWidth - edge) return false
    }
    const loX = Math.min(a[0], b[0]),
      hiX = Math.max(a[0], b[0]),
      loZ = Math.min(a[1], b[1]),
      hiZ = Math.max(a[1], b[1])
    for (const [l, r, t, u] of barriers) {
      if (hiX <= l || loX >= r || hiZ <= t || loZ >= u) continue
      if (!dx || !dz) return false
      const i = (l - a[0]) / dx,
        j = (r - a[0]) / dx,
        k = (t - a[1]) / dz,
        h = (u - a[1]) / dz
      if (Math.max(Math.min(i, j), Math.min(k, h)) <= Math.min(Math.max(i, j), Math.max(k, h))) return false
    }
    return true
  }

  // Rasterise obstacle clearances once. Eight-way A* avoids diagonal corner cutting.
  // Only the final simplified path, including the off-grid endpoints, is used for motion.
  const width = 2 * limit * scale + 1,
    rows = (north + Math.ceil(end)) * scale + 1,
    size = width * rows,
    offsets = [1, -1, width, -width, width + 1, width - 1, -width + 1, -width - 1]
  const prev = new Int32Array(size),
    cost = new Float32Array(size)
  let open
  const index = ([x, z]) =>
    Math.round(x * scale) + limit * scale + (Math.round(z * scale) + north * scale) * width
  const point = (id) => [(id % width) / scale - limit, Math.floor(id / width) / scale - north]
  function grid() {
    open = new Uint8Array(size)
    for (let i = 0; i < size; i++) {
      const [x, z] = point(i)
      open[i] = Number(
        (Math.abs(x) < limit && z > -north && z < shore - edge) ||
          (Math.abs(x - pier) < halfWidth - edge && z >= shore - edge && z < end - edge)
      )
    }
    for (const [l, r, t, b] of barriers) {
      for (let y = Math.max(0, Math.floor((t + north) * scale) + 1); y < (b + north) * scale && y < rows; y++)
        open.fill(
          0,
          y * width + Math.max(0, Math.floor((l + limit) * scale) + 1),
          y * width + Math.min(width, Math.ceil((r + limit) * scale))
        )
    }
  }
  function path(start, goal) {
    if (!clear(...goal) || !clear(...start)) return []
    if (visible(start, goal)) return [goal]
    if (!open) grid()
    prev.fill(0)
    const heap = []
    function push(id, parent, g) {
      prev[id] = parent
      cost[id] = g
      const [x, z] = point(id)
      const f = g + Math.hypot(x - goal[0], z - goal[1])
      let i = heap.length
      while (i > 0 && heap[(i - 1) >> 1].f > f) {
        heap[i] = heap[(i - 1) >> 1]
        i = (i - 1) >> 1
      }
      heap[i] = { id, g, f }
    }
    for (const off of [0, ...offsets]) {
      const id = index(start) + off
      if (open[id] && visible(start, point(id))) push(id, -1, dist(start, point(id)))
    }
    while (heap.length) {
      const { id, g } = heap[0],
        tail = heap.pop()
      if (heap.length) {
        let i = 0
        while (2 * i + 1 < heap.length) {
          let j = 2 * i + 1
          if (heap[j + 1]?.f < heap[j].f) j++
          if (heap[j].f >= tail.f) break
          heap[i] = heap[j]
          i = j
        }
        heap[i] = tail
      }
      if (g > cost[id] + 1e-4) continue
      const p = point(id)
      if (dist(p, goal) < 1.75 / scale && visible(p, goal)) {
        const result = [goal]
        for (let n = id; n !== -1; n = prev[n]) {
          const earlier = prev[n] === -1 ? start : point(prev[n])
          if (!visible(earlier, result[0])) result.unshift(point(n))
        }
        return result
      }
      for (const d of offsets) {
        const next = id + d
        if (!open[next]) continue
        const diag = Math.abs(d) !== width && Math.abs(d) !== 1
        if (diag) {
          const line = Math.sign(d) * width
          if (!open[id + line] || !open[next - line]) continue
        }
        const nextCost = g + (diag ? Math.SQRT2 / scale : 1 / scale)
        if (prev[next] && cost[next] <= nextCost + 1e-4) continue
        push(next, id, nextCost)
      }
    }
    return []
  }

  return { clear, path }
}
