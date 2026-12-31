import * as T from '/three.module.min.js'
import {solid,pi,paint} from './masonry.js'
import {street} from './borgo.js'

export function architecture(map,kit,m,props,extras,detail){
 const {at,add,box,line,rod,sheet,shape,arc,place}=kit
 const {wall,plaster,stone,limestone,brick,roof,iron,zinc,timber,wood,cream,glass,black,terra,shades,copper,grille,brass}=m
 const {geranium,vine,sign,streetSign,tavern,coping}=detail
 function balcony(x,y,z,w,flowers){
  box(stone,x,y,z+.423,w,.157,.94,.019)
  box(limestone,x,y-.095,z+.43,w+.09,.069,1)
  for(const s of [-1,1]){
   const a=x+(w*.5-.19)*s
   box(stone,a,y-.24,z+.26,.21,.31,.57)
   line(iron,[a,y-.52,z],[a,y-.09,z+.76],.032)
   const u=x+(w*.5-.045)*s
   box(iron,u,y+1.03,z+.45,.042,.066,.858)
   for(let n=0;n<5;n++)rod(iron,u,y+.57,z+.15+n*.162,.017,.95,.017,6)
  }
  for(let h of [.157,.846,1.03])box(iron,x,y+h,z+.857,w,.042,.045)
  const n=Math.ceil((w-.12)/.146)
  for(let j=0;j<=n;j++){
   const u=x+(j/n-.5)*(w-.09)
   rod(iron,u,y+.57,z+.86,.014,.939,.014,6)
   if(j%2===0){
    rod(iron,u,y+.507,z+.86,.043,.168,.043,5)
    for(let sy of [-1,1])rod(iron,u,y+.51+sy*.105,z+.86,.049,.028,.049,6)
   }
  }
  if(flowers)geranium(x+.08,y+.839,z+.975,w*.64,flowers)
 }
 function sash(x,y,s,style,bal=false,h=1.58){
  const w=bal?1.135:.99
  const top=y+h*.5,base=y-h*.5
  box(limestone,x,y,.034,w+.28,h+.26,.089)
  box(black,x,y,.077,w+.061,h+.066,.074)
  box(glass,x,y,.118,w-.03,h-.075,.028)
  for(let j of [-1,1]){
   const side=x+j*(w/2-.035)
   box(timber,side,y,.155,.07,h,.062)
   if(style===2){
    for(let k=0;k<4;k++)rod(iron,x+j*(k+.43)*.127,y,.204,.014,h,.014,6)
   }else{
    const leaf=w/2-.023,a=style===1?pi-.04:style===3&&j>0?1.925:.109
    const u=x+j*(w/2+.019+Math.cos(a)*leaf*.5),z=.145+Math.sin(a)*leaf*.5
    const panel=(m,p,q,f,l,b,d,r=0)=>box(m,u+j*p*Math.cos(a)+j*f*Math.sin(a),y+q,z+p*Math.sin(a)+f*Math.cos(a),l,b,d,0,r,-j*a)
    panel(s,0,0,0,leaf,h,.054)
    for(let t of [-1,1])panel(s,t*(leaf/2-.028),0,0,.052,h,.093)
    for(let k=0;k<12;k++){
     const q=(h-.23)*((k+.5)/12-.5)
     panel(s,0,q,style===1?-.043:.043,leaf-.085,(h-.21)/12,.023,-.36)
    }
    for(let q of [0,h/2-.06,-h/2+.06])panel(s,0,q,0,leaf,.125,.118)
    for(let q of [-.36,.36])rod(iron,x+j*(w/2+.02),y+h*q,.163,.021,.127,.021,6)
   }
  }
  for(let i of [-1,1])box(timber,x,y+i*h*.165,.154,w,.036,.049)
  box(timber,x,y,.163,.044,h,.048)
  box(stone,x,top+.15,.092,w+.44,.125,.242)
  box(limestone,x,top+.237,.131,w+.53,.07,.296)
  box(cream,x,base-.1,.162,w+.36,.123,.408)
  if(style===2)for(let k of [0,-1,1])box(iron,x,y+k*h*.32,.209,w+.07,.039,.032)
 }
 function door(x,y,w,h,s,round=true){
  box(black,x,y+h*.5,.053,w,h,.096)
  const r=w*.5
  if(round){
   rod(timber,x,y+h,.065,r,.12,r,32,pi/2)
   arc(stone,x,y+h,.079,r,.22,.24,13)
   for(let i=1;i<9;i++)line(iron,[x,y+h,.145],[x+r*Math.cos(i*pi/9),y+h+r*Math.sin(i*pi/9),.145],.017)
  }else{
   box(stone,x,y+h+.11,.092,w+.47,.192,.22)
   box(limestone,x,y+h+.236,.137,w+.62,.089,.29)
  }
  for(const side of [-1,1]){
   const u=x+side*w*.244
   for(let i=0;i<5;i++)box(stone,x+side*(r+.108),y+h/5*(i+.5),.08,.218,h/5-.003,.217)
   box(limestone,x+side*(r+.108),y+h-.04,.092,.283,.129,.257)
   box(s,u,y+h*.5,.12,w*.476,h-.058,.095)
   for(const dy of [.27,.75]){
    box(timber,u,y+h*dy,.177,w*.367,h*.39,.047)
    box(s,u,y+h*dy,.192,w*.32,h*.342,.055,.012)
   }
   for(const dy of [.14,.846])box(iron,x+side*w*.433,y+h*dy,.185,w*.124,.053,.043)
   rod(brass,x+side*.101,y+1.031,.197,.047,.139,.047,12,pi/2)
  }
  box(limestone,x,y+.048,.23,w+.44,.096,.468,.018)
 }
 function bay(x,y,width,paint){
  box(wood,x,y+1.214,.09,width,2.4,.131)
  for(let j=0;j<width/.188;j++)box(timber,x-width*.49+j*.188,y+1.219,.166,.013,2.369,.019)
  for(let k of [-1,1]){
   box(stone,x+k*(width*.5+.104),y+1.26,.077,.206,2.52,.24)
   for(let j of [.367,1.846])box(iron,x+k*width*.433,y+j,.177,.44,.068,.046)
   line(wood,[x+k*.076,y+.31,.186],[x+k*(width*.486),y+2.13,.186],.039,4)
  }
  box(timber,x,y+2.49,.149,width+.614,.272,.315)
  box(iron,x,y+1.2,.181,.046,2.37,.038)
  if(paint)sheet(sign('CANTINA','VINI   •   OLIO','#fff4ce','#75382c',true),x,y+3.035,.232,width,.738)
 }
 function lamp(x,y){place(props,'lamp',x,y,.351,.34,1.02,.69)}
 function pipe(x,y,H){
   rod(copper,x,y+H*.5,.143,.039,H,.039,9)
   for(let k=.2;k<H;k+=1.32){
    rod(zinc,x,y+k,.143,.051,.056,.051,9)
    box(iron,x,y+k,.058,.053,.068,.138)
   }
   rod(iron,x,y+.38,.143,.066,.76,.066,10)
   line(copper,[x,y+H,.143],[x,y+H+.28,.37],.044)
 }
 function face(cx,cz,rot,w,top,i,front=0){
  at(cx,cz,rot)
  const shutter=shades[i%shades.length]
  const grade=x=>street(cz-Math.sin(rot)*x)
  const floor=grade(0)
  const cols=w>7?3:w<4.7?1:2
  const levels=top-floor>8.61?2:1
  const stripe=top-levels*2.729-.31
  for(let k=0;k<levels;k++){
   const f=stripe+k*2.729
   for(let j=0;j<cols;j++){
    const x=((j+.5)/cols-.5)*w
    const b=k===0&&(i+j)%4===1&&w>4.75&&front!==2
    const win=(i*3+k+j)%7
    sash(x,f+(b?1.076:1.307),shutter,win===1?1:win===4?3:0,b,b?2.134:1.564)
    if(b)balcony(x,f-.091,0,Math.min(2.58,w*.47),i%3+1)
    else if(win===2||win===3)geranium(x,f+.58,.312,.93,i%2+1)
   }
   if(i%3===1)box(limestone,0,f-.104,.061,w,.132,.177)
  }
  if(i%2===0)pipe(w*.5-.194,grade(w*.5),top-grade(w*.5)-.336)
  box(wood,0,top-.133,.166,w,.14,.451)
  rod(copper,0,top-.04,.428,.064,w,.064,9,0,pi/2)
  for(let j=0;j<w/.54;j++)box(timber,-w*.5+j*.54+.13,top-.229,.157,.095,.134,.501,.0,.146)
  if(front===2){
   // Faded painted cellar lettering faces down the central lane.
   sheet(sign('VINI  BELLO','TENUTA    •    1924','#6a281b',null,true),-.87,grade(-.87)+2.19,.026,4.07,1.61)
   door(w*.305,grade(w*.305),1.51,2.01,wood)
   streetSign(w*.5-.84,grade(w*.5-.84)+3.26,.092,'VIA DEL SOLE')
   lamp(-w*.409,grade(-w*.409)+1.92)
   vine(.33,stripe-.087,.23,3.46,1.003,2)
  }else if(front===3){
   door(.53,grade(.53)+.728,1.84,2.04,wood,true)
   lamp(-1.05,grade(-1.05)+2.41)
  }else if(front===4){
   door(.419,grade(.419)+1.092,1.43,2.12,wood,false)
  }else if(front===5){
   door(0,grade(0)+.91,1.64,2.148,wood,true)
  }else if(front===6){
   bay(0,floor,Math.min(3.62,w-.79),false)
   tavern(w*.389,grade(w*.389)+3.36,.135)
   vine(-.32,3.33+floor,.247,w*.68,1.079,1)
  }else if(front===7){
   sheet(sign('FORNO','FAMIGLIA    DE    LUCA','#64311b',null,true),0,grade(0)+1.799,.015,3.966,1.747)
   streetSign(w*.27,floor+2.857,.044,'VIA SERRA')
   vine(-.84,3.6+floor,.166,3.97,1.43,2)
   place(extras,'hose',-1.836,grade(-1.836)+.61,.174,.73,.79,.347)
  }else if(i%5===2&&w>4.6){
   bay(0,floor,Math.min(3.24,w-.95),i%2===1)
   lamp(-w*.393,floor+1.949)
  }else{
   const wide=w>=5.22
   const bx=wide?w*.224:0
   if(wide||i%4!==0)door(bx,grade(bx),Math.min(1.74,w*.31+.161),2.102,i%3?wood:shutter,i%3!==0)
   if(wide||i%4===0)sash(-bx,grade(-bx)+1.672,shutter,2,false,1.24)
   if(i%2)lamp(wide?0:-w*.358,grade(0)+2.1)
   if(i%5===0)streetSign(-w*.31,grade(-w*.31)+2.94,.035,'VIA DEL POZZO')
   if(i%7===1&&w>5)vine(-w*.279,stripe,.22,w*.34,1.193,3)
  }
 }
 function tileRoof(x,z,y,w,d){
  at(x,z)
  const h=Math.min(1.42,d*.195),a=Math.atan2(h,d*.5+.41)
  for(const side of [-1,1]){
   box(roof,0,y+h*.5,side*(d*.25+.202),w+.82,.129,Math.hypot(d*.5+.406,h),0,side*a)
   const n=Math.ceil((w+.75)/.229)
   for(let k=0;k<n;k++)rod(terra,(k-(n-1)*.5)*.229,y+.088,side*(d*.5+.32),.074,.25,.083,7,pi/2+side*a)
  }
  for(const side of [-1,1]){
   at(x+side*w*.5,z,side*pi/2,y)
   shape(brick,[[-d/2,0],[d/2,0],[0,h]],0,.17)
  }
  at(x,z)
  rod(terra,0,y+h+.065,0,.095,w+.994,.095,10,0,pi/2)
  for(let i of [-1,1]){
   box(brick,i*w*.334,y+h+.112,i*.66,.516,1.665,.562)
   box(stone,i*w*.334,y+h+.912,i*.66,.624,.152,.677)
   rod(terra,i*w*.334,y+h+1.265,i*.66,.139,.609,.176,9)
   rod(terra,i*w*.334,y+h+1.561,i*.66,.187,.097,.187,9)
  }
 }
 function house(o,i){
  const {x,z,w,d,y,h}=o,top=y+h
  at(x,z)
  box(wall[o.paint],0,top*.5-.126,0,w,top+.252,d)
  for(const side of [-1,1]){
   for(const s of [-1,1]){
    const floor=street(z+d*.5*s)
    const n=Math.floor((top-floor-.26)/.314)
    for(let j=0;j<n;j++){
     const u=j%2?.322:.522,v=j%2?.494:.337
     box(m.trim,side*(w/2-u/2+.034),floor+.149+j*.314,s*(d/2-v/2+.037),u,.304,v,.008)
    }
   }
  }
  const fronts=[[0,0,0,0],[0,2,0,0],[3,0,0,0],[0,6,0,0],[0,0,0,7],[0,0,4,0],[0,0,0,0],[0,0,0,0]][i]
  for(let k=0;k<4;k++){
   if((i===0&&k===1)||(i===1&&k===3)||(i===6&&k===0)||(i===7&&k===2))continue
   const a=k*pi/2
   face(x+Math.sin(a)*w/2,z+Math.cos(a)*d/2,a,k%2?d:w,top,i*4+k,fronts[k])
  }
  tileRoof(x,z,top,w,d)
 }
 function outside(x,z,a,w,h,i,front=0){
  const y=street(z),top=y+h
  at(x,z,a)
  box(wall[i%wall.length],0,top*.5,-2.64,w+.003,top,5.28)
  face(x,z,a,w,top,i,front)
  if(a===0||a===pi)tileRoof(x,z-2.64*Math.cos(a),top,w,5.28)
  else{
   at(x,z,a)
   box(roof,0,top+.38,-1.084,w+.647,.193,3.161,0,.267)
   box(roof,0,top+.38,-4.028,w+.647,.193,3.16,0,-.267)
   box(wood,0,top+.702,-2.54,w+.78,.173,.22)
  }
 }
 function tunnel(o){
  const {x,z,w,y,d,h}=o,r=w*.5,high=y+h
  at(x,z)
  const pts=[[-r,y+r],[-r,high],[r,high],[r,y+r]]
  for(let i=0;i<=30;i++)pts.push([r*Math.cos(pi*i/30),y+r*Math.sin(pi*i/30)])
  shape(wall[2],pts,0,d)
  for(let side of [-1,1]){
   at(x,z+side*d*.5,side>0?0:pi)
   arc(stone,0,y,0,r-.025,.31,.28,21)
   box(stone,0,high,.027,w+.28,.168,.39)
   for(let s of [-1,1]){
    const Y=street(z+side*d*.5)
    box(cream,s*r,y,.049,.449,.149,.463)
    for(let i=0;i<10;i++)box(stone,s*(r+.102),Y+((y-Y)/10)*(i+.5),.044,.31,(y-Y)/10-.006,.28)
   }
   box(wall[4],0,high+.444,0,w,.839,.26)
   coping(0,high+.928,0,w+.167)
   if(side>0)vine(.06,high+.746,.302,w*.742,.93,2)
  }
  at(x,z);box(stone,0,high+.042,0,w,.135,d)
 }
 map.solid.filter(o=>o.kind==='house').forEach(house)
 for(let o of map.solid.filter(o=>o.kind==='arch'))tunnel(o)
 // Perimeter built out to the skyline, with an opening towards the cypress hill.
 for(const [x,w,h,i] of [[3.6,7.2,6.68,5],[10.65,6.9,9.09,9],[30.15,8.5,7.03,7],[37,5.2,6.63,3],[41.8,4.4,8.65,10]])outside(x,-.18,0,w,h,i)
 for(const [x,w,h,i] of [[3.1,6.2,6.7,4],[9.4,6.4,8.18,2],[15.23,5.26,7.98,7],[21.11,6.5,6.85,2],[28.7,8.68,7.45,9],[38.7,11.32,7.66,5]])outside(x,34.21,pi,w,h,i,x===15.23?5:0)
 for(let i=0;i<5;i++){
   outside(-.208,i*6.8+3.4,pi/2,6.8,[7.86,5.84,7.35,6.58,9.12][i],11+i)
   if(i!==3)outside(44.19,i*6.8+3.4,-pi/2,6.8,[6.2,7.32,6.85,6.52,6.33][i],4+i)
 }
 at(44,23.8,-pi/2)
 box(stone,0,.678,-.16,6.84,1.67,.4);coping(0,1.507,-.132,6.89)
}
