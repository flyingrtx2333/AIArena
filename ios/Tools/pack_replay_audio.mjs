// Render the web cues at build time. iOS plays short offline PCM, no JS runtime.
import {writeFileSync,readFileSync} from 'node:fs'
const base = new URL('../../public/games/',import.meta.url)
const web = path => readFileSync(new URL(path, base),'utf8')
const {synth,RATE} = await import('data:text/javascript;base64,'+Buffer.from(web('tetris/sound.js')).toString('base64'))
const out = new URL('../Arena/Resources/',import.meta.url)
const {SHAPES} = await import('data:text/javascript;base64,'+Buffer.from(web('tetris/pieces.js')).toString('base64'))
writeFileSync(new URL('rotations.json',out),JSON.stringify(SHAPES)+'\n')
function save(name, data) {
  const b = Buffer.alloc(data.length*2+44)
  b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22)
  b.writeUInt32LE(RATE,24); b.writeUInt32LE(RATE*2,28); b.writeUInt16LE(2,32)
  b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(b.length-44,40)
  data.forEach((v,i)=>b.writeInt16LE(Math.round(32767*Math.min(1,Math.max(-1,v))),44+i*2))
  writeFileSync(new URL(name+'.wav',out),b)
}
for (const key of 'drop lock clear1 clear2 clear3 clear4 combo send hit ko finish'.split(' ')) save('blocks-'+key,synth(key))
// bubble/game.js sound() and tycoon/game.js chime()
for (const [name, [start,end]] of Object.entries({plant:[360,640],burst:[240,55],pickup:[660,1180],guard:[510,930],ko:[320,90],tide:[125,220]})) {
  let phase=0
  save('splash-'+name,Float32Array.from({length:RATE/4},(_,i)=>{
    const t=i/RATE
    phase+=2*Math.PI*start*(end/start)**Math.min(t/.18,1)/RATE
    const raw=Math.sin(phase)
    return (name==='burst'?2/Math.PI*Math.asin(raw):raw)*.09*(.001/.09)**Math.min(t/.23,1)
  }))
}
for(const [name,notes] of Object.entries({roll:[400,520,460,740],fee:[493,330],buy:[784,1046],pass:[660],end:[523,659,784,1047]})){
  const pcm=new Float32Array(Math.ceil(RATE*(notes.length*.08+.22)))
  notes.forEach((hz,i)=>{
    for(let j=0;j<RATE*.22;j++){
      const t=j/RATE
      pcm[i*3840+j]+=.065*(.001/.065)**Math.min(t/.2,1)*Math.sin(2*Math.PI*hz*t)
    }
  })
  save('bay-'+name,pcm)
}
