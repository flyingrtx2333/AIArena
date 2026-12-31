import {town} from './town.js'
import * as T from '/three.module.min.js'
import {GLTFLoader} from './addons.min.js'
import {forms} from './maps.js'
import {warehouse} from './warehouse.js'
import {stock} from './stock.js'
import {props} from './props.js'
import {market} from './market.js'

const V = (...a)=>new T.Vector3(...a)
export async function models(scene,dir,names){
 const loader=new GLTFLoader(),source={},instances=new Map()
 await Promise.all(names.map(async n=>{
  const {scene:root}=await loader.loadAsync('./'+dir+'/'+n+'.glb')
  root.updateMatrixWorld(true)
  let bb=new T.Box3().setFromObject(root,true),c=bb.getCenter(V()),size=bb.getSize(V())
  const center=new T.Matrix4().makeTranslation(-c.x,-bb.min.y,-c.z)
  const list=[]
  root.traverse(o=>{
   if(!o.isMesh)return
   o.geometry.morphAttributes={}
   const m=o.material
   if(m.map)m.map.anisotropy=8
   if(m.normalMap)m.normalScale.setScalar(.84)
   if(m.transparent&&n!=='lamp'){m.alphaTest=.46;m.transparent=false;m.depthWrite=true;m.side=T.DoubleSide}
   if(n==='urn')m.color.set(0xd5a875)
   if(n==='plant')m.color.set(0xd4d2ad)
   if(n==='tree')m.color.set(m.alphaTest?0xb6c774:0xab9a89)
   if(n==='lamp'&&m.name.includes('bulb'))m.emissive.set(0xffc883).multiplyScalar(2)
   list.push({geo:o.geometry,mat:m,offset:center.clone().multiply(o.matrixWorld)})
  })
  source[n]={list,size}
 }))
 function model(n,x,y,z,w,h,d,yaw=0,actor=false,tint=0xffffff){
  const s=source[n],{size}=s
  if(!w)w=h*size.x/size.y
  if(!d)d=h*size.z/size.y
  const matrix=new T.Matrix4().compose(V(x,y,z),new T.Quaternion().setFromAxisAngle(V(0,1,0),yaw),V(w/size.x,h/size.y,d/size.z))
  const group=actor?new T.Group():null
  for(const item of s.list){
   const m=matrix.clone().multiply(item.offset)
   if(group){
    const o=new T.Mesh(item.geo,item.mat)
    o.castShadow=o.receiveShadow=true;o.matrixAutoUpdate=false;o.matrix.copy(m)
    group.add(o)
   }else{
    if(!instances.has(item))instances.set(item,[])
    instances.get(item).push([m,tint])
   }
  }
  return group
 }
 function finish(){
  for(const [{geo,mat},parts] of instances){
   // A single bounding sphere for e.g. thirty street lamps spans the whole
   // map. Keep cheap props batched but cull dense decorations by street.
   const faces=(geo.index??geo.attributes.position).count/3
   const cells=new Map()
   for(const item of parts){
    const e=item[0].elements
    const key=faces*parts.length>38000?Math.floor(e[12]/9)+','+Math.floor(e[14]/9):''
    if(!cells.has(key))cells.set(key,[])
    cells.get(key).push(item)
   }
   for(const cell of cells.values()){
    const inst=new T.InstancedMesh(geo,mat,cell.length)
    cell.forEach(([m,c],i)=>{inst.setMatrixAt(i,m);inst.setColorAt(i,new T.Color(c))})
    inst.castShadow=inst.receiveShadow=true;scene.add(inst)
   }
  }
  instances.clear()
 }
 return {model,finish}
}

export async function scenery(scene,map){
 const geo=map.solid.filter(s=>['wall','box','ramp'].includes(s.kind))
 const extras=map.town?'pot lamp tree bucket fern':map.port?'pot fern lion statue lamp lampion brass bucket tree':'shelf can case chest tyre wheel tin cart'
 const [lib,building,kits]=await Promise.all([
  models(scene,map.port?'city':'stock',[...map.pool,...extras.split(' ')]),
  map.port?null:warehouse(scene),map.port?null:props(geo.map(o=>({...o,id:o.kind[0].toUpperCase()+o.id}))),map.port?null:stock(scene)
 ])
 const {model,finish}=lib
 const lamps=map.town?await town(scene,map,model,models):map.port?await market(scene,map,model):building
 if(!map.port){
  kits.forEach((kit,i)=>{
    const s=geo[i];kit.position.set(s.x,0,s.z);kit.rotation.y=s.yaw||0;scene.add(kit)
  })
  for(const {x,z} of map.solid.filter(o=>o.kind==='rack')){
   model('shelf',x,0,z,3.5,2.75,1)
   for(let k=0;k<4;k++)for(let t=0;t<4;t++){
    const p=['box','case','tin','bin','paint','chest','can','tyre','motor'][(t+3*k+Math.floor(x))%9]
    model(p,x+(t-1.5)*.82,.135+.647*k,z,.69,.49,.56,.06*Math.sin(x*k+z*t))
   }
  }
 }
 finish()
 const statics=new Map()
 function form(skin){
  let [,w,h,d]=forms[skin]
  return model(skin,0,0,0,w,h,d,0,true)
 }
 for(let s of map.solid)if(s.skin){
  const mesh=form(s.skin);mesh.position.set(s.x,s.y,s.z);mesh.rotation.y=s.yaw
  scene.add(mesh);statics.set(s.id,mesh)
 }
 scene.updateMatrixWorld(true)
 return {...lamps,statics,form}
}
