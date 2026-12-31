import * as T from '/three.module.min.js'
import {mergeGeometries} from './addons.min.js'
import {HDRLoader} from './addons.min.js'
const V=(x,y,z)=>new T.Vector3(x,y,z)
const color=(c,scale=1)=>new T.Color(c).multiplyScalar(scale)
const steel=(c,metalness=.56,roughness=.49)=>new T.MeshStandardMaterial({color:c,metalness,roughness})
const tex=new T.TextureLoader()
const src='./hangar/'
const glow=(c,intensity)=>new T.MeshBasicMaterial({color:color(c,intensity)})
async function finish(name,density=2,options={}) {
 const [map,normalMap,arm]=await Promise.all(['Diffuse','nor_gl','arm'].map(k=>tex.loadAsync(src+name+'_'+k+'.jpg')))
 for(const t of [map,normalMap,arm]){ t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=8 }
 map.colorSpace=T.SRGBColorSpace
 const material=new T.MeshStandardMaterial({map,normalMap,roughnessMap:arm,aoMap:arm,normalScale:new T.Vector2(.75,.75),...options})
 material.userData.density=density
 return material
}
function stamp(w,h,paint) {
 const el=document.createElement('canvas')
 el.width=w;el.height=h
 const c=el.getContext('2d')
 paint(c,w,h)
 const t=new T.CanvasTexture(el)
 t.colorSpace=T.SRGBColorSpace;t.anisotropy=8
 return t
}
function letter(c,text,x,y,size,tint,align='center'){
 c.fillStyle=tint;c.font='900 '+size+'px "Arial Narrow",Helvetica,sans-serif';c.textAlign=align;c.textBaseline='middle';c.fillText(text,x,y)
}
function strip(c,x,y,w,h,ink) {
 c.fillStyle=ink
 for(let i=x;i<x+w-h;i+=h*1.85){
  c.beginPath();c.moveTo(i,y);c.lineTo(i+h*.75,y);c.lineTo(i+h*1.75,y+h);c.lineTo(i+h,y+h);c.fill()
 }
}
function markings(){
 return stamp(4096,3072,(ctx,w,h)=>{
  let seed=5
  const rand=()=>((seed=Math.imul(48271,seed)>>>0)/4294967296)
  const yellow='#efb035',white='#e6e7d6'
  ctx.scale(128,128)
  ctx.strokeStyle=yellow;ctx.lineWidth=.10
  ctx.strokeRect(.46,.45,31.08,23.1)
  ctx.lineWidth=.034;ctx.strokeRect(.65,.65,30.7,22.7)
  for(const z of [11.05,12.95]){
   ctx.fillStyle=yellow;ctx.fillRect(0,z,32,.067)
   ctx.fillStyle=white
   for(let x=.9;x<32;x+=1.6)ctx.fillRect(x,z+(z<12?.15:-.15),.81,.035)
  }
  for(const x of [1.1,11.3,19.6,29.6]){
    for(const z of [1.5,22.2]) {
      ctx.fillStyle='#2d2924';ctx.fillRect(x,z,1.5,.21)
      strip(ctx,x,z,1.5,.21,yellow)
    }
  }
  for(const [x,z,s] of [[6,9.15,'BAY  04'],[24,18.5,'E  02'],[14,3,'17'],[29,8,'04'],[4,17,'B  02']]){
   letter(ctx,s,x,z,.78,white)
   for (const side of [-1,1]) {ctx.fillStyle=white;ctx.fillRect(x-1.6,z+side*.5,3.2,.028)}
  }
  for(const x of [3,13,25,29]){
    ctx.save();ctx.translate(x,12)
    if(x>14)ctx.rotate(Math.PI)
    ctx.fillStyle=white;ctx.fillRect(-.67,-.10,.9,.20)
    ctx.beginPath();ctx.moveTo(.18,-.36);ctx.lineTo(.78,0);ctx.lineTo(.18,.36);ctx.fill()
    ctx.restore()
  }
  ctx.fillStyle='#e6e6db'
  for(let x=0;x<32;x+=4){
    for(let z=0;z<24;z+=4){
      if(z===12)continue
      ctx.fillRect(x-.16,z-.017,.32,.034);ctx.fillRect(x-.017,z-.16,.034,.32)
    }
  }
  // Worn forklift treads and slab joints.
  ctx.lineWidth=.082;ctx.strokeStyle='rgba(29,25,20,.18)'
  for(let i=0;i<42;i++){
   ctx.beginPath();ctx.arc((rand()-.1)*37,rand()*24,1+rand()*6,0,rand()*5);ctx.stroke()
  }
  ctx.fillStyle='#262520'
  for(let x=0;x<32;x+=4)ctx.fillRect(x,0,.007,24)
  for(let z=0;z<24;z+=4)ctx.fillRect(0,z,32,.007)
  ctx.globalCompositeOperation='destination-out'
  for(let k=0;k<58000;k++){
    ctx.globalAlpha=rand()*.95
    ctx.fillRect(rand()*32,rand()*24,rand()*.064,rand()*.032)
  }
 })
}
function batch(scene,roof=false){
 const parts=new Map()
 function add(m,g){
   if(!parts.has(m))parts.set(m,[])
   parts.get(m).push(g)
 }
 function box(m,x,y,z,w,h,d,angle=0,ry=0){
   const g=new T.BoxGeometry(w,h,d), den=m.userData.density
   if(den){
     const a=g.attributes.uv
     for(let i=0;i<24;i++){
      const scaleX=i<8?d:w,scaleY=i>=8&&i<16?d:h
      a.setXY(i,a.getX(i)*scaleX/den,a.getY(i)*scaleY/den)
     }
   }
   g.rotateZ(angle);g.rotateY(ry);g.translate(x,y,z);add(m,g)
 }
 function pole(m,a,b,r,segments=10) {
   const start=V(...a),end=V(...b),dim=start.distanceTo(end)
   const g=new T.CylinderGeometry(r,r,dim,segments)
   g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),end.sub(start).normalize()))
   g.translate((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2)
   add(m,g)
 }
 function finish(){
  for(const [m,partsForMat] of parts){
   const mesh=new T.Mesh(mergeGeometries(partsForMat),m)
   mesh.castShadow=!m.isMeshBasicMaterial
   mesh.receiveShadow=true
   if(roof)mesh.layers.set(1)
   scene.add(mesh)
   for(const g of partsForMat)g.dispose()
  }
  parts.clear()
 }
 return {box,pole,finish}
}

export async function warehouse(scene) {
 const [hdr,floor,brick,concrete,rib,door,scratch]=await Promise.all([
   new HDRLoader().loadAsync(src+'warehouse.hdr'),
   finish('garage_floor',4,{roughness:.44,color:0xa7b3bc}),
   finish('factory_brick',2.25,{color:0x9ea5a9}),
   finish('concrete_slab_wall',3.4,{color:0x839192}),
   finish('factory_wall',2.3,{color:0x658297,metalness:.46}),
   finish('painted_metal_shutter',1.4,{color:0x728688,metalness:.48}),
   tex.loadAsync(src+'hangar_concrete_floor_Diffuse.jpg')
 ])
 hdr.mapping=T.EquirectangularReflectionMapping
 scene.environment=hdr
 scene.environmentIntensity=.415
 scene.background=new T.Color(0xc0dbf1)
 scene.fog=new T.FogExp2(0x657984,.0125)
 const paint=markings()
 scratch.wrapS=scratch.wrapT=T.RepeatWrapping
 const ground=new T.Mesh(new T.PlaneGeometry(42,34),floor)
 const feet=Array.from({length:12},()=>V(0,12,0))
 ground.rotation.x=-Math.PI/2
 ground.position.set(16,0,12)
 ground.receiveShadow=true
 scene.add(ground)
 floor.onBeforeCompile=shader=>{
  shader.uniforms.paint={value:paint}
  shader.uniforms.scratch={value:scratch}
  shader.uniforms.feet={value:feet}
  shader.vertexShader='varying vec2 positionXZ;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n positionXZ=(modelMatrix*vec4(position,1.)).xz;')
  shader.fragmentShader='uniform vec3 feet[12]; uniform sampler2D paint; uniform sampler2D scratch; varying vec2 positionXZ;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
   vec2 markuv=positionXZ/vec2(32.,24.);
   vec4 mark=texture2D(paint,vec2(markuv.x,1.-markuv.y));
   float stain=texture2D(scratch,positionXZ*.17).r;
   float macro=texture2D(scratch,positionXZ*.042+vec2(.123,.365)).r;
   float inside=step(0.,min(min(markuv.x,markuv.y),min(1.-markuv.x,1.-markuv.y)));
   vec3 tile=texture2D(map,vMapUv).rgb;
   float wear=smoothstep(.04,.34,stain);
   diffuseColor.rgb=mix(diffuseColor.rgb*tile*(.32+stain*2.4+macro*.78),mark.rgb*.86,mark.a*inside*wear);
  `).replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor+(stain-.27)*.84+macro*.18,.19,.86);')
    .replace('#include <opaque_fragment>',`
      float ambient=1.;
      for(int i=0;i<12;i++) {
        vec2 d=positionXZ-feet[i].xz;
        if(i%3==0) ambient*=1.-.38*exp(-dot(d,d)*2.3-2.*feet[i].y);
        else ambient*=1.-.79*exp(-dot(d,d)*32.-max(0.,feet[i].y-.1)*7.);
      }
      outgoingLight*=ambient;
      #include <opaque_fragment>
    `)
 }
 for (const t of [floor.map,floor.normalMap,floor.roughnessMap]) t.repeat.set(10.5,8.5)
 const black=steel(0x212d32), blue=steel(0x3e545d), silver=steel(0x98a6a6), yellow=steel(0xe1a035,.41), rust=steel(0x842d1c), dark=steel(0x121c1f,.2)
 const windowlight=glow(0xc2e2ff,3.8), hot=glow(0xffd6a4,7), cool=glow(0xcbebff,9), warn=glow(0xff5a10,4)
 const decals=[]
 function board(parent,x,y,z,w,h,text,large=false) {
   const ink=stamp(1024,Math.round(1024*h/w),(c,p,q)=>{
    c.fillStyle=large?'#e5a02f':'#192b34';c.fillRect(0,0,p,q)
    c.strokeStyle=large?'#251f15':'#e6e6de';c.lineWidth=6;c.strokeRect(12,12,p-24,q-24)
    letter(c,text,p/2,q/2,Math.min(q*.78,p*1.36/text.length),large?'#211c14':'#f4f2dc')
   })
   const sign=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map:ink,roughness:.6,metalness:.19}))
   sign.receiveShadow=true;sign.position.set(x,y,z);parent.add(sign);decals.push(sign)
 }
 function wall(cx,cz,angle,length,sector){
  const group=new T.Group();group.position.set(cx,0,cz);group.rotation.y=angle;scene.add(group)
  const {box,pole,finish}=batch(group)
  box(concrete,0,1,0,length,2,.36)
  box(brick,0,4.36,0,length,4.72,.36)
  box(black,0,6.75,.12,length,.22,.45)
  box(rib,0,10.4,0,length,2.2,.36)
  box(black,0,9.33,.16,length,.2,.55)
  // Banked wired-glass clerestory with vertical mullions and narrow vent frames.
  box(windowlight,0,8.05,-.15,length,2.49,.035)
  for(let i=-length/2;i<=length/2;i+=.8)box(black,i,8.05,.05,.055,2.55,.09)
  for(let i=1;i<4;i++)box(black,0,6.79+i*.625,.06,length,.055,.1)
  for(let i=-length/2;i<=length/2;i+=4){
    box(blue,i,5.5,.4,.13,11,.49)
    for(let j of [.21,.63])box(blue,i,5.5,j,.39,11,.08)
    box(black,i,.4,.45,.63,.8,.78)
    for(let j of [.25,.7,3.4,6.55,9.7]){
      box(silver,i,j,.71,.4,.17,.035)
      for (let k of [-.14,.14])pole(black,[i+k,j,.73],[i+k,j,.77],.032,6)
    }
    box(black,i,6.02,.8,.1,.72,.7)
    box(cool,i,6.32,1.06,1.64,.074,.16)
    box(blue,i,6.4,1.06,1.72,.12,.24)
  }
  for(let i=0;i<3;i++){
    const h=4.54+i*.26
    pole(i===0?rust:silver,[-length/2,h,.88],[length/2,h,.88],i===0?.112:.071)
    for(let x=-length/2+1;x<length/2;x+=3.35)pole(black,[x,h,.88],[x+.085,h,.88],i===0?.15:.084)
  }
  box(black,0,2.78,1,8.16,5.56,.32)
  box(door,0,2.54,1.19,7.82,5.08,.052)
  for(let s of [-1,1]){
   box(yellow,s*3.97,2.6,1.28,.26,5.2,.23)
   for(let i=0;i<6;i++)box(black,s*3.97,.3+i*.33,1.404,.31,.17,.018,-s*.52)
   pole(yellow,[s*3.49,0,1.89],[s*3.49,1.18,1.89],.105)
   pole(black,[s*3.49,.5,1.89],[s*3.49,.65,1.89],.107)
   box(dark,s*4.52,1.5,.51,.33,.65,.5)
   box(warn,s*4.52,1.64,.79,.16,.085,.07)
  }
  box(blue,0,5.35,1.33,8.5,.5,.48)
  box(hot,0,5.1,1.47,3.52,.065,.16)
  board(group,0,5.97,1.43,4.4,.7,'LOADING  /  0'+sector,true)
  board(group,-6.5,4.08,.68,2.3,1.96,'0'+sector)
  board(group,6.55,3.96,.68,2.7,.7,'RESTRICTED')
  finish()
 }
 wall(16,-5,0,42,4)
 wall(16,29,Math.PI,42,2)
 wall(-5,12,Math.PI/2,34,3)
 wall(37,12,-Math.PI/2,34,1)
 const building=batch(scene), {box,pole}=building
 // Steel crash barriers are outside the exact physical stopping planes.
 for(const [cx,cz,angle,len] of [[16,0,0,32],[16,24,Math.PI,32],[0,12,Math.PI*.5,24],[32,12,-Math.PI*.5,24]]){
   const group=new T.Group();group.position.set(cx,0,cz);group.rotation.y=angle;scene.add(group)
   const p=batch(group)
   p.box(black,0,.13,-.15,len,.26,.26)
   p.box(yellow,0,.258,-.15,len,.025,.225)
   for(let x=-len*.5+.11;x<len*.5;x+=2) {
     p.box(black,x,.39,-.19,.13,.77,.16)
     p.box(yellow,x,.65,-.19,.135,.19,.17)
     p.box(blue,x,.075,-.25,.31,.15,.34)
   }
   for(const y of [.36,.78])p.pole(blue,[-len*.5,y,-.21],[len*.5,y,-.21],.041)
   p.finish()
 }
 // Two flights up to the maintenance corridor, with stringers, grating, railings.
 for(const side of [-1,1]){
   const start=16+side*5
   for(let i=0;i<24;i++){
    const x=start+side*i*.295, y=.19*(i+1)
    box(blue,x,y,25.34,.318,.095,1.7)
    box(yellow,x-side*.133,y+.046,25.34,.043,.024,1.71)
    if(i%3===0) for(const z of [24.54,26.14])pole(yellow,[x,y,z],[x,y+1.08,z],.032)
   }
   for(const z of [24.54,26.14]){
    for(const h of [.73,1.23])pole(yellow,[start,h,z],[start+side*7,h+4.5,z],.045)
    box(blue,start+side*3.4,2.15,z,8.3,.22,.1,side*.573)
   }
   box(black,16+side*16.2,4.45,25.34,8.67,.22,1.78)
   for(let x=12;x<=20;x+=1.3) {
     pole(yellow,[16+side*x,4.5,24.5],[16+side*x,5.65,24.5],.031)
     if(x>13.3)box(blue,16+side*x,2.25,25.55,.15,4.5,.23)
   }
   for(const h of [5.12,5.65])pole(yellow,[16+side*12,h,24.5],[16+side*20,h,24.5],.04)
 }
 // Suspended bridge crane. A separate roof layer is cut away for elevated observers.
 const roof=batch(scene,true)
 for(let x=-4;x<37;x+=5) {
   roof.box(rib,x+.35,11.35,12,3.05,.11,34)
   roof.box(windowlight,x+2.85,11.5,12,1.95,.03,34)
   for(const d of [-1.15,1.89,3.82])roof.box(black,x+d,11.24,12,.095,.22,34)
   for(let z=-4;z<29;z+=1.35)roof.box(black,x+2.83,11.37,z,2,.054,.058)
 }
 for(let z=-4;z<=29;z+=4){
   for(let y of [9.56,11.13]){
     roof.box(blue,16,y,z,42,.23,.13)
     roof.box(black,16,y-.11,z,42,.054,.31)
   }
   for(let i=0;i<26;i++)roof.box(blue,-4+i*1.6,10.36,z,2.21,.11,.118,i%2?.74:-.74)
   if(z%8===0)for(let x=0;x<=32;x+=8) {
     for(let u of [-.75,.75])roof.pole(black,[x+u,8.43,z],[x+u,9.56,z],.016)
     roof.box(silver,x,8.39,z,2.34,.18,.35)
     roof.box(cool,x,8.29,z,2.2,.048,.27)
   }
 }
 for(let z of [1.25,22.75]){
   roof.box(blue,16,7.9,z,42,.35,.28)
   roof.box(black,16,8.1,z,42,.1,.47)
 }
 for(let x of [20.6,22.7]){
   roof.box(yellow,x,8.62,12,.21,.84,22.65)
   for(let h of [8.19,9.05])roof.box(yellow,x,h,12,.65,.115,22.65)
   for(let z=1;z<=23;z+=1.3)roof.box(yellow,x,8.62,z,.53,.76,.041)
 }
 roof.box(blue,21.64,8.56,15.8,2.39,.93,2.1)
 for(let x of [21.47,21.81])roof.pole(black,[x,6.27,15.8],[x,8.24,15.8],.024)
 roof.box(yellow,21.64,6.38,15.8,.64,.51,.31)
 for(let i=-1;i<=1;i++)roof.box(black,21.64+i*.2,6.38,15.96,.09,.52,.03,-.39)
 building.finish();roof.finish()
 const sun=new T.DirectionalLight(0xffdda8,6.8)
 sun.position.set(3,24,-3)
 sun.target.position.set(16,0,12)
 sun.castShadow=true
 sun.shadow.mapSize.set(3072,3072)
 Object.assign(sun.shadow.camera,{left:-26,right:26,top:23,bottom:-23,near:.4,far:70})
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.bias=-.00014;sun.shadow.normalBias=.017
 sun.shadow.radius=2.25
 // Broad cool light from the clerestory. Its cropped shadow volume starts
 // below the roof, giving runners a second, softer penumbra in the shade.
 const fill=new T.DirectionalLight(0xd4e9ff,1.07)
 fill.position.set(20,12,16)
 fill.target.position.set(16,0,12)
 fill.castShadow=true
 fill.shadow.mapSize.set(1536,1536)
 Object.assign(fill.shadow.camera,{near:.1,far:25,top:21,bottom:-21,left:-22,right:22})
 fill.shadow.camera.updateProjectionMatrix()
 fill.shadow.radius=5.8
 fill.shadow.normalBias=.027
 fill.shadow.bias=-.00035
 scene.add(sun,sun.target,fill,fill.target,new T.HemisphereLight(0x95bfff,0xd9aa90,.42))
 for(let [x,z] of [[16,-2],[16,26],[34,12],[-2,12]]){
   scene.add(Object.assign(new T.PointLight(0xffab5a,27,11,2),{name:'Dock light'}))
   scene.children.at(-1).position.set(x,4.55,z)
 }
 return {sun,feet}
}
