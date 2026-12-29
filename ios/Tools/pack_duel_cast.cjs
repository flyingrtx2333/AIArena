// Bake the public site's own WebGL rig for the two native spectator views.
// No scripts or remote dependencies are loaded in the iOS application.
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../../public')
const out = path.resolve(__dirname, '../Arena/Resources')
const publicOnly = process.argv.includes('--public-only')

async function pack(browser) {
  const page = await browser.newPage({viewport:{width:1920,height:1080}})
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    const file = path.resolve(root, url.pathname.slice(1))
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort()
    // Expose the tabletop without the match-dependent inner rails.
    if (url.pathname.endsWith('/ricochet.js')) return route.fulfill({
      contentType:'text/javascript',body:fs.readFileSync(file,'utf8')+'\nexport { tabletop }\n'
    })
    return route.fulfill({path:file})
  })
  await page.goto('http://localhost/')
  const save = (name,url) => {
    if (!url.startsWith('data:image/webp;')) throw new Error(name)
    const bytes=Buffer.from(url.split(',')[1],'base64')
    if (bytes.length<2000) throw new Error('Empty '+name)
    fs.writeFileSync(path.join(out,name+'.webp'),bytes)
    console.log(name, bytes.length)
  }
  if (!publicOnly) save('tank-table',await page.evaluate(async()=>{
    const {tabletop}=await import('/games/tank/ricochet.js')
    const layer=document.createElement('canvas')
    layer.width=1560
    layer.height=1080
    const g=layer.getContext('2d')
    g.setTransform(120,0,0,120,60,60)
    tabletop(g,{width:12,height:8,walls:[]},120)
    return layer.toDataURL('image/webp',.96)
  }))
  const keys = await page.evaluate(async publicOnly=>{
    const cast=await (await fetch('/shared/actors/cast.json')).json()
    const {rigNames}=await import('/shared/actors/public-rigs.js')
    const names=cast.map(c=>c.key).concat(rigNames)
    const {createActorRenderer}=await import('/shared/actors/renderer.js')
    const renderer=createActorRenderer()
    const {dialogue}=await import('/shared/actors/performance.js')
    const {gaze}=await import('/shared/actors/gaze.js')
    window.sheet=async name=>{
      const w=272,h=Math.round(w*732/540)
      const canvas=document.createElement('canvas')
      canvas.width=w*4
      canvas.height=h*4
      const ctx=canvas.getContext('2d')
      const index=names.indexOf(name)
      const eyes=t=>gaze(t,index*31,0,0,0,0,0).blink
      let blink=0
      while(eyes(blink)<.99 && blink<10) blink+=.004
      let idle=blink+.6
      while(Array.from({length:16},(_,i)=>eyes(idle+i*.04)).some(v=>v>.01)) idle+=.1
      // The native view animates breathing separately. For painted faces
      // pin the head, gaze and hair to one instant throughout a blink.
      const portrait=rigNames.includes(name)
      const resting=portrait ? [0,0,.52,1].map(blink=>[idle,{blink}])
        : [[idle], [idle+.52], [blink-.043], [blink]]
      const frames=[
        ...resting,
        [idle,{talk:.16}], [idle,{talk:.27}], [idle,{talk:.44}], [idle,{talk:.67}],
        [idle,{effect:'attack'}], [idle,{effect:'clear'}], [idle,{effect:'hit'}], [idle,{effect:'block',reaction:'wink'}],
        [idle,{outcome:'win'}], [idle,{outcome:'loss'}], [idle,{danger:true}], [idle,{think:1}]
      ]
      await Promise.race([
        new Promise(resolve=>renderer.prepareActors([name],resolve)),
        new Promise((_,reject)=>setTimeout(()=>reject(new Error(name)),30000)),
      ])
      if(renderer.needsFallback(name))throw new Error('WebGL unavailable '+name)
      for(const [i,[t,settings={}]] of frames.entries()){
        // Reuse the resting pixels outside the eye band. Even drawing
        // an identical mesh twice can round a translucent strand differently.
        const x=(i%4)*w,y=Math.floor(i/4)*h
        const restingFrame=portrait && i>0 && i<4
        if(restingFrame){
          ctx.drawImage(canvas,0,0,w,h,x,y,w,h)
          if(i===1)continue
          ctx.save()
          ctx.globalCompositeOperation='source-atop'
          ctx.beginPath()
          ctx.rect(x+80,60,150,112)
          ctx.clip()
        }
        const now=(t+0.04*(i>=4 && !(portrait && settings.talk) ? i : 0))*1000
        const cue={turn:1,start:now-(settings.talk ?? (settings.effect ? .124 : 1.6))*1000,
          line:dialogue(settings.talk?'好了，轮到我上场！':''),reply:dialogue(),impact:0,rate:1,power:1,...settings}
        const actor={id:i+1,seat:'A',name,current:cue,side:0,attention:settings.think||0}
        renderer.renderActors([actor],now,w)
        if(!renderer.drawActor(ctx,actor,x,y,w,h)) throw new Error(name)
        if(restingFrame)ctx.restore()
      }
      return canvas.toDataURL('image/webp',.88)
    }
    return publicOnly ? rigNames : names
  },publicOnly)
  for(const name of keys) save('duel-'+name,await page.evaluate(key=>window.sheet(key),name))
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  try{await pack(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
