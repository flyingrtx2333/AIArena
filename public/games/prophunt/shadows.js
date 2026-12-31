import * as T from '/three.module.min.js'

// The town's sun and masonry never move. Keep their high-resolution shadow
// map and render only the contestants and washing into a second depth map.
// Both maps share the exact light projection, including its normal bias.
export function townShadows(scene,sun,movers,compact){
 const movingLayer=2
 const size=compact?1024:2048
 const depth=new T.DepthTexture(size,size)
 depth.compareFunction=T.LessEqualCompare
 depth.magFilter=depth.minFilter=T.LinearFilter
 const target=new T.WebGLRenderTarget(size,size,{depthTexture:depth})
 const material=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false})
 const camera=sun.shadow.camera
 camera.layers.set(movingLayer)
 const shadow=T.ShaderChunk.lights_fragment_begin
 const at=shadow.indexOf('vDirectionalShadowCoord[ i ]')
 const end=shadow.indexOf(';',at)
 const lights=shadow.slice(0,end+1)+`
   if (receiveShadow && directLight.visible && UNROLLED_LOOP_INDEX == 0) {
    vec3 st=vDirectionalShadowCoord[ i ].xyz;
    if(all(greaterThan(st,vec3(0.))) && all(lessThan(st,vec3(1.)))){
     st.z-=.00034;
     vec2 delta=vec2(.58,.27)/vec2(textureSize(movingShadow,0));
     directLight.color*=.25*(
       texture(movingShadow,st+vec3(delta,0.))+
       texture(movingShadow,st-vec3(delta,0.))+
       texture(movingShadow,st+vec3(-delta.y,delta.x,0.))+
       texture(movingShadow,st-vec3(-delta.y,delta.x,0.)));
    }
   }
 `+shadow.slice(end+1)
 const covered=new Set()
 scene.traverse(o=>{
  if(!o.isMesh||!o.receiveShadow||!o.material.isMeshStandardMaterial)return
  const m=o.material
  if(covered.has(m))return
  covered.add(m)
  const compile=m.onBeforeCompile,key=m.customProgramCacheKey()
  m.customProgramCacheKey=()=>key+'MovingShadow'
  m.onBeforeCompile=(s,r)=>{
   compile.call(m,s,r)
   s.uniforms.movingShadow={value:depth}
   s.fragmentShader='uniform highp sampler2DShadow movingShadow;\n'+s.fragmentShader.replace('#include <lights_fragment_begin>',lights)
  }
 })
 for(const root of movers)root.traverse(o=>{
  if(o.isMesh&&o.castShadow){
   o.castShadow=false
   o.layers.enable(movingLayer)
  }
 })
 sun.shadow.updateMatrices(sun)
 return function update(renderer){
  const bg=scene.background,override=scene.overrideMaterial,old=renderer.getRenderTarget()
  scene.background=null;scene.overrideMaterial=material
  try{
   renderer.setRenderTarget(target)
   renderer.render(scene,camera)
  }finally{
   scene.background=bg;scene.overrideMaterial=override
   renderer.setRenderTarget(old)
  }
  renderer.shadowMap.needsUpdate=!sun.shadow.map
 }
}
