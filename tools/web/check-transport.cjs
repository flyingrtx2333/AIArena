// Check real TLS resumption and idle HTTP/2 reuse without writing session data.
const http2 = require('node:http2')
const { strict: assert } = require('node:assert')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')

const origin = 'https://arena.flyingrtx.com'
const idle = process.argv.includes('--idle') ? 74 : 0

async function probe(version, session, pause) {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const client = http2.connect(origin, { minVersion: version, maxVersion: version, session })
  const socket = client.socket
  let state, tcp, ready, reused, failure
  client.on('error', error => { failure = error })
  socket.on('session', data => { state = data })
  socket.once('connect', () => { tcp = elapsed() })
  socket.once('secureConnect', () => {
    ready = elapsed()
    reused = socket.isSessionReused()
  })

  async function request() {
    if (failure) throw failure
    const sent = elapsed()
    const stream = client.request({ ':path': '/rooms', 'accept-encoding': 'gzip' })
    stream.setTimeout(15000, () => stream.destroy(new Error('Response timed out')))
    const [headers] = await once(stream, 'response')
    const ttfb = elapsed() - sent
    assert.equal(headers[':status'], 200)
    stream.resume()
    await once(stream, 'end')
    return { cache: headers['x-arena-cache'], ttfb }
  }

  try {
    const first = await request()
    assert.equal(client.alpnProtocol, 'h2')
    const warm = await request()
    console.log(version, { resumed: reused, tcp, tls: ready - tcp, first, warm })
    if (session) assert.ok(reused, 'Server did not resume TLS session')
    else assert.ok(state, 'No session received')
    if (pause) {
      await wait(pause * 1000)
      assert.ok(!client.closed && !client.destroyed, 'Connection closed during idle period')
      console.log('Reused HTTP/2 connection after', pause, 'seconds', await request())
    }
    return state
  } finally {
    client.destroy()
  }
}

async function check() {
  for (const version of ['TLSv1.2', 'TLSv1.3']) {
    const session = await probe(version)
    await probe(version, session, version === 'TLSv1.3' ? idle : 0)
  }
}

check().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
