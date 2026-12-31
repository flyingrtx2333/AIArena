import * as T from '/three.module.min.js'
import {pi,paint,solid} from './masonry.js'
export function chapel(k,m,props){
 const {at,add,box,rod,arc,shape,line,place}=k
 const {wall,stone,limestone,brick,wood,iron,black,brass,terra,cream,roof}=m
 const clock=paint(512,512,(g,w,h)=>{
  g.fillStyle='#ecdbb6';g.fillRect(0,0,w,h)
  g.translate(256,256);g.fillStyle='#352619';g.strokeStyle='#53361f'
  g.lineWidth=4;g.beginPath();g.arc(0,0,226,0,2*pi);g.stroke()
  for(let i=0;i<60;i++){
   g.rotate(pi/30);g.fillRect(-2,-221,i%5?3:7,i%5?11:23)
   if(i%5===4){
    g.textAlign='center';g.font='bold 44px Georgia'
    g.fillText('I II III IV V VI VII VIII IX X XI XII'.split(' ')[Math.floor(i/5)],0,-148)
   }
  }
  g.rotate(1.12);g.fillRect(-6,-174,12,196);g.rotate(-2.19);g.fillRect(-8,-127,16,165)
  g.beginPath();g.arc(0,0,18,0,pi*2);g.fill()
 })
 const bell=solid(0x996438,.72,.45)
 // Tapered brick campanile with four open bell arches.
 const X=22.42,Z=-2.566,Y=1.68
 at(X,Z,0,Y)
 box(brick,0,6.11,0,4.11,12.22,4.11)
 for(let x of [-1,1])for(let d of [-1,1]){
   box(stone,x*1.89,6.107,d*1.89,.48,12.214,.48)
   box(brick,x*1.656,13.82,d*1.656,.881,3.54,.881)
   box(cream,x*1.656,14.36,d*1.656,.989,.176,.989)
 }
 for(let y of [5.91,6.18,8.09,11.34,11.63,12.05,15.777,16.01]){
  box(y===11.63?brick:limestone,0,y,0,4.48,.198,4.48)
 }
 for(let i=0;i<4;i++){
  at(X,Z,i*pi/2,Y)
  const poly=[[-2.09,14.36],[-2.09,15.76],[2.09,15.76],[2.09,14.36]]
  for(let n=0;n<=26;n++)poly.push([1.22*Math.cos(pi*n/26),14.36+1.22*Math.sin(pi*n/26)])
  shape(brick,poly,1.82,.53);arc(limestone,0,14.36,2.121,1.214,.193,.16)
  for(let j of [-1,1]){
   rod(cream,j*1.438,13.212,2.068,.125,2.24,.16)
   box(black,j*.472,7.086,2.08,.33,1.41,.071)
   for(let p=0;p<7;p++)box(wood,j*.472,6.448+p*.19,2.132,.29,.084,.13,.23)
  }
  rod(cream,0,9.78,2.072,1.396,.16,1.396,48,pi/2)
  rod(iron,0,9.78,2.152,1.265,.123,1.265,48,pi/2)
  add(clock,new T.CircleGeometry(1.217,48).translate(0,9.78,2.22))
  rod(iron,0,14.01,.65,.046,1.68)
  rod(bell,0,13.678,.65,.3,.88,.622,24)
  rod(bell,0,13.224,.65,.722,.148,.727,24)
  rod(black,0,13.123,.65,.108,.264)
 }
 at(X,Z,0,Y)
 for(let y of [16.2,16.49])box(cream,0,y,0,4.87,.136,4.87)
 box(roof,0,16.348,0,4.607,.245,4.607)
 const cap=new T.ConeGeometry(3.498,3.369,4).rotateY(pi/4).translate(0,18.214,0)
 cap.getAttribute('uv').array.forEach((u,i,a)=>a[i]=u*(i%2?3:12))
 add(roof,cap);rod(brass,0,20.413,0,.041,1.44);box(brass,0,20.705,0,.837,.068,.065)
 for(const s of [-1,1])for(let u of [-1,1])line(terra,[2.45*s,16.57,2.45*u],[0,19.88,0],.064)
 // Arched ironwork entrance set into the foot of the bell tower.
 box(black,0,1.317,2.089,2.114,2.636,.096)
 rod(black,0,2.6,2.125,1.062,.115,1.062,40,pi/2)
 for(let j=-7;j<=7;j++){
  const u=j*.136,H=2.6+Math.sqrt(1.063-u*u)
  rod(iron,u,H*.5,2.219,.022,H,.022,7)
 }
 for(let y of [.47,1.91,2.6])box(iron,0,y,2.24,2.126,.076,.057)
 arc(stone,0,2.6,2.21,1.049,.301,.34,17)
 for(const s of [-1,1]){
  for(let j=0;j<9;j++)box(limestone,s*1.203,(j+.5)*.2889,2.201,.302,.282,.322)
  box(cream,s*1.201,2.553,2.208,.412,.159,.47)
  place(props,'lamp',s*1.628,2.537,2.388,.34,1.081,.556)
 }
 rod(cream,0,4.826,2.067,.672,.211,.672,28,pi/2)
 rod(brass,0,4.827,2.173,.583,.107,.583,28,pi/2)
 for(let j=0;j<12;j++){
  line(iron,[.284*Math.cos(j*pi/6),4.827+.284*Math.sin(j*pi/6),2.235],[.479*Math.cos(j*pi/6),4.827+.479*Math.sin(j*pi/6),2.235],.018)
 }
 box(iron,0,4.851,2.254,.074,.644,.069)
 box(iron,0,4.954,2.254,.391,.072,.069)
 // Adjacent chapel front with a stone rose window and recessed carved portal.
 at(17.26,-.29,0,Y)
 box(wall[2],0,4.057,-2.302,6.51,8.114,4.609)
 shape(wall[2],[[-3.255,8.11],[0,10.57],[3.255,8.11]],-1.9,3.805)
 for(let s of [-1,1]){
  box(cream,s*2.906,4.013,.13,.496,8.02,.482)
  box(cream,s*1.628,9.349,.092,4.391,.277,.631,0,0,0,-s*.641)
  box(terra,s*1.66,9.529,.155,4.59,.131,.668,0,0,0,-s*.641)
  rod(limestone,s*1.695,1.684,.306,.189,3.35,.244)
  box(stone,s*1.694,.219,.277,.672,.435,.717)
  box(cream,s*1.694,3.31,.277,.672,.238,.717)
 }
 box(cream,0,8.084,.189,6.77,.204,.607)
 const marble=solid(0x625e56,.06,.686)
 for(const s of [-1,1]){
  for(const a of [2.46,2.63])box(marble,a*s,4.12,.071,.038,7.827,.052)
  for(let j=0;j<15;j++)box(limestone,2.897*s,.27+j*.535,.187,.437,.516,.44,.006)
  box(marble,s*1.209,8.939,.092,2.997,.095,.167,0,0,0,-s*.637)
  rod(marble,s*1.9,6.417,.115,.479,.167,.479,32,pi/2)
  rod(cream,s*1.9,6.417,.197,.416,.123,.416,32,pi/2)
  for(let q of [-1,1])box(marble,s*1.9,6.417,.28,.087,.553,.041,0,0,0,q*pi*.25)
 }
 for(let y of [4.913,5.066,7.777])box(marble,0,y,.104,5.425,.052,.135)
 box(cream,0,5.142,.158,5.481,.099,.394)
 rod(marble,0,6.414,.02,1.248,.151,1.248,48,pi/2)
 rod(cream,0,6.414,.052,1.194,.136,1.194,32,pi/2)
 rod(black,0,6.414,.137,.99,.13,.99,36,pi/2)
 for(let i=0;i<16;i++)line(stone,[0,6.414,.235],[Math.sin(pi*i/8),6.414+Math.cos(pi*i/8),.235],.043)
 rod(limestone,0,6.414,.273,.215,.091,.215,12,pi/2)
 box(wood,0,1.72,.056,2.955,3.44,.236)
 rod(black,0,3.336,.083,1.478,.195,1.478,32,pi/2)
 for(let i=1;i<16;i++)line(brass,[0,3.336,.207],[Math.cos(i*pi/16)*1.456,3.336+Math.sin(i*pi/16)*1.456,.207],.018)
 for(let r of [.544,1.236])arc(brass,0,3.34,.204,r,.037,.045,36)
 box(cream,0,3.31,.198,3.237,.223,.419,.015)
 arc(stone,0,3.34,.202,1.48,.354,.533,19)
 for(let j=0;j<4;j++)for(let x of [-.964,-.339,.339,.964]){
  box(black,x,.528+.79*j,.202,.546,.707,.101)
  box(wood,x,.528+.79*j,.256,.467,.625,.068,.016)
 }
 rod(brass,0,10.921,0,.042,1.343);box(brass,0,11.197,0,.671,.065,.061)
 at(24.997,-.267,0,Y)
 box(wall[4],0,3.317,-1.244,2.31,6.634,2.49)
 box(roof,0,6.64,-.96,2.727,.167,3.131,.0,.178)
 box(wood,0,1.47,.067,1.579,2.94,.123)
}
