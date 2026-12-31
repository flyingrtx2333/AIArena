import {streetReflections} from './reflections.js'
import {streetLight,penumbra} from './bounce.js'
import {hillside} from './hillside.js'
import * as T from '/three.module.min.js'
import {HDRLoader} from './addons.min.js'
import {street} from './borgo.js'
import {groundOcclusion} from './ground.js'
import {craft,pi,V,material,dye,solid,sRGB,renderFinish} from './masonry.js'
import {architecture} from './architecture.js'
import {chapel} from './church.js'
import {details} from './details.js'

async function paints(){
 const [pave,fan,plaster,wear,old,brick,roof,limestone,stone,wood]=await Promise.all([
   material('pave',3.11,0xffefdd,2.21,.93),material('fan',3.27,0xfff9eb,2.36,1.084),
   material('lime',2.41,0xffffff,1.66,.87),material('wear',3.1,0xffffff,1,.7),
   material('old',2,0xd6d5c9,1,.59),material('clay',2.29,0xffe1ce,1.43,.8),
   material('roof',2.295,0xd99170,1.077,.74),material('lime',1.8,0xffedd7,1.61,.51),
   material('rock',2.913,0xffedda,1.044,.678),material('wood',1.958,0xffdebe,2.114,.83)
 ])
 const cream=dye(limestone,0xffeed3,1.72),iron=solid(0x2c3034,.57,.51),black=solid(0x1a1716)
 const timber=dye(wood,0xa07e5e,1.68),brass=solid(0xe6b55f,.72,.37),terra=dye(limestone,0xc06943,1.38)
 const shades=[0x31756c,0x4e6c62,0x56352a,0x2c555e,0x4d6c47].map(c=>dye(limestone,c,1.38))
 const wall=[0xe89e57,0xf5e2b7,0xffeecb,0xdf936e,0xffcd63,0xf0d5ac].map(c=>renderFinish(dye(plaster,c,1.88),wear,old))
 return {trim:dye(limestone,0xd6c4ac,1.33),pave,fan,plaster,brick,roof,limestone,stone,wood,cream,iron,black,timber,brass,terra,shades,wall,zinc:solid(0x717472,.57,.57),copper:solid(0x695241,.61,.55),glass:solid(0x435360,.72,.208)}
}
function paving(scene,map,m,k){
 const {at,box,add}=k
 const {fan,pave,limestone,stone,iron}=m
 at()
 const patches=(x,z,w,d,level,mat,scale)=>{
  const geo=new T.PlaneGeometry(w,d,1,Math.ceil(d*3)).rotateX(-pi/2).translate(x,0,z)
  const p=geo.attributes.position,uv=geo.attributes.uv
  for(let j=0;j<p.count;j++){
   const Z=p.getZ(j),X=p.getX(j)
   p.setY(j,street(Z)+level);uv.setXY(j,X/scale,-Z/scale)
  }
  geo.computeVertexNormals();add(mat,geo)
 }
 patches(22,17,48,38,0,pave,2.72)
 patches(20.83,16.77,4.37,34.96,.012,fan,3.16)
 patches(22,4.741,44,9.642,.019,fan,3.16)
 // Travertine gutters either side of the central strip, with recessed cast-iron drains.
 for(let u of [18.65,23.01]){
  for(let j=0;j<33;j++){
   const z=9.55+(j+.5)*.754,sl=z>11&&z<25?.1194:0
   box(limestone,u,street(z)+.014,z,.205,.067,.753,.006,sl)
   box(stone,u+(u<20?-.189:.189),street(z)-.003,z,.166,.047,.75,0,sl)
  }
  for(let z of [10.31,16.881,24.636,29.51]){
   const dx=u+(u<20?-1:1)*.278
   const sl=z>11&&z<25?.1194:0
   box(iron,dx,street(z)+.013,z,.289,.024,.478,.004,sl)
   for(let t=-5;t<=5;t++)box(m.zinc,dx,street(z+.038*t)+.028,z+.038*t,.245,.012,.016,0,sl)
  }
 }
 for(const o of map.solid)if(o.kind==='house'){
  const a=o.x-o.w/2,b=a+o.w,t=o.z-o.d/2,f=t+o.d
  for(const x of [a-.218,b+.218]){
   const n=Math.ceil(o.d/.81)
   for(let j=0;j<n;j++){
    const z=t+(j+.5)*o.d/n
    box(limestone,x,street(z)+.012,z,.44,.063,o.d/n-.006,.005,z>11&&z<25?.1194:0)
   }
  }
  for(const z of [t-.202,f+.202])patches(o.x,z,o.w+.704,.402,.035,stone,3.21)
 }
 return groundOcclusion(map,[pave,fan])
}
function furniture(map,m,k,models,extras,detail){
 const {box,at,rod,line,place}=k
 const {wood,limestone,stone,brick,cream,iron}=m
 for(const o of map.solid){
  const {x,y,z,w,h,d,kind}=o
  at(x,z,0,y)
  if(kind==='stair'||kind==='landing'){
   box(stone,0,h*.5,0,w,h,d)
   box(cream,0,h-.051,0,w+.034,.102,d+.024,.009)
  }else if(kind==='garden'){
   box(brick,0,h*.5,0,w,h,d)
   box(stone,0,h,0,w+.095,.17,d+.098,.011)
   const count=Math.floor(Math.max(w,d)*1.3)
   for(let i=0;i<count;i++)place(extras,'weed',w>d?(i-(count-1)*.5)*.659:0,h+.053,w<d?(i-(count-1)*.5)*.684:0,1,.91+.262*Math.sin(i*5),.78,i)
  }else if(kind==='well'){
   for(let j=0;j<3;j++){
    rod(stone,0,.16+j*.273,0,.947,.279,.956,12)
    rod(limestone,0,.277+j*.273,0,1.022,.073,1.024,12)
   }
   rod(cream,0,.85,0,1.097,.177,1.112,12)
   rod(m.glass,0,.944,0,.849,.027,.84,24)
   for(const s of [-1,1]){
    rod(wood,s*.99,1.29,0,.06,2.11)
    line(iron,[s*.99,2.02,0],[s*.59,2.326,0],.021)
   }
   box(wood,0,2.324,0,2.34,.124,.153)
   rod(iron,0,2.11,0,.174,.072,.174,16,pi/2)
   line(wood,[.168,.877,.05],[.168,2.12,.05],.014)
   place(models,'bucket',-.172,.946,.878,.381,.41,.375)
  }else if(kind==='amphora'){
   place(models,'pot',0,-.024,0,w,.789,d,.43,0xdd986b)
   place(models,'fern',0,.486,0,1.104,1.08,.983,.31,0xabca73)
   detail.spray(.02,.842,.13,.431,.263,.423,127)
   detail.spray(.11,1.032,.196,.31,.152,.324,87,2)
  }else if(kind==='oak'||kind==='cypress'||kind==='shade'){
   box(stone,0,h*.5,0,w,h,d)
   box(limestone,0,h,0,w+.114,.15,d+.115,.016)
   const oak=kind==='oak',shade=kind==='shade'
   place(models,'tree',0,h+.02,0,oak?8.54:shade?3.81:3.66,oak?8.23:shade?4.83:7.183,oak?7.645:shade?4.43:3.66,x,0xd6e286)
   for(let a=0;a<6;a++)place(extras,'herb',.574*Math.cos(a),h+.069,.59*Math.sin(a),.88,.682,.97,a)
  }else if(kind==='bench')place(extras,'bench',0,0,0,w,h,d,z<10?pi:0)
 }
 at()
 // Suspended service drops and laundry between occupied first floors.
 const {span}=detail
 span([15.88,7.08,10.01],[15.91,6.949,6.79],.38)
 span([17.68,6.68,27.6],[23.93,7.18,24.64],.426,true)
 span([17.71,6.11,21.7],[23.87,6.71,20.44],.741)
 span([17.71,6.01,21.73],[23.87,6.58,20.41],.95)
 span([14.48,6.28,19.43],[11.83,6.59,15.1],.46)
 span([29.8,6.32,18.27],[28.72,7.89,14.51],.51)
 span([35.79,5.79,25.81],[44,6.2,26.88],.761,true)
 span([30.24,7.81,18.52],[35.62,6.16,24.91],.49)
 span([5.25,7.1,15.15],[6.34,6.4,19.56],.489,true)
}
export async function town(scene,map,model,library){
 const [sky,m,extra]=await Promise.all([new HDRLoader().loadAsync('./city/sky.hdr'),paints(),library(scene,'town',['bench','weed','herb','hose'])])
 sky.mapping=T.EquirectangularReflectionMapping
 scene.environment=scene.background=sky
 scene.backgroundIntensity=1.321;scene.environmentIntensity=.548
 scene.fog=new T.FogExp2(0xe5e5da,.0071)
 const sun=new T.DirectionalLight(0xffdeb0,6.23)
 sun.position.set(33,32,42);sun.target.position.set(22,0,17)
 sun.userData.town=true;sun.castShadow=true;sun.shadow.mapSize.set(4096,4096)
 Object.assign(sun.shadow.camera,{left:-29,right:29,bottom:-26,top:27,near:.12,far:88})
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.normalBias=.013;sun.shadow.bias=-.000092;sun.shadow.radius=1.91
 const bounce=new T.HemisphereLight(0x91c8ff,0xffc592,1.35)
 scene.add(sun,sun.target,bounce)
 const kit=craft(scene),detail=details(scene,kit,m,model,extra.model)
 const feet=paving(scene,map,m,kit)
 streetLight(map,[m.fan,m.pave,m.stone,m.limestone,m.cream,m.wood,m.brick,m.timber,m.trim,...m.wall,...m.shades])
 architecture(map,kit,m,model,extra.model,detail)
 chapel(kit,m,model)
 furniture(map,m,kit,model,extra.model,detail)
 hillside(kit,m,detail,model);kit.finish();extra.finish()
 const reflections=streetReflections(scene,m)
 if(innerWidth>=740)penumbra([m.pave,m.fan,m.wood,m.timber,m.brick,m.stone,m.limestone,m.trim,...m.wall])
 return {sun,feet,animate:detail.animate,cloth:detail.cloth,reflections}
}
