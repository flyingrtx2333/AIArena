import {forms,layout} from './maps.js'

export const hz=30,prep=8,limit=60,mag=8
export const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
export const wrap=n=>Math.atan2(Math.sin(n),Math.cos(n))
const dist=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z)
const angle=(a,b)=>Math.atan2(b.x-a.x,b.z-a.z)
const center=o=>o.y+o.h*(o.skin==='stool'?.86:.47)
const dt=1/hz
const direction=(yaw,pitch)=>({x:Math.sin(yaw)*Math.cos(pitch),y:Math.sin(pitch),z:Math.cos(yaw)*Math.cos(pitch)})
export const eye=a=>({x:a.x,y:a.y+(a.skin?a.h*.72:1.55),z:a.z})
function overlap(o,x,z,r){
 const u=Math.max(0,Math.abs(o.x-x)-o.w/2),v=Math.max(0,Math.abs(o.z-z)-o.d/2)
 return u*u+v*v<r*r
}
export const height=(s,x)=>s.y+s.h*(s.kind==='ramp'?clamp(.5+(x-s.x)/s.w*(s.yaw?-1:1),0,1):1)
export function enter(o,a,d,far=60){
 let lo=0,hi=far
 for(const k of ['x','z','y']){
  const r=(k==='x'?o.w:k==='z'?o.d:o.h)/2
  const q=o[k]+(k==='y'?r:0)-a[k]
  if(Math.abs(d[k])<1e-8){if(Math.abs(q)>r)return Infinity;continue}
  const t=q/d[k],h=Math.abs(r/d[k])
  lo=Math.max(lo,t-h);hi=Math.min(hi,t+h)
  if(lo>hi)return Infinity
 }
 if(o.kind==='ramp'){
  const slope=o.h/o.w*(o.yaw?-1:1)
  const dy=d.y-slope*d.x,offset=a.y-o.h/2-slope*(a.x-o.x)
  if(offset+lo*dy>0){
   if(offset+hi*dy>0)return Infinity
   lo=-offset/dy
  }
 }
 return lo
}
function setBody(a,skin){
 a.skin=skin
 const [,w,h,d]=forms[skin]||['',.62,1.72,.62]
 Object.assign(a,{w,h,d,r:Math.max(w,d)*.5})
}
function overlapsActor(a,x,z,players){
 return players.some(b=>b!==a&&b.id!==a.id&&b.hp&&b.y+b.h>a.y+.02&&a.y+a.h>b.y+.02&&Math.hypot(x-b.x,z-b.z)<a.r+b.r-.045)
}
function resize(a,k,map,players){
 const skin=map.pool[k]
 if(!skin||skin===a.skin||a.cool>0)return false
 const tmp={...a};setBody(tmp,skin)
 if(!fits(map,tmp,a.x,a.z,0)||overlapsActor(tmp,a.x,a.z,players))return false
 setBody(a,skin);a.cool=4;return true
}
function fits(map,a,x,z,step=.235){
 if(x<a.r||x>map.w-a.r||z<a.r||z>map.d-a.r)return false
 for(const o of map.solid)if(overlap(o,x,z,a.r)&&height(o,x)>a.y+step+.0001&&o.y<a.y+a.h-.001)return false
 return true
}
function walk(map,a,input,players){
 if(input.lock)a.locked=!a.locked
 if(input.jump&&a.ground&&!a.locked){a.vy=5.23;a.ground=false}
 let x=input.dx||0,z=input.dz||0
 const gain=a.locked?0:(a.skin?3.78:4.24)*dt/Math.max(1,Math.hypot(x,z))
 const oldX=a.x,oldZ=a.z
 if(fits(map,a,a.x+x*gain,a.z)&&!overlapsActor(a,a.x+x*gain,a.z,players))a.x+=x*gain
 if(fits(map,a,a.x,a.z+z*gain)&&!overlapsActor(a,a.x,a.z+z*gain,players))a.z+=z*gain
 let ground=map.ground?.(a.z)??0
 for(const b of players)if(b!==a&&b.hp&&dist(a,b)<a.r+b.r-.045&&a.y>=b.y+b.h-.02)ground=Math.max(ground,b.y+b.h)
 for(const o of map.solid)if(overlap(o,a.x,a.z,a.r)){
   const y=height(o,a.x)
   if(y<=a.y+.236)ground=Math.max(ground,y)
 }
 a.vy-=15.8*dt;a.y+=a.vy*dt
 a.ground=a.y<=ground+.0002
 if(a.ground){a.vy=0;a.y=ground}
 a.speed=Math.hypot(oldX-a.x,oldZ-a.z)*hz
 a.path+=a.speed*dt
}

// Navigation is based on public architecture. No player locations enter the grid.
function navigator(map,r){
 const q=.4,n=Math.round(map.w/q),m=Math.round(map.d/q),open=new Uint8Array(n*m),fifo=new Int32Array(n*m),prev=new Int32Array(n*m)
 const point=i=>({x:(i%n+.5)*q,z:(Math.floor(i/n)+.5)*q})
 const index=p=>Math.floor(p.x/q)+n*Math.floor(p.z/q)
 for(let i=0;i<open.length;i++){
  const {x,z}=point(i)
  open[i]=+fits(map,{r,h:1.72,y:map.ground?.(z)??0},x,z,0)
 }
 return (a,b)=>{
  const src=index(a);prev.fill(-1);prev[src]=src;fifo[0]=src
  let best=src,gap=dist(a,b),end=1
  for(let at=0;at<end;at++){
   const pos=fifo[at],d=dist(point(pos),b)
   if(d<gap){gap=d;best=pos;if(d<.3)break}
   for(let k of [1,-1,n,-n]){
    const t=pos+k
    if(open[t]&&prev[t]===-1){prev[t]=pos;fifo[end++]=t}
   }
  }
  const path=[]
  while(best!==src){path.push(point(best));best=prev[best]}
  return path.reverse()
 }
}
function navigate(a,target,mem,nav,t){
 if(!mem.goal||dist(target,mem.goal)>1||t>=mem.repath){
  mem.goal={...target};mem.route=nav(a,target);mem.repath=t+.83
 }
 while(mem.route.length&&(dist(a,mem.route[0])<.39||mem.route[1]&&dist(a,mem.route[1])<dist(a,mem.route[0])))mem.route.shift()
 const p=mem.route[Math.min(0,mem.route.length-1)]||target
 if(dist(a,p)<.17)return {}
 let v=angle(a,p)
 const gain=Math.min(1,dist(a,p)/((a.skin?3.78:4.24)*dt*5))
 return {dx:Math.sin(v)*gain,dz:Math.cos(v)*gain,yaw:v}
}
function bot(g,m,nav,random){
 const {self:a,t,props,spots,foes,signals,pool}=g
 const pick=(from)=>from[Math.floor(random()*from.length)]
 if(a.skin){
  const threat=t>=prep&&foes.find(f=>dist(a,f)<(a.hp<100?6:1.8))
  if(!m.home||((threat||t>m.move)&&t>m.flee)){
   const options=spots.filter(p=>dist(a,p)>6&&dist(a,p)<14&&(!threat||dist(threat,p)>7))
   m.home=pick(options.length?options:spots)
   m.move=t+27+random()*19;m.flee=t+4.7
  }
  const move=navigate(a,m.home,m,nav,t)
  if(dist(a,m.home)<.48||(!m.route.length&&dist(a,m.home)<1.45)){move.dx=move.dz=0;move.yaw=0}
  move.form=m.home.k
  if(threat&&a.speed<.4&&dist(a,m.home)>1.2)move.jump=true
  return move
 }
 if(t<prep)return {}
 m.tried??={};m.prev??=[]
 if(signals.length)m.signal=signals[a.id%signals.length]
 // Match observations between scans using only shape, position and bearing.
 let best=-Infinity,suspect
 for(const p of props){
  const k=p.skin+Math.round(p.x*3)+','+Math.round(p.z*3)
  const prev=m.prev.filter(v=>v.skin===p.skin).sort((u,v)=>dist(u,p)-dist(v,p))[0]
  const moving=prev&&dist(prev,p)>.12&&dist(prev,p)<1
  const noise=m.signal&&t-m.signal.time<7&&dist(m.signal,p)<3.15
  if(!moving&&(!noise||m.tried[k]>t)&&t<(m.scan||0))continue
  if(m.tried[k]>t&&!moving)continue
  let score=(moving?12:0)+(noise?6:0)-dist(a,p)*.51+random()
  if(score>best&&dist(a,p)<(moving?8:noise?6.4:4.5)){best=score;suspect=p}
 }
 m.prev=props
 if(suspect&&best>5)m.mark={...suspect,until:t+.56}
 if(m.mark&&m.mark.until>t){
  const old=m.mark
  const tracked=props.filter(p=>p.skin===old.skin&&dist(p,old)<1.7).sort((x,y)=>dist(x,old)-dist(y,old))[0]
  if(tracked)suspect=tracked
 }
 if(!m.goalPoint||dist(a,m.goalPoint)<1.1||m.until<t){
  m.goalPoint=pick(spots.filter(p=>dist(a,p)>6));m.until=t+5.1
 }
 const target=m.signal&&t-m.signal.time<6?m.signal:m.goalPoint
 const move=navigate(a,target,m,nav,t)
 if(suspect){
  const v=angle(a,suspect)
  move.yaw=v;move.pitch=Math.atan2(suspect.y-eye(a).y,dist(a,suspect))
  if(best>2||m.mark?.until>t){
    move.dx=0;move.dz=0
  }
  const good=Math.abs(wrap(a.yaw-v))<.13
  if(good&&a.cool<=.16&&!a.reload){
   move.fire=true
   m.tried[suspect.skin+Math.round(suspect.x*3)+','+Math.round(suspect.z*3)]=t+12
   m.scan=t+2.4+random()*3
  }
 }else{
  move.pitch=-.12
  if(!move.yaw)move.yaw=a.yaw+.56
 }
 return move
}
export class Match{
 constructor(id,seed=7,precise){
  this.map=layout(id);this.seed=seed;this.tick=0;this.events=[];this.frames=[];this.signals=[]
  this.precise=precise
  this.actors=this.map.spawns.map(([x,z],i)=>{
   const a={id:i,x,y:this.map.ground?.(z)??0,z,path:0,speed:0,hp:100,ammo:mag,vy:0,ground:true,cool:0,reload:0,locked:false,pitch:this.map.town?(i===2?.119:-.04):-.07,yaw:this.map.town&&i===2?Math.PI+.027:i===2?2.93:i===3?-.43:i?0:Math.PI}
   setBody(a,i<2?this.map.pool[i]:null)
   return a
  })
  this.memory=this.actors.map((a,i)=>{
   let state=seed*31973+i*3221+715
   return {random:()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296),nav:navigator(this.map,i<2?.48:.33)}
  })
  this.spots=this.map.spots.filter(([x,z])=>fits(this.map,{r:.43,h:1.3,y:this.map.ground?.(z)??0},x,z,0)).map(([x,z,k])=>({x,z,k}))
  this.objects=this.map.solid.filter(o=>o.skin)
  this.record()
 }
 get t(){return this.tick/hz}
 record(){
  this.frames.push(this.actors.map(({id,x,y,z,skin,hp,pitch,yaw,ammo,cool,reload,path,speed,ground,locked})=>
   ({id,x,y,z,skin,hp,pitch,yaw,ammo,cool,reload,path,speed,ground,locked})))
 }
 emit(kind,by,data={}){this.events.push({kind,t:this.t,by,...data})}
 see(a,b){
  const d=dist(a,b),facing=angle(a,b)
  if(d>15||(!a.skin&&Math.abs(wrap(facing-a.yaw))>.95))return false
  const p=eye(a),v=direction(facing,Math.atan2(center(b)-p.y,d)),far=Math.hypot(d,center(b)-p.y)
  for(const o of this.map.solid)if(o!==b&&enter(o,p,v,far-.002)<far)return false
  return true
 }
 observe(i){
  const a=this.actors[i],g={self:{...a},t:this.t,pool:this.map.pool,spots:this.spots,foes:[],props:[],signals:[]}
  if(!a.hp||(!a.skin&&this.t<prep))return g
  if(a.skin)g.foes=this.actors.filter(b=>!b.skin&&b.hp&&this.see(a,b)).map(b=>({x:b.x,z:b.z,y:b.y}))
  else {
   g.props=[...this.objects,...this.actors.filter(o=>o.hp&&o.skin)].filter(o=>this.see(a,o)).map(o=>({x:o.x,y:center(o),z:o.z,skin:o.skin})).sort((a,b)=>a.x-b.x||a.z-b.z)
   g.signals=this.signals.filter(o=>this.t-o.time<1)
  }
  return g
 }
 fire(a){
  if(!a.ammo||a.reload||a.cool>0)return
  a.cool=.36;a.ammo--
  if(!a.ammo)a.reload=1.52
  const p=eye(a),v=direction(a.yaw,a.pitch)
  let gap=60,obj
  for(const o of [...this.map.solid,...this.actors.slice(0,2)]){
   if(o.hp===0)continue
   let d=enter(o,p,v,gap)
   if(d<gap&&o.skin&&this.precise)d=this.precise(o,p,v)
   if(d<gap){gap=d;obj=o}
  }
  const end={x:p.x+v.x*gap,y:p.y+v.y*gap,z:p.z+v.z*gap}
  const victim=obj?.hp?obj:null
  if(victim)victim.hp=Math.max(0,victim.hp-55)
  else a.hp=Math.max(0,a.hp-12)
  this.emit('shot',a.id,{end,victim:victim?.id,skin:obj?.skin,down:victim?.hp===0})
  if(victim?.hp===0)this.emit('out',victim.id,{from:a.id})
  if(!a.hp)this.emit('out',a.id,{from:a.id})
 }
 // A program can choose a destination and an observed prop. The same public
 // navigation and turn speed limits apply to both seats regardless of role.
 order(i,cmd,view){
  const a=this.actors[i],m=this.memory[i],p=view.props[cmd.aim]
  const target=cmd.clue!=null?view.signals[cmd.clue]:this.spots[cmd.spot]
  const move=target?navigate(a,target,m,m.nav,this.t):{}
  if(a.skin){
   move.form=cmd.form;move.jump=cmd.jump
  }else if(p){
   move.yaw=angle(a,p);move.pitch=Math.atan2(p.y-eye(a).y,dist(a,p))
   move.fire=!!cmd.fire&&Math.abs(wrap(move.yaw-a.yaw))<.18
  }else move.pitch=-.12
  return move
 }
 step(controls={}){
  if(this.winner)return
  if(this.tick===prep*hz)this.emit('open',-1)
  if(this.tick>=20*hz&&(this.tick-20*hz)%(12*hz)===0){
   this.signals=[]
   for(const a of this.actors.slice(0,2))if(a.hp){
    const clue={x:Math.floor(a.x/4)*4+2,z:Math.floor(a.z/4)*4+2,time:this.t}
    this.signals.push(clue);this.emit('whistle',a.id,clue)
   }
  }
  const moves=this.actors.map((a,i)=>{
   if(controls[i])return controls[i]
   const m=this.memory[i]
   if(this.tick%5===0)m.move=bot(this.observe(i),m,m.nav,m.random)
   return this.tick%5===0?m.move:{...m.move,jump:false,lock:false}
  })
  for(const a of this.actors){
   if(!a.hp||(!a.skin&&this.t<prep))continue
   const u=moves[a.id]
   a.cool=Math.max(0,a.cool-dt)
   if(a.reload>0){
    a.reload=Math.max(0,a.reload-dt)
    if(!a.reload)a.ammo=mag
   }
   if(a.skin&&resize(a,u.form,this.map,this.actors))this.emit('morph',a.id,{skin:a.skin})
   if(!a.skin&&u.reload&&!a.reload&&a.ammo<mag)a.reload=1.52
   if(Number.isFinite(u.yaw))a.yaw=wrap(a.yaw+clamp(wrap(u.yaw-a.yaw),u.direct?-7:-.19,u.direct?7:.19))
   a.pitch=clamp(u.pitch??a.pitch,-1.39,1.39)
   walk(this.map,a,u,this.actors)
  }
  for(const a of this.actors.slice(2))if(this.t>=prep&&a.hp&&moves[a.id].fire)this.fire(a)
  this.tick++
  if(this.actors.slice(0,2).every(a=>!a.hp))this.winner='seek'
  else if(this.t>=limit||this.actors.slice(2).every(a=>!a.hp))this.winner='hide'
  if(this.winner)this.emit('end',-1,{winner:this.winner})
  this.record()
 }
 tape(){return {version:1,id:this.map.id,seed:this.seed,frames:this.frames,events:this.events,winner:this.winner}}
}
