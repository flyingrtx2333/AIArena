/* From the repo root: node ios/Tools/store_gallery.cjs <raw iOS captures> <output> [locale ...] */
const fs = require('node:fs')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium} = require('playwright')
const template=path.resolve(__dirname,'../Store/posters')
const copy=require(path.join(template,'editions.json'))
const base=pathToFileURL(path.resolve(__dirname,'../Arena/Resources')).href+'/'
const scenes = [
  {scene:'hero', shot:'directory', backdrop:'hall',actors:[
    ['gemini',1,4,360,346,-12], ['kimi',0,955,356,350,9],
    ['claude',2,657,338,408,8], ['openai',1,216,344,402,-6],['deepseek',0,432,312,456,0]
  ]},
  {scene:'wolf', shot:'council7',backdrop:'hall',keyArt:'../../../public/hub-mask',actors:[
    ['doubao',1,103,368,383,-8], ['grok',0,837,369,369,7]
  ]},
  {scene:'flags',shot:'army8',backdrop:'river',keyArt:'stage-junqi'},
  {scene:'pop',shot:'bubble',backdrop:'harbor',keyArt:'stage-bubble'},
  {scene:'stars',shot:'starorbit',keyArt:'spiral'},
  {scene:'ranks',shot:'ranks',backdrop:'river',actors:[
    ['qwen',0,92,385,354,-10],['zhipu',3,865,375,360,9],['gemini',2,448,315,436,0]
  ]}
]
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
