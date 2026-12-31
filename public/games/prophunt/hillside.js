// Outlying vineyard and farmhouse silhouettes, visible from the east terrace.
// Everything beyond the stone parapet is outside the playable volume.
import * as T from '/three.module.min.js'
import {pi,dye,solid} from './masonry.js'
import {street} from './borgo.js'
export function hillside(k,m,detail,model){
 const {at,add,box,line,rod}=k
 let s=3525
 const rnd=()=>((s=Math.imul(s,48271)>>>0)/4294967296)
 const {roof,wall,brick,wood,black,limestone}=m
 const field=dye(limestone,0x859243,.78)
 field.vertexColors=true
 const hedge=dye(m.plaster,0x2d4b20,.85)
 function rise(x,z){
   const dx=Math.max(0,Math.abs(x-22)-24),dz=Math.max(0,Math.abs(z-17)-20)
   const d=Math.hypot(dx,dz),u=Math.min(1,d/36)
   const f=Math.sin(z*.085+x*.097)*5.3+Math.sin(x*.213-z*.116)*2.2+Math.cos(z*.184)*4+.6*Math.sin(z*1.37+x*.42)
   return -1.212-Math.min(1,d/9)*6.1+(9+f)*u+Math.max(0,d-50)*.102
 }
 const g=new T.PlaneGeometry(248,230,150,141).rotateX(-pi/2).translate(22,0,17)
 const col=[],v=g.attributes.position
 for(let i=0;i<v.count;i++){
   const x=v.getX(i),z=v.getZ(i),y=rise(x,z)
   v.setY(i,y)
   const t=.5+.5*Math.sin(x*.22+z*.41)
   col.push(.76+.31*t,.81+.16*t,.8+.08*t)
   g.attributes.uv.setXY(i,x*.089,z*.089)
 }
 g.setAttribute('color',new T.Float32BufferAttribute(col,3))
 at();g.computeVertexNormals();add(field,g)
 function cypress(x,z,h){
   const y=rise(x,z)
   at(x,z,0,y-.4)
   rod(wood,0,h*.241,0,.085,h*.566,.16,6)
   const G=new T.SphereGeometry(1,8,12),p=G.attributes.position
   for(let i=0;i<p.count;i++){
    const t=p.getY(i),r=h*.106*(1-t*.38)*(.8+rnd()*.41)
    p.setXYZ(i,p.getX(i)*r,h*(.607+.44*t),p.getZ(i)*r)
   }
   G.computeVertexNormals();add(hedge,G)
 }
 for(let i=0;i<235;i++){
   const a=rnd()*pi*2,r=54+rnd()*49
   cypress(22+Math.cos(a)*r,17+Math.sin(a)*r*.82,4+rnd()*8)
 }
 for(let i=0;i<14;i++)cypress(74+1.32*i,4.+3.11*i,6+rnd()*2)
 for(let j=0;j<49;j++){
   const a=j*2.399,r=53+25*rnd()
   const x=22+Math.cos(a)*r,z=17+Math.sin(a)*r*.8,y=rise(x,z)
   const w=6+3*rnd(),h=4+4*rnd(),d=5.59
   at(x,z,a-.6,y)
   box(wall[j%6],0,h*.5-2,0,w,h+4,d)
   for(const q of [-1,1]){
    box(roof,0,h+.54,q*1.522,w+.641,.196,3.31,0,q*.341)
    for(let i=-1;i<=1;i++){
     box(black,i*w*.305,h-1.59,q*2.801,.787,1.378,.094)
     box(limestone,i*w*.305,h-2.22,q*2.878,1.017,.103,.168)
    }
   }
   box(brick,w*.27,h+.897,.82,.65,1.82,.607)
 }
 // Vineyard rows trace the contour of the lower fields.
 for(let j=0;j<13;j++)for(let i=0;i<18;i++){
  const x=67+j*1.54+i*.56,z=22+i*1.46
  const y=rise(x,z),y1=rise(x+.56,z+1.46)
  at(x,z,0,y)
  line(hedge,[0,.59,0],[.56,.61+y1-y,1.46],.529,7)
 }
 at()
 for(const [x,z,h] of [[48.1,29.7,15],[48,20.3,11],[52.6,23.8,8.75],[55,27.2,11]]){
  k.place(model,'tree',x,rise(x,z)-.52,z,h*.94,h,h*.93,z,0xcbe47d)
 }
 at(44,23.8,-pi/2)
 detail.vine(.192,1.531,.076,5.99,.66,3)
 // Dry, curled leaf litter only near planted or built edges.
 const leaf=[0x774426,0xb07830,0x67622f,0x9b8b44].map(c=>{const a=solid(c);a.side=T.DoubleSide;return a})
 const grass=[0x475827,0x81832e,0x817753].map(c=>{const a=solid(c);a.side=T.DoubleSide;return a})
 for(const [X,Z,w,d] of [[18.16,22.36,.93,3.6],[23.65,22.17,.851,3.86],[23.86,12.11,.9,2.6],[16.42,10.17,.86,4],[23,9.1,3.3,2.13],[33.3,21.1,3.4,2.44],[7.15,30.86,2.8,2.7],[10.6,22.15,1.8,2.45],[17.86,4.7,1.94,1.87],[33.25,12,1.26,2.3],[21,1.1,2,1.1],[6.59,15.95,1.99,.71]]){
  for(let i=0;i<72;i++){
   const a=rnd()*pi*2,r=rnd(),x=X+Math.cos(a)*r*w,z=Z+Math.sin(a)*r*d
   const l=.044+rnd()*.084
   const y=street(z)+(z<=9.55||Math.abs(x-20.83)<2.18?.024:.005)
   at(x,z,0,y)
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.Float32BufferAttribute([0,0,-l*.5,l*.27,.014,0,0,.007,l*.5,-l*.174,.005,-.012],3))
   g.setIndex([0,1,2,2,3,0]);g.computeVertexNormals()
   g.rotateY(rnd()*pi*2).rotateX(z>11&&z<25?.119:0)
   add(leaf[i%4],g)
  }
 }
 for(const [x,z] of [[18.25,23.27],[18.267,21.05],[23.41,18.56],[23.41,18.78],[23.41,21.06],[23.855,14.29],[23.9,13.46],[16.34,11.74],[16.36,10.74],[16.35,8.67],[16.34,13.12],[9.41,20.21],[12.48,20.92],[12.48,21.25],[32.51,9.68],[35.69,11.69],[31.45,5.41],[5.18,16.11],[29.84,20.71]]){
  for(let i=0;i<49;i++){
   at(x+(rnd()-.5)*.118,z+(rnd()-.5)*.358,rnd()*2*pi,street(z)-.027)
   const h=.092+rnd()*.286
   const g=new T.BufferGeometry()
   g.setAttribute('position',new T.Float32BufferAttribute([-.011,0,0,.012,0,.02,.011,h*.64,h*.11,-.007,h*.62,h*.11,.005,h,h*rnd()*.83],3))
   g.setIndex([0,1,2,0,2,3,2,4,3]);g.computeVertexNormals();add(grass[i%3],g)
  }
 }
 at()
}
