import * as T from '/three.module.min.js'
import {EffectComposer} from './addons.min.js'
import {RenderPass} from './addons.min.js'
import {ShaderPass} from './addons.min.js'
import {GTAOPass} from './addons.min.js'

export function lighting(renderer,scene,camera,sun){
 const target=new T.WebGLRenderTarget(4,4,{type:T.HalfFloatType,samples:2})
 const pipeline=new EffectComposer(renderer,target)
 // The colour pass already measures the depth of every surface. Reconstruct
 // normals from it instead of drawing the entire town again for GTAO.
 const depth=new T.DepthTexture(4,4)
 pipeline.readBuffer.depthTexture=depth
 pipeline.writeBuffer.samples=0
 pipeline.writeBuffer.depthBuffer=false
 pipeline.addPass(new RenderPass(scene,camera))
 const ao=new GTAOPass(scene,camera,4,4)
 ao.setGBuffer(depth)
 ao.updateGtaoMaterial({radius:.62,thickness:.38,samples:12,distanceFallOff:1,distanceExponent:1.2})
 // Denoise at half resolution and composite in our final colour pass.
 // Both passes leave the scene colour and its depth in the same buffer.
 ao.output=GTAOPass.OUTPUT.Off
 ao.needsSwap=false
 pipeline.addPass(ao)
 const shader=new T.ShaderMaterial({
  uniforms:{
   tDiffuse:{value:null},depths:{value:depth},sunDepth:{value:null},
   occlusion:{value:ao.pdRenderTarget.texture},
   invProj:{value:camera.projectionMatrixInverse},world:{value:camera.matrixWorld},light:{value:sun.shadow.matrix},
   px:{value:new T.Vector2()},focus:{value:4}
  },
  vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:`
   #include <packing>
   varying vec2 coord;
   uniform sampler2D tDiffuse,depths,sunDepth,occlusion;
   uniform mat4 invProj,world,light;
   uniform vec2 px;
   uniform float focus;
   float rand(vec2 q){return fract(52.982 * fract(dot(q,vec2(.06711,.005837))));}
   void main(){
     float dz=texture2D(depths,coord).r;
     vec4 back=invProj*vec4(coord*2.-1.,dz*2.-1.,1.);
     vec3 cam=back.xyz/back.w;
     float dist=length(cam);
     float z=-cam.z;
     vec3 c=texture2D(tDiffuse,coord).rgb;
     float blur=clamp((z-focus)/max(.001,z),0.,1.)*clamp(9./focus,.0,3.9);
     float noise=rand(gl_FragCoord.xy);
     if(blur>.35){
       vec3 sum=c;
       float total=1.;
       for(int i=0;i<14;i++){
         float a=float(i)*2.4+noise;
         vec2 uv=coord+vec2(cos(a),sin(a))*sqrt((float(i)+.5)/14.)*px*blur;
         float k=smoothstep(dz-.001,dz-.0002,texture2D(depths,uv).r);
         sum+=texture2D(tDiffuse,uv).rgb*k;
         total+=k;
       }
       c=sum/total;
     }
     c*=mix(vec3(1.),texture2D(occlusion,coord).rgb,${sun.userData.town?'1.25':'.94'});
     // Integrate lit air up to the first actual surface, using this frame's sun depth.
     vec3 start=(light*world*vec4(0,0,0,1)).xyz;
     vec3 stepPos=(light*world*vec4(cam,0)).xyz/20.;
     vec3 p=start+stepPos*noise;
     float trans=0.;
     for(int i=0;i<20;i++){
       if(p.x>.0 && p.x<1. && p.y>0. && p.y<1.)trans+=step(p.z,unpackRGBAToDepth(texture2D(sunDepth,p.xy)));
       p+=stepPos;
     }
     c+=vec3(1.,.87,.68)*(${sun.userData.town?".000046":sun.intensity>6?".000207":".000078"}*min(35.,dist)*trans)*(1.-smoothstep(10.,24.,world[3].y));
     c*=mix(vec3(.865,.976,1.138),vec3(1.057,1.025,.989),smoothstep(.07,1.6,dot(c,vec3(.21,.72,.07))));
     #ifdef BORGO
       // Retain fine stone, fabric and plaster contrast inside the filmic curve.
       vec3 a=texture2D(tDiffuse,coord+px*vec2(1.,1.)).rgb;
       vec3 b=texture2D(tDiffuse,coord-px*vec2(1.,1.)).rgb;
       vec3 d=texture2D(tDiffuse,coord+px*vec2(-1.,1.)).rgb;
       vec3 e=texture2D(tDiffuse,coord+px*vec2(1.,-1.)).rgb;
       vec3 detail=texture2D(tDiffuse,coord).rgb-.25*(a+b+d+e);
       c+=clamp(detail*.19,-.09*c,.13*c)*(1.-smoothstep(8.,30.,z));
       float y=dot(c,vec3(.2126,.7152,.0722));
       c*=mix(vec3(.865,.956,1.061),vec3(1.058,1.029,.994),smoothstep(.048,.72,y));
       c=mix(vec3(y),c,.953);
     #endif
     vec2 edge=(coord-.5)*1.5;
     c*=1.-.28*dot(edge,edge);
     gl_FragColor=vec4(c,1.);
     #include <tonemapping_fragment>
     #include <colorspace_fragment>
     gl_FragColor.rgb+=(noise-.5)*.012;
   }
  `
 })
 if(sun.userData.town)shader.defines.BORGO=1
 const finalPass=new ShaderPass(shader)
 finalPass.needsSwap=false
 const render=finalPass.render.bind(finalPass)
 finalPass.render=(...args)=>{shader.uniforms.sunDepth.value=sun.shadow.map.texture;render(...args)}
 pipeline.addPass(finalPass)
 return {
  resize(w,h){
   // Avoid multisampling an already supersampled 4K image.
   pipeline.readBuffer.samples=w*h>3200000?0:2
   pipeline.setSize(w,h)
   ao.setSize(Math.max(1,w>>1),Math.max(1,h>>1))
   shader.uniforms.px.value.set(1/w,1/h)
  },
  render(focus){shader.uniforms.focus.value=focus;pipeline.render()}
 }
}
