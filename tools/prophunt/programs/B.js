function decide(g){
 const m=g.memory
 if(m.seat&&m.seat!==g.seat)throw Error('wrong team')
 m.seat=g.seat
 return g.actors.map(({self:a,t,props,spots,signals},i)=>{
  if(!a.hp)return {}
  const spot=(i*9+3+Math.floor(t/(a.skin?28:4))*5)%spots.length
  if(a.skin)return {spot,form:spots[spot].k}
  const order=signals.length?{clue:i%signals.length}:{spot}
  const prev=m[i]||[]
  const target=props.findIndex(p=>prev.some(q=>q[0]===p.skin&&Math.hypot(q[1]-p.x,q[2]-p.z)<1.65&&Math.hypot(q[1]-p.x,q[2]-p.z)>.12))
  m[i]=props.slice(0,10).map(p=>[p.skin,Math.round(p.x*100)/100,Math.round(p.z*100)/100])
  if(target>=0||props.length&&g.turn%16===0){
   order.aim=Math.max(0,target);order.fire=true
  }
  return order
 })
}
