import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.location = new URL('https://arena.example/tetris')
globalThis.window = new EventTarget()
globalThis.document = Object.assign(new EventTarget(), {
  documentElement: { lang: 'zh', removeAttribute() {} },
  getElementById: () => null
})
let stream
globalThis.EventSource = class extends EventTarget {
  constructor(url) {
    super()
    this.url = url
    stream = this
  }
  close() { this.closed = true }
  send(name, data) {
    const event = new MessageEvent(name, { data: JSON.stringify(data) })
    if (name === 'message') this.onmessage(event)
    else this.dispatchEvent(event)
  }
}
const { readStatus } = await import('../public/shared/replay.js')
const initial = { spectator: true, liveFeed: 'tetris' }
const start = () => readStatus(async () => initial)
const read = () => readStatus(() => assert.fail('unexpected HTTP request'))

test('updates replace live fields and consumers cannot mutate shared history', async () => {
  await start()
  assert.match(stream.url, /game=tetris&delta=1/)
  stream.send('message', { opening: 1, matches: [{ id: 3 }, { id: 2 }] })
  const first = await read()
  first.matches[1].id = 99
  stream.send('update', { elapsed: 1, matches: [{ id: 3, latest: 1 }] })
  stream.send('update', { elapsed: 2, matches: [{ id: 3, latest: 2 }] })
  assert.deepEqual(await read(), { elapsed: 2, matches: [{ id: 3, latest: 2 }, { id: 2 }] })
  stream.send('message', { matches: [{ id: 4 }, { id: 3 }] })
  assert.deepEqual(await read(), { matches: [{ id: 4 }, { id: 3 }] })
  stream.send('update', { matches: [{ id: 4, latest: 2 }] })
  stream.send('done', { running: false, matches: [] })
  assert.equal(stream.closed, true)
  assert.deepEqual(await read(), { running: false, matches: [] })
})

test('reconnection rejects updates without a full snapshot and ignores the previous feed', async () => {
  await start()
  const old = stream
  old.send('message', { matches: [{ id: 3 }, { id: 2 }] })
  window.dispatchEvent(new Event('pagehide'))
  await start()
  assert.notEqual(stream, old)
  old.send('message', { matches: [{ id: 99 }] })
  stream.send('update', { matches: [{ id: 4 }] })
  assert.equal(stream.closed, true)
  assert.deepEqual(await readStatus(async () => ({ live: false })), { live: false })
})
