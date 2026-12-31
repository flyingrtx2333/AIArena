import * as T from '/three.module.min.js'

// Store the low-frequency contact term in world space so feet stay grounded
// on the performance preset too. No identities are encoded in the texture.
export function groundOcclusion(map,materials){
 const image=document.createElement('canvas')
 image.width=map.w*48;image.height=map.d*48
 const g=image.getContext('2d')
 g.scale(48,48);g.fillStyle='white';g.fillRect(0,0,map.w,map.d)
 for(const [blur,alpha] of [[.58,.22],[.14,.55],[.048,.38]]){
  g.lineWidth=.14;g.strokeStyle='black';g.shadowColor='rgba(0,0,0,'+alpha+')';g.shadowBlur=blur*48
  g.strokeRect(0,0,map.w,map.d)
  for(const s of map.solid){
   if(s.y>(map.ground?.(s.z)??0)+.1)continue
   g.fillStyle='rgba(0,0,0,.65)'
   g.beginPath()
   if(s.skin||s.kind==='monument')g.ellipse(s.x,s.z,.41*s.w,.41*s.d,0,0,2*Math.PI)
   else g.rect(s.x-.48*s.w,s.z-.48*s.d,.96*s.w,.96*s.d)
   g.fill()
  }
 }
 // Broad ground contact in the shade of buildings and of prop clusters.
 if(map.town){
  g.shadowBlur=0
  for(const s of map.solid){
   if(s.y>map.ground(s.z)+.14)continue
   if(s.skin||s.kind==='amphora'||s.kind==='well'){
    const r=Math.max(s.w,s.d)
    const shade=g.createRadialGradient(s.x,s.z,r*.18,s.x,s.z,r*1.12)
    shade.addColorStop(0,'#000000ef')
    shade.addColorStop(.38,'#000000a4')
    shade.addColorStop(.67,'#0000003c')
    shade.addColorStop(1,'#00000000')
    g.fillStyle=shade;g.fillRect(s.x-2*r,s.z-2*r,4*r,4*r)
   }else if(s.kind==='house'){
    for(let i=1;i<=12;i++){
     g.fillStyle='rgba(0,0,0,'+(.15/i**.7)+')'
     g.fillRect(s.x-s.w*.5-i*.113,s.z-s.d*.5-i*.113,s.w+i*.226,s.d+i*.226)
    }
   }
  }
 }
 const occlusion=new T.CanvasTexture(image);occlusion.flipY=false
 const feet=Array.from({length:12},()=>new T.Vector3(0,8,0))
 for(const mat of materials){
  mat.onBeforeCompile=shader=>{
   shader.uniforms.floorAO={value:occlusion}
   shader.uniforms.points={value:feet}
   shader.vertexShader='varying vec3 worldHit;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nworldHit=(modelMatrix*vec4(position,1.)).xyz;')
   shader.fragmentShader='uniform sampler2D floorAO;uniform vec3 points[12];varying vec3 worldHit;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
    if(worldHit.y<${map.town?"2.0":".08"}){
      float shade=mix(${map.town?".12":".28"},1.,texture2D(floorAO,worldHit.xz/vec2(${map.w}.,${map.d}.)).r);
      for(int k=0;k<12;++k){
       vec3 d=worldHit-points[k];
       shade*=1.-(k%3==0?.42:.68)*exp(-dot(d.xz,d.xz)*(k%3==0?4.8:43.)-abs(d.y)*3.6);
      }
      float chips=texture2D(map,worldHit.zx*.108+vec2(.282,.137)).g;
      outgoingLight*=shade*(.84+clamp(chips,.0,.42)*1.15);
    }
    #include <opaque_fragment>`)
  }
 }
 return feet
}
