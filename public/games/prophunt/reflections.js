import * as T from '/three.module.min.js'

// A local probe captures the actual roofs and facades once, before the four
// contestants enter. Mirrors on the wet grade are updated with the live scene.
export function streetReflections(scene,m){
 const mirror=new T.PerspectiveCamera(),n=new T.Vector3(0,1,.12).normalize()
 const slope=new T.Plane().setFromNormalAndCoplanarPoint(n,new T.Vector3(20.83,.015,25))
 const clip=new T.Plane(),target=new T.Vector3(),plane=new T.Vector4(),q=new T.Vector4()
 const matrix=new T.Matrix4()
 const wet={value:0},reflection={value:null}
 const street=scene.children.filter(o=>o.material===m.pave||o.material===m.fan)
 let surface,baked=false
 for(const object of street){
  const mat=object.material,prepare=mat.onBeforeCompile,key=mat.customProgramCacheKey()
  mat.customProgramCacheKey=()=>key+'stoneGloss'
  mat.onBeforeCompile=(s,r)=>{
   prepare(s,r)
   Object.assign(s.uniforms,{waterView:{value:matrix},wetStreet:wet,reflectedStreet:reflection})
   s.fragmentShader='uniform mat4 waterView; uniform sampler2D reflectedStreet; uniform float wetStreet;\n'+s.fragmentShader
    .replace('#include <roughnessmap_fragment>',`
     #include <roughnessmap_fragment>
     // Water follows the two drains, thinning into broken dark patches on the stones.
     vec2 lane=worldHit.xz;
     float runnel=abs(abs(lane.x-20.83)-2.18);
     float pockets=texture2D(map,lane*vec2(.103,.071)+.38).g;
     float grain=texture2D(map,lane.yx*vec2(.52,.41)+.17).g;
     float patches=.43*sin(lane.x*4.3+sin(lane.y*2.9))+.3*cos(lane.y*2.4+lane.x*3.8);
     float basin=1.-smoothstep(.04,1.65,runnel);
     float streaks=basin*.67+patches*.34+clamp(.25-pockets,.0,.25)*2.42+.39*grain;
     float soak=smoothstep(.37,.92,streaks)*smoothstep(10.5,12.4,lane.y)*(1.-smoothstep(24.3,26.,lane.y));
     float film=smoothstep(.65,1.07,streaks)*soak;
     float cavity=texture2D(aoMap,vAoMapUv).r;
     film*=smoothstep(.16,.93,cavity);
     roughnessFactor=mix(roughnessFactor,.245,soak*.81);
     diffuseColor.rgb*=mix(.48,1.055,pow(cavity,1.38));
     diffuseColor.rgb*=1.-soak*.49;
    `)
    .replace('#include <opaque_fragment>',`
     if(wetStreet>0.0 && soak>.01){
       vec4 projected=waterView*vec4(worldHit,1.);
       vec2 coord=projected.xy/projected.w*.5+.5;
       vec2 deviation=texture2D(normalMap,vNormalMapUv).rg-.5;
       coord+=deviation*vec2(.14,.21)*mix(1.,.33,film);
       float edge=smoothstep(0.,.04,min(min(coord.x,coord.y),min(1.-coord.x,1.-coord.y)));
       float fresnel=.036+.83*pow(1.-abs(dot(normal,normalize(vViewPosition))),4.);
       vec3 image=textureLod(reflectedStreet,coord,mix(3.32,.64,film)).rgb;
       outgoingLight=mix(outgoingLight,image,wetStreet*edge*fresnel*soak*(.29+.708*film));
     }
     #include <opaque_fragment>`)
  }
 }
 function capture(gl){
  const cube=new T.WebGLCubeRenderTarget(192,{type:T.HalfFloatType})
  const camera=new T.CubeCamera(.19,100,cube)
  camera.position.set(20.54,4.73,16.65)
  gl.shadowMap.needsUpdate=true
  camera.update(gl,scene)
  const convolution=new T.PMREMGenerator(gl)
  const local=convolution.fromCubemap(cube.texture)
  convolution.dispose();cube.dispose()
  for(const mat of [m.glass,m.copper,m.brass,m.iron,m.zinc]){
   mat.envMap=local.texture;mat.envMapIntensity=mat===m.glass?1.44:.87
   mat.needsUpdate=true
  }
  m.glass.roughness=.116
  baked=true
 }
 function update(gl,cam,quality){
  wet.value=0
  if(quality===0)return
  if(!baked)capture(gl)
  const p=cam.position,d=slope.distanceToPoint(p)
  if(p.y>7.2||Math.abs(p.x-21)>8||p.z<5||p.z>31||d<.15)return
  const width=quality===2?1024:640
  if(!surface){
   surface=new T.WebGLRenderTarget(width,384,{type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipMapLinearFilter})
   reflection.value=surface.texture
  }
  surface.setSize(width,Math.min(1024,Math.round(width/cam.aspect)))
  mirror.position.copy(p).addScaledVector(n,-2*d)
  mirror.up.set(0,1,0).applyQuaternion(cam.quaternion).reflect(n)
  cam.getWorldDirection(target).reflect(n).add(mirror.position)
  mirror.lookAt(target);mirror.updateMatrixWorld()
  mirror.projectionMatrix.copy(cam.projectionMatrix)
  matrix.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse)
  // Oblique near plane, following Lengyel's method used by Three.js Reflector.
  clip.copy(slope).applyMatrix4(mirror.matrixWorldInverse)
  plane.set(...clip.normal.toArray(),clip.constant-.022)
  const P=mirror.projectionMatrix.elements
  q.set(Math.sign(plane.x)/P[0],Math.sign(plane.y)/P[5],-1,(1+P[10])/P[14])
  plane.multiplyScalar(2/plane.dot(q))
  P[2]=plane.x;P[6]=plane.y;P[10]=plane.z+1;P[14]=plane.w
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert()
  for(const object of street)object.visible=false
  const old=gl.getRenderTarget()
  try{
   gl.setRenderTarget(surface)
   gl.render(scene,mirror)
  }finally{
   gl.setRenderTarget(old)
   for(const object of street)object.visible=true
  }
  wet.value=T.MathUtils.smoothstep(d,.15,.55)
 }
 return {capture,update}
}
