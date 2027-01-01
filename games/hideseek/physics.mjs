// One second per request. Only trusted simulation data crosses this pipe.
// Bodies use the same Y-up coordinates and dimensions as the WebGL scene.
import { createInterface } from 'node:readline'
import { Body, Box, ConvexPolyhedron, RaycastResult, Sphere, Vec3, World } from './cannon-es.mjs'

const round = n => Math.round(n * 10000) / 10000
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z)
const v = (x,y,z) => new Vec3(x,y,z)
const eye = u => v(u.x,u.y+1.35,u.z)
const type = o => o.kind==='box' ? '木箱' : '斜坡'
const hz = 60

function wedge(o) {
  const x=o.w/2, z=o.d/2
  return new ConvexPolyhedron({
    vertices:[v(-x,0,-z),v(x,0,-z),v(x,o.h,-z),v(-x,0,z),v(x,0,z),v(x,o.h,z)],
    faces:[[2,1,0],[3,4,5],[0,1,4,3],[1,2,5,4],[0,3,5,2]]
  })
}

function advance(b, commands) {
  const world = new World({gravity:v(0,-16,0)})
  world.defaultContactMaterial.friction=0
  world.defaultContactMaterial.contactEquationRelaxation=2
  const events=[], {units,objects,seats,turn,prep}=b
  const bodies=new Map(), moving=objects.filter(o=>o.kind!=='wall')
  const frozen=u=>u.id[0]===seats[1] && turn<prep
  const objectsById=new Map(moving.map(o=>[o.id,o]))
  const visible=(a,point,target)=>{
    const hit=new RaycastResult()
    return !world.raycastClosest(eye(a),point,{collisionFilterMask:1},hit) || (target && hit.body===bodies.get(target))
  }
  const sees=(a,c)=>!a.caught && !c.caught && distance(a,c)<=12 && visible(a,eye(c))
  const box=(x,y,z,w,h,d)=>world.addBody(new Body({position:v(x,y,z),shape:new Box(v(w/2,h/2,d/2)),collisionFilterGroup:4}))
  box(16,-.5,12,34,1,26)
  for(const x of [-.5,32.5]) box(x,3,12,1,6,26)
  for(const z of [-.5,24.5]) box(16,3,z,34,6,1)
  for(const o of objects) {
    const ramp=o.kind==='ramp'
    const body=new Body({position:v(o.x, ramp?0:o.h/2, o.z),fixedRotation:true,linearDamping:0,
      shape:ramp?wedge(o):new Box(v(o.w/2,o.h/2,o.d/2))})
    body.quaternion.setFromAxisAngle(v(0,1,0),o.yaw)
    bodies.set(o,body)
    world.addBody(body)
  }
  for(const u of units) {
    if(u.caught) continue
    const body=new Body({mass:frozen(u)?0:1,position:v(u.x,u.y,u.z),fixedRotation:true,
      linearDamping:0,velocity:v(0,u.vy||0,0),collisionFilterGroup:2})
    // Upright, rounded collision hull. The lower sphere rides the actual ramp face.
    for(const h of [.48,.825,1.17]) body.addShape(new Sphere(.48),v(0,h,0))
    bodies.set(u,body)
    world.addBody(body)
  }
  const motions=[]
  // Resolve competing grabs in rotating role order, independently of seat names.
  for(let j=0;j<4;j++) {
    const i=(turn+j)%4, u=units[i], c=commands[i]
    if(u.caught || frozen(u)) continue
    const p=b.players[u.id[0]]
    const o=objectsById.get(c.target||u.grip)
    if(c.action==='drop') u.grip=''
    if(o && Math.hypot(Math.max(0,Math.abs(u.x-o.x)-o.w/2),Math.max(0,Math.abs(u.z-o.z)-o.d/2),u.y)<=1.1
      && !units.some(a=>a!==u && a.grip===o.id) && visible(u,v(o.x,o.h/2,o.z),o)) {
      if(c.action==='grab' && !o.lock && !u.grip) {
        u.grip=o.id
        u.hauled=false
        events.push(u.id+' 搬起'+type(o)+' '+o.id)
      }
      if(c.action==='lock' && !o.lock) {
        o.lock=u.id[0]
        if(u.grip===o.id) u.grip=''
        events.push(u.id+' 锁定'+type(o)+' '+o.id)
      }
      if(c.action==='unlock' && o.lock===u.id[0]) {
        o.lock=''
        events.push(u.id+' 解锁'+type(o)+' '+o.id)
      }
    }
    const carry=objectsById.get(u.grip)
    if(carry) {
      const body=bodies.get(carry)
      body.type=Body.DYNAMIC
      body.mass=2
      body.linearFactor.set(1,0,1)
      body.updateMassProperties()
    }
    motions.push({u,body:bodies.get(u),goal:[c.x??u.x,c.z??u.z],speed:carry?2.2:i<2?3:3.6,
      carry,origin:carry && [carry.x,carry.z],offset:carry && [carry.x-u.x,carry.z-u.z],p})
  }

  const drive = (body,x,z,max) => {
    const dx=x-body.position.x, dz=z-body.position.z
    const f=Math.min(30,max/Math.max(.0001,Math.hypot(dx,dz)))
    body.velocity.x=dx*f
    body.velocity.z=dz*f
  }
  const sample=o=>[round(o.x),round(o.y),round(o.z)]
  b.samples=[]
  for(let tick=0;tick<hz;tick++) {
    for(const {u,body,goal,speed,carry,offset} of motions) {
      if(u.caught) continue
      drive(body,...goal,speed)
      if(carry) {
        const prop=bodies.get(carry), dx=body.position.x+offset[0]-prop.position.x, dz=body.position.z+offset[1]-prop.position.z
        // A bounded two-way motor keeps the grip close without teleporting
        // either participant through obstacles when the other hits a wall.
        drive(prop,goal[0]+offset[0],goal[1]+offset[1],speed)
        for (const [axis,delta] of [['x',dx],['z',dz]]) {
          const leader=delta*body.velocity[axis]>0 ? body : prop
          leader.velocity[axis]*=Math.max(0,1-Math.abs(delta)*8)
        }
      }
    }
    world.step(1/hz)
    for(const {u,body,carry,p} of motions) {
      if(carry) {
        const pos=bodies.get(carry).position
        carry.x=pos.x
        carry.z=pos.z
        if(u.caught) bodies.get(carry).velocity.setZero()
      }
      if(u.caught) continue
      const pos=body.position
      const dx=pos.x-u.x, dz=pos.z-u.z
      if(carry) u.yaw=round(Math.atan2(carry.x-pos.x,carry.z-pos.z))
      else if(Math.hypot(dx,dz)>.002) u.yaw=round(Math.atan2(dx,dz))
      if(pos.y>=1.98 && u.y<1.98 && !u.high) {
        p.jumps++
        u.high=true
        events.push(u.id+' 借斜坡越上高处')
      }
      if(pos.y<.25) u.high=false
      u.x=pos.x
      u.y=Math.max(0,pos.y)
      u.z=pos.z
      u.vy=body.velocity.y
    }
    if(turn>=prep) {
      for(const a of units.slice(2)) for(const c of units.slice(0,2)) {
        if(!c.caught && distance(a,c)<=1.35 && sees(a,c)) {
          c.caught=true
          c.grip=''
          c.vy=0
          world.removeBody(bodies.get(c))
          events.push(a.id+' 抓获 '+c.id)
        }
      }
    }
    const finished=units[0].caught && units[1].caught
    if(finished || (tick+1)%6===0) {
      b.samples.push([...units.map((u,i)=>[...sample(u),u.grip,u.caught,u.yaw,
        i<2 && turn>=prep && units.slice(2).some(a=>sees(a,u))]),...moving.map(sample)])
      if(finished) {
        // End at contact. The final sample remains still until the second boundary.
        while(b.samples.length<10) b.samples.push(b.samples.at(-1))
        break
      }
    }
  }
  for(const {p,u,carry,origin} of motions) {
    if(carry && !u.hauled && Math.hypot(carry.x-origin[0],carry.z-origin[1])>.05) {
      p[carry.kind==='box'?'boxes':'ramps']++
      u.hauled=true
    }
    u.vy=round(u.vy)
  }
  for(const o of [...units,...moving]) [o.x,o.y,o.z]=sample(o)
  if(turn+1===prep) events.push('准备结束，搜索队出动')
  for(const s of seats) {
    const team=units.filter(u=>u.id[0]===s && !u.caught && (s!==seats[1] || turn+1>=prep))
    const seen=units.filter(u=>u.id[0]!==s && team.some(a=>sees(a,u)))
    const ids=seen.map(u=>u.id)
    if(s===seats[1]) {
      for(const id of ids) if(!b.visible[s].includes(id)) events.push(s+' 队发现 '+id)
      for(const id of b.visible[s]) if(!ids.includes(id) && !units.find(u=>u.id===id).caught) events.push(id+' 脱离视线')
    }
    b.visible[s]=ids
    b.sightings[s]=[...b.sightings[s].filter(r=>turn+1-r.turn<=5 && !ids.includes(r.id)),
      ...seen.map(({id,x,y,z})=>({id,x,y,z,turn:turn+1}))]
    b.known[s]=moving.map(o=>{
      const observed=team.some(u=>u.grip===o.id || (distance(u,o)<=12 && visible(u,v(o.x,o.h/2,o.z),o)))
      return {...(observed?o:b.known[s].find(k=>k.id===o.id)),observed}
    })
  }
  return [b,events]
}

const rl=createInterface({input:process.stdin})
for await (const line of rl) process.stdout.write(JSON.stringify(advance(...JSON.parse(line)))+'\n')
