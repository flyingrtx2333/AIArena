const {chromium}=require('playwright'),assert=require('node:assert/strict')
const {readFileSync}=require('fs')
const root=process.env.ARENA_ORIGIN||'http://127.0.0.1:18945'
const url=root+'/games/prophunt'
const test=require('node:test')
let browser,ownerState
test.before(async()=>browser=await chromium.launch({channel:'chrome',headless:true,timeout:90000}))
test.after(async()=>await browser.close())
async function page(t,src=url+'?paused',touch=false){
 if(!ownerState){
  const login=await browser.newPage()
  await login.goto(root)
  await require('../../../checks/owner.cjs')(login,process.env.ARENA_TEST_OWNER_FILE)
  ownerState=await login.context().storageState()
  await login.close()
 }
 const layout=touch?{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true}:{viewport:{width:1920,height:1080}}
 const p=await browser.newPage({...layout,storageState:ownerState})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message.slice(0,250)))
 p.on('response',r=>{if(r.status()>=400)console.error(r.status(),new URL(r.url()).pathname)})
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250))})
 p.on('request',r=>{if(r.url().includes('/api/games/prophunt/'))errors.push(r.url())})
 t.after(async()=>{await p.close();assert.deepEqual(errors,[])})
 p.setDefaultTimeout(65000)
 await p.goto(src)
 await p.waitForFunction(()=>document.querySelector('#load').hidden)
 return p
}
async function save(p){
 const done=p.waitForEvent('download')
 await p.click('#save')
 const f=await done
 return JSON.parse(readFileSync(await f.path(),'utf8'))
}
async function ready(p){await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
function compare(a,b){
 assert.equal(a.frames.length,b.frames.length)
 assert.equal(a.winner,b.winner)
 assert.deepEqual(a.events.map(e=>[e.kind,e.by,e.victim,e.t]),b.events.map(e=>[e.kind,e.by,e.victim,e.t]))
 let max=0
 for(let i=0;i<a.frames.length;i++)for(const p of a.frames[i]){
   const q=b.frames[i][p.id]
   for(let k of ['x','y','z','yaw','pitch'])max=Math.max(max,Math.abs(q[k]-p[k]))
   assert.equal(p.hp,q.hp);assert.equal(p.skin,q.skin)
 }
 assert.ok(max<1e-5,'maximum pose deviation '+max)
}
for(const id of ['borgo','port','dock']){
 test(id+' WebGL record matches offline referee frame by frame',async t=>{
  const p=await page(t,url+'?paused&map='+id)
  const a=await save(p),b=JSON.parse(readFileSync('checks/'+id+'.json','utf8'))
  compare(a,b)
  assert.equal(await p.locator('canvas').getAttribute('width'),'1920')
  await p.locator('#file').setInputFiles('checks/programs/'+id+'-A-B.json')
  await p.waitForFunction(()=>document.querySelector('#timebar').value>0)
  compare(await save(p),JSON.parse(readFileSync('checks/programs/'+id+'-A-B.json','utf8')))
 })
}
test('seeking, aim, wrong shot, stamina, end, role swap, review',async t=>{
 const p=await page(t)
 await p.click('#seek')
 await p.waitForSelector('#blind')
 await p.waitForSelector('#blind',{state:'hidden'})
 await p.waitForSelector('#reticle')
 await p.mouse.down()
 await p.waitForFunction(()=>document.querySelector('#hp').textContent==='88')
 await p.waitForSelector('#result',{timeout:72000})
 await p.mouse.up()
 assert.equal(await p.locator('#hp').textContent(),'0')
 await p.click('#swap')
 await p.waitForSelector('#player')
 assert.match(await p.locator('#identity').innerText(),/橡木桶/)
 await p.keyboard.press('Digit4')
 await p.waitForFunction(()=>document.querySelector('#identity').textContent.includes('陶壶'))
 await p.keyboard.press('f')
 await p.waitForFunction(()=>document.querySelector('#identity').textContent.includes('已锁定'))
 await p.keyboard.press('Escape');await p.evaluate(()=>document.exitPointerLock?.())
 await p.click('#leave');await p.waitForSelector('#watch')
})
test('replay seek, contact marker, pause, all cameras, free orbit',async t=>{
 const p=await page(t)
 for(const m of ['1','2','fps2','fps3','map','avenue','arcade','wash','free','auto']){
  await p.selectOption('#camera',m);await ready(p)
 }
 await p.evaluate(()=>{const k=document.querySelector('#timebar');k.value=22.24;k.dispatchEvent(new Event('input'))})
 await ready(p)
 assert.ok(await p.isVisible('#hit'))
 assert.ok(await p.isVisible('#reticle'))
 await p.click('#speed');await p.click('#play')
 await p.waitForFunction(()=>+document.querySelector('#timebar').value>22.7)
 await p.click('#play')
 await ready(p);const v=await p.inputValue('#timebar')
 await p.waitForTimeout(130);assert.equal(v,await p.inputValue('#timebar'))
})
test('touch layout and transformation',async t=>{
 const p=await page(t,url+'?paused',true)
 assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
 await p.tap('#hide');await p.tap('#tap')
 await p.waitForFunction(()=>document.querySelector('#identity').textContent.includes('木条箱'))
 await p.tap('#alt');await p.waitForFunction(()=>document.querySelector('#alt').textContent==='解锁')
 await p.setViewportSize({width:854,height:390})
 await ready(p)
 assert.ok(await p.isVisible('#pad'))
 assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
})
test('a guest following an old link sees a disabled lobby card',async t=>{
 const p=await browser.newPage()
 t.after(()=>p.close())
 await p.goto(url+'?map=borgo')
 await p.waitForURL(root+'/#all-games')
 const card=p.locator('#all-games a[data-game=prophunt]')
 assert.equal(await card.getAttribute('aria-disabled'),'true')
 assert.equal(await card.getAttribute('href'),null)
 assert.match(await card.innerText(),/敬请期待/)
})
test('owner enters from the lobby, changes map and returns',async t=>{
 const p=await page(t)
 await p.click('#home')
 await p.waitForSelector('#all-games a[data-game=prophunt][href]')
 const card=p.locator('#all-games a[data-game=prophunt]')
 await card.scrollIntoViewIfNeeded()
 await card.click()
 await p.waitForFunction(()=>document.querySelector('#load')?.hidden)
 compare(await save(p),JSON.parse(readFileSync('checks/borgo.json','utf8')))
 await Promise.all([p.waitForURL('**?map=dock'),p.selectOption('#map','dock')])
 await p.waitForFunction(()=>document.querySelector('#load').hidden)
 compare(await save(p),JSON.parse(readFileSync('checks/dock.json','utf8')))
})

test('switching render targets preserves the paused replay and WebGL state',async t=>{
 const p=await page(t,url+'?paused&t=9.14&cam=2')
 const before=await p.inputValue('#timebar')
 assert.equal(await p.innerText('#quality'),'自动')
 for(const [name,w] of [['流畅',1382],['精细',1920],['超清',3840],['自动',1920]]){
  await p.click('#quality')
  await ready(p)
  assert.equal(await p.innerText('#quality'),name)
  assert.equal(await p.evaluate(()=>document.querySelector('#world').width),w)
  assert.equal(await p.inputValue('#timebar'),before)
  assert.equal(await p.evaluate(()=>document.querySelector('#world').getContext('webgl2').getError()),0)
 }
})
