// Colours in the painted atlas and the render targets are in display space.
// Light is accumulated in approximate linear space before the final grade.
const colorCurve = `
vec3 grade(vec3 c,vec3 glow,vec2 tex,float day,float evening){
  float l=dot(c,vec3(.24,.69,.07));
  c=mix(c,vec3(l),.074*day);
  c+=glow*(.19+.28*(1.-day)+.12*evening)*max(vec3(0.),1.-c*.74);
  // Keep foliage and cool skylight separate in shade. Roll highlights
  // into the display range without clipping bright clouds to flat white.
  c+=.115*(c-.39)+vec3(.014,.005,-.009)*day*c*c;
  c+=vec3(.018,.027,.043)*max(vec3(0.),1.-c*3.);
  vec3 highlight=max(vec3(0.),c-.77);
  c-=highlight*highlight/(.31+highlight);
  vec2 offset=tex-.5;
  c*=1.-.21*dot(offset,offset);
  return c;
}
`
const atmosphere =
  colorCurve +
  `
uniform vec3 sun, horizon, zenith;
uniform float day, evening, time, fogEnd, overcast, drizzle, seaMist, waterline, snowpack;
uniform bool underwater, mirror, inlineGrade;
uniform vec2 pixelSize;
// In the direct pass estimate the highlight response locally. The fine
// pass instead supplies a spatially filtered glow after resolving MSAA.
#ifndef BLADE_VERTEX
vec3 displayColor(vec3 c){
  if(mirror || !inlineGrade)return c;
  float l=dot(c,vec3(.28,.63,.09));
  return grade(c,c*smoothstep(.66,1.08,l)*.84,gl_FragCoord.xy*pixelSize,day,evening);
}
#endif
uniform sampler2D weather;
vec2 skyUV(vec3 p,vec3 ray) {
  vec2 at=p.xz+ray.xz*(148.-p.y)/(.24+.76*max(0.,ray.y));
  return at*vec2(.00164,.00208)+vec2(time*.00085,.27);
}
float cloudLight(vec3 p){
  float density=texture2D(weather,skyUV(p,sun)).r;
  return (1.-day*.39*smoothstep(.49,.73,density))*(1.-.72*overcast);
}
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
  vec3 haze=mix(horizon,zenith,.14+.36*smoothstep(-.07,.54,v.y)+.23*evening);
  return haze+lightColor()*(.094+.44*evening)*d*d*d*d*day;
}
// Integrate a low layer along the sightline. The inlet and its shores
// sample the same moving field so fog continues over the waterline.
vec3 valleyAir(vec3 c,vec3 p,vec3 view,float dist,float limit){
  if(underwater)return mix(c,horizon,smoothstep(0.,20.,dist));
  float path=max(0.,dist-3.);
  float dawn=evening*day;
  float ground=0.;
  if(dist>10. && min(cameraPosition.y,p.y)<38.){
    vec2 wind=time*vec2(.00051,.00022);
    vec3 bank=textureLod(weather,p.xz*.0043+wind,0.).rgb-.5;
    float top=waterline+6.+bank.r*15.+bank.g*7.;
    float eye=mirror?2.*waterline-cameraPosition.y:cameraPosition.y;
    // Average a density ramp between the two heights, including a
    // horizontal ray. Its antiderivative is quadratic within the ramp.
    vec2 h=(top+7.-vec2(eye,p.y))/14.;
    vec2 d=clamp(h,0.,1.);
    vec2 integral=d*(h-.5*d);
    ground=abs(h.x-h.y)<.001 ? .5*(d.x+d.y) : (integral.x-integral.y)/(h.x-h.y);
    ground*=smoothstep(10.,34.,dist)*clamp(.92+1.4*bank.r+.82*bank.g,.24,1.65);
  }
  float density=.0034+.0005*evening+.019*seaMist+.011*drizzle;
  density+=ground*(.0023+.016*dawn+.033*seaMist);
  float edge=smoothstep(limit*.79,limit,dist);
  float opacity=1.-exp(-path*density)*(1.-edge);
  vec3 vapour=air(view);
  vapour+=vec3(.19,.052,.016)*dawn*ground;
  return mix(c,vapour,opacity);
}
#ifndef BLADE_VERTEX
uniform sampler2D shafts;
uniform bool shaftsOn;
vec3 scatter(vec3 c,vec3 view,float dist){
  float mu=max(0.,dot(view,sun));
  if(shaftsOn && !mirror && mu>.025 && dist>.15){
    vec4 visible=texture2D(shafts,gl_FragCoord.xy*pixelSize);
    vec4 segment=clamp(vec4(dist)-vec4(0.,3.2,8.,16.),vec4(0.),vec4(3.2,4.8,8.,16.));
    float path=dot(segment*visible,vec4(1.76,1.32,.84,.39));
    float phase=mu*(.37+mu*mu*.54)+pow(mu,9.)*.92;
    // A fully open ray already receives skylight. Accentuate pockets
    // of sunlight past the first occluder, not a uniform white veil.
    float shaded=1.-smoothstep(.04,.94,visible.r);
    float amount=path*phase*day*(1.-overcast)*(.0021+.0012*evening+.016*shaded);
    c+=mix(vec3(1.,.866,.614),lightColor(),.67)*amount*(1.-.51*c);
  }
  return c;
}
#endif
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
    vec2 p=skyUV(cameraPosition,v);
    vec3 shape=texture2D(weather,p).rgb;
    vec2 wind=vec2(time*.00023,0.);
    vec3 detail=texture2D(weather,p*2.54+wind).rgb;
    float lower=shape.r+.23*(detail.r-.5)+.12*(detail.b-.5);
    // Intersect a second cloud layer farther along the ray. The separation
    // gives low viewing angles a thicker, more legible cloud base.
    vec2 upperUV=p+v.xz*.026/(.22+v.y)+.024*(shape.gb-.5);
    float upper=texture2D(weather,upperUV).r+.17*(detail.g-.5);
    float density=max(lower,upper-.021)+.20*overcast;
    float opacity=smoothstep(.525,.676,density)*smoothstep(.04,.25,v.y);
    float rim=clamp(.41+6.*(lower-texture2D(weather,p+sun.xz*.031).r)+.46*(detail.b-.5),0.,1.);
    float silver=(1.-smoothstep(.47,.62,density))*arc;
    vec3 base=mix(vec3(.115,.155,.234),vec3(.575,.674,.794),day);
    vec3 top=mix(vec3(.275,.34,.51),vec3(1.06,1.044,1.),day);
    vec3 cloud=mix(base,top,clamp(.23+rim*.58+(upper-lower)*2.,0.,1.));
    cloud=mix(cloud,mix(vec3(.39,.343,.49),vec3(1.,.737,.471),rim),evening*.87);
    cloud+=beam*(silver*.53+.115*arc)*day;
    float cirrus=smoothstep(.49,.78,texture2D(weather,p*vec2(.78,2.82)+.38).g);
    c=mix(c,top,cirrus*.15*smoothstep(.06,.3,v.y));
    cloud=mix(cloud,vec3(1.,.786,.63),silver*.15*evening);
    c=mix(c,cloud,opacity*(.49+.51*day));
    if(day<.95){
      vec2 grid=v.xz/(.22+v.y)*185.;
      float star=hash21(floor(grid));
      if(star>.996) c+=vec3(.86,.94,1.)*(1.-day)*(1.-opacity)*smoothstep(.05,.26,v.y)
        *(1.-smoothstep(.02,.42,length(fract(grid)-.5)));
    }
  }
  c=mix(c,mix(horizon,zenith,t),.57*overcast+.25*seaMist);
  gl_FragColor=vec4(displayColor(scatter(c,v,32.)),1.);
}`

export const mountainVertex = `
varying vec3 point, slope;
void main(){
  point=position;
  slope=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`
export const mountainFragment =
  atmosphere +
  `
varying vec3 point, slope;
void main(){
  if(underwater || point.y<waterline)discard;
  vec3 v=normalize(point-cameraPosition);
  vec3 n=normalize(slope);
  vec2 p=point.xz+vec2(.27,.53)*point.y;
  vec3 grain=texture2D(weather,p*.029+point.y*.005).rgb-.5;
  float ravine=grain.r+grain.b*.65+grain.g*.83;
  vec3 folds=texture2D(weather,p*vec2(.014,.023)+grain.r*.051).rgb-.5;
  float gully=ravine*.64+folds.g+folds.b*.47;
  float stone=smoothstep(36.,68.,point.y+17.*gully+15.*(1.-n.y));
  float snow=smoothstep(79.,89.,point.y+22.*gully+43.*(n.y-.63));
  n=normalize(n+vec3(folds.g,.36*grain.g,folds.b)*.83);
  float face=dot(n,sun);
  float direct=smoothstep(-.13,.68,face+.18*grain.b)*cloudLight(point);
  vec3 bed=mix(vec3(.054,.145,.129),vec3(.387,.362,.352),stone);
  vec3 rock=mix(bed*(.87+.5*gully),vec3(.94,.96,1.),snow);
  // Vertical fir silhouettes and broken bands of forest below the
  // timberline take their tone from the same weather field.
  float trees=(1.-smoothstep(38.,65.,point.y+folds.g*18.))*smoothstep(14.,25.,point.y);
  rock=mix(rock,vec3(.068,.17,.108)*(.9+.71*grain.b),trees*.72);
  if(slope.y==0.)rock=vec3(.042,.116,.083);
  vec3 light=mix(vec3(.45,.56,.78),vec3(1.13,1.03,.88),direct);
  light=mix(light,vec3(.34,.33,.49)+vec3(1.05,.53,.24)*direct,evening);
  vec3 c=rock*light*(.14+.86*day);
  float layer=smoothstep(112.,390.,length(point-cameraPosition));
  vec3 plume=texture2D(weather,point.xz*.0038+time*vec2(.00064,.0002)).rgb-.5;
  float valley=1.-smoothstep(12.,57.,point.y-31.*plume.r-15.*plume.g);
  float fog=.19+.45*layer+(.225+.27*evening)*valley;
  vec3 haze=mix(air(v),zenith,.14+.12*layer-.13*valley);
  float flare=pow(max(dot(v,sun),0.),9.);
  haze+=lightColor()*(.082+.22*evening)*flare*day*(.64+valley);
  c=mix(c,haze,min(.99,fog+.44*seaMist+.28*drizzle));
  // Fade into the same horizon as the ocean at the foot of the hills.
  c=mix(air(v),c,.74+.26*smoothstep(waterline,waterline+9.,point.y));
  c=mix(c,haze,flare*.31);
  c+=lightColor()*day*(.078+.28*evening)*pow(max(dot(v,sun),0.),78.);
  gl_FragColor=vec4(displayColor(scatter(c,v,32.)),1.);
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
uniform float day, evening, overcast;
vec3 reflected(ivec2 at,float facing,vec3 beam,float sky){
  vec4 b=texelFetch(blocks,at,0);
  if(b.a==1.)return vec3(.96,.426,.103)*(.98-.51*day);
  float cover=b.a==0.?1.:.2;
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
  float sunlit=texture(depths,q)*(1.-.79*overcast);
  vec3 beam=mix(vec3(.193,.174,.12),vec3(.237,.106,.041),evening)*sunlit*(.08+.92*day);
  vec3 diffuse=reflected(p-X,sun.x,beam,sky)+reflected(p+X,-sun.x,beam,sky)
    +reflected(p-Y,sun.y,beam,sky)+reflected(p+Y,-sun.y,beam,sky)
    +reflected(p-Z,sun.z,beam,sky)+reflected(p+Z,-sun.z,beam,sky);
  // Only permeable leaf cells have both a pigment and a sky channel.
  // Colour the light passing through them before it spreads to the ground.
  vec3 through=m.rgb*m.rgb*sky*vec3(.21,.164,.073)*day*(1.-.67*overcast);
  gl_FragColor=vec4(diffuse+through,.004+.99*sky);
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
  float sky=base.a*.28+.72*(top.a*.28+sides.a*.18);
  gl_FragColor=vec4(light,sky);
}`

// The four channels store lit fractions in successive sections of the ray.
// Reconstruct just the part in front of each surface, including thin leaves.
export const shaftsVertex = `
uniform mat4 screenToWorld;
varying vec3 ray;
void main(){
  ray=(screenToWorld*vec4(position.xy,1.,1.)).xyz;
  gl_Position=vec4(position.xy,0.,1.);
}`
export const shaftsFragment = `
varying vec3 ray;
uniform highp sampler2DShadow depths;
uniform mat4 shadow;
uniform vec3 viewer,sun;
void main(){
  vec3 v=normalize(ray);
  if(dot(v,sun)<.025){gl_FragColor=vec4(0.);return;}
  vec3 at=(shadow*vec4(viewer,1.)).xyz*.5+.5;
  vec3 stepAlong=mat3(shadow)*v*.5;
  vec4 light=vec4(0.);
  // Stratify the ray in screen space. Spend most depth samples on the
  // first two tree lengths where the openings between branches matter.
  const vec4 stride=vec4(.32,.48,.8,1.6);
  float start=.19+.62*fract(dot(gl_FragCoord.xy,vec2(.75487767,.56984029)));
  for(int band=0;band<4;band++){
    vec3 stepRay=stride[band]*stepAlong;
    for(int i=0;i<10;i++){
      light[band]+=texture(depths,at+stepRay*start);
      at+=stepRay;
    }
  }
  gl_FragColor=light*.1;
}`

// The shadow of a walking player moves independently of the cached terrain.
const lighting =
  atmosphere +
  `
uniform highp sampler2DShadow depths, peopleDepth, distantDepth;
uniform mat4 distantShadow;
uniform mat4 shadow, peopleShadow;
uniform vec3 glow[8], feet[6],volumeMin,viewer,lampCenter,lampExtent;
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
uniform vec2 footRange;
uniform float shadowStep;
float distantAt(vec3 p){
  vec3 q=(distantShadow*vec4(p,1.)).xyz*.5+.5;
  q.z-=.00042;
  return texture(distantDepth,q);
}
float shadowAt(vec3 p){
  vec3 q=(shadow*vec4(p,1.)).xyz*.5+.5;
  float edge=max(abs(q.x-.5),abs(q.y-.5));
  float outer=1.;
  if(detail && edge>.39)outer=distantAt(p);
  if(edge>=.5)return outer;
  q.z-=.000095;
  // The grass is already interpolated across a blade and the mirror
  // is filtered again by the wave normal. Use hardware PCF there.
  #ifdef BLADE_VERTEX
  return mix(texture(depths,q),outer,smoothstep(.39,.49,edge));
  #else
  if(mirror)return mix(texture(depths,q),outer,smoothstep(.39,.49,edge));
  vec3 k=vec3(.86,-.36,0.)*shadowStep;
  float v=texture(depths,q+k)+texture(depths,q-k)+texture(depths,q+k.yxz*vec3(-1.,1.,0.))+texture(depths,q-k.yxz*vec3(-1.,1.,0.));
  return mix(v*.25,outer,smoothstep(.39,.49,edge));
  #endif
}
float castAt(vec3 p){
  if(!hasPlayers)return 1.;
  vec3 q=(peopleShadow*vec4(p,1.)).xyz*.5+.5;
  if(max(abs(q.x-.5),abs(q.y-.5))>.499)return 1.;
  return texture(peopleDepth,q-vec3(0.,0.,.00022));
}
float contact(vec3 p) {
  float occlusion=1.;
  if(hasPlayers && p.y>=footRange.x && p.y<=footRange.y){
    for(int i=0;i<6;i++){
      if(abs(p.y-feet[i].y)>.5)continue;
      vec2 d=p.xz-feet[i].xz;
      occlusion*=.51+.49*smoothstep(.018,.51,dot(d,d));
    }
  }
  return occlusion;
}
vec3 illuminate(vec3 pigment,vec3 p,vec3 n,vec3 view,float ao,float trans,float rough){
  float lit=shadowAt(p+n*mix(.026,.115,smoothstep(26.,42.,distance(p,viewer))))*castAt(p+n*.014)*cloudLight(p);
  float noL=dot(n,sun);
  float back=pow(max(0.,dot(view,sun)),4.);
  float wrap=trans*(.115+.56*back)*(.84-.16*noL);
  float direct=max(0.,noL)*(1.-trans*.31)+wrap;
  float sky=.65+.35*n.y;
  vec3 ambient=mix(vec3(.054,.108,.238),vec3(.248,.346,.53),day);
  ambient*=mix(vec3(1.),vec3(.86,.76,.91),evening);
  ambient=mix(ambient,vec3(.31,.404,.56),overcast*day);
  vec3 bounce=mix(vec3(.033,.032,.026),vec3(.172,.147,.094),day);
  vec3 beam=mix(vec3(.072,.141,.28),vec3(1.56,1.32,.919),day);
  beam=mix(beam,vec3(1.68,.68,.218),evening*.91);
  vec3 cell=p-volumeMin+n*.54;
  vec3 edge=min(cell,vec3(64.,32.,64.)-cell);
  // Fade towards the far-field lighting before the volume is recentered.
  float range=max(abs(p.x-viewer.x),abs(p.z-viewer.z));
  float weight=(1.-smoothstep(15.,24.,range))*smoothstep(.8,4.,min(edge.y,min(edge.x,edge.z)));
  vec3 indirect=ambient*sky+bounce*(1.-max(n.y,0.))*.72;
  // Lamps fill a six-cell sphere around each emitter. A single box
  // test skips the full list in open country and in the high canopy.
  if(weight<1. && all(lessThanEqual(abs(p-lampCenter),lampExtent))){
    float lamp=0.;
    for(int i=0;i<8;i++){
      if(glow[i].y<0.)break;
      vec3 a=glow[i]-p;
      float r=max(0.,1.-dot(a,a)*.022);
      lamp+=r*r;
    }
    indirect+=vec3(2.85,1.16,.29)*min(1.,lamp)*(1.-day*.78);
  }
  float exposure=1.;
  if(weight>0.){
    vec4 gi=probe(cell);
    exposure=mix(1.,gi.a,weight);
    // Shaded ground receives more of the nearby diffuse bounce. Open
    // surfaces keep their blue skylight and a weaker colour cast.
    vec3 skylight=ambient*sky*(.117+.883*gi.a);
    float receive=1.-(.34+.26*gi.a)*max(n.y,0.);
    vec3 colour=gi.rgb*2.34*mix(1.,receive,day);
    indirect=mix(indirect,skylight+colour,weight);
  }
  vec3 l=(indirect*mix(ao,1.,.42)+beam*lit*direct)*ao;
  vec3 halfVector=sun-view;
  float shine=max(0.,dot(halfVector,n))*inversesqrt(max(.000001,dot(halfVector,halfVector)));
  float spec=pow(shine,mix(90.,13.,rough))*pow(1.-rough,2.);
  l+=trans*vec3(1.,.82,.24)*back*(1.-lit)*ambient*.46*exposure;
  l+=trans*beam*back*back*lit*vec3(.74,.52,.19);
  vec3 rgb=pigment*pigment*l+spec*lit*beam*.54;
  // Use the propagated sky opening above the surface to protect interiors.
  // Wet surfaces darken face-on and catch the cool sky at grazing angles.
  if(drizzle>0. && detail){
    float wet=sqrt(drizzle)*smoothstep(.13,.82,exposure)*ao;
    float grazing=1.-clamp(abs(dot(view,n)),.0,1.);
    float sheen=.014+.22*grazing*grazing*grazing;
    float skyView=clamp(.36+reflect(view,n).y,.0,1.);
    rgb=rgb*(1.-.37*wet)+horizon*horizon*wet*sheen*skyView*(.44+.56*day);
  }
  return sqrt(max(vec3(0.),rgb));
}
#ifndef BLADE_VERTEX
vec3 mist(vec3 c,vec3 p,vec3 view,float dist){
  c=valleyAir(c,p,view,dist,fogEnd);
  return scatter(c,view,dist);
}
#endif
`

export const landVertex = `
attribute vec4 lightData;
#ifdef CANOPY
varying vec3 crownNormal;
#endif
varying vec4 light;
varying float fade;
varying vec3 pos;
varying vec2 tile;
uniform float time,crownFade,breeze;
uniform vec3 viewer;
void main() {
  light=lightData;
  // Face bits must be decoded before interpolation, including in the
  // reduced reflection pass where the four corner gradients differ.
  light.y=mod(lightData.y,8.);
  #ifdef CANOPY
  crownNormal=mod(floor(lightData.y/vec3(8.,128.,2048.)),16.)-4.;
  #endif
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
    pos+=vec3(.097,.044,.056)*breeze*tip*(gust+.45*sin(position.y*4.+time*3.7));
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
const surface =
  lighting +
  `
vec3 faceNormal(float side){
  return side<.5?vec3(1,0,0):side<1.5?vec3(-1,0,0):side<2.5?vec3(0,0,1):
         side<3.5?vec3(0,0,-1):side<4.5?vec3(0,1,0):vec3(0,-1,0);
}
`

export const reflectionFragment =
  surface +
  `
uniform sampler2D atlas;
varying vec4 light;
varying vec3 pos;
varying vec2 tile;
void main(){
  vec4 pixel=texture2D(atlas,tile);
  bool leaf=light.z==5.;
  if(leaf && pixel.a<.37)discard;
  vec3 n=faceNormal(light.y);
  vec3 v=pos-cameraPosition;
  float dist=length(v);
  v/=max(.001,dist);
  vec3 tint=pixel.rgb*light.w/max(pixel.a,.37);
  if(snowpack>0. && n.y>.25)tint=mix(tint,vec3(.81,.9,.98),snowpack*.8);
  vec3 c=illuminate(tint,pos,n,v,light.x,leaf?.49:0.,.92);
  if(light.z==1.)c=tint*vec3(1.65,1.29,.95);
  gl_FragColor=vec4(valleyAir(c,pos,v,dist,fogEnd),1.);
}`

export const landFragment =
  surface +
  `
uniform sampler2D atlas, normals, soundings;
uniform vec3 followed;
uniform float islandWidth;
uniform bool coverage;
#ifdef CANOPY
varying vec3 crownNormal;
#endif
varying vec4 light;
varying float fade;
varying vec3 pos;
varying vec2 tile;
void main(){
  vec4 pixel=texture2D(atlas,tile);
  vec3 v=pos-cameraPosition;
  float dist=length(v);
  float opacity=1.;
  #ifdef CANOPY
  // Fade only foliage between the observer and the followed character.
  // This pass does not affect visibility in the simulation or cast shadows.
  if(followed.y>0. && !mirror) {
    vec3 axis=followed-cameraPosition;
    float u=dot(axis,v)/max(dot(axis,axis),.001);
    if(u>0. && u<1.06) {
      float side=length(v-axis*u);
      float keep=smoothstep(.96,1.76,side);
      if(keep<.01 || (keep<1. && hash21(floor(gl_FragCoord.xy))>keep))discard;
    }
  }
  // As outer sprays fade, retain the coverage lost to alpha averaging
  // in the smaller mip levels of the inner canopy.
  float cutoff=light.z==7.?.35+fade*.66:.58;
  if(light.z==5.)cutoff-=.34*smoothstep(17.,42.,dist);
  // Sprays protrude past the collision surface. Let the camera pass
  // through their tips without an entire leaf crossing the lens.
  if(light.z==7. && !mirror)cutoff+=.98*(1.-smoothstep(.16,.76,dist));
  // Smooth silhouettes at the actual pixel footprint, preserving the
  // coverage of distant leaves. The mirror uses a single sample.
  if(coverage && !mirror){
    float span=clamp(fwidth(pixel.a)*.52,.065,.31);
    opacity=smoothstep(cutoff-span,cutoff+span,pixel.a)*(1.-smoothstep(.73,1.,fade));
    if(opacity<.10)discard;
  }else if(pixel.a<cutoff)discard;
  pixel.rgb/=pixel.a;
  #endif
  v/=max(.001,dist);
  float side=light.y;
  vec3 n=faceNormal(side);
  vec3 tangent=side<3.5?cross(vec3(0,1,0),n):vec3(1,0,0);
  #ifdef CANOPY
  // Crown illumination comes from the volume gradient and the branch
  // direction. A second normal fetch from the solid atlas adds little
  // beyond noise to small moving leaves.
  vec4 normalMap=vec4(.5,.5,1.,.92);
  #else
  vec4 normalMap=texture2D(normals,tile);
  #endif
  vec3 bump=normalMap.xyz*2.-1.;
  n=normalize(n+(tangent*bump.x-cross(n,tangent)*bump.y)*(1.-smoothstep(9.,34.,dist)));
  vec3 albedo=pixel.rgb*light.w;
  // A wall is wet only on its basin-facing side. Cave walls under dry
  // land should keep their rock colour even below the outdoor waterline.
  bool submerged=false;
  if(pos.y<waterline){
    ivec2 basin=ivec2(floor(pos.zx+.025*n.zx)+islandWidth*.5);
    submerged=texelFetch(soundings,clamp(basin,ivec2(0),ivec2(islandWidth)-1),0).r*255.<waterline;
  }
  if(snowpack>0. && n.y>.25 && pos.y>waterline) {
    float dust=texture2D(weather,pos.xz*.048).r;
    albedo=mix(albedo,vec3(.81,.9,.98)*light.w,snowpack*smoothstep(.35,.91,n.y)*(.63+.36*dust));
  }
  float occlusion=light.x*contact(pos);
  #ifndef CANOPY
  if(light.z==9.||light.z==10.){
    // Snow caught in rock gullies and a wind-polished crust on snow blocks.
    vec3 stone=texture2D(weather,(pos.xz+pos.y*vec2(.28,.51))*.046).rgb-.5;
    stone+=.43*(texture2D(weather,(pos.xz+pos.y*vec2(-.63,.21))*.12).rgb-.5);
    float grain=stone.g+.42*stone.b;
    float ledge=light.z==9.?1.:smoothstep(35.,41.,pos.y+grain*5.);
    float cover=mix(.42,.96,smoothstep(-.39,.09,grain+.21*n.y));
    if(light.z==9.)cover=max(.7,cover);
    float frost=ledge*cover;
    float strata=sin(pos.y*8.+grain*3.8+pos.z*.57);
    vec3 rock=vec3(.392,.451,.494)*(.96+.41*grain+.057*strata);
    albedo=mix(rock,vec3(.897,.953,.988)*(.97+stone.b*.18),frost);
    n=normalize(n+vec3(stone.g,.39*frost,stone.b)*.64);
  }
  if(light.z==11.){
    vec2 bed=side<3.5?vec2(dot(pos,tangent),pos.y):pos.xz;
    vec3 sand=texture2D(weather,bed*vec2(.123,.236)).rgb-.5;
    // The swash and the damp band share the actual tide height.
    float above=pos.y-waterline;
    float damp=1.-smoothstep(-.03,.59,above+.27*sand.g+.14*sand.b);
    float ripple=sin(bed.y*37.+bed.x*9.+sand.g*5.)*max(0.,n.y);
    float grain=sand.b+.31*sand.g+.115*ripple*(1.-smoothstep(6.,13.,dist));
    albedo*=mix(vec3(.855,.854,.846),vec3(.526,.562,.60),damp)*(1.+grain*.235);
    n=normalize(n+tangent*grain*.19);
    normalMap.w=mix(normalMap.w,.42,damp);
  }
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
    vec3 tuft=texture2D(weather,pos.xz*vec2(.097,.153)).rgb-.5;
    albedo*=.95+.37*tuft.g+.44*tuft.b+.28*fibre;
    n=normalize(n+vec3(tuft.b,0.,tuft.g)*.47);
  }
  if((light.z==6.||light.z==12.) && side<3.5){
    vec2 section=vec2(dot(pos,tangent),pos.y);
    vec3 soil=texture2D(weather,section*vec2(.063,.132)).rgb-.5;
    float seam=sin(pos.y*15.+soil.r*8.+section.x*.83);
    float moss=soil.g+soil.b*.44;
    float fringe=light.z==6.?fract(pos.y):0.;
    float coat=smoothstep(.24,.51,moss+.52*fringe);
    albedo*=.94+.19*soil.r+.37*soil.b+.09*seam;
    albedo=mix(albedo,vec3(.259,.381,.167)*(.84+soil.g*.52),coat*.8);
    n=normalize(n+.42*(tangent*soil.g+vec3(0.,soil.b,0.)));
    if(light.z==6.){
      float damp=soil.g+.5;
      float foot=fract(pos.y+.00005);
      albedo*=mix(vec3(.68,.76,.59),vec3(1.04,.97,.87),smoothstep(.0,.6,foot+.22*damp));
    }
  }
  #endif
  if(light.z==5.||light.z==7.||light.z==6.){
    float meadowTone=texture2D(weather,pos.xz*.024+pos.y*.018).g;
    albedo*=mix(vec3(.65,.82,.96),vec3(1.25,1.13,.94),meadowTone);
  }
  #ifdef CANOPY
  {
    albedo*=vec3(1.,1.04,.98);
    occlusion=mix(occlusion,1.,.145);
    if(light.z==5.){
      // Retain a hint of the original plane on angular, blocky tree crowns.
      n=normalize(n+.89*crownNormal);
    }else{
      vec3 normal=cross(dFdx(pos),dFdy(pos));
      normal*=inversesqrt(max(dot(normal,normal),1e-16));
      n=normalize(.48*n+.47*normal+vec3(0.,.62,0.));
    }
    vec3 cluster=texture2D(weather,(pos.xz+pos.y*vec2(.46,.61))*.038).rgb;
    // Unify individual leaf highlights into broad tiers of the crown as
    // distance increases, before sparse sprays resolve to the inner mesh.
    float group=smoothstep(7.,31.,dist);
    albedo=mix(albedo,vec3(.23,.372,.192)*light.w,group*.38*step(albedo.r,albedo.g));
    albedo*=mix(vec3(.65,.72,.76),vec3(1.25,1.19,.97),cluster.g);
    n=normalize(n+vec3(cluster.r-.5,.23,cluster.b-.5)*.83);
    // Younger tips transmit a warmer, softer rim against a bright sky.
    float rim=pow(max(0.,dot(v,sun)),4.)*day*(1.-overcast);
    float thin=light.z==7.?smoothstep(.7,1.,light.x):.32;
    albedo*=1.+vec3(.31,.17,-.047)*rim*thin;
    if(!gl_FrontFacing&&light.z==5.)albedo*=.84;
  }
  float transmit=light.z==7.?.87:.49;
  vec3 c=illuminate(albedo,pos,n,v,occlusion,transmit,normalMap.w);
  #else
  vec3 c=illuminate(albedo,pos,n,v,occlusion,0.,normalMap.w);
  if(light.z==9.)c=mix(c,vec3(.79,.876,.99)*(.17+.83*day),.19);
  if(light.z==1.) c=pixel.rgb*vec3(1.65,1.29,.95);
  if(light.z==4. && pixel.g>pixel.r*1.6)c+=vec3(.13,.4,.32);
  #endif
  if(submerged){
    float depth=waterline-pos.y;
    // Project the pattern along the refracted sunlight. Turquoise light
    // reaches farther than red and no highlight survives in deep shadow.
    vec2 uv=(pos.xz+depth*sun.xz*.71)*.092;
    vec4 swell=texture2D(weather,uv+time*vec2(.008,.016));
    float crossWave=texture2D(weather,uv.yx*.81+swell.gb*.029-time*vec2(.007,.012)).a;
    float lines=swell.a*crossWave*1.6+.35*(swell.a+crossWave);
    float sunPool=day*(1.-overcast)*clamp(dot(c,vec3(.47,1.,.28))-.25,0.,1.)*(.7+.3*max(0.,n.y));
    c+=vec3(.30,.52,.45)*sunPool*lines;
    vec3 transmission=exp(-depth*vec3(.56,.29,.21));
    c=mix(vec3(.015,.32,.38)*(.24+.76*day),c,transmission);
  }
  gl_FragColor=vec4(displayColor(mist(c,pos,v,dist)),opacity);
}`

export const grassVertex =
  `#define BLADE_VERTEX
` +
  lighting +
  `
attribute vec4 blade,root,growth;
attribute vec2 foot;
uniform float grassRange,bladeRange,breeze;
varying vec3 colour, pos;
void main(){
  float dist=distance(viewer,root.xyz);
  float lod=1.-smoothstep(grassRange*.62,grassRange,dist);
  if(lod<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
  float a=sin(root.w),b=cos(root.w);
  vec3 local=position;
  colour=blade.rgb;
  if(blade.w>0.){
    float fold=smoothstep(bladeRange*.54,bladeRange,dist);
    local=mix(local,vec3(foot.x,0.,foot.y),fold);
    colour*=mix(1.,blade.w,fold);
  }
  pos=root.xyz;
  pos.xz+=mat2(b,-a,a,b)*local.xz*growth.x*lod;
  pos.y+=local.y*growth.y*lod;
  float gust=sin(pos.z*.76+pos.x*.45-time*1.82)+.37*sin(pos.x*2.4-time*2.6);
  pos.xz+=vec2(.28,.122)*breeze*gust*local.y*min(.82,local.y*2.3)*lod;
  if(growth.w<0.){
    if(blade.r>.91 && blade.g>.7)
      colour*=growth.z<.28?vec3(1.,.71,.23):growth.z<.47?vec3(.73,.59,1.):growth.z<.64?vec3(1.,.43,.36):vec3(1.);
  }else{
    float tip=smoothstep(.025,.29,local.y);
    colour*=vec3(growth.z,growth.w,.94+growth.z*.07);
    colour*=mix(vec3(.78,.87,.98),vec3(1.08,1.02,.91),tip);
  }
  #ifndef DEPTH_PASS
  // Follow each blade's bend instead of flipping its normal with the
  // camera. Interpolate diffuse light along the short, tapered surface.
  vec2 lean=pos.xz-root.xz;
  vec3 n=normalize(vec3(lean.x,max(.13,.28*local.y),lean.y));
  if(snowpack>0.) {
    float powder=.72+.2*smoothstep(.015,.21,local.y);
    colour=mix(colour,vec3(.81,.9,.98),snowpack*powder);
  }
  colour=illuminate(colour,pos,n,normalize(pos-cameraPosition),contact(pos),.63,.85);
  // Flooded stems lose warm wavelengths before their tips go under.
  colour*=mix(vec3(1.),vec3(.46,.79,.88),smoothstep(0.,1.3,waterline-pos.y));
  #endif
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
  gl_FragColor=vec4(displayColor(mist(colour,pos,v,dist)),1.);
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
  gl_FragColor=vec4(displayColor(mist(c,pos,v,distance(pos,cameraPosition))),1.);
}`

export const seaVertex = `
varying vec3 pos;
uniform mat4 reflectedView;
varying vec4 screen;
void main(){
  pos=(modelMatrix*vec4(position,1.)).xyz;
  screen=reflectedView*vec4(pos,1.);
  gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
}`
export const seaFragment =
  atmosphere +
  `
uniform sampler2D reflection, soundings;
uniform highp sampler2DShadow depths,distantDepth;
uniform mat4 shadow,distantShadow;
uniform bool reflectOn,detail;
uniform float islandWidth;
varying vec3 pos;
varying vec4 screen;
void main(){
  vec3 look=normalize(pos-cameraPosition);
  float dist=distance(cameraPosition,pos);
  vec2 p=pos.xz;
  float t=time*.74;
  vec3 chop=texture2D(weather,p*vec2(.064,.112)-t*vec2(.008,.019)).rgb-.5;
  vec3 swell=texture2D(weather,p*vec2(.016,.032)+t*vec2(.004,.009)).rgb-.5;
  vec2 crestDir=vec2(.41,.91);
  vec2 wind=p+vec2(swell.b,swell.r)*1.83;
  vec2 waves=crestDir*sin(dot(wind,crestDir)*4.1+t*1.9)*.61;
  waves+=vec2(.8,-.6)*sin(dot(wind,vec2(4.56,-3.42))-t*2.4)*.38;
  waves+=swell.rg*1.81+chop.gb*2.6;
  vec2 capillary=texture2D(weather,p*vec2(.153,.244)+swell.rg*.08-t*vec2(.014,.029)).gb-.5;
  waves+=capillary*2.32;
  // Suppress periodic stripes on receding wavefronts at grazing angles.
  float footprint=max(length(dFdx(p)),length(dFdy(p)));
  waves=mix(waves,swell.rg*1.9+chop.gb*2.,smoothstep(.18,1.,footprint));
  waves*=1.-smoothstep(32.,113.,dist);
  vec3 n=normalize(vec3(waves.x*.046,1.,waves.y*.066));
  vec3 ray=reflect(look,n);
  vec2 uv=screen.xy/max(screen.w,.001)*.5+.5;
  vec2 distortion=waves*vec2(.006,.018)/(1.+dist*.017);
  // Reproject the surface into the last reflected view between updates.
  vec3 sky=mix(horizon,zenith,abs(ray.y));
  if(reflectOn){
    vec2 offscreen=abs(uv-.5);
    float fade=smoothstep(.493,.525,max(offscreen.x,offscreen.y));
    sky=mix(texture2D(reflection,uv+distortion).rgb,sky,fade);
  }
  float fresnel=pow(1.-clamp(abs(dot(look,n)),0.,1.),4.2);
  // A shallow viewing angle sees a wider patch of sky in the tiny
  // wave facets. Keep a clear window onto the bed from directly above.
  float grazing=1.-smoothstep(.03,.49,abs(look.y));
  sky=mix(sky,horizon,grazing*(.085+capillary.g*.14)*day);
  float floorY=texture2D(soundings,p.yx/islandWidth+.5).r*255.;
  float shallow=1.-smoothstep(.3,5.4,waterline-floorY+.43*swell.b);
  vec3 q=(shadow*vec4(pos,1.)).xyz*.5+.5;
  float visibility=texture(depths,q-vec3(0.,0.,.00015));
  float edge=max(abs(q.x-.5),abs(q.y-.5));
  if(edge>.4){
    vec3 outer=(distantShadow*vec4(pos,1.)).xyz*.5+.5;
    float distant=detail?texture(distantDepth,outer):1.;
    visibility=mix(visibility,distant,smoothstep(.4,.5,edge));
  }
  float direct=visibility*cloudLight(pos);
  vec3 lagoon=mix(vec3(.047,.256,.29),vec3(.15,.466,.408),shallow);
  lagoon+=vec3(.105,.085,.026)*direct*(.55+.45*swell.r);
  vec3 body=mix(vec3(.018,.052,.103),lagoon*(.55+.45*direct),day);
  vec3 c=mix(body,sky,.21+.76*fresnel);
  float spec=max(0.,dot(ray,sun));
  vec3 shine=lightColor()*(.18*pow(spec,61.)+1.68*pow(spec,1270.));
  c+=shine*direct;
  // Small sun-facing facets break up the long highlight at grazing angles.
  vec3 glintRay=reflect(look,normalize(n+vec3(chop.r,0.,chop.g)*.21));
  float glint=max(0.,dot(glintRay,sun));
  c+=lightColor()*direct*.62*pow(glint,470.)*(1.-smoothstep(25.,88.,dist));
  // Thin, broken crests wash over the shallows. The moving noise is
  // sampled in world space, so the ripples stay anchored when panning.
  float shore=floorY-waterline+.38*chop.b+.2*swell.r;
  float crest=smoothstep(-.78,-.18,shore);
  float froth=smoothstep(-.28,.26,chop.g+.42*swell.g);
  c+=vec3(.56,.65,.61)*crest*(.09+.38*froth)*day*(.47+.53*direct);
  c=scatter(valleyAir(c,pos,look,dist,320.),look,dist);
  float opacity=mix(.81-.54*shallow,1.,fresnel)+.17*crest*froth;
  float edgeFade=smoothstep(78.,106.,max(abs(p.x),abs(p.y)));
  gl_FragColor=vec4(displayColor(c),mix(min(opacity,1.),1.,edgeFade));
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
export const finishFragment =
  colorCurve +
  `
uniform sampler2D source, bloom;
uniform float day, evening;
varying vec2 tex;
void main(){
  vec3 c=texture2D(source,tex).rgb;
  vec3 glow=textureLod(bloom,tex,1.5).rgb*.6+textureLod(bloom,tex,3.5).rgb*.4;
  c=grade(c,glow,tex,day,evening);
  gl_FragColor=vec4(c,1.);
}`
