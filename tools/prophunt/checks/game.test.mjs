import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {Match,enter,height,prep,hz,limit} from '../../../public/games/prophunt/game.js'
import {frameBudget,poseAt} from '../../../public/games/prophunt/presentation.js'
import {precision} from '../headless.mjs'
import {layout,exhibitionSeed} from '../../../public/games/prophunt/maps.js'
const freeze=[{},{},{},{}]
for(const id of ['borgo','port','dock']){
 const precise=await precision(id)
 const make=()=>new Match(id,exhibitionSeed[id],precise)
 test(id+' no overlapping solids',()=>{
   const map=layout(id)
   for(const a of map.solid)for(const b of map.solid)if(a.id<b.id){
    const hit=Math.abs(a.x-b.x)<(a.w+b.w)/2-.001&&Math.abs(a.z-b.z)<(a.d+b.d)/2-.001&&a.y<b.y+b.h-.001&&b.y<a.y+a.h-.001
    assert.ok(!hit,JSON.stringify([a,b]))
   }
 })
 test(id+' seekers frozen and blind during setup',()=>{
  const m=make()
  for(let i=0;i<prep*hz;i++){
   assert.deepEqual(m.observe(2).props,[])
   m.step([{}, {}, {dx:1,fire:true},{}])
  }
  assert.deepEqual(m.frames.at(-1)[2],m.frames[0][2])
  assert.ok(m.observe(2).props.length)
 })
 test(id+' no identity, HP or privileged enemy metadata in prop list',()=>{
  const m=make();m.tick=hz*prep
  for(const p of m.observe(2).props)assert.deepEqual(Object.keys(p).sort(),['skin','x','y','z'])
  assert.deepEqual(m.observe(0).props,[])
 })
 test(id+' transform cooldown and position lock',()=>{
  const m=make();const a=m.actors[0],k=3
  m.step([{form:k,lock:true,dx:1},{},{},{}]);assert.equal(a.skin,m.map.pool[k])
  m.step([{form:1,dx:1},{},{},{}]);assert.equal(a.skin,m.map.pool[k]);assert.equal(a.x,m.map.spawns[0][0])
  m.step([{lock:true,dx:1},{},{},{}]);assert.ok(a.x>m.map.spawns[0][0])
 })
 test(id+' real GLB surface hit and bounding-box corner miss',()=>{
  const m=make(),a=m.actors[0]
  assert.ok(precise(a,{x:a.x,y:a.y+a.h*.5,z:a.z-3},{x:0,y:0,z:1})<3)
  assert.equal(precise(a,{x:a.x+a.w*.49,y:a.y+a.h*.94,z:a.z-3},{x:0,y:0,z:1}),Infinity)
 })
 test(id+' solid wall blocks both identification and damage',()=>{
  const m=make(),[target,,a]=m.actors
  m.tick=prep*hz
  Object.assign(a,{x:12,y:0,z:11,yaw:Math.PI/2,pitch:0})
  Object.assign(target,{x:17,y:0,z:11})
  m.map.solid=[{kind:'wall',x:14,y:0,z:11,w:.22,d:3,h:2.6}]
  a.pitch=Math.atan2(target.h*.49-1.55,5)
  assert.equal(m.see(a,target),false);m.fire(a)
  assert.equal(target.hp,100);assert.equal(a.hp,88)
  m.map.solid=[];a.cool=0;m.fire(a)
  assert.equal(target.hp,45);a.cool=0;m.fire(a);assert.equal(target.hp,0)
  assert.equal(m.events.at(-1).kind,'out')
 })
 test(id+' jump lands and reload refills',()=>{
  const m=make();m.tick=prep*hz
  m.step([{jump:true},{},{fire:true},{}])
  assert.ok(m.actors[0].y>0);assert.equal(m.actors[2].ammo,7)
  m.step([{},{},{reload:true},{}])
  for(let i=0;i<55;i++)m.step(freeze)
  assert.equal(m.actors[0].y,m.frames[0][0].y);assert.equal(m.actors[2].ammo,8)
 })
 test(id+' timeout and whistle reveal only 4m sectors',()=>{
  const m=make();while(!m.winner)m.step(freeze)
  assert.equal(m.winner,'hide');assert.equal(m.t,limit)
  const w=m.events.filter(e=>e.kind==='whistle');assert.equal(w.length,8)
  for(const c of w){assert.equal(c.x%4,2);assert.equal(c.z%4,2)}
 })
 test(id+' reproducible full match and bounded transforms',()=>{
  const a=make(),b=make()
  while(!a.winner)a.step()
  while(!b.winner)b.step()
  assert.equal(JSON.stringify(a.tape())===JSON.stringify(b.tape()),true)
  assert.ok(a.t>=45&&a.t<=60)
  assert.ok(a.events.some(e=>e.kind==='out')&&a.events.some(e=>e.kind==='morph'))
  for(const frame of a.frames)for(const u of frame)assert.ok(u.x>0&&u.x<a.map.w&&u.z>0&&u.z<a.map.d&&u.y>=0&&u.hp>=0&&u.hp<=100)
  writeFileSync('checks/'+id+'.json',JSON.stringify(a.tape()))
 })
}
test('ramps rise in opposite directions and connect to cargo deck',()=>{
 const m=new Match('dock',4)
 for(const o of m.map.solid.filter(o=>o.kind==='ramp')){
  const k=o.yaw?-1:1
  assert.equal(height(o,o.x-1.6*k)<.001,true)
  assert.equal(height(o,o.x+1.6*k).toFixed(2),'1.32')
  const a=m.actors[2];m.tick=prep*hz
  Object.assign(a,{x:o.x-2*k,z:o.z,y:0})
  for(let n=0;n<27;n++)m.step([{}, {},{dx:k},{}])
  assert.ok(a.y>1.2)
 }
})
test('arcade gap passable and stairs accessible',()=>{
 const m=new Match('port',4);m.tick=prep*hz
 const a=m.actors[2];Object.assign(a,{x:7,z:10.2})
 for(let n=0;n<15;n++)m.step([{},{},{dz:-1},{}])
 assert.ok(a.z<8.55)
 Object.assign(a,{x:20.2,z:7.6,y:0})
 for(let n=0;n<21;n++)m.step([{},{},{dz:-1},{}])
 assert.ok(a.y>=1.19)
})
test('borgo continuous slope in both directions without hovering',()=>{
 const m=new Match('borgo',166);m.tick=hz*prep
 const u=m.actors[2]
 for(const dz of [-1,1]){
  for(let i=0;i<116;i++){
   m.step([{},{},{dz},{}])
   assert.ok(u.ground);assert.equal(u.y,m.map.ground(u.z))
  }
  assert.ok(dz<0?u.y===1.68:u.y===0)
 }
})
test('borgo arches clear from both sides and adjoining houses block sight',()=>{
 const m=new Match('borgo',166);m.tick=hz*prep
 const u=m.actors[2]
 for(const o of m.map.solid.filter(o=>o.kind==='arch')){
  const x=o.x+.339,z=o.z+o.d*.5+.587
  Object.assign(u,{x,z,y:m.map.ground(z)})
  for(let j=0;j<31;j++)m.step([{},{},{dz:-1},{}])
  assert.ok(u.z<o.z-o.d*.5)
  const start={x,y:o.y-.256,z}
  assert.equal(enter(o,start,{x:0,y:0,z:-1}),Infinity)
  const house=m.map.solid.find(h=>h.kind==='house'&&Math.abs(h.x+h.w*.5-o.x+o.w*.5)<.01&&Math.abs(h.z-o.z)<h.d*.5)
  assert.ok(enter(house,{...start,z:o.z},{x:-1,y:0,z:0})<o.w)
 }
})
test('borgo all three raised doors have accessible stairs',()=>{
 const m=new Match('borgo',166);m.tick=hz*prep
 const u=m.actors[2]
 for(const a of m.map.solid.filter(o=>o.kind==='landing')){
  const stairs=m.map.solid.filter(o=>o.kind==='stair'&&o.x===a.x),dz=Math.sign(a.z-stairs[0].z)
  Object.assign(u,{x:a.x,y:a.y,z:stairs[0].z-dz*.81})
  for(let i=0;i<Math.round((1.28+.36*stairs.length)*hz/4.24);i++)m.step([{},{},{dz},{}])
  assert.equal(u.y,a.y+a.h)
 }
})

test('live steps draw intermediate poses without delaying an action or changing the tape',()=>{
 const p={x:0,y:1,z:3,pitch:0,yaw:Math.PI-.2,path:3,speed:1,locked:false,skin:'barrel'}
 const q={...p,x:2,y:2,path:5,locked:true,yaw:-Math.PI+.2,skin:'pot'}
 const frames=[[p],[q]],saved=structuredClone(frames)
 const [live]=poseAt(frames,.5/hz,true)
 assert.equal(live.x,1)
 assert.equal(live.y,1.5)
 assert.equal(live.path,4)
 assert.ok(Math.abs(live.yaw-Math.PI)<1e-6)
 assert.equal(live.locked,true)
 assert.equal(live.skin,'pot')
 assert.equal(poseAt(frames,.5/hz)[0].skin,'barrel')
 assert.deepEqual(poseAt(frames,3),[q])
 assert.deepEqual(frames,saved)
})

test('quality adjustment ignores brief stalls and recovers only after sustained headroom',()=>{
 const budget=frameBudget()
 const sample=(n,dt)=>Array.from({length:n},()=>budget(dt)).filter(Boolean)
 assert.deepEqual(sample(32,.02),[])
 assert.equal(budget(.6),undefined)
 assert.deepEqual(sample(50,.025),[])
 assert.deepEqual(sample(12,.025),[.86])
 assert.deepEqual(sample(300,1/60),[])
 assert.deepEqual(sample(300,1/60),[1])
})

test('slow devices skip one resolution step and bound reductions',()=>{
 const budget=frameBudget()
 assert.deepEqual(Array.from({length:250},()=>budget(.05)).filter(Boolean),[.72,.6])
})
