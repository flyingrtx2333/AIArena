// Run from the repository with Node and ffmpeg. Only native audio ships in the app.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const src = path.resolve(__dirname, '../../public/games/moto')
const out = path.resolve(__dirname, '../Arena/Resources')
const rate = 32000
const read = (name) => fs.readFileSync(path.join(src, name), 'utf8')
const wave = (pcm, hz) =>
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-f',
      'f32le',
      '-ar',
      String(hz),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-ar',
      String(rate),
      '-f',
      's16le',
      'pipe:1',
    ],
    { input: pcm },
  )
const pcm = execFileSync(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-i',
    path.join(src, 'audio/paddock.mp3'),
    '-ar',
    String(rate),
    '-ac',
    '1',
    '-f',
    's16le',
    'pipe:1',
  ],
  { maxBuffer: 8 << 20 },
)
const bank = new Map()
for (const [, id, start, seconds] of read('mix.js')
  .split('const bank = {')[1]
  .split('}')[0]
  .matchAll(/(\w+): \[([\d.]+), ([\d.]+)\]/g)) {
  const first = Math.round(start * rate) * 2,
    size = Math.round(seconds * rate) * 2
  if (first + size > pcm.length) throw new Error('Incomplete sample ' + id)
  bank.set(id, pcm.subarray(first, first + size))
}
// The web version synthesizes additional collision voices instead of fetching them.
const voices = require('node:vm').runInNewContext(
  read('contact-audio.js').replace('export function', 'function') + '\ncontactVoices',
)
for (const [id, buffer] of voices({
  createBuffer: (_, n, hz) => {
    const samples = new Float32Array(n)
    return { hz, getChannelData: () => samples }
  },
}))
  bank.set(id, wave(buffer.getChannelData(), buffer.hz))

for (const [name, hz, seconds] of [
  ['tick', 760, 0.11],
  ['go', 1450, 0.34],
]) {
  const signal = Float32Array.from({ length: rate * seconds }, (_, i) => {
    const t = i / rate
    return 0.49 * Math.min(1, t * 300, (seconds - t) * 28) * Math.sin(2 * Math.PI * hz * t)
  })
  bank.set(name, wave(signal, rate))
}
const index = {}
let offset = 0
for (const [id, bytes] of bank) {
  index[id] = [offset, bytes.length / 2]
  offset += bytes.length / 2
}
fs.writeFileSync(path.join(out, 'moto-sounds.bin'), Buffer.concat([...bank.values()]))
fs.writeFileSync(path.join(out, 'moto-sounds.json'), JSON.stringify(index) + '\n')
for (const song of ['redline', 'midnight', 'breakwater', 'overdrive', 'podium']) {
  fs.copyFileSync(path.join(src, 'audio', song + '.mp3'), path.join(out, 'moto-' + song + '.mp3'))
}
