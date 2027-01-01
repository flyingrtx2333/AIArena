// Isolated owner, guest and SQLite stores. No model calls.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {chromium} = require('playwright')
fs.mkdirSync('.worktrees',{recursive:true})
const dir = fs.mkdtempSync(path.resolve('.worktrees/notices-web-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('ORBIT_')))
Object.assign(env, {
  ORBIT_PORT:'19647', ORBIT_SHARE:'0', ORBIT_PACK:'1', ORBIT_DB:path.join(dir,'arena.db'),
  ORBIT_OWNER_FILE:path.join(dir,'owner'), ORBIT_MODEL_PATH:path.join(dir,'empty'), ORBIT_PROFILES:path.join(dir,'profiles'),
})
const base = 'http://127.0.0.1:'+env.ORBIT_PORT
const server = spawn(env.PYTHON || 'python3',['-B','-u','server.py'],{env,stdio:['ignore','pipe','inherit']})
const closed = once(server,'exit')
async function test() {
  await new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error('startup timeout')),45000)
    server.stdout.on('data',chunk=>{if(chunk.toString().includes(base)){clearTimeout(timer); resolve()}})
    server.once('exit',()=>{clearTimeout(timer);reject(Error('server stopped'))})
  })
  const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  const p = await browser.newPage()
  const guest = await browser.newPage()
  const errors = []
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(12000)
  async function post(page,route,data={}) {
    return page.request.post(base+'/api/'+route,{data,headers:{Origin:base}})
  }
  const feed = async()=> (await (await post(guest,'member/notices')).json()).items
  async function capture(name) {
    await p.waitForTimeout(200)
    if (env.NOTICE_PROOF) await p.locator('#login').screenshot({path:path.join(env.NOTICE_PROOF,name+'.png')})
    assert.ok(await p.locator('.oc-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),name+' overflow')
  }
  try {
    assert.equal((await post(guest,'notices/manage')).status(),403)
    assert.equal((await feed())[0].style,'card')
    const initial = fs.readFileSync(env.ORBIT_OWNER_FILE+'.initial','utf8').trim()
    const password = require('node:crypto').randomBytes(24).toString('hex')
    assert.equal((await post(p,'login',{username:'arena',password:initial})).status(),200)
    assert.equal((await post(p,'account',{username:'arena',password:initial,new_password:password})).status(),200)
    await p.goto(base,{timeout:60000})
    if (!await p.isVisible('.oc-side')) await p.click('#account')
    await p.click('.oc-side [data-page=notices]')
    await p.click('[data-edit="0"]')
    await p.waitForSelector('.nt-sample img')
    await capture('editor')
    await p.click('[data-lang=en]')
    assert.match(await p.locator('.nt-sample').innerText(),/open beta/)
    await p.setViewportSize({width:390,height:844})
    await capture('mobile')
    await p.setViewportSize({width:1280,height:800})
    await p.click('[data-back]')
    await p.click('[data-create]')
    await p.fill('[name=title-zh-Hans]','测试公告')
    await p.fill('[name=body-zh-Hans]','正文 <strong>不可执行</strong>')
    assert.equal(await p.locator('.nt-sample p strong').count(),0)
    await p.selectOption('[name=style]','banner')
    await p.selectOption('[name=image]','star')
    await p.selectOption('[name=frequency]','daily')
    await p.fill('[name=priority]','50')
    await p.click('[data-draft]')
    await p.waitForSelector('.nt-row:nth-of-type(2)')
    assert.equal((await feed()).length,1)
    await p.click('[data-edit="0"]')
    await p.click('[data-publish]')
    await p.click('.ar-decision [data-accept]')
    await p.waitForSelector('[data-withdraw="0"]')
    const item = (await feed())[0]
    assert.equal(item.style,'banner')
    assert.equal(item.frequency,'daily')
    const id = require('node:crypto').randomUUID()
    for (const event of ['click','read','show','show']) {
      assert.equal((await post(guest,'member/notices',{id:item.id,revision:item.revision,event,guest:id})).status(),200)
    }
    await p.click('.oc-head [data-page=notices]')
    await p.waitForSelector('.nt-counts')
    assert.deepEqual(await p.locator('.nt-counts').first().locator('span').evaluateAll(els=>els.map(el=>parseInt(el.textContent))),[1,1,1])
    await capture('notices')
    await p.click('[data-withdraw="0"]')
    await p.click('.ar-decision [data-accept]')
    await p.waitForSelector('[data-withdraw="0"]',{state:'detached'})
    assert.equal((await feed()).length,1)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  if(server.exitCode===null)server.kill()
  await closed
  fs.rmSync(dir,{recursive:true,force:true})
})
