import {groundOcclusion} from './ground.js'
import * as T from '/three.module.min.js'
import {HDRLoader} from './addons.min.js'
import {mergeGeometries} from './addons.min.js'
const V=(...a)=>new T.Vector3(...a), pi=Math.PI
function solid(color,metalness=0,roughness=.78){return new T.MeshStandardMaterial({color,roughness,metalness})}
async function pbr(n,meters,color,amount=1){
 const local=['stone','dark','slabs'].includes(n)
 const [map,normalMap,mask]=await Promise.all(['diff','nor','arm'].map(s=>new T.TextureLoader().loadAsync('./city/'+n+'_'+s+'.webp')))
 for(const t of [map,normalMap,mask]){t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=8}
 map.colorSpace=T.SRGBColorSpace
 const mat=new T.MeshStandardMaterial({map,normalMap,aoMap:mask,roughnessMap:mask,color,roughness:.88,normalScale:new T.Vector2(amount,local?-amount:amount)})
 mat.userData.meters=meters
 return mat
}
function paint(m,c){const o=m.clone();o.color.set(c);return o}
function signMat(text,c,back){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=192
 const q=canvas.getContext('2d')
 q.fillStyle=back;q.fillRect(0,0,1024,192);q.lineWidth=5;q.strokeStyle=c;q.strokeRect(14,14,996,164)
 q.font='bold 91px Georgia';q.fillStyle=c;q.textAlign='center';q.textBaseline='middle'
 q.fillText(text,512,103,934)
 const t=new T.CanvasTexture(canvas);t.anisotropy=8;t.colorSpace=T.SRGBColorSpace
 return new T.MeshStandardMaterial({map:t})
}
// Batch architecture by finish. Local facade coordinates have +z pointing into the street.
function builder(scene){
 const world=new T.Matrix4(),chunks=new Map()
 function base(x=0,z=0,yaw=0,y=0){world.makeRotationY(yaw).setPosition(x,y,z)}
 function add(m,g){
  if(!chunks.has(m))chunks.set(m,[])
  g.applyMatrix4(world)
  chunks.get(m).push(g.index?g.toNonIndexed():g)
 }
 function box(m,x,y,z,w,h,d,rx=0,rz=0){
  const g=new T.BoxGeometry(w,h,d),a=g.attributes.uv,r=m.userData.meters
  if(r)for(let i=0;i<24;i++)a.setXY(i,a.getX(i)*(i<8?d:w)/r+(x+z)*.13,a.getY(i)*(i>=8&&i<16?d:h)/r+y*.17)
  add(m,g.rotateX(rx).rotateZ(rz).translate(x,y,z))
 }
 function rod(m,x,y,z,r,h,sides=12,r2=r){
  const g=new T.CylinderGeometry(r,r2,h,sides)
  if(m.userData.meters){const a=g.attributes.uv;for(let i=0;i<a.count;i++)a.setXY(i,a.getX(i)*2*pi*r/m.userData.meters,a.getY(i)*h/m.userData.meters)}
  add(m,g.translate(x,y,z))
 }
 function line(m,a,b,r=.015){
  const A=V(...a),B=V(...b),g=new T.CylinderGeometry(r,r,A.distanceTo(B),6)
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),B.sub(A).normalize()))
  add(m,g.translate(...a.map((v,i)=>(v+b[i])/2)))
 }
 function finish(){
  for(const [m,parts] of chunks){
   const o=new T.Mesh(mergeGeometries(parts),m)
   o.castShadow=o.receiveShadow=true
   scene.add(o)
   for(const g of parts)g.dispose()
  }
 }
 return {base,add,box,rod,line,finish}
}
export async function market(scene,map,model){
 const [sky,sand,grey,wall,peel,road,slab,roof]=await Promise.all([
  new HDRLoader().loadAsync('./city/sky.hdr'),pbr('stone',3.7,0xffecd1),pbr('dark',1.54,0xd1c4b8),
  pbr('stucco',3.6,0xffd596,.62),pbr('peel',4.5,0xfff3d6,.8),pbr('road',4.1,0xc2bfbb,.89),pbr('slabs',1.6,0xfff1de,.64),pbr('clay',2.1,0xcf8768)])
 sky.mapping=T.EquirectangularReflectionMapping
 scene.environment=scene.background=sky
 scene.backgroundIntensity=.62;scene.environmentIntensity=.58
 scene.fog=new T.FogExp2(0xffe8cb,.0062)
 const sun=new T.DirectionalLight(0xffe1ae,6.85)
 sun.position.set(30,24,21);sun.target.position.set(16,0,12);sun.castShadow=true
 sun.shadow.mapSize.set(4096,4096);Object.assign(sun.shadow.camera,{left:-24,right:24,top:22,bottom:-22,near:.2,far:78})
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.bias=-.00012;sun.shadow.normalBias=.011;sun.shadow.radius=1.8
 scene.add(sun,sun.target,new T.HemisphereLight(0x8fc7ff,0xfed4b1,.84))
 const {base,add,box,rod,line,finish}=builder(scene)
 const fruitRed=paint(wall,0xff3917),fruitGold=paint(wall,0xffac23)
 const chalk=paint(slab,0xffe9c3),pale=paint(sand,0xfbe2b5),iron=solid(0x272522,.65,.48),gilt=solid(0xe6a442,.76,.37),wood=paint(wall,0x693b21),timber=paint(wall,0x38291f)
 const teal=paint(wall,0x1b7474),sage=paint(wall,0x5b8060),wine=paint(wall,0x8a3527),navy=paint(wall,0x26516b),jade=paint(wall,0x2a8476)
 const glass=solid(0x1a3036,.51,.18),black=solid(0x17191c),white=solid(0xf6e1b9),flag=[solid(0xb0281b),solid(0x0c6a76),solid(0xf9b946),white]
 const coats=[wall,paint(wall,0xffac79),paint(peel,0xf7ddae),paint(wall,0xf8f5db),paint(peel,0xe88a64),paint(wall,0xffc679),paint(peel,0xd6e8e4)]
 const shutters=[teal,sage,wine,navy,jade]
 const tapestry=flag.map((m,i)=>paint(wall,[0xdf4433,0x158984,0xf4af3d,0xffebc4][i]))
 const signs=['CAFFÈ   •   SOLE','AL  MERCATO','VINI   &   OLIO','LA   MARINA','FLORES','CASA   D’ORO'].map((t,i)=>signMat(t,'#ffe9bc',['#135455','#8a3628','#243b40'][i%3]))
 function local(n,x,y,z,w,h,d,a=0){
  const X=x*Math.cos(facing)+z*Math.sin(facing)+ox,Z=-x*Math.sin(facing)+z*Math.cos(facing)+oz
  model(n,X,y,Z,w,h,d,facing+a)
 }
 let facing,ox,oz
 function at(x,z,a=0){base(x,z,a);ox=x;oz=z;facing=a}
 // Tiled quays and gutters separate the square from the bordering buildings.
 box(road,16,-.16,12,39,.32,31)
 for(const [x,z,yaw,len] of [[16,0,0,32],[16,24,pi,32],[0,12,pi/2,24],[32,12,-pi/2,24]]){
  at(x,z,yaw)
  box(slab,0,.005,.75,len,.01,1.5)
  for(let i=0;i<len;i++)box(grey,i-len/2+.5,.016,1.51,.992,.03,.18)
 }
 function windowPane(x,y,m,low,balcony){
  const w=low?1.52:.97,h=low?2.38:1.6
  box(chalk,x,y,.035,w+.29,h+.22,.113)
  box(black,x,y,.1,w+.04,h+.045,.045)
  box(low?m:glass,x,y,.126,w,h,.04)
  for(let k of [-1,1]){
   box(m,x+k*(w*.5-.052),y,.17,.1,h,.115)
   if(!low){
    const u=x+k*(w*.5+.28)
    box(m,u,y,.1,.49,h,.105)
    for(let j=-4;j<5;j++)box(m,u,y+j*.157,.177,.39,.141,.042,-.24)
   }else{
    for(let t of [-1,1])box(m,x+k*.37,y+t*.53,.179,.54,.89,.091)
    rod(gilt,x+k*.12,y,.244,.042,.18,8)
   }
  }
  box(low?wood:m,x,y,.177,.055,h,.05)
  for(let j of [-1,1])box(m,x,y+j*h*.18,.168,w,.044,.05)
  box(pale,x,y+h*.5+.159,.15,w+.46,.114,.31)
  if(!low)box(chalk,x,y-h*.5-.09,.17,w+.49,.133,.42)
  if(balcony){
   const a=y-h/2-.18
   box(chalk,x,a,.453,2.27,.156,1.02)
   for(let j of [-1,1]){
    box(pale,x+j*.78,a-.139,.355,.19,.23,.56)
    box(iron,x+j*1.05,a+.94,.47,.034,.065,.9)
    for(let k=0;k<5;k++)box(iron,x+j*1.05,a+.476,.063+k*.172,.033,.93,.027)
   }
   for(let j of [.18,.73,.95])box(iron,x,a+j,.917,2.15,.036,.05)
   for(let j=-7;j<=7;j++){
    const p=x+j*.15
    box(iron,p,a+.49,.914,.025,.949,.026)
    if(!(j%2))box(iron,p,a+.466,.92,.119,.119,.03,0,pi/4)
   }
   local('pot',x+.63,a+.078,.61,.4,.33,.4)
   local('fern',x+.63,a+.27,.61,1.13,.82,.89,x)
  }
 }
 function canopy(w,y,z,color){
  color=tapestry[flag.indexOf(color)]
  const count=Math.round(w/.44)|1
  for(let j=0;j<count;j++){
   const u=w*((j+.5)/count-.5),m=j%2?tapestry[3]:color
   box(m,u,y,z+.59,w/count+.003,.043,1.39,.32)
   box(m,u,y-.34,z+1.24,w/count,.235,.032)
   const hem=new T.CylinderGeometry(w/(count*2),w/(count*2),.038,12).rotateX(pi/2)
   add(m,hem.translate(u,y-.425,z+1.24))
  }
  for(const s of [-1,1])line(iron,[s*w*.47,y-.94,z],[s*w*.47,y-.22,z+1.24],.025)
 }
 function facade(x,z,a,w,n,stories=3){
  at(x,z,a)
  const h=3.48+(stories-1)*2.85,m=shutters[n%5],c=coats[n%7]
  box(c,0,h/2,-2.1,w,h,4.2)
  box(grey,0,.32,.028,w,.64,.09)
  for(let y of [.65,3.29,h-.18,h+.05])box(chalk,0,y,.024,w+.035,.128,y>h-.3?.46:.24)
  for(const s of [-1,1]){
   box(sand,s*(w/2-.125),h*.5,.026,.25,h,.172)
   for(let i=0;i<6;i++)box(pale,s*(w/2-.19),.3+i*.55,.097,.36+i%2*.16,.5,.15)
  }
  box(roof,0,h+.47,-1.04,w+.35,.154,2.95,.305)
  box(roof,0,h+.47,-3.8,w+.35,.154,2.95,-.305)
  box(wood,0,h+.03,.264,w+.36,.11,.23)
  for(let j=0;j<w/.58;j++)box(wood,-w*.5+.17+j*.58,h-.1,.217,.1,.206,.416)
  box(c,w*.29,h+1,-2,.62,1.98,.66);box(chalk,w*.29,h+1.98,-2,.79,.14,.78)
  const cols=Math.max(2,Math.floor(w/2.36))
  for(let i=1;i<stories;i++)for(let j=0;j<cols;j++){
   const u=w*((j+.5)/cols-.5)
   windowPane(u,1.69+2.85*i,m,false,i===1&&(j+n)%2===0)
  }
  for(const s of [-1,1])windowPane(w*.236*s,s>0?1.22:1.58,m,s>0,false)
  if(n%3!==2){
   box(signs[n%6],-w*.14,2.908,.226,3.5,.619,.09)
   if(n%2===0)canopy(3.05,2.65,.05,flag[n%3])
  }
  if(n%3===1){
    for(let j=0;j<3;j++){
     const u=-w*.34+j*.46
     local('pot',u,.022,.39+.25*Math.sin(j),.39,.306+j*.04,.39,j)
     local('fern',u,.235+j*.04,.39+.25*Math.sin(j),.81,.73+.42*Math.sin(j),.84,j)
    }
  }
  if(n%2===1)local('lamp',0,2.12,.42,.47,1.21,.83)
  rod(iron,w*.44,h*.48,.145,.05,h*.95)
  for(let j=1;j<h;j+=2)rod(iron,w*.44,j,.145,.077,.069)
 }
 for(let i=0;i<4;i++){
  facade(4+8*i,-.28,0,8,i,[3,2,3,4][i])
  facade(28-8*i,24.28,pi,8,i+4,[2,3,3,2][i])
 }
 for(let i=0;i<3;i++){
  facade(-.28,20-i*8,pi/2,8,i+8,[3,4,2][i])
  facade(32.28,4+i*8,-pi/2,8,i+11,[3,2,3][i])
 }
 // A bell tower and copper cupola anchor the two long sightlines.
 function tower(x,z,h){
  at(x,z)
  box(sand,0,h/2,0,4.02,h,4.02)
  for(const y of [h-4.2,h-.43,h])box(chalk,0,y,0,4.59,.21,4.59)
  for(let i=0;i<4;i++){
   at(x,z,i*pi/2)
   for(let s of [-1,1]){
    box(timber,s*.795,h-2.46,2.032,1.23,2.5,.084)
    add(timber,new T.CylinderGeometry(.616,.616,.09,24).rotateX(pi/2).translate(s*.795,h-1.22,2.032))
    for(let j=0;j<10;j++)box(iron,s*.795,h-3.5+j*.241,2.116,1.1,.166,.09,-.42)
   }
   for(let k of [-1.7,0,1.7])rod(chalk,k,h-2.24,2.14,.145,3.74)
  }
  rod(chalk,0,h+.36,0,2,.64,16)
  add(teal,new T.SphereGeometry(2.053,24,18,0,pi*2,0,pi/2).translate(0,h+.68,0))
  rod(gilt,0,h+3,0,.04,1.55,12,.16)
 }
 tower(10,-5.5,16.3);tower(34.9,17,13.9)
 function arch(w,y,d){
  const r=w*.5
  // Individual voussoirs and a recessed soffit above the walk-through opening.
  for(let j=0;j<17;j++){
   const u=(j+.5)*pi/17,v=r+.18
   box(j===8?chalk:sand,Math.cos(u)*v,y+Math.sin(u)*v,0,v*pi/17+.018,j===8?.54:.36,d,0,u-pi/2)
  }
  for(let j=-10;j<=10;j++){
   const x=j*w/21,t=y+Math.sqrt(r*r-x*x)+.14
   box(pale,x,(t+4.29)*.5,0,w/21+.002,4.29-t,d-.21)
  }
 }
 for(const s of map.solid){
  const {x,z,w,d,h,kind}=s
  at(x,z)
  if(kind==='hall'){
   const side=z<12?1:-1
   box(x<16?coats[1]:coats[3],0,h/2,0,w,h,d)
   box(grey,0,.41,0,w+.028,.82,d+.04)
   for(let i=0;i<4;i++){
    const a=i*pi/2
    at(x+Math.sin(a)*(i%2?w:d)*.5,z+Math.cos(a)*(i%2?w:d)*.5,a)
    windowPane(0,1.24,x<16?teal:wine,true,false)
    if(Math.cos(a)*side<.9)windowPane(0,4.19,x<16?teal:wine,false,false)
   }
   at(x,z+side*4,side>0?0:pi)
   arch(2.96,2.27,.66)
   box(peel,0,4.87,0,4.58,1.29,.52)
   box(signs[(x+z)%6],0,4.82,.291,3.18,.54,.05)
   for(let i of [-1,1]){
    at(x+i*1.86,z+side*2.91,i*pi/2)
    arch(1.45,2.41,.56)
    box(peel,0,4.87,0,2.22,1.29,.52)
   }
   at(x,z+side)
   box(wood,0,4.14,side*2,4.3,.14,2.16)
   for(let u=-1.8;u<2.1;u+=.6)box(timber,u,4,side*2,.155,.21,2.13)
   box(chalk,0,5.54,0,4.97,.19,6.46)
   box(roof,0,5.891,0,5.06,.187,6.58)
   for(const x of [-2.06,2.06])rod(gilt,x,6.24,0,.025,.7)
  }else if(kind==='pier'){
   box(sand,0,1.74,0,w,3.48,d)
   for(const y of [.185,.55,2.27,2.45])box(chalk,0,y,0,.89,y<.4?.37:.135,.89)
  }else if(kind==='step'||kind==='plinth'){
   box(sand,0,h/2,0,w,h,d);box(chalk,0,h-.047,0,w+.025,.094,d+.028)
  }else if(kind==='stall'){
   at(x,z,z>15?pi:0)
   box(wood,0,.52,0,w,1.02,d)
   for(let s of [-1,1]){
    box(timber,0,.577,s*.691,3.46,.882,.035)
    for(let j=-8;j<=8;j++)box(wood,j*.19,.54,s*.724,.18,.96,.053)
    box(timber,0,.826,s*.757,3.39,.11,.08)
    rod(timber,s*1.57,1.53,-.55,.049,3.07)
   }
   box(wood,0,1.04,0,w+.08,.064,d+.12)
   canopy(3.79,2.85,-.6,flag[Math.round(x+z)%3])
   for(const side of [-1,1]){
    box(wood,side*1.2,1.17,0,.72,.16,.91)
    for(let r=0;r<4;r++)for(let k=0;k<3;k++){
     const u=side*1.2+(k-1)*.204,b=(r-1.5)*.21
     const fruit=side>0?fruitRed:fruitGold
     add(fruit,new T.SphereGeometry(.103,.0+10,8).scale(1,.86,1).translate(u,1.31,b))
     if(k===1&&r!==3)add(fruit,new T.SphereGeometry(.106,10,8).translate(u-.084,1.45,b+.097))
    }
   }
   for(let j=-1;j<=1;j++)local(['brass','urn','basket','bucket','lampion'][j+2],j*.617,1.07,.02,0,j%2?.55:.39,0,j)
  }else if(kind==='garden'){
   box(sand,0,.46,0,1.97,.92,1.97)
   box(chalk,0,.963,0,2.03,.192,2.03)
   model('tree',x,1,z,8.7,6.95,7.73,x)
   for(let k=0;k<5;k++)model('fern',x+Math.cos(k*1.26)*.69,1,z+Math.sin(k*1.26)*.67,1.49,1.13+.33*Math.cos(k*4),1.48,k)
  }else if(kind==='monument'){
   for(let j=0;j<3;j++)rod(j%2?sand:slab,0,.11+j*.214,0,1.58-j*.132,.224,8)
   rod(sand,0,1.14,0,.965,1.08,8,1.15)
   for(const y of [.64,1.63,1.8])box(chalk,0,y,0,1.98,.15,1.98)
   model('statue',x,1.86,z,0,2.69,0,pi*.85)
   for(let i=0;i<2;i++)model('lion',x,.74,z+(i?1:-1)*1.057,.65,.81,.38,i?0:pi)
  }
 }
 // Festive pennants on bowed steel wires.
 at(0,0)
 for(const [x,z,u,v,y] of [[0,4,32,16,7.4],[0,15,32,22,7.8],[7,0,15,24,8.25],[22,0,28,24,7.43]]){
  const pos=t=>[x+(u-x)*t,y-1.74*Math.sin(pi*t),z+(v-z)*t]
  for(let i=0;i<33;i++){
   line(iron,pos(i/33),pos((i+1)/33),.012)
   const a=pos((i+.14)/33),b=pos((i+.87)/33),c=pos((i+.49)/33)
   c[1]-=.84;c[0]+=.15*Math.sin(i);c[2]+=.22
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.Float32BufferAttribute([...a,...b,...c],3))
   g.setAttribute('uv',new T.Float32BufferAttribute([0,1,1,1,.5,0],2));g.computeVertexNormals()
   const mat=flag[(Math.floor(i*31+y))%4];mat.side=T.DoubleSide;add(mat,g)
  }
 }
 // A few windblown leaves along curbs, tree wells and stairs.
 const leaves=[solid(0xa56e27),solid(0x656627),solid(0x6d4720),solid(0xcc873a)]
 let seed=811
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 for(const [x,z] of [[11.6,5.1],[20.4,18.9],[8,11],[6,22],[19,4],[12,16],[26,12]]){
  for(let j=0;j<60;j++){
   const r=.43+3.44*random(),a=2*pi*random()
   const g=new T.CircleGeometry(.021+.032*random(),5)
   g.scale(.47,1,.83).rotateZ(random()*pi).rotateX(-pi/2+.15)
   add(leaves[j%4],g.translate(x+r*Math.cos(a),.009+random()*.009,z+r*Math.sin(a)))
  }
 }
 finish()
 return {sun,feet:groundOcclusion(map,[road,slab])}
}
