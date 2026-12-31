import * as T from '/three.module.min.js'
import {mergeGeometries} from './addons.min.js'
import {RoundedBoxGeometry} from './addons.min.js'
export const V=(...a)=>new T.Vector3(...a),pi=Math.PI
export const sRGB=(c,k=1)=>new T.Color(c).multiplyScalar(k)
export function solid(color,metalness=0,roughness=.78){return new T.MeshStandardMaterial({color,metalness,roughness})}
export function dye(m,color,gain=1){
 const copy=m.clone();copy.color.copy(sRGB(color,gain));return copy
}
export async function material(name,meters,color,gain=1,normal=1){
 const loader=new T.TextureLoader()
 const [map,normalMap,arm]=await Promise.all(['diff','nor','arm'].map(s=>loader.loadAsync((name==='roof'?'./city/clay':'./town/'+name)+'_'+s+'.webp')))
 for(const t of [map,normalMap,arm]){t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=12}
 map.colorSpace=T.SRGBColorSpace
 const m=new T.MeshStandardMaterial({map,normalMap,aoMap:arm,roughnessMap:arm,color:sRGB(color,gain),roughness:.85,normalScale:new T.Vector2(normal,normal)})
 m.userData.meters=meters
 return m
}
// Pigment fades into an undercoat, then exposed brick. Mask continuity comes
// from world-space elevation, rather than repeating a stripe on each floor.
export function renderFinish(base,wear,mark){
 base.onBeforeCompile=shader=>{
  shader.uniforms.under={value:wear.map}
  shader.uniforms.nUnder={value:wear.normalMap}
  shader.uniforms.stains={value:mark.map}
  shader.vertexShader='varying vec3 localP;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nlocalP=position;')
  shader.fragmentShader='varying vec3 localP; uniform sampler2D under,nUnder,stains;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
    vec2 face=vec2(localP.x+localP.z,localP.y);
    float y=localP.y-clamp((25.-localP.z)*.12,0.,1.68);
    vec2 uv=face*vec2(.214,.19);
    float cracks=texture2D(stains,uv*.59).r;
    vec3 old=texture2D(under,uv).rgb;
    float grain=texture2D(stains,uv*2.76).g;
    float unpainted=clamp(1.-y*.55,0.,1.);
    float peel=1.-smoothstep(.098,.158,old.g*.48+cracks*.76+grain*.17-unpainted*.174);
    vec3 paint=texture2D(map,vMapUv).rgb;
    float weather=.58+.76*cracks+.48*grain;
    float chalk=texture2D(stains,face*vec2(.97,.88)+.173).g;
    float weatherLine=texture2D(stains,face*vec2(.72,.083)).g;
    float streak=smoothstep(.15,.47,weatherLine+grain*.29);
    vec3 surface=diffuseColor.rgb*paint*weather*clamp(.89+.35*chalk+.136*streak,.85,1.19);
    vec3 plaster=mix(surface,vec3(1.14,.87,.62)*old,peel);
    float gathered=1.-smoothstep(-.05,.65,y);
    diffuseColor.rgb=plaster*(1.-.46*gathered)*mix(.75,1.,smoothstep(.5,3.5,y));
  `).replace('#include <normal_fragment_maps>',`
    #include <normal_fragment_maps>
    vec3 subNormal=texture2D(nUnder,uv).xyz*2.-1.;
    vec3 flakes=texture2D(normalMap,face*.93).xyz*2.-1.;
    vec3 finish=normalize(mix(normal,normalize(tbn*subNormal),.88*peel));
    normal=normalize(finish+tbn*vec3(flakes.xy,0.)*.25);
  `)
 }
 base.customProgramCacheKey=()=> 'weatheredTown'
 return base
}
export function paint(w,h,fn,options={}){
 const el=document.createElement('canvas');el.width=w;el.height=h
 const ctx=el.getContext('2d');fn(ctx,w,h)
 const t=new T.CanvasTexture(el);t.colorSpace=T.SRGBColorSpace;t.anisotropy=12
 return new T.MeshStandardMaterial({map:t,roughness:.78,...options})
}
// All local facade coordinates are in metres. +Z points out into the road.
export function craft(scene){
 const chunks=new Map(),local=new T.Matrix4()
 let yaw=0
 function at(x=0,z=0,angle=0,y=0){
  yaw=angle;local.makeRotationY(yaw).setPosition(x,y,z)
 }
 function add(m,g){
  g.applyMatrix4(local)
  if(!chunks.has(m))chunks.set(m,[])
  const mesh=g.index?g.toNonIndexed():g
  if(mesh!==g)g.dispose()
  chunks.get(m).push(mesh)
 }
 function uvBox(g,m){
  const den=m.userData.meters
  if(!den)return
  const {position:p,normal:n,uv:a}=g.attributes
  for(let i=0;i<a.count;i++){
    const nx=Math.abs(n.getX(i)),ny=Math.abs(n.getY(i)),nz=Math.abs(n.getZ(i))
    const u=nx>ny&&nx>nz?(n.getX(i)>0?-p.getZ(i):p.getZ(i)):p.getX(i)*(n.getZ(i)<-.8?-1:1)
    const v=ny>nx&&ny>nz?-p.getZ(i):p.getY(i)
    a.setXY(i,u/den+.391,v/den+.613)
  }
 }
 function box(m,x,y,z,w,h,d,r=0,rx=0,ry=0,rz=0){
  const g=r?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d)
  uvBox(g,m)
  g.rotateX(rx);g.rotateY(ry);g.rotateZ(rz)
  add(m,g.translate(x,y,z))
 }
 function rod(m,x,y,z,r,h,r2=r,n=12,rx=0,rz=0){
  const g=new T.CylinderGeometry(r,r2,h,n),den=m.userData.meters
  if(den){
   const u=g.attributes.uv
   for(let k=0;k<u.count;k++)u.setXY(k,u.getX(k)*pi*2*r/den+.1,u.getY(k)*h/den+.37)
  }
  add(m,g.rotateX(rx).rotateZ(rz).translate(x,y,z))
 }
 function line(m,a,b,r=.017,n=7){
  const A=V(...a),B=V(...b),g=new T.CylinderGeometry(r,r,A.distanceTo(B),n)
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),B.sub(A).normalize()))
  add(m,g.translate(...a.map((v,i)=>(v+b[i])/2)))
 }
 function sheet(m,x,y,z,w,h,rx=0,ry=0,rz=0){
  add(m,new T.PlaneGeometry(w,h).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z))
 }
 function shape(m,pts,z,d){
  const a=new T.Shape(pts.map(([x,y])=>new T.Vector2(x,y)))
  const g=new T.ExtrudeGeometry(a,{depth:d,bevelEnabled:false})
  uvBox(g,m);add(m,g.translate(0,0,z-d/2))
 }
 function arc(m,x,y,z,r,t,d,n=19,scaleY=1){
  for(let k=0;k<n;k++){
   const wide=(k===(n-1)/2),a=(k+.017)*pi/n,b=(k+.983)*pi/n
   const outer=r+t*(wide?1.32:1)
   const pt=(r,a)=>[x+r*Math.cos(a),y+r*Math.sin(a)*scaleY]
   shape(m,[pt(r,a),pt(outer,a),pt(outer,b),pt(r,b)],z,d+(wide?.055:0))
  }
 }
 function place(model,n,x,y,z,w,h,d,a=0,tint=0xffffff){
  const p=V(x,y,z).applyMatrix4(local)
  return model(n,p.x,p.y,p.z,w,h,d,yaw+a,false,tint)
 }
 function finish(){
  for(const [m,list] of chunks){
   const geo=mergeGeometries(list),mesh=new T.Mesh(geo,m)
   mesh.castShadow=!m.transparent&&!m.isMeshBasicMaterial
   mesh.receiveShadow=true
   scene.add(mesh)
   list.forEach(g=>g.dispose())
  }
  chunks.clear()
 }
 return {at,add,box,rod,line,sheet,shape,arc,place,finish}
}
