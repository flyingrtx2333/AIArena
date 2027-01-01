// Offline copy of the in-game effects for a standalone local preview.
// Leave the web player's video track silent. WebAudio follows seek, mute and speed there.
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export async function score(match, output) {
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const page=await browser.newPage()
    const module=await readFile(new URL('../../public/games/crown/foley.js',import.meta.url),'utf8')
    const channels=await page.evaluate(async ({game,source})=>{
      const {playCut,playEvent}=await import(URL.createObjectURL(new Blob([source],{type:'text/javascript'})))
      const seconds=game.frames.length*game.step
      const rate=48000
      const context=new OfflineAudioContext(2,Math.round(seconds*rate),rate)
      const bus=context.createGain()
      const compressor=context.createDynamicsCompressor()
      bus.gain.value=1.22
      compressor.threshold.value=-19
      compressor.ratio.value=4
      compressor.release.value=.23
      bus.connect(compressor).connect(context.destination)
      const echo=context.createDelay()
      echo.delayTime.value=.081
      const reflection=context.createGain()
      reflection.gain.value=.141
      bus.connect(echo).connect(reflection).connect(compressor)
      let attacks=0
      for(const cut of game.edges || []){
        playCut(context,bus,cut,Math.max(0,cut.t*game.step-(cut.a===8?.216:.152)))
        attacks++
      }
      for(const e of game.events){
        const f=game.frames[e.t]
        if(!f)continue
        let position=0
        if(f.cam && e.b>=0) {
          const [x,y]=(f.blocking||f.units)[e.b]
          const [cx,cy,,,,yaw]=f.cam
          const phi=yaw*Math.PI/180
          position=Math.max(-.77,Math.min(.77,((y-cy)*Math.cos(phi)-(x-cx)*Math.sin(phi))/4))
        }
        playEvent(context,bus,game,e,e.t*game.step,position)
      }
      const mix=await context.startRendering()
      const samples=new Int16Array(mix.length*2)
      for(let c=0;c<2;c++){
        const side=mix.getChannelData(c)
        for(let i=0;i<side.length;i++)samples[i*2+c]=Math.round(Math.max(-.99,Math.min(.99,side[i]))*32767)
      }
      const bytes=new Uint8Array(samples.buffer)
      const parts=[]
      for(let i=0;i<bytes.length;i+=24576) parts.push(btoa(String.fromCharCode(...bytes.slice(i,i+24576))))
      return {parts,attacks,seconds}
    },{game:JSON.parse(await readFile(match,'utf8')),source:module})
    const encode=spawnSync('ffmpeg',['-v','error','-nostdin','-y','-f','s16le','-ac','2','-ar','48000','-i','pipe:0','-c:a','pcm_s16le',output],{input:Buffer.concat(channels.parts.map(s=>Buffer.from(s,'base64')))})
    if(encode.status!==0) throw Error(encode.stderr.toString())
    console.log(channels.seconds,'s,',channels.attacks,'swings')
  }finally{
    await browser.close()
  }
}
if(import.meta.url===pathToFileURL(resolve(process.argv[1])).href) await score(process.argv[2],process.argv[3])
