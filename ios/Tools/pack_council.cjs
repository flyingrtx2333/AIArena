// Package the original website audio tracks for native playback.
const fs = require('node:fs'), path = require('node:path')
const src = path.resolve(__dirname, '../../public/games/mafia')
const out = path.resolve(__dirname, '../Arena/Resources')
for (const file of fs.readdirSync(path.join(src,'audio')).filter(name=>name.endsWith('.mp3'))) {
  fs.copyFileSync(path.join(src,'audio',file),path.join(out,'council-'+(file==='council.mp3'?'debate.mp3':file)))
}
