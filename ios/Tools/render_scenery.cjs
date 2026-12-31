// Offline asset pipeline. Render the unoccupied 3D island
// with anchors in normalized coordinates for native controls and pieces.
// No HTML, player state, labels or game UI in the resulting resources.
const {chromium} = require("playwright")
const fs=require("node:fs"),path=require("node:path")
const root=path.resolve(__dirname,"../../public"),output=path.resolve(__dirname,"../Arena/Resources")
async function exportSets(browser) {
  const page=await browser.newPage()
  await page.route("**/*",route=>{
    const url=new URL(route.request().url())
    if(url.pathname==="/") return route.fulfill({contentType:"text/html",body:"<!doctype html><body>"})
    const file=path.resolve(root,url.pathname.slice(1))
    if(file.startsWith(root+"/") && fs.existsSync(file))return route.fulfill({path:file})
    return route.abort()
  })
  await page.goto("http://localhost/")
  const sets=await page.evaluate(async()=>{
    const T=await import("/three.module.min.js")
    const {makeIsland,points}=await import("/games/tycoon/island.js")
    const sets={}
    function project(v,c) {
      const p=v.clone().project(c)
      return [0.5+p.x/2,0.5-p.y/2]
    }
    const bay=document.createElement("canvas")
    const st={board:Array.from({length:44},()=>({owner:"",level:0})),bridges:{4:30,18:38,34:11,42:25}}
    const stage=makeIsland(bay,st,{})
    stage.update(st);stage.resize(1500,1320,1)
    const c=new T.PerspectiveCamera(20,1500/1320,0.18,110)
    const aim=new T.Vector3(0,0.49,0.19)
    const d=17.9/(2*Math.tan(Math.PI/18))
    c.position.setFromSphericalCoords(d,Math.PI/2-0.943,0).add(aim)
    c.lookAt(aim);c.updateMatrixWorld()
    stage.paint(c,0.8,new Set(),[])
    const anchors=points.map(p=>project(p,c))
    sets.harbor={anchors,image:bay.toDataURL("image/webp",0.95)}
    return sets
  })
  const anchors={}
  for(const [name,set] of Object.entries(sets)){
    const data=Buffer.from(set.image.split(",")[1],"base64")
    if(data.length<10000)throw Error("Empty scenery "+name)
    fs.writeFileSync(path.join(output,name+".webp"),data)
    anchors[name]=set.anchors
    console.log(name,data.length,set.anchors?"set":"piece")
  }
  fs.writeFileSync(path.join(output,"scenery.json"),JSON.stringify(anchors))
}
;(async()=>{
  const browser=await chromium.launch({channel:"chrome",args:["--enable-unsafe-swiftshader"]})
  try{await exportSets(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
