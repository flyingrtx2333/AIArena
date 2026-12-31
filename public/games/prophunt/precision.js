// Both the offline referee and browser test against the same prop triangles.
// The coarse interval test in the simulation only rejects obvious misses.
export function narrowPhase(form,ray){
 const models={}
 return (o,p,v)=>{
  const mesh=models[o.skin]??=form(o.skin)
  mesh.position.set(o.x,o.y,o.z);mesh.rotation.y=o.kind==='prop'?o.yaw:0;mesh.updateMatrixWorld(true)
  ray.ray.origin.copy(p);ray.ray.direction.copy(v)
  return ray.intersectObject(mesh,true)[0]?.distance??Infinity
 }
}
