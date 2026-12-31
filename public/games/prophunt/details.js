import * as T from '/three.module.min.js'
import {solid,V,pi,paint} from './masonry.js'
import {street} from './borgo.js'

export function details(scene,kit,mat,model,stock){
 const {at,add,box,line,rod,place,sheet}=kit
 const {iron,zinc,wood,cream,stone,limestone,brick,terra,paper,black,green}=mat
 let state=10791
 const rand=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296)
 const pick=a=>a[Math.floor(rand()*a.length)]
 // A separate atlas for the flowering climbers, cut into silhouettes.
 const palettes=[['#234014','#627627','#7d9a33','#446426','#294722','#527728'],['#9f1429','#cc2241','#ff5349','#ed1534'],['#7b1947','#f03466','#f95572','#bc194d'],['#eedaae','#faf5da','#ffffff']]
 const leaves=palettes.map((colors,k)=>{
  const m=paint(512,512,(g,w,h)=>{
   for(let j=0;j<4;j++)for(let i=0;i<4;i++){
    g.save();g.translate(64+i*128,64+j*128);g.rotate(rand()*1.44-.72)
    const c=pick(colors)
    if(!k){
     g.beginPath();g.moveTo(0,52);g.bezierCurveTo(-68,14,-32,-32,0,-61);g.bezierCurveTo(25,-32,65,18,0,52)
     let gr=g.createLinearGradient(0,50,6,-60);gr.addColorStop(0,'#223513');gr.addColorStop(.48,c);gr.addColorStop(1,pick(colors))
     g.fillStyle=gr;g.fill();g.strokeStyle='#d6d55d48';g.lineWidth=2
     g.beginPath();g.moveTo(0,54);g.lineTo(0,-54);g.stroke()
     for(let n=0;n<6;n++){g.beginPath();g.moveTo(0,41-n*11);g.lineTo(23*(n%2?1:-1),9-n*11);g.stroke()}
    }else{
     for(let n=0;n<6;n++){
      g.rotate(pi/3);g.fillStyle=pick(colors)
      g.beginPath();g.ellipse(0,-25,18,30,0,0,pi*2);g.fill()
     }
     g.beginPath();g.arc(0,0,8,0,pi*2);g.fillStyle='#ffcd63';g.fill()
    }
    g.restore()
   }
  },{side:T.DoubleSide,alphaTest:.38,roughness:.96})
  m.shadowSide=T.DoubleSide
  return m
 })
 // Aggregate local leaf cards in a single geometry per vine, with stable
 // coordinates, so rendering a frame twice produces the same garden.
 function spray(x,y,z,rx,ry,rz,count,k=0){
  const pts=[],uv=[],no=[]
  for(let j=0;j<count;j++){
   const a=rand()*pi*2,b=rand()*2-1,r=Math.cbrt(rand())*Math.sqrt(1-b*b)
   const p=V(x+rx*Math.cos(a)*r,y+ry*b,z+rz*Math.sin(a)*r)
   const normal=V(Math.cos(a)*.56,b*.45+.53,Math.abs(Math.sin(a))*.68+.14).normalize()
   const rot=new T.Quaternion().setFromEuler(new T.Euler(rand()*1.76-1.22,rand()*2.44-1.22,rand()*pi*2))
   const len=k?.042+rand()*.052:.081+rand()*.105
   const u=Math.floor(rand()*4),v=Math.floor(rand()*4)
   for(const [i,l] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]){
    const d=V((i-.5)*len*.89,(l-.5)*len,0).applyQuaternion(rot).add(p)
    pts.push(d.x,d.y,d.z);uv.push((u+i)/4,(v+l)/4);no.push(normal.x,normal.y,normal.z)
   }
  }
  const g=new T.BufferGeometry()
  for(const [key,arr,n] of [['position',pts,3],['uv',uv,2],['normal',no,3]])g.setAttribute(key,new T.Float32BufferAttribute(arr,n))
  add(leaves[k],g)
 }
 function vine(x,y,z,w,drop,shade){
  line(wood,[x-w/2,y,z],[x+w/2,y,z],.021)
  for(let j=0;j<w/.24;j++){
   const u=x-w/2+j*.24,L=drop*(.28+Math.pow(rand(),1.85)*.88)
   spray(u,y+.063,z,.32,.156,.21,58)
   const side=rand()*.25-.125
   for(let d=.085;d<L;d+=.16){
    const h=u+side*d+.05*Math.sin(d*7)
    const width=.177*(1-.72*d/L)
    spray(h,y-d,z,width,.125,width,18)
    if(rand()>.58)spray(h-.04,y-d,z+width,.119,.118,.12,16,shade)
   }
   if(shade)spray(u,y+.11,z+.159,.21,.16,.14,20,shade)
  }
 }
 function geranium(x,y,z,w,n){
  box(terra,x,y,z,w,.22,.27,.011)
  box(terra,x,y+.081,z,w+.047,.061,.308,.012)
  for(let j=0;j<w/.29;j++){
   const a=x-w*.5+.136+j*.29
   spray(a,y+.19,z,.235,.16,.226,38)
   spray(a,y+.33,z+.072,.192,.137,.174,31,n)
   if(rand()<.52)spray(a,y+.079,z+.178,.14,.28,.12,28)
  }
 }
 const lettering=new Map()
 function sign(text,sub,ink,fill,distress){
  const id=JSON.stringify([text,sub,ink,fill,distress])
  if(!lettering.has(id))lettering.set(id,paint(1536,512,(g,w,h)=>{
   if(fill){
    g.fillStyle=fill;g.fillRect(0,0,w,h);g.strokeStyle=ink;g.lineWidth=9;g.strokeRect(21,21,w-42,h-42)
    g.lineWidth=4;g.strokeRect(36,36,w-72,h-72)
   }
   g.fillStyle=ink;g.textBaseline='middle';g.textAlign='center'
   g.font='bold '+(fill?191:249)+'px Georgia';g.fillText(text,w*.5,sub?202:273,w-118)
   if(sub){
    g.font='bold 92px Georgia';g.fillText(sub,w*.5,383,w*.72)
    g.fillRect(102,380,156,8);g.fillRect(w-258,380,156,8)
   }
   if(distress){
    g.globalCompositeOperation='destination-out'
    for(let i=0;i<68500;i++){g.globalAlpha=.23+rand()*.77;g.fillRect(rand()*w,rand()*h,1+rand()*4,1+rand()*3)}
    for(let i=0;i<500;i++){g.globalAlpha=.36;g.fillRect(rand()*w,rand()*h,1+rand()*5,3+rand()*40)}
   }
  },{transparent:!fill,depthWrite:!!fill,opacity:distress?.86:1}))
  return lettering.get(id)
 }
 function streetSign(x,y,z,text){
  const w=1.18
  box(cream,x,y,z,w,.41,.039,.014)
  sheet(sign(text,'','#203948','#faf3de',false),x,y,z+.022,w,.4)
 }
 function tavern(x,y,z){
  line(iron,[x,y,z],[x,y,z+1.18],.029)
  line(iron,[x,y+.37,z],[x,y,z+.69],.022)
  for(let a of [.27,.97])line(zinc,[x,y,z+a],[x,y-.22,z+a],.015)
  box(wood,x,y-.509,z+.624,.08,.64,1.04,.026)
  for(let side of [-1,1])sheet(sign('OSTERIA','DAL  1896','#ffde8a','#263733',false),x+side*.043,y-.506,z+.624,.984,.57,0,side*pi/2)
 }
 // A rolled lead edge and discrete overlapping terracotta tile ends.
 function coping(x,y,z,w){
  box(brick,x,y,z,w,.108,.66)
  for(let j=0;j<w/.237;j++)rod(terra,x-w*.5+.11+j*.237,y+.047,z+.031,.077,.706,.086,8,pi*.53)
 }
 const clothMat=[0xf5eee1,0xc5d8e2,0xb5462e,0x323d4e,0xddc4a4].map(c=>new T.MeshStandardMaterial({color:c,roughness:1,side:T.DoubleSide}))
 const cloth=[]
 function span(from,to,dip,laundry=false){
  const [x,y,z]=from,[dx,dy,dz]=to.map((q,i)=>q-from[i])
  const pos=t=>[x+t*dx,y+t*dy-Math.sin(pi*t)*dip,z+t*dz]
  for(let n=0;n<22;n++)line(iron,pos(n/22),pos((n+1)/22),laundry?.008:.013,5)
  if(!laundry)return
  const len=Math.hypot(dx,dz)
  for(let j=0;j<6;j++){
   const t=.169+j*.134,w=len*.114,h=[.84,1.14,.57,.63,1.18,.93][j]
   const g=new T.PlaneGeometry(w,h,10,9),a=g.attributes.position
   for(let i=0;i<a.count;i++){
    const X=a.getX(i),f=.5-a.getY(i)/h
    a.setXYZ(i,X,pos(t+X/len)[1]-pos(t)[1]-h*f+.075*f*Math.sin(X*5),
     .039*Math.sin(X*28+3*j)+f*f*(.178+.082*Math.cos(j+X*6)))
   }
   g.computeVertexNormals()
   const o=new T.Mesh(g,clothMat[[0,1,2,3,0,4][j]])
   o.position.set(...pos(t));o.rotation.y=-Math.atan2(dz,dx);o.castShadow=o.receiveShadow=true
   scene.add(o);cloth.push([o,a.array.slice(),j])
   for(let side of [-1,1])box(wood,...pos(t+side*w*.41/len),.027,.104,.03)
  }
 }
 function animate(t){
  for(const [o,data,j] of cloth){
   const a=o.geometry.attributes.position
   for(let n=0;n<a.count;n++){
    const d=Math.floor(n/11)/9
    a.setZ(n,data[n*3+2]+d*d*.138*Math.sin(2.26*t+data[n*3]*2.45+j))
   }
   a.needsUpdate=true;o.geometry.computeVertexNormals()
  }
 }
 return {vine,geranium,spray,sign,streetSign,tavern,span,coping,animate,cloth:cloth.map(([o])=>o)}
}
