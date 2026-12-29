// Colours in the painted atlas and the render targets are in display space.
// Light is accumulated in approximate linear space before the final grade.
const atmosphere = `
uniform vec3 sun, horizon, zenith;
uniform float day, evening, time, fogEnd;
uniform bool underwater, mirror;
float hash21(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise2(vec2 v) {
  vec2 p=floor(v),f=fract(v);
  f=f*f*(3.-2.*f);
  return mix(mix(hash21(p),hash21(p+vec2(1,0)),f.x),mix(hash21(p+vec2(0,1)),hash21(p+1.),f.x),f.y);
}
vec3 lightColor(){
  return mix(vec3(.47,.7,1.),mix(vec3(1.,.9,.72),vec3(1.,.48,.2),evening),day);
}
vec3 air(vec3 v){
  float d=max(0.,dot(v,sun));
  return mix(horizon,zenith,smoothstep(-.07,.54,v.y)*.41)
    + lightColor()*(.05+.17*evening)*d*d*d;
}
`
export const skyVertex = `
varying vec3 ray;
void main(){
  ray=position;
  vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
  gl_Position=clip.xyww;
}`
export const skyFragment =
  atmosphere +
  `
varying vec3 ray;
float clouds(vec2 p){
  mat2 m=mat2(1.58,1.35,-1.35,1.58);
  float f=noise2(p)*.54;
  p=m*p; f+=noise2(p)*.255;
  p=m*p; f+=noise2(p)*.125;
  p=m*p; f+=noise2(p)*.057;
  return f+.023*noise2(m*p);
}
void main(){
  vec3 v=normalize(ray);
  float d=max(0.,dot(v,sun));
  float t=clamp((v.y+.018)*1.25,0.,1.);
  vec3 c=mix(horizon,zenith,1.-pow(1.-t,2.8));
  float arc=pow(d,6.);
  c+=vec3(.22,.055,.0)*evening*(1.-t)*arc;
  vec3 beam=lightColor();
  c+=beam*(.08*arc+.19*pow(d,45.)+.5*pow(d,460.))*(.45+.55*day);
  float disc=1.-smoothstep(.022,.024,length(v-sun));
  c=mix(c,mix(vec3(.84,.92,1.),vec3(1.,.97,.8),day),disc);
  if(v.y>.004 && !underwater){
    vec2 p=v.xz/(.12+v.y)*vec2(2.3,3.2)+vec2(time*.016,17.7);
    float f=clouds(p+vec2(noise2(.71*p),noise2(p+6.3))*.38);
    float opacity=smoothstep(.465,.68,f)*smoothstep(.005,.17,v.y);
    float glow=(1.-smoothstep(.32,.65,f))*arc;
    float rim=clamp((f-clouds(p+sun.xz*.17))*4.+.45,0.,1.);
    vec3 base=mix(vec3(.155,.2,.34),vec3(.70,.79,.9),day);
    vec3 top=mix(vec3(.36,.46,.61),vec3(1.04,1.02,.99),day);
    vec3 cloud=mix(base,top,rim);
    cloud=mix(cloud,mix(vec3(.53,.36,.47),vec3(1.,.76,.49),rim),evening*.89);
    cloud+=beam*glow*.72;
    c=mix(c,cloud,opacity*(.43+.54*day));
    if(day<.95){
      vec2 grid=v.xz/(.22+v.y)*185.;
      float star=hash21(floor(grid));
      if(star>.996) c+=vec3(.86,.94,1.)*(1.-day)*(1.-opacity)*smoothstep(.05,.26,v.y)
        *(1.-smoothstep(.02,.42,length(fract(grid)-.5)));
    }
  }
  // A pair of distant ridges beyond the editable island. Their vertical
  // profile follows the view ray, including in the water reflection.
  if(!underwater && v.y>-.012 && v.y<.31){
    vec2 base=normalize(v.xz);
    for(int i=0;i<2;i++){
      vec2 a=base*vec2(5.,6.)+float(i)*29.;
      float ridge=.051+.12*noise2(a)+.046*noise2(a*3.)+.016*noise2(a*10.)+.008*noise2(a*28.);
      ridge*=i==0?1.:.52;
      float h=ridge-v.y;
      float crags=noise2(a*15.+v.y*68.);
      vec3 tint=i==0?vec3(.47,.61,.77):vec3(.29,.475,.63);
      float snow=smoothstep(.15,.19,v.y+crags*.027)*smoothstep(.14,.87,crags);
      vec3 rock=mix(tint,vec3(1.,.96,.924),snow);
      vec3 haze=mix(air(v),rock*(.15+.85*day),.64*day+.19);
      float strength=(1.-.85*evening)*(.58-.2*arc);
      c=mix(c,haze,strength*smoothstep(.0,.0025,h)*smoothstep(-.012,.055,v.y));
    }
  }
  gl_FragColor=vec4(c,1.);
}`

// Six neighbouring surfaces inject diffuse colour and emissive light into
// free space. Opaque texels are kept at zero through all propagation steps.
const volume = `
uniform vec3 volumeMin;
const ivec2 X=ivec2(1,0), Y=ivec2(64,0), Z=ivec2(0,1);
ivec2 cell(){return ivec2(gl_FragCoord.xy);}
`
export const injectLight =
  volume +
  `
uniform highp sampler2DShadow depths;
uniform sampler2D blocks;
uniform mat4 shadow;
uniform vec3 sun;
uniform float day, evening;
vec3 reflected(ivec2 at,float facing,vec3 beam,float sky){
  vec4 b=texelFetch(blocks,at,0);
  if(b.a==1.)return vec3(.96,.426,.103)*(.98-.51*day);
  float cover=b.a==0.?1.:.28;
  return b.rgb*b.rgb*(vec3(.028,.036,.045)*sky*(.2+.8*day)+beam*max(facing,0.))*cover;
}
void main(){
  ivec2 p=cell();
  vec4 m=texelFetch(blocks,p,0);
  if(m.a==0.||m.a==1.){gl_FragColor=vec4(0.);return;}
  ivec3 v=ivec3(p.x%64,p.x/64,p.y);
  float sky=(m.a*255.-1.)/253.;
  if(any(equal(v,ivec3(0)))||any(equal(v,ivec3(63,31,63)))){
    gl_FragColor=vec4(0.,0.,0.,.004+.99*sky);return;
  }
  vec3 q=(shadow*vec4(volumeMin+vec3(v)+.5,1.)).xyz*.5+.5;
  float sunlit=texture(depths,q);
  vec3 beam=mix(vec3(.155,.134,.11),vec3(.192,.087,.03),evening)*sunlit*(.08+.92*day);
  vec3 diffuse=reflected(p-X,sun.x,beam,sky)+reflected(p+X,-sun.x,beam,sky)
    +reflected(p-Y,sun.y,beam,sky)+reflected(p+Y,-sun.y,beam,sky)
    +reflected(p-Z,sun.z,beam,sky)+reflected(p+Z,-sun.z,beam,sky);
  gl_FragColor=vec4(diffuse,.004+.99*sky);
}`
export const spreadLight =
  volume +
  `
uniform sampler2D source, previous;
void main(){
  ivec2 p=cell();
  vec4 base=texelFetch(source,p,0);
  ivec3 v=ivec3(p.x%64,p.x/64,p.y);
  if(base.a==0.||any(equal(v,ivec3(0)))||any(equal(v,ivec3(63,31,63)))){
    gl_FragColor=base;return;
  }
  vec4 right=texelFetch(previous,p+X,0),left=texelFetch(previous,p-X,0);
  vec4 front=texelFetch(previous,p+Z,0),back=texelFetch(previous,p-Z,0);
  vec4 top=texelFetch(previous,p+Y,0),bottom=texelFetch(previous,p-Y,0);
  vec4 sides=right+left+front+back;
  vec3 sum=sides.rgb+top.rgb+bottom.rgb;
  vec3 peak=max(max(max(right.rgb,left.rgb),max(front.rgb,back.rgb)),max(top.rgb,bottom.rgb));
  // Preserve the reach of bright lamps without diffusing through thin walls.
  vec3 light=base.rgb+max(sum*.139,peak*.55);
  float sky=base.a*.19+.81*(top.a*.36+sides.a*.16);
  gl_FragColor=vec4(light,sky);
}`

// The shadow of a walking player moves independently of the cached terrain.
const lighting =
  atmosphere +
  `
uniform highp sampler2DShadow depths, peopleDepth;
uniform mat4 shadow, peopleShadow;
uniform vec3 glow[8], feet[3],volumeMin,viewer;
uniform sampler2D irradiance;
// Interpolate inside the air cell touching the surface. The extra half-cell
// margin prevents bilinear filtering from crossing into the next Y slice.
vec4 probe(vec3 p){
  vec3 cell=clamp(p,vec3(.5),vec3(63.5,30.5,63.5));
  float y=cell.y-.5;
  vec2 uv=(cell.xz+vec2(floor(y)*64.,0.))/vec2(2048.,64.);
  return mix(texture2D(irradiance,uv),texture2D(irradiance,uv+vec2(1./32.,0.)),fract(y));
}
uniform bool hasPlayers, detail;
uniform float shadowStep;
float shadowAt(vec3 p){
  vec3 q=(shadow*vec4(p,1.)).xyz*.5+.5;
  float edge=max(abs(q.x-.5),abs(q.y-.5));
  if(edge>=.5)return 1.;
  q.z-=.000095;
  vec3 k=vec3(.86,-.36,0.)*shadowStep;
  float v=texture(depths,q+k)+texture(depths,q-k)+texture(depths,q+k.yxz*vec3(-1.,1.,0.))+texture(depths,q-k.yxz*vec3(-1.,1.,0.));
  return mix(v*.25,1.,smoothstep(.42,.5,edge));
}
float castAt(vec3 p){
  if(!hasPlayers)return 1.;
  vec3 q=(peopleShadow*vec4(p,1.)).xyz*.5+.5;
  if(max(abs(q.x-.5),abs(q.y-.5))>.499)return 1.;
  return texture(peopleDepth,q-vec3(0.,0.,.00022));
}
float contact(vec3 p) {
  float occlusion=1.;
  if(hasPlayers&&abs(p.y-20.)<.5){
    for(int i=0;i<3;i++){
      vec2 d=p.xz-feet[i].xz;
      occlusion*=.51+.49*smoothstep(.018,.51,dot(d,d));
    }
  }
  return occlusion;
}
vec3 illuminate(vec3 pigment,vec3 p,vec3 n,vec3 view,float ao,float trans,float rough){
  float lit=shadowAt(p+n*.026)*castAt(p+n*.014);
  float noL=dot(n,sun);
  float back=pow(max(0.,dot(view,sun)),4.);
  float wrap=trans*(.19+.73*back);
  float direct=max(0.,noL)*(1.-trans*.28)+wrap;
  float sky=.7+.3*n.y;
  vec3 ambient=mix(vec3(.054,.108,.238),vec3(.278,.39,.595),day);
  ambient*=mix(vec3(1.),vec3(.86,.76,.91),evening);
  vec3 bounce=mix(vec3(.033,.032,.026),vec3(.23,.185,.112),day);
  vec3 beam=mix(vec3(.072,.141,.28),vec3(1.37,1.092,.73),day);
  beam=mix(beam,vec3(1.68,.68,.218),evening*.91);
  vec3 cell=p-volumeMin+n*.54;
  vec3 edge=min(cell,vec3(64.,32.,64.)-cell);
  // Fade towards the far-field lighting before the volume is recentered.
  float range=max(abs(p.x-viewer.x),abs(p.z-viewer.z));
  float weight=(1.-smoothstep(15.,24.,range))*smoothstep(.8,4.,min(edge.y,min(edge.x,edge.z)));
  vec3 indirect=ambient*sky+bounce*(1.-max(n.y,0.))*.72;
  if(weight<1.){
    float lamp=0.;
    for(int i=0;i<8;i++){
      vec3 a=glow[i]-p;
      float r=max(0.,1.-dot(a,a)*.022);
      lamp+=r*r;
    }
    indirect+=vec3(2.85,1.16,.29)*min(1.,lamp)*(1.-day*.78);
  }
  if(weight>0.){
    vec4 gi=probe(cell);
    vec3 skylight=ambient*sky*(.155+.845*gi.a);
    float receive=.43+.57*(1.-max(n.y,0.));
    vec3 colour=gi.rgb*2.26*mix(1.,receive,day);
    indirect=mix(indirect,skylight+colour,weight);
  }
  vec3 l=(indirect*mix(ao,1.,.42)+beam*lit*direct)*ao;
  vec3 halfVector=sun-view;
  float shine=max(0.,dot(halfVector,n))*inversesqrt(max(.000001,dot(halfVector,halfVector)));
  float spec=pow(shine,mix(90.,13.,rough))*pow(1.-rough,2.);
  l+=trans*vec3(1.,.84,.27)*back*(1.-lit)*ambient*.68;
  vec3 rgb=pigment*pigment*l+spec*lit*beam*.54;
  return sqrt(max(vec3(0.),rgb));
}
vec3 mist(vec3 c,vec3 p,vec3 view,float dist){
  if(underwater)return mix(c,horizon,smoothstep(0.,20.,dist));
  float nearHaze=1.-exp(-dist*(.0027+.0027*evening));
  float lower=exp(-abs(p.y-15.)*.095);
  float fog=nearHaze*(.28+.79*lower)+smoothstep(23.,fogEnd*1.25,dist)*.30;
  fog=mix(fog,1.,smoothstep(fogEnd*.91,fogEnd,dist));
  vec3 vapour=air(view);
  c=mix(c,vapour,min(1.,fog));
  // Integrate illuminated air along the camera ray. Taps only use the static
  // depth map, and the jitter is fixed in screen space to avoid temporal sparkle.
  float mu=max(0.,dot(view,sun));
  if(detail && !mirror && mu>.10 && dist>1. && day>.03){
    float lengthRay=min(dist,36.);
    vec3 start=(shadow*vec4(cameraPosition,1.)).xyz*.5+.5;
    vec3 delta=(mat3(shadow)*view)*(.5*lengthRay/12.);
    vec3 q=start+delta*hash21(gl_FragCoord.xy);
    float scatter=0.;
    for(int i=0;i<12;i++){
      scatter+=texture(depths,q);
      q+=delta;
    }
    float phase=.36*mu+pow(mu,3.)+.91*pow(mu,10.);
    // A bright strip of lit air is most visible through gaps in a shaded
    // canopy. Short paths can be quite bright without whitening the horizon.
    float penumbra=1.-smoothstep(10.,32.,dist);
    float density=.0036+.00135*evening+.006*penumbra;
    c+=lightColor()*scatter*density*day*lengthRay/12.*phase;
  }
  return c;
}
`

export const landVertex = `
attribute vec4 lightData;
varying vec4 light;
varying float fade;
varying vec3 pos;
varying vec2 tile;
uniform float time,crownFade;
uniform vec3 viewer;
void main() {
  light=lightData;
  fade=0.;
  tile=uv;
  pos=position;
  if(light.z==5.){
    vec3 q=fract(position*vec3(.123,.173,.283));
    q+=dot(q,q.yzx+31.32);
    pos+=(fract(q.xyz*q.zxy)-.5)*.34;
  }
  if(light.z==7.){
    float tip=1.-fract(tile.y*4.);
    float d=length(position.xz-viewer.xz);
    fade=smoothstep(crownFade*.68,crownFade,d);
    float gust=sin(position.z*.76+position.x*.45-time*1.82);
    pos+=vec3(.097,.044,.056)*tip*(gust+.45*sin(position.y*4.+time*3.7));
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
}`
export const shadowFragment = `
uniform sampler2D atlas;
varying vec2 tile;
varying float fade;
varying vec4 light;
void main(){
  if((light.z==7.||light.z==5.) && texture2D(atlas,tile).a<.64+fade*.37)discard;
  gl_FragColor=vec4(1.);
}`
export const landFragment =
  lighting +
  `
uniform sampler2D atlas, normals;
varying vec4 light;
varying float fade;
varying vec3 pos;
varying vec2 tile;
void main(){
  if(mirror && pos.y<13.77)discard;
  vec4 pixel=texture2D(atlas,tile);
  vec3 v=pos-cameraPosition;
  float dist=length(v);
  // As outer sprays fade, retain the coverage lost to alpha averaging
  // in the smaller mip levels of the inner canopy.
  float cutoff=light.z==7.?.35+fade*.66:.58;
  if(light.z==5.)cutoff-=.34*smoothstep(17.,42.,dist);
  if(pixel.a<cutoff)discard;
  pixel.rgb/=pixel.a;
  v/=max(.001,dist);
  float side=light.y;
  vec3 n=side<.5?vec3(1,0,0):side<1.5?vec3(-1,0,0):side<2.5?vec3(0,0,1):
         side<3.5?vec3(0,0,-1):side<4.5?vec3(0,1,0):vec3(0,-1,0);
  vec3 tangent=side<3.5?cross(vec3(0,1,0),n):vec3(1,0,0);
  vec4 normalMap=texture2D(normals,tile);
  vec3 bump=normalMap.xyz*2.-1.;
  n=normalize(n+(tangent*bump.x-cross(n,tangent)*bump.y)*(1.-smoothstep(9.,34.,dist)));
  bool leaf=light.z==5.||light.z==7.;
  vec3 albedo=pixel.rgb*light.w;
  if(light.z==8. && dist<18.){
    // Narrow vertical ridges and fissures, continuous across stacked logs.
    vec2 bark=vec2(dot(pos,tangent),pos.y);
    float wave=noise2(bark*vec2(7.,2.))
      +.32*noise2(bark*vec2(23.,6.));
    vec2 fibre=bark*vec2(84.,5.)+vec2(2.6*wave,0.);
    float grain=noise2(fibre);
    float fissure=smoothstep(.48,.91,grain)*smoothstep(.16,.68,wave);
    float detail=1.-smoothstep(4.,17.,dist);
    albedo*=1.+detail*(.22*wave-.57*fissure+.21*(noise2(fibre*2.6)-.5));
    n=normalize(n+tangent*(grain-.5)*detail*.59);
  }
  if(light.z==6. && side==4.){
    // Fine short grass fills the gaps between taller, fully modelled clumps.
    vec2 g=pos.xz*vec2(46.,27.)+vec2(sin(pos.z*12.)*1.65,0.);
    float fibre=(hash21(floor(g))-.5)*(1.-smoothstep(.7,1.9,length(fwidth(g))));
    float tuft=noise2(pos.xz*5.2)-.5;
    albedo*=.93+(.28*fibre+.25*tuft)*(1.-smoothstep(5.,24.,dist));
  }
  if(light.z==6. && side<3.5){
    float damp=noise2(pos.xz*4.+pos.y);
    float foot=fract(pos.y+.00005);
    albedo*=mix(vec3(.68,.76,.59),vec3(1.04,.97,.87),smoothstep(.0,.6,foot+.22*damp));
  }
  if(leaf || light.z==6.){
    float meadowTone=noise2(pos.xz*.29+pos.y*.14);
    albedo*=mix(vec3(.78,.87,.92),vec3(1.12,1.09,.99),meadowTone);
    if(leaf)albedo*=vec3(1.,1.04,.98);
  }
  float occlusion=light.x*contact(pos);
  if(leaf){
    occlusion=mix(occlusion,1.,.21);
    if(light.z==7. && dist<21.){
      vec3 normal=cross(dFdx(pos),dFdy(pos));
      normal*=inversesqrt(max(dot(normal,normal),1e-16));
      n=normalize(.48*n+.47*normal+vec3(0.,.62,0.));
    }
    if(dist<21.)albedo*=.94+.17*noise2((pos.xz+pos.y*.76)*3.);
    if(!gl_FrontFacing&&light.z==5.)albedo*=.84;
  }
  vec3 c=illuminate(albedo,pos,n,v,occlusion,leaf?.77:0.,normalMap.w);
  if(light.z==1.) c=pixel.rgb*vec3(1.65,1.29,.95);
  if(light.z==4. && pixel.g>pixel.r*1.6)c+=vec3(.13,.4,.32);
  if(pos.y<13.77){
    float depth=clamp((13.77-pos.y)*.21,0.,1.);
    vec2 a=pos.xz*3.;
    float caustic=sin(a.x+.43*time+sin(a.y+time))+sin(a.y-.64*time+sin(a.x));
    c+=vec3(.17,.31,.29)*smoothstep(1.57,2.,caustic)*day;
    c=mix(c,vec3(.015,.34,.41)*(.21+.79*day),.19+depth*.76);
  }
  gl_FragColor=vec4(mist(c,pos,v,dist),1.);
}`

export const grassVertex = `
attribute vec4 blade,root,growth;
uniform float time,grassRange;
uniform vec3 viewer;
varying vec3 colour, pos;
void main(){
  float dist=length(viewer.xz-root.xz);
  float lod=1.-smoothstep(grassRange*.62,grassRange,dist);
  if(lod<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  float a=sin(root.w),b=cos(root.w);
  pos=root.xyz;
  pos.xz+=mat2(b,-a,a,b)*position.xz*growth.x*lod;
  pos.y+=position.y*growth.y*lod;
  float gust=sin(pos.z*.76+pos.x*.45-time*1.82)+.37*sin(pos.x*2.4-time*2.6);
  pos.xz+=vec2(.28,.122)*gust*blade.w*blade.w*2.3*lod;
  colour=blade.rgb;
  if(growth.w<0.){
    if(blade.r>.91 && blade.g>.7)
      colour*=growth.z<.28?vec3(1.,.71,.23):growth.z<.47?vec3(.73,.59,1.):growth.z<.64?vec3(1.,.43,.36):vec3(1.);
  }else colour*=vec3(growth.z,growth.w,.91+growth.z*.12);
  gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
}`
export const grassFragment =
  lighting +
  `
varying vec3 colour, pos;
void main(){
  vec3 v=pos-cameraPosition;
  float dist=length(v);
  v/=max(.001,dist);
  vec3 n=cross(dFdx(pos),dFdy(pos));
  n*=inversesqrt(max(dot(n,n),1e-18));
  vec3 c=illuminate(colour,pos,normalize(vec3(n.x*.57,1.,n.z*.57)),v,contact(pos),.53,.91);
  gl_FragColor=vec4(mist(c,pos,v,dist),1.);
}`

export const figureVertex = `
varying vec3 pos, dir, pigment, cell;
void main(){
  mat3 axes=mat3(instanceMatrix);
  dir=normalize(axes*normal);
  pos=(instanceMatrix*vec4(position,1.)).xyz;
  pigment=sqrt(instanceColor);
  cell=position;
  gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
}`
export const figureFragment =
  lighting +
  `
varying vec3 pos, dir, pigment, cell;
void main(){
  vec3 v=normalize(pos-cameraPosition);
  vec3 bevel=sign(cell)*smoothstep(vec3(.445),vec3(.5),abs(cell));
  vec3 n=normalize(dir+bevel*.26);
  float rim=pow(1.-abs(dot(dir,v)),3.);
  float weave=hash21(floor((cell.xy+cell.zy)*17.));
  vec3 c=illuminate(pigment*(.973+.054*weave),pos,n,v,.98,.075,.8);
  c*=.72+.28*smoothstep(20.,20.44,pos.y);
  c+=lightColor()*.063*rim*(.38+.62*day);
  gl_FragColor=vec4(mist(c,pos,v,distance(pos,cameraPosition)),1.);
}`

export const seaVertex = `
varying vec3 pos;
varying vec4 screen;
void main(){
  pos=(modelMatrix*vec4(position,1.)).xyz;
  screen=projectionMatrix*viewMatrix*vec4(pos,1.);
  gl_Position=screen;
}`
export const seaFragment =
  atmosphere +
  `
uniform sampler2D reflection;
uniform bool reflectOn;
varying vec3 pos;
varying vec4 screen;
void main(){
  vec3 look=normalize(pos-cameraPosition);
  float dist=distance(cameraPosition,pos);
  vec2 p=pos.xz;
  float t=time*.74;
  float swell=noise2(p*1.3+vec2(t,-t*.34));
  float ripples=noise2(p*vec2(2.1,5.7)-t);
  vec2 waves=vec2(sin(dot(p,vec2(.9,2.6))+swell*3.+t),sin(p.y*5.2+swell*2.-t*1.7));
  waves+=vec2(.39,.93)*(ripples-.5)*2.1;
  waves*=1.-smoothstep(20.,98.,dist);
  vec3 n=normalize(vec3(waves.x*.017,1.,waves.y*.028));
  vec3 ray=reflect(look,n);
  vec2 uv=screen.xy/screen.w*.5+.5;
  vec2 distortion=waves*vec2(.0031,.013)/(1.+dist*.012);
  vec3 sky=reflectOn?texture2D(reflection,clamp(vec2(uv.x,1.-uv.y)+distortion,.002,.998)).rgb:mix(horizon,zenith,abs(ray.y));
  float fresnel=pow(1.-abs(dot(look,n)),3.4);
  vec3 body=mix(vec3(.017,.083,.143),vec3(.024,.31,.366),day);
  vec3 c=mix(body,sky,.31+.67*fresnel);
  float spec=max(0.,dot(ray,sun));
  vec3 shine=lightColor()*(.14*pow(spec,62.)+1.44*pow(spec,1360.));
  c+=shine;
  float fog=smoothstep(29.,fogEnd,dist);
  gl_FragColor=vec4(mix(c,air(look),fog),mix(.54+.44*fresnel,1.,fog));
}`

// Downsample highlights separately so the wide halo has no full-resolution blur.
export const screenVertex = `
varying vec2 tex;
void main(){tex=uv;gl_Position=vec4(position.xy,0.,1.);}
`
export const highlightsFragment = `
uniform sampler2D source;
uniform vec2 pixel;
varying vec2 tex;
vec3 bright(vec2 p){
  vec3 c=texture2D(source,p).rgb;
  float l=dot(c,vec3(.28,.63,.09));
  return c*smoothstep(.68,1.,l);
}
void main(){
  vec2 d=pixel*vec2(1.,-1.);
  vec3 col=bright(tex+d)+bright(tex-d)+bright(tex+pixel)+bright(tex-pixel);
  gl_FragColor=vec4(.25*col,1.);
}`
export const finishFragment = `
uniform sampler2D source, bloom;
uniform float day, evening;
varying vec2 tex;
void main(){
  vec3 c=texture2D(source,tex).rgb;
  vec3 glow=textureLod(bloom,tex,1.5).rgb*.6+textureLod(bloom,tex,3.5).rgb*.4;
  c+=glow*(.22+.26*(1.-day)+.17*evening)*(1.-c*.74);
  c+=.083*(c-.45)-.035*(c-vec3(dot(c,vec3(.24,.69,.07))));
  c+=vec3(.024,.005,-.012)*c*c*day;
  c+=vec3(.014,.02,.038)*max(vec3(0.),1.-c*3.);
  c-=max(vec3(0.),c-.83)*.23;
  vec2 offset=tex-.5;
  c*=1.-.26*dot(offset,offset);
  gl_FragColor=vec4(c,1.);
}`
