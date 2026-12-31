import * as T from '/three.module.min.js'
// Estimate the sky visible over each street by integrating the local horizon.
// Used only for diffuse environment lighting. The sun retains its shadow map.
export function streetLight(map,materials){
 const scale=6,w=map.w*scale,h=map.d*scale
 const height=new Float32Array(w*h)
 for(const o of map.solid){
  if(o.kind!=='house'&&o.kind!=='arch')continue
  for(let j=Math.round((o.z-o.d/2)*scale);j<Math.round((o.z+o.d/2)*scale);j++)
   for(let i=Math.round((o.x-o.w/2)*scale);i<Math.round((o.x+o.w/2)*scale);i++)
    height[j*w+i]=o.y+o.h
 }
 const sky=new Uint8Array(w*h)
 const rays=Array.from({length:24},(_,i)=>{
   const a=i*Math.PI/12,steps=[]
   for(let d=.45;d<21;d=d*1.25+.31)steps.push([Math.round(d*scale*Math.cos(a)),Math.round(d*scale*Math.sin(a)),d*d])
   return steps
 })
 for(let z=0;z<h;z++){
  const y=map.ground(z/scale)
  for(let x=0;x<w;x++){
   if(height[z*w+x])continue
   let sum=0
   for(const ray of rays){
    let cover=0
    for(let i=0;i<ray.length;i++){
     const q=ray[i],u=x+q[0],v=z+q[1]
     const outside=u<0||u>=w||v<0||v>=h
     const H=outside?7.4:height[v*w+u]-y
     if(H>0){
      cover=H*H/(H*H+q[2])
      break
     }
    }
    sum+=1-cover
   }
   sky[z*w+x]=Math.round(255*sum/rays.length)
  }
 }
 const t=new T.DataTexture(sky,w,h,T.RedFormat)
 t.minFilter=t.magFilter=T.LinearFilter;t.needsUpdate=true
 for(const mat of materials){
  const existing=mat.onBeforeCompile
  const key=mat.customProgramCacheKey()
  mat.customProgramCacheKey=()=>key+'BorgoSky'
  mat.onBeforeCompile=(shader,renderer)=>{
   existing.call(mat,shader,renderer)
   shader.uniforms.skyVisibility={value:t}
   shader.vertexShader='varying vec3 streetCoord;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
     #include <begin_vertex>
     streetCoord=position+normal*.226;
   `)
   shader.fragmentShader='uniform sampler2D skyVisibility; varying vec3 streetCoord;\n'+shader.fragmentShader.replace('#include <aomap_fragment>',`
     #include <aomap_fragment>
     float h=streetCoord.y-clamp((25.-streetCoord.z)*.12,0.,1.68);
     float sky=texture2D(skyVisibility,streetCoord.xz/vec2(44.,34.)).r;
     float depth=(1.-smoothstep(.05,7.4,h))*(1.-sky);
     reflectedLight.indirectDiffuse*=mix(vec3(1.06),vec3(.757,.71,.69),depth);
     reflectedLight.indirectSpecular*=1.-depth*.52;
   `)
  }
 }
}

// Estimate blocker distance before the sunlight filter. The 58 m shadow
// frustum and 88 m depth span come from the town's directional light.
// Short contact shadows stay sharp, upper floors cast a wider penumbra.
export function penumbra(materials){
 const chunk=T.ShaderChunk.shadowmap_pars_fragment
 const start=chunk.indexOf('#if defined( SHADOWMAP_TYPE_PCF )',chunk.indexOf('float getShadow('))
 const end=chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )',start)
 if(start<0||end<0)return
 const soft=chunk.slice(0,start)+`
 #if defined( SHADOWMAP_TYPE_PCF )
   vec2 texel=1./shadowMapSize;
   float separation=0.;
   float count=0.;
   for(int i=0;i<8;i++){
     float theta=2.4*float(i);
     vec2 delta=vec2(cos(theta),sin(theta))*(.45+float(i)*.79);
     float blocker=unpackRGBAToDepth(texture2D(shadowMap,shadowCoord.xy+delta*texel));
     float gap=shadowCoord.z-blocker;
     if(gap>.0007){separation+=gap;count+=1.;}
   }
   float penumbra=clamp(88.*separation/max(1.,count)*.85,.89,6.8);
   vec2 v=texel*penumbra;
   float sum=0.;
   vec2 angle=vec2(1.,0.);
   for(int i=0;i<22;i++){
     vec2 st=v*angle*sqrt((float(i)+.4)/22.);
     sum+=texture2DCompare(shadowMap,shadowCoord.xy+st,shadowCoord.z);
     angle=mat2(-.73737,.67549,-.67549,-.73737)*angle;
   }
   shadow=sum/22.;
 `+chunk.slice(end)
 for(const m of materials){
  const compile=m.onBeforeCompile,key=m.customProgramCacheKey()
  m.customProgramCacheKey=()=>key+'DistanceShadows'
  m.onBeforeCompile=(s,r)=>{
   compile.call(m,s,r)
   s.fragmentShader=s.fragmentShader.replace('#include <shadowmap_pars_fragment>',soft)
  }
 }
}
