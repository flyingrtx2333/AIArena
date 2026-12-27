// Offline asset pipeline. Render the original unoccupied 3D sets at two camera
// angles, with anchors in normalized coordinates for native controls and pieces.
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
    const {valley,islands}=await import("/games/tiandao/valley.js")
    const {immortal}=await import("/games/tiandao/immortal.js")
    const {makeIsland,points}=await import("/games/tycoon/island.js")
    const sets={}
    const canvas=document.createElement("canvas")
    const renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true})
    renderer.setSize(1500,1200,false)
    renderer.shadowMap.enabled=true
    renderer.shadowMap.type=T.PCFShadowMap
    const scene=new T.Scene(),animate=valley(scene)
    await new Promise(resolve=>setTimeout(resolve,1200))
    function project(v,c) {
      const p=v.clone().project(c)
      return [0.5+p.x/2,0.5-p.y/2]
    }
    for(const top of [false,true]) {
      const c=new T.PerspectiveCamera(46,1.25,0.13,165)
      const aim=new T.Vector3(0,top?1.8:3.94,0),a=top?0.77:0.129,d=top?34:29.1
      c.position.set(0,Math.sin(a),Math.cos(a)).multiplyScalar(d).add(aim)
      c.lookAt(aim);c.updateMatrixWorld()
      animate(0.4,'风平浪静',d);renderer.render(scene,c)
      const anchors=Object.fromEntries(Object.entries(islands).map(([name,[x,y,z]])=>[name,project(new T.Vector3(x,y,z),c)]))
      sets[top?"peaks-above":"peaks"]={anchors,image:canvas.toDataURL("image/webp",0.94)}
    }
    // Export the original four models separately so their placement follows
    // the actual saved turn. Transparency preserves the floor underneath.
    const actors=document.createElement("canvas")
    const art=new T.WebGLRenderer({canvas:actors,antialias:true,alpha:true,preserveDrawingBuffer:true})
    art.setSize(350,520,false)
    const stageCast=new T.Scene()
    const light=new T.DirectionalLight(0xffedca,2.2)
    light.position.set(-3,5,6)
    stageCast.add(light,new T.HemisphereLight(0xf7faff,0xf6dbbf,1.7))
    for(const id of ["deepseek","claude","openai","gemini"]){
      const hero=immortal(stageCast,id)
      hero.pose(0.3,0,0,0)
      hero.mount.visible=false
      hero.root.rotation.y=["deepseek","claude"].includes(id)?0.4:-0.4
      const box=new T.Box3().setFromObject(hero.root)
      const y=box.max.y/2, h=box.max.y*0.52, w=h*350/520
      const cam=new T.OrthographicCamera(-w,w,h,-h,0.1,28)
      cam.position.set(0,y+1,9);cam.lookAt(0,y,0)
      art.render(stageCast,cam)
      sets["hero-"+id]={image:actors.toDataURL("image/webp",0.95)}
      hero.root.removeFromParent()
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
