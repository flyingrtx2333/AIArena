import {hz,wrap} from './game.js'

// Smooth only the pose. Current-tick damage, locks and disguises are immediate.
// A replay uses the discrete attributes at or before its playhead.
export function poseAt(frames,t,live=false){
 const n=Math.min(t*hz,frames.length-1),i=Math.floor(n),r=n-i
 const next=frames[i+1]||frames[i]
 return frames[i].map((a,k)=>{
  const b=next[k],out={...(live?b:a)}
  for(const key of ['x','y','z','pitch','path','speed'])out[key]=a[key]+r*(b[key]-a[key])
  out.yaw=a.yaw+r*wrap(b.yaw-a.yaw)
  return out
 })
}

// One resolution change at most per window. A single shader compile or
// returning from a background tab must not lock the player into low quality.
export function frameBudget(){
 let elapsed=0,frames=0,level=0,stable=0
 return dt=>{
  if(dt<=0||dt>.15){elapsed=frames=stable=0;return}
  elapsed+=dt;frames++
  if(elapsed<1.5)return
  const fps=frames/elapsed
  elapsed=frames=0
  stable=fps>58?stable+1:0
  if(fps<48&&level<3)level+=fps<30&&level===0?2:1
  else if(stable>=6&&level>0){level--;stable=0}
  else return
  return [1,.86,.72,.6][level]
 }
}
