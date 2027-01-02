/* From the repo root: node ios/Tools/store_gallery.cjs <raw iOS captures> <output> [locale ...] */
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { characters } = require('../../public/shared/model-names.json')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium} = require('playwright')
const template=path.resolve(__dirname,'../Store/posters')
const copy=require(path.join(template,'editions.json'))
const base=pathToFileURL(path.resolve(__dirname,'../Arena/Resources')).href+'/'
// Each entry is a single uncropped portrait, positioned from its top center.
// A negative width mirrors a character toward the middle of the scene.
const scenes = [
  {scene:'hero', shot:'lobby', backdrop:'hall',actors:[
    ['wutong',127,427,305,-7], ['shian',1193,427,-305,7],
    ['tangli',365,386,362,-4], ['xiaobai',955,386,-362,4], ['xiaoyu',660,351,406]
  ]},
  {scene:'wolf', shot:'council7',backdrop:'hall',keyArt:'../../../public/hub-mask',actors:[
    ['yuelan',263,379,418,-6], ['nanxing',1057,379,-418,6]
  ]},
  {scene:'flags',shot:'army8',backdrop:'river',keyArt:'stage-junqi',actors:[
    ['qingshan',156,376,365,-5], ['mingchuan',1164,376,-365,5]
  ]},
  {scene:'ranks',shot:'ranks',backdrop:'river',actors:[
    ['aliya',267,409,364,-7], ['moli',1053,409,-364,7], ['zhixia',660,352,430]
  ]}
]
// Only the original cast has no associated model families.
const roster = Object.keys(characters).filter(id => characters[id].families.length === 0)
const featured = scenes.flatMap(scene => scene.actors.map(([id]) => id))
assert.deepEqual(featured.sort(), roster.sort(), 'Use each original character exactly once')

async function render() {
  const [src,output,...locales]=process.argv.slice(2)
  if(!src||!output)throw Error('Specify capture and output directories')
  const browser=await chromium.launch({channel:'chrome',args:['--disable-gpu','--disable-dev-shm-usage']})
  const results={}
  try {
    const page=await browser.newPage({viewport:{width:1320,height:2868},deviceScaleFactor:1})
    await page.goto(pathToFileURL(path.join(template,'sheet.html')).href)
    for(const locale of locales.length?locales:Object.keys(copy)){
      const lang=locale.startsWith('zh')?'zh-Hans':'en'
      const out=path.join(output,locale)
      fs.mkdirSync(out,{recursive:true})
      results[locale]=[]
      for (const [i,details] of scenes.entries()) {
        const [name,title]=copy[locale][i]
        const shot=typeof details.shot==='string'?details.shot:details.shot[lang]
        const screen=pathToFileURL(path.resolve(src,lang+'--'+shot+'.png')).href
        const dims=await page.evaluate(options=>window.draw(options),{...details,base,screen,name,title,locale})
        const file='0'+(i+1)+'-'+details.scene+'.jpg'
        await page.screenshot({path:path.join(out,file),type:'jpeg',quality:95})
        results[locale].push({file,title,shot,dims})
      }
      console.log(locale,results[locale].map(r=>r.dims[0]).join(' '))
    }
  } finally {await browser.close()}
  const file=path.join(output,'render.json')
  const earlier=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{}
  fs.writeFileSync(file,JSON.stringify({...earlier,...results},null,2))
}
render().catch(err=>{console.error(err);process.exitCode=1})
