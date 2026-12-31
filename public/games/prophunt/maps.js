import {townPlan} from './borgo.js'
export const titles={borgo:'石泉小镇',port:'晴湾集市',dock:'四号货站'}
export const forms={
 barrel:['橡木桶',.84,1.14,.84],crate:['木条箱',.86,.77,.86],basket:['藤篮',.63,.55,.63],urn:['陶壶',.46,.68,.46],stool:['矮凳',.55,.57,.55],plant:['盆栽',.54,.78,.54],
 drum:['油桶',.76,1.08,.76],motor:['发电机',.94,.71,.69],bin:['周转筐',.78,.44,.55],box:['纸箱',.68,.64,.62],fire:['灭火器',.34,.81,.32],paint:['油漆桶',.45,.49,.45]
}
export const tau=2*Math.PI
export function layout(id){
 const port=id!=='dock',solid=[],pool=Object.keys(forms).slice(port?0:6,port?6:12)
 function block(kind,x,z,w,h,d,y=0,extra={}){solid.push({id:solid.length,x,y,z,w,h,d,kind,...extra})}
 function item(k,x,z,y=0,yaw=0){
   const skin=pool[k],[,w,h,d]=forms[skin]
   block('prop',x,z,w,h,d,y,{skin,yaw})
 }
 const spots=[]
 function pile(x,z,k=0,s=1){
  item(k,x,z,0,.03)
  item((k+1)%6,x+s*1.04,z)
  item((k+2)%6,x+.35*s,z+.98,0,-.05)
  if(k===0)item(port?3:5,x,z,forms[pool[k]][2])
  spots.push([x-.94*s,z,k],[x+s*1.07,z+1,(k+1)%6])
 }
 if(id==='borgo')return {id,port,solid,pool,spots,...townPlan(block,item,spots)}
 if(port){
  // Four arcades, with floor-level openings under real masonry spans.
  for(const x of [7,25]){
    for(const z of [5,19]){
     block('hall',x,z,4.6,5.9,4)
     for(const u of [-1,1])block('pier',x+u*1.86,z+(z===5?4:-4),.76,3.6,.76)
    }
  }
  block('monument',16,12,3,4.55,3)
  for(const [x,z] of [[11.6,5.1],[20.4,18.9]])block('garden',x,z,2,1.08,2)
  for(const [x,z] of [[15.6,3],[16.4,21],[2,12],[30,12]])block('stall',x,z,3.4,1.04,1.35)
  for(const [x,z] of [[20.2,5.9],[11.8,18.1]]){
    for(let i=0;i<6;i++)block('step',x,z+(i-3)*(z<12?-.38:.38),2.5,(i+1)*.2,.38)
    block('plinth',x,z+(z<12?-2.15:2.15),2.5,1.2,2.36)
    item(5,x+.68,z+(z<12?-2.35:2.35),1.2)
    item(0,x-.54,z+(z<12?-2.48:2.48),1.2)
  }
  for(const a of [[1.1,3,1],[4.5,9.94,0,1],[11.7,9,2],[8,1.02,4],[18,1.04,0],[30.6,3.9,3,-1],[22,9.72,0,-1],[27.4,12.5,1,-1],[24.2,15.3,3],[18.5,15,4],[12.9,13,0,-1],[1.25,18.4,2],[6,22.1,0],[20.2,22,1],[30.9,19,4,-1],[16.8,7.75,5]])pile(...a)
 }else{
  for(const [x,z,w,d,h] of [[9,6,5,1.3,2.55],[23,18,5,1.3,2.55],[15,14,1.2,4,2.52],[20,8,1.3,5,2.5],[8,17,1.3,5,2.5],[26,8,1.3,4,2.52]])block('wall',x,z,w,h,d)
  for(const [x,z] of [[4.5,7],[27.5,17],[16,5],[16,19],[5,13],[27,11]]) block('rack',x,z,3.5,2.75,1)
  for(const [x,z] of [[10,11],[22,13]]){
    block('box',x,z,1.8,1.32,1.9)
    block('ramp',x+(x<16?2.5:-2.5),z,3.2,1.32,1.9,0,{yaw:x<16?Math.PI:0})
    item(4,x,z,1.32)
  }
  for(const a of [[2.2,4,0],[6.8,8,1],[1.4,10,3],[10,16,0],[11.9,19,2],[3.1,18,4],[8,21,1],[15.2,9,2],[21.3,6.05,0],[16.94,10.85,5],[25.2,14,2],[29.4,5,1],[28,20,0],[20,20.8,4],[29,9,2],[3.2,14.6,1],[17,16,3]])pile(...a)
 }
 return {id,port,solid,pool,spots,spawns:[[14,6],[18,18],[13.82,21.48],[18.14,3.95]],w:32,d:24}
}
export const exhibitionSeed={borgo:166,port:4,dock:19}
