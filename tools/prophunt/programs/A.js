function decide(g){
 const m=g.memory
 if(m.owner && m.owner!==g.seat)throw Error('wrong team')
 m.owner=g.seat
 return g.actors.map(({self:a,t,props,spots,foes,signals},i)=>{
   if(!a.hp)return {}
   const spot=(5+i*8+Math.floor(t/(a.skin?21:5))*3)%spots.length
   if(a.skin)return {spot,form:spots[spot].k,jump:foes.length>0&&a.hp<100}
   const move=signals.length?{clue:i%signals.length}:{spot}
   const distance=p=>Math.hypot(a.x-p.x,a.z-p.z)
   const target=props.filter(p=>distance(p)<7).sort((x,y)=>distance(x)-distance(y))[0]
   if(target && (g.turn%8===0||m[i]===target.skin)){
     move.aim=props.indexOf(target);move.fire=true;m[i]=target.skin
   }else m[i]=''
   return move
 })
}
