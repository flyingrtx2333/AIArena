// Stock and service bays. The playable floor and the three loading lanes stay clear.
// Asset credits and source links are in stock/CREDITS.md.
import * as T from '/three.module.min.js'
import { GLTFLoader } from './addons.min.js'

export async function stock(scene) {
  const loader = new GLTFLoader(), Y = new T.Vector3(0,1,0)
  const batches = {}, models = {}
  const names = 'shelf bench bin box can drum cart chest motor fire wheel tyre ladder paint tin case'.split(' ')
  await Promise.all(names.map(async name => {
    const {scene:root} = await loader.loadAsync(new URL('./stock/'+name+'.glb',import.meta.url).href)
    root.updateMatrixWorld()
    const bb = new T.Box3().setFromObject(root,true), center = bb.getCenter(new T.Vector3())
    const origin = new T.Matrix4().makeTranslation(-center.x,-bb.min.y,-center.z)
    models[name] = []
    root.traverse(o=>{
      if(!o.isMesh)return
      // These props stay in their original rest poses, including the adjustable rim.
      o.geometry.morphAttributes={}
      const mat=o.material
      if(mat.map) mat.map.anisotropy=4
      if(mat.normalMap) mat.normalScale.setScalar(.72)
      models[name].push({geo:o.geometry,mat,transform:origin.clone().multiply(o.matrixWorld)})
    })
  }))
  const cube = new T.BoxGeometry(), identity = new T.Matrix4()
  models.beam=[{geo:cube,mat:new T.MeshStandardMaterial({roughness:.64,metalness:.38}),transform:identity}]
  models.slat=[{geo:cube,mat:new T.MeshStandardMaterial({roughness:.9}),transform:identity}]

  // Removable rack bay plates, one image and one draw call for the full aisle.
  const canvas=document.createElement('canvas')
  canvas.width=1024;canvas.height=128
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#d6a02b';ctx.fillRect(0,0,1024,128)
  ctx.fillStyle='#17212a';ctx.font='bold 79px monospace';ctx.fillText('LOAD LIMIT',23,92)
  ctx.fillRect(535,12,6,104)
  ctx.font='bold 35px monospace';ctx.fillText('MAX   850 KG',574,53)
  for(let x=576;x<990;x+=12)ctx.fillRect(x,68,2+(x*7%9),36)
  const label = new T.CanvasTexture(canvas)
  label.colorSpace=T.SRGBColorSpace
  models.tag=[{geo:new T.PlaneGeometry(1,1),mat:new T.MeshStandardMaterial({map:label}),transform:identity}]

  let bay, seed=1519
  function rand(){ seed=(seed*16807)%2147483647; return seed/2147483647 }
  function place(name,x,y,z,size=1,yaw=0,tint=0xffffff,tilt=0) {
    const scale=Array.isArray(size)?new T.Vector3(...size):new T.Vector3(size,size,size)
    const q=new T.Quaternion().setFromEuler(new T.Euler(tilt,yaw,0,'YXZ'))
    const matrix=new T.Matrix4().compose(new T.Vector3(x,y,z),q,scale)
    matrix.premultiply(bay)
    ;(batches[name]??=[]).push([matrix,new T.Color(tint)])
  }
  const beam=(x,y,z,w,h,d,color)=>place('beam',x,y,z,[w,h,d],0,color)
  // 1.2 m fork-entry skids. Each has three runners, spacers and a slatted deck.
  function skid(x,z,y=0) {
    const wood=[0x91704c,0xab8053,0xb9976a,0x846446]
    const plank=(x,y,z,w,h,d)=>place('slat',x,y,z,[w,h,d],0,wood[Math.floor(rand()*4)])
    for(const u of [-.49,0,.49]) {
      plank(x+u,y+.012,z,.155,.024,.92)
      for(const v of [-.39,0,.39])plank(x+u,y+.068,z+v,.148,.09,.135)
    }
    for(let j=-3;j<=3;j++)plank(x,y+.126,z+j*.134,1.2,.026,.116)
  }
  function load(x,z,kind) {
    skid(x,z)
    if(kind==='empty'){skid(x,z,.14);skid(x,z,.28);return}
    if(kind==='barrels') {
      for(const i of [-1,1])place('drum',x+i*.29,.14,z,.86,i*.86)
    }else if(kind==='bins'){
      for(let k=0;k<3;k++)for(const i of [-1,1])for(const j of [-1,1])
        place('bin',x+i*.27,.14+.258*k,z+j*.208,1,0,k===2?0xd8ae52:0x548e98)
    }else{
      const n=kind==='short'?2:3
      for(let k=0;k<n;k++)for(const i of [-1,1])for(const j of [-1,1])
        place('box',x+i*.273,.14+k*.348,z+j*.208,[1.02,1.015,1.048],(rand()>.5?1:-1)*Math.PI/2,k===1?0xf3e2c7:0xffffff)
      for(const i of [-1,1]) {
        for(const j of [-1,1])beam(x+i*.29,.14+n*.174,z+j*.409,.024,n*.348,.011,0x274045)
        beam(x+i*.29,.14+n*.348,z,.024,.009,.82,0x274045)
      }
    }
  }
  function tyre(x,y,z,scale=1) {
    place('tyre',x,y,z,1.28*scale)
    place('wheel',x,y+.139*scale,z,1.24*scale)
  }
  function tools(x,y,z) {
    place('chest',x-.43,y,z,1.22)
    place('paint',x+.21,y,z+.16,1.38)
    for(let i=0;i<3;i++)place('tin',x+.48+i*.182,y,z+.1,1.36,.22*i)
  }
  function rack(x,index) {
    const z=-2.74, color=index%3===1?0x456581:0x405461
    place('shelf',x,0,z,[.22,.195,.22])
    for(const i of [-1,1]){
      beam(x+i*1.167,2.075,z+.532,.09,4.15,.083,color)
      beam(x+i*1.167,.242,z+.543,.127,.484,.116,0xe2a446)
    }
    // The five actual shelf planes, measured from the bottom of the steel feet.
    for(const [j,h] of [.262,1.247,2.235,3.222,4.156].entries()){
      beam(x,h-.077,z+.537,2.28,.127,.071,0xba5426)
      if(j===3)place('tag',x+.57,h-.077,z+.574,[.84,.105,1])
      if(j===4) {
        // Keep only light, closed cartons on the unguarded top shelf.
        if(index%3===0) {
          for(let i=0;i<3;i++)
            place('box',x+(i-1)*.68,h,z,1.52,rand()*.08-.04,0xeee5d0)
        }
        continue
      }
      const kind=(index*4+j*2)%9
      if(kind===0){
        place('motor',x-.42,h,z+.044,1.26)
        place('can',x+.48,h,z+.18,1.28)
      }else if(kind===1){
        for(let i=-1;i<=1;i++)tyre(x+i*.713,h,z+.2,.91)
      }else if(kind===2){
        tools(x,h,z+.15)
      }else if(kind===3){
        for(let i=0;i<4;i++)place('can',x-.765+i*.51,h,z+.22,1.28,rand()*.18)
      }else if(kind===4||kind===6){
        for(let i=-1;i<=1;i++){
          const n=(i+index)%3===0?1:2
          for(let k=0;k<n;k++)place('bin',x+i*.72,h+.35*k,z+.14,1.358,0,[0xe89039,0x357791,0xbb6252,0x7d9081][(index+j)%4])
        }
      }else{
        for(let i=-1;i<=1;i++) {
          const scale=1.28+rand()*.22
          place('box',x+i*.671,h,z+.047,scale,rand()*.13-.065,rand()>.6?0xe4d9ca:0xffffff)
        }
      }
    }
  }
  function service(x) {
    const z=-2.75
    place('bench',x,0,z,1.32)
    place('chest',x-.835,.848,z+.036,1.11)
    place('bin',x-.785,1.74,z,.982,0,0x608fb3)
    place('motor',x+.67,0,z,1.15)
    place('bin',x+.61,.848,z,1.38,0,0xd18e39)
    for(let i=0;i<3;i++)place('can',x+.21+.427*i,1.426,z+.16,1.09)
    place('box',x+.46,2.302,z,1.34)
    place('box',x+1.04,2.302,z,1.22)
    place('fire',x-1.21,0,-1.673,1.22)
  }
  // All local work bays face +Z. Rotate west and east walls toward the floor.
  function wall(x,z,angle) {bay=new T.Matrix4().makeRotationAxis(Y,angle).setPosition(x,0,z)}
  wall(0,0,0)
  rack(1.4,1);rack(3.88,2);rack(6.36,3)
  service(9.25)
  load(.94,-1.15,'boxes');load(2.35,-1.15,'short')
  place('cart',5.61,0,-1.16,1.03,-.13)
  place('drum',6.97,0,-1.28,1.09)
  place('ladder',7.59,0,-2.04,1.29)
  wall(21,0,0)
  place('case',.87,0,-2.72,1.46)
  place('case',2.33,0,-2.72,1.46)
  for(let i=0;i<3;i++)rack(4.285+2.48*i,4+i)
  place('fire',.4,0,-1.83,1.33)
  place('cart',2.95,0,-1.08,.96,.12)
  load(7.22,-1.22,'barrels');load(8.64,-1.22,'empty');load(10.1,-1.22,'bins')
  for(const [id,x,z,angle] of [[0,0,8,1],[1,0,24,1],[2,32,0,-1],[3,32,16,-1]]) {
    wall(x,z,angle*Math.PI/2)
    if(id%2){
      service(1.72)
      rack(4.94,id+1)
      place('ladder',3.62,0,-1.87,1.35)
      place('case',7.07,0,-2.7,1.34)
      load(5.63,-1.07,'boxes')
      load(7.02,-1.07,id===1?'barrels':'short')
      place('tyre',1.41,.125,-1.62,1.47,0,0xffffff,Math.PI/2)
      place('tyre',1.41,.366,-1.62,1.47,0,0xffffff,Math.PI/2)
      place('motor',2.63,0,-1.18,1.18,-.09)
    }else{
      rack(1.38,id+2);rack(3.88,id+3);rack(6.38,id)
      load(.88,-1.17,id?'boxes':'empty')
      load(2.26,-1.17,'barrels')
      place('motor',6.81,0,-1.22,1.5,.14)
      tyre(5.37,0,-1.17,1.29)
    }
  }
  // Split only the heaviest batches by side so Three can cull the rear aisles.
  function draw(name,batch,{geo,mat,transform}) {
    const mesh=new T.InstancedMesh(geo,mat,batch.length)
    mesh.name='Warehouse '+name
    batch.forEach(([matrix,color],index)=>{
      mesh.setMatrixAt(index,matrix.clone().multiply(transform))
      mesh.setColorAt(index,color)
    })
    mesh.castShadow=name!=='tag'
    mesh.receiveShadow=true
    scene.add(mesh)
  }
  for(const [name,batch] of Object.entries(batches))for(const model of models[name]) {
    if ((model.geo.index?.count || 0)*batch.length < 90000) {
      draw(name,batch,model)
      continue
    }
    const groups=[[],[],[]]
    for (const item of batch) {
      const x=item[0].elements[12]
      groups[x<0?0:x>32?2:1].push(item)
    }
    for (const items of groups) if(items.length)draw(name,items,model)
  }
}
