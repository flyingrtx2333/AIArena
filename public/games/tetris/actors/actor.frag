#version 300 es
precision highp float;
precision highp int;
in vec2 p;
in float light,opacity;
uniform sampler2D base;
uniform int part;
uniform vec4 nuance,eye,mood,lip,extra,pins;
// squeeze, lid angle, iris scale, aperture | star, heart, spiral, flat lid
// blush, tears, sweat, shadow | width, depth, clenched teeth, tremble / smirk
uniform vec4 lidFx,irisFx,cheekFx,lipFx;
#ifdef CAST
uniform vec4 accessory,bodyFit,neckFit,nearEdge,farEdge,nearCurve,farCurve,nearIris,farIris,lips;
uniform vec3 tint;
#endif
out vec4 color;
vec4 tex(vec2 a){return textureLod(base,a/vec2(1536.,1024.),0.);}
float sat(float n){return clamp(n,0.,1.);}
float fade(float a,float b,float v){return 1.-smoothstep(a,b,v);}
float bell(vec2 v){return exp(-dot(v,v));}
vec4 dress(){
 #ifdef GPT
 const float mid=1124.,lim=27.,edge=26.8;
 #elif defined(CAST)
 float mid=bodyFit.x,lim=bodyFit.y,edge=neckFit.w;
 #else
 const float mid=1122.,lim=33.5,edge=23.;
 #endif
 if(p.y<edge&&abs(p.x-mid)<54.){
  vec4 v=tex(vec2(p.x,edge));
  #ifdef CAST
  // The source row carries its own antialiased neck contour. Do not introduce
  // another narrower cut at the join to the original neckline.
  v.a*=fade(lim+2.,lim+5.,abs(p.x-mid));
  #else
  v.a*=fade(lim-.5,lim+1.,abs(p.x-mid));
  #endif
  return v;
 }
 if(p.y<1.)return vec4(0.);
 return tex(p);
}
// Anchored eyelid contours measured from each separate head layer.
// Controls preserve the original lashes and floating forelocks.
float spline(float x,vec4 a,vec4 b,float z){
 float u=sat(x)*8.;
 int k=min(int(u),7);
 float key[11]=float[11](2.*a.x-a.y,a.x,a.y,a.z,a.w,b.x,b.y,b.z,b.w,z,z+z-b.w);
 vec4 v=vec4(key[k],key[k+1],key[k+2],key[k+3]);
 float h=u-float(k);
 return v.y+.5*h*(v.z-v.x+h*(2.*v.x-5.*v.y+4.*v.z-v.w+h*(3.*(v.y-v.z)+v.w-v.x)));
}
// The ornament is inside the existing iris, underneath both eyelids.
vec3 pupilArt(vec3 iris,vec2 uv,float rr,vec3 ink){
 if(irisFx.x>.001){
  vec2 q=abs(uv+vec2(.03,.07));
  float k=pow(sqrt(q.x)+sqrt(q.y),2.);
  float ray=fade(.85,1.12,k);
  float halo=bell(q*1.4);
  iris+=vec3(.45,.23,.09)*halo*irisFx.x;
  vec3 gold=mix(vec3(1.,.68,.1),vec3(1.,1.,.91),fade(.55,.9,k));
  iris=mix(iris,gold,ray*irisFx.x);
  iris+=vec3(1.,.97,.74)*irisFx.x*bell((uv-vec2(.55,.36))*6.);
 }
 if(irisFx.y>.001){
  vec2 q=vec2(abs(uv.x),uv.y)*1.13;
  q.y+=.24*sqrt(q.x)-.07;
  q.x*=1.+.62*q.y;
  float d=length(q);
  vec3 pink=mix(vec3(1.,.18,.4),vec3(1.,.65,.78),sat(uv.y+.46));
  pink+=.69*bell((uv+vec2(.32,.41))*7.);
  iris=mix(iris,mix(pink,vec3(1.,.96,.94),smoothstep(.54,.63,d)),irisFx.y*fade(.68,.77,d));
 }
 if(irisFx.z>.001){
  float line=cos(15.4*rr-atan(uv.y,uv.x+.0001)+2.9*pins.z);
  float stripe=max(smoothstep(-.55,.16,line),fade(.08,.16,rr));
  iris=mix(iris,mix(vec3(1.,.94,.91),ink,stripe),irisFx.z);
 }
 return iris;
}
// A crease folds into two tapered strokes. The transition begins only after
// the iris is covered. Remove lash tips inside a tapered patch, stopping
// short of the temple and fringe.
vec3 pinch(vec3 rgb,vec3 skin,vec3 ink,vec2 q){
 float t=smoothstep(.36,.97,lidFx.x);
 float clean=fade(1.06,1.38,abs(q.x))*fade(1.19,1.74,abs(q.y));
 float corner=length(vec2((q.x+1.11)*1.83,q.y+.07));
 clean=max(clean,fade(.4,.85,corner));
 vec3 lid=skin-vec3(.012,.06,.061)*bell(q*vec2(.85,.88));
 rgb=mix(rgb,lid,clean*t);
 float x=clamp(q.x,-.95,.79);
 float d=length(vec2(q.x-x,abs(q.y-.035)-(.79-x)*.47*t));
 float stroke=fade(.14,.245,d)*fade(.8,.91,q.x);
 float crease=abs(q.y+.79-.37*q.x+.31*q.x*q.x);
 float taper=smoothstep(-.56,.03,q.x)*fade(.32,.65,q.x);
 rgb=mix(rgb,ink,.78*t*taper*fade(.01,.103,crease));
 return mix(rgb,ink,t*stroke);
}
// A curved waterline and an outer bead in eye-local coordinates.
vec3 water(vec3 rgb,vec2 q,float amount){
 float x=clamp(q.x,-1.32,-.18);
 float h=.06+.54*pow(max(0.,-x-.72),2.)+.32*smoothstep(.98,1.41,-x);
 float d=length(vec2(1.38*(q.x-x),q.y-h));
 float rim=.064+.24*smoothstep(.21,1.19,-x)*amount;
 float a=fade(rim-.023,rim+.057,d)*amount;
 vec3 bead=mix(vec3(.5,.65,.84),vec3(.97,.99,1.),smoothstep(-.19,.25,q.y-h));
 bead+=.36*smoothstep(.12,.26,d);
 rgb=mix(rgb,bead,a*.89);
 rgb+=a*(.82*bell((q-vec2(-1.35,.42))*9.)+.56*bell((q-vec2(-.93,-.05))*vec2(4.,11.)));
 return rgb;
}
vec3 eyes(vec3 rgb,bool far){
 #ifdef GPT
 float left=far?578.:414.,span=far?58.:84.;
 vec2 center=far?vec2(602.,426.):vec2(456.6,424.6);
 vec2 radius=far?vec2(17.5,21.8):vec2(22.3,21.);
 const vec3 ink=vec3(.233,.139,.191),skin=vec3(.971,.873,.871),sclera=vec3(.982,.94,.971);
 vec3 shade=vec3(.295,.26,.423);
 #elif defined(CAST)
 vec4 corners=far?farEdge:nearEdge;
 vec4 contour=far?farCurve:nearCurve;
 vec4 pupil=far?farIris:nearIris;
 float left=corners.x,span=corners.y-left;
 vec2 center=pupil.xy,radius=pupil.zw;
 vec3 skin=tint;
 const vec3 ink=vec3(.167,.082,.085),sclera=vec3(1.,.967,.964);
 vec3 shade=tex(center-vec2(0.,radius.y*.42)).rgb*.51;
 #else
 float left=far?613.:448.,span=far?64.:98.;
 vec2 center=far?vec2(638.,388.):vec2(493.,405.3);
 vec2 radius=far?vec2(21.,29.):vec2(29.4,28.6);
 const vec3 ink=vec3(.148,.069,.056),skin=vec3(1.,.875,.821),sclera=vec3(1.,.982,.97);
 vec3 shade=vec3(.134,.192,.156);
 #endif
 float u=(p.x-left)/span;
 if(u<-.39||u>1.39)return rgb;
 if((u<-.34||u>1.3)&&cheekFx.y+lidFx.x<.001)return rgb;
 float x=sat(u),f=4.*x*(1.-x);
 #ifdef GPT
 float high=far?spline(x,vec4(434,425,420,417),vec4(416,416,417,419),424.)
  :spline(x,vec4(422,418,415,414),vec4(414,414,416,420),428.);
 float low=far?spline(x,vec4(434,442,444,446),vec4(446,445,441,435),424.)
  :spline(x,vec4(422,433,439,443),vec4(444,443,442,439),428.);
 float by=far?375.-8.*x:366.+4.*x;
 #elif defined(CAST)
 float baseline=mix(corners.z,corners.w,x);
 float high=baseline+(contour.x-(corners.z+corners.w)*.5)*pow(f,.83);
 float low=baseline+(contour.y-(corners.z+corners.w)*.5)*pow(f,.58);
 float by=contour.z-7.*(x-.5);
 #else
 float high=far?spline(x,vec4(396,383,374,369),vec4(366,364,365,369),374.)
  :spline(x,vec4(408,398,391,387),vec4(385,385,388,393),403.);
 float low=far?spline(x,vec4(396,409,411,412),vec4(411,408,402,392),374.)
  :spline(x,vec4(408,424,430,433),vec4(433,431,427,420),403.);
 float by=far?324.-8.*x:345.-14.*x;
 #endif
 float y=p.y,side=far?-1.:1.;
 float inward=side*(x-.5);
 float slope=lidFx.y*inward;
 float wide=lidFx.w;
 float width=radius.y;
 float tilt=slope*width*1.67;
 if(y<by-46.||y>low+32.)return rgb;
 float delta=tilt*.77-10.3*mood.x+side*5.7*mood.w-18.*side*(x-.5)*mood.z;
 float brow=fade(6.,35.,abs(y-by))*smoothstep(-.17,.18,u)*fade(.81,1.19,u)*fade(high-38.,high-19.,y);
 #ifdef CAST
 brow*=contour.w;
 #endif
 vec3 rest=tex(p-vec2(0.,delta*brow)).rgb;
 if(y<high-39.)return rest;
 float wink=far?nuance.y:nuance.x;
 float lid=sat(max(wink,eye.x)+eye.z*.044*fade(.5,1.,eye.x));
 float joy=max(mood.y,.94*wink);
 float resting=mix(low-3.4*f,mix(high,low,.48)+f*13.8,.38);
 float meet=mix(resting,high+6.9*f,joy);
 float up=mix(high,meet,lid)+(-eye.w*6.+eye.z*2.5)*f*(1.-lid);
 float down=mix(low,meet,lid)+(eye.w*4.+eye.z*1.8-nuance.z*3.1)*f*(1.-lid);
 // Keep the corners on their painted anchors as the lids open and tilt.
 float reach=f*(1.-lid);
 float flatLid=irisFx.w;
 up+=reach*(tilt-.49*width*wide)+flatLid*(center.y-width*.04-up)*f*(1.-smoothstep(.6,.96,lid));
 down+=reach*(.28*tilt+.28*width*wide);
 up=min(up,down);
 float sy=y-up,dy=y-down;
 float rim=smoothstep(-.09,.048,u)*fade(.95,1.1,u);
 float a=(up-high)*smoothstep(min(high-33.,up-23.),up-15.,y);
 float b=(down-low)*fade(down+6.,max(down+12.,low+26.),y);
 vec3 top=tex(p-vec2(0.,a+delta*brow*fade(high-38.,high-23.,y))).rgb;
 vec3 bot=tex(p-vec2(0.,b)).rgb;
 // Extend skin above the closing lid. Keep the original painted lash tips at their leading edge.
 float cover=smoothstep(.19,.93,lid)*smoothstep(high-30.,high-13.,y)*fade(-20.,-9.,sy)*smoothstep(-.07,.14,u)*fade(.9,1.08,u);
 vec3 lidSkin=skin-vec3(.006,.037,.033)*exp(-.06*abs(sy));
 top=mix(top,lidSkin,cover);
 bot=mix(bot,lidSkin,joy*smoothstep(.34,.9,lid)*smoothstep(2.,10.,dy)*fade(low+2.,low+23.,y)*rim);
 vec3 lids=mix(top,bot,smoothstep(-.68,.85,sy));
 // Move the original painted iris under the eyelid. The horizontal shear accounts for the far eye.
 vec2 offset=vec2((far?.508:.594)*eye.y,.408*eye.z)*radius;
 #ifdef GPT
 offset.x+=far?5.8:-.8;
 #elif defined(CAST)
 offset*=vec2(.91,.86);
 offset.x+=far?min(radius.x*.29,(left+span*.5-center.x)*.81):-.9;
 #else
 offset.x+=far?10.32:-.18;
 #endif
 // Keep the optical axis inside the corners. The spherical projection
 // foreshortens the iris in the direction of gaze beneath fixed lashes.
 offset.x=clamp(center.x+offset.x,left+.29*span,left+.729*span)-center.x;
 float pin=sat(-lidFx.z*1.52+irisFx.z);
 offset=mix(offset,vec2(left+span*.5-center.x+.06*span*eye.y,0.),pin);
 vec2 uv=(p-center-offset)/radius/((1.-eye.w*.123+.018*nuance.w-extra.z)*(1.+lidFx.z));
 vec2 gaze=eye.yz;
 uv+=gaze*dot(gaze,uv)*.065;
 vec2 unit=vec2(uv.x+(far?.254:.007)*uv.y,uv.y);
 #ifdef CAST
 unit=vec2(uv.x+(far?.159:.002)*uv.y,uv.y);
 #endif
 float rr=length(unit);
 vec3 iris=tex(center+uv*radius).rgb;
 float dark=fade(-.53,-.247,uv.y)*.9;
 iris=mix(iris,shade,dark);
 iris=mix(iris,ink,.78*smoothstep(.9,1.03,rr));
 vec2 glint=p-center-.65*offset;
 iris+=vec3(.52,.54,.57)*bell((glint-radius*vec2(.27,-.28))/2.24);
 iris+=vec3(.26,.25,.21)*bell((glint-radius*vec2(-.35,.49))/1.55);
 if(rr<1.05&&(pin+irisFx.x+irisFx.y>.001)){
   // Resample a smaller, round section of the iris at comic pin size.
   // Full painted pupils have lash highlights at their corners.
   vec3 tiny=tex(center+uv*radius*.67).rgb;
   tiny=mix(tiny,ink,.82*smoothstep(.61,1.,rr));
   tiny+=.61*bell((uv-vec2(.26,-.29))*3.2);
   iris=mix(iris,tiny,pin);
   iris=pupilArt(iris,unit,rr,ink);
 }
 float edge=fade(.03,.25,f);
 vec3 white=sclera-vec3(.057,.115,.107)*edge;
 vec3 ball=mix(white,iris,fade(.964,1.04,rr));
 ball*=1.-.183*fade(0.,9.,sy);
 float mask=smoothstep(-1.22,.46,sy)*fade(-.88,1.24,dy)*smoothstep(-.012,.033,u)*fade(.974,1.012,u);
 vec3 result=mix(lids,ball,mask*fade(.91,.995,lid));
 #ifdef CAST
 // Keep stray sclera and iris pixels from showing through below the outer lash on a full blink.
 float closed=smoothstep(.75,.96,lid)*smoothstep(.15,3.25,sy)*fade(low+5.,low+18.,y)*smoothstep(-.05,.08,u)*fade(.91,1.08,u);
 result=mix(result,lidSkin,closed);
 float leak=fade(-2.2,-.2,sy)*fade(low+5.,low+17.,y)*smoothstep(-.1,.02,u)*fade(.97,1.09,u)*smoothstep(.75,.97,lid);
 float stray=smoothstep(.04,.145,result.b-skin.b);
 result=mix(result,lidSkin,leak*stray);
 result=mix(result,lidSkin,smoothstep(-.2,1.15,sy)*smoothstep(.8,.967,lid)*smoothstep(-.105,.015,u)*fade(.978,1.105,u)*fade(low+1.,low+16.,y));
 #endif
 // Preserve the manga line and tapered endpoints even on a complete blink.
 float stroke=smoothstep(.42,.98,lid)*fade(.63,2.1,abs(sy+.38))*smoothstep(-.03,.046,u)*fade(.96,1.03,u);
 result=mix(result,ink,.83*stroke);
 float wet=mood.z*fade(.56,.96,lid);
 result+=wet*(vec3(.23,.28,.37)*bell(vec2((dy+1.8)/1.96,(u-.512)/.371))+.74*bell(vec2((dy+1.5)/1.44,(u-.267)/.049)));
 result=mix(rest,result,rim*smoothstep(high-36.,high-23.,y));
 vec2 q=vec2((u-.5)*2.*side,(y-center.y)/width);
 if(pin>.001){
   float lower=smoothstep(-1.,2.,dy)*fade(4.,10.,dy)*smoothstep(.04,.27,u)*fade(.75,.94,u);
   result=mix(result,lidSkin,pin*lower);
   result=mix(result,ink,.62*pin*fade(.18,1.84,abs(dy))*rim);
 }
 if(lidFx.x>.36)result=pinch(result,skin,ink,q);
 if(cheekFx.y>.001){
   float bottom=mix(down,center.y+.66*width,smoothstep(.57,.99,-q.x));
   // A laughing eye lifts the waterline to the outer end of the closed
   // lash. Keep the bead short, leaving the arch and the cheek visible.
   float smile=smoothstep(.15,.7,lip.w)*joy;
   float corner=mix(down,center.y+.1*width,smoothstep(.76,1.08,-q.x));
   vec2 wetEye=vec2(q.x,(y-bottom)/width);
   vec2 happyEye=vec2(1.52*(q.x+.33),(y-corner)/width-.13);
   result=water(result,mix(wetEye,happyEye,smile),cheekFx.y);
 }
 return result;
}
vec3 mouth(vec3 rgb){
 #ifdef GPT
 vec2 mid=vec2(540.4,536.1);
 const float halfWidth=28.5;
 float slant=.66;
 vec3 edge=vec3(.45,.17,.195);
 #elif defined(CAST)
 vec2 mid=lips.xy;
 float halfWidth=lips.z;
 float slant=lips.w;
 vec3 edge=vec3(.4,.135,.12)*tint.r;
 #else
 vec2 mid=vec2(589.,503.);
 const float halfWidth=24.1;
 float slant=-3.5;
 vec3 edge=vec3(.4,.135,.12);
 #endif
 vec2 q=p-mid;
 if(abs(q.x)>78.||abs(q.y)>69.)return rgb;
 float jaw=sat(lip.x),rounding=sat(lip.y),wide=sat(lip.z),smile=clamp(lip.w,-1.,1.);
 float depth=lipFx.y,grit=lipFx.z;
 float smirk=max(0.,-lipFx.w),wave=max(0.,lipFx.w);
 float pout=smoothstep(.4,.97,-smile)*smoothstep(.01,.2,length(lipFx));
 // Size the aperture from the character's landmarks. Rounded vowels pull
 // the corners inward and flatten the smile.
 float span=halfWidth*(.855+.137*smile+.109*wide-.465*rounding+.104*jaw+.045*eye.w);
 span+=halfWidth*lipFx.x*mix(.71,.94,jaw);
 span=clamp(span,10.,61.);
 float dx=q.x-rounding*1.34;
 float u=clamp(dx/span,-1.,1.);
 float x=abs(u), f=max(0.,1.-u*u);
 float scale=.6+.4*halfWidth/28.;
 float lift=2.18+smile*5.94+nuance.z*1.45-extra.x*1.51;
 lift*=1.-.81*rounding;
 float axis=slant*u*min(1.,span/halfWidth)+nuance.x*1.55*u;
 float line=axis-lift*u*u*(.76+.24*x);
 line+=smirk*(3.7*u-1.55*u*u)+wave*2.18*sin(7.8*u+.56);
 line+=pout*(4.15*u*u+1.63*x-1.7)+.57*sin(4.1*u)*f;
 // Opening the jaw lowers the bottom lip. The corners and upper lip move
 // much less. A shout and a smile have different upper arcs.
 float gap=scale*jaw*mix(31.-wide*5.+rounding*8.+eye.w*4.,58.,depth);
 float open=smoothstep(0.,14.,gap);
 float arch=pow(f,.87-.31*rounding-.19*depth);
 float h=gap*arch;
 float upper=.19+.21*rounding+.11*depth;
 line=mix(line,axis-4.*u*u*smile,depth*open);
 float top=line-upper*h-gap*depth*(.14+.13*x*x);
 float bottom=top+h;
 // Erase the baked smile locally using the original skin on both sides.
 vec3 clear=mix(tex(p-vec2(0.,q.y+18.)).rgb,tex(p+vec2(0.,19.-q.y)).rgb,smoothstep(-18.,19.,q.y));
 float clean=fade(halfWidth+3.6,halfWidth+10.,abs(q.x))*fade(10.,17.,abs(q.y));
 rgb=mix(rgb,clear,clean);
 float d=q.y-top,r=q.y-bottom;
 float aa=clamp(fwidth(q.y)*.49,.68,2.65);
 float width=smoothstep(-aa,aa,span-abs(dx));
 float v=sat(d/max(.5,h));
 // The upper lip casts a soft shadow. The tongue stays behind the lower
 // lip in a small opening, and rises into view on a laugh or a shout.
 vec3 throat=mix(vec3(.34,.115,.162),vec3(.765,.345,.391),smoothstep(0.,1.,v));
 throat*=1.-.19*fade(.0,4.3,d)-.1*x*x;
 float tongue=.62-.16*depth+.28*u*u+.036*u;
 vec3 pink=mix(vec3(.845,.385,.442),vec3(1.,.652,.656),v);
 pink+=.14*bell(vec2((u+.32)*7.8,(v-.74)*19.));
 throat=mix(throat,pink,smoothstep(tongue-.055,tongue+.055,v)*smoothstep(5.,20.,gap));
 // Only wide, emphatic openings show a soft band of enamel.
 float teeth=smoothstep(16.,38.,gap)*(.38+.62*max(depth,max(0.,smile)))*(1.-rounding);
 float rim=min(.19*h,4.8*f);
 vec3 enamel=vec3(.998,.944,.92)-vec3(.128,.156,.173)*fade(0.,3.4,d);
 throat=mix(throat,enamel,teeth*fade(rim-aa,rim+aa,d));
 throat=mix(throat,enamel-.37*fade(.24,1.45,abs(d-.56*h+1.6*f)),grit);
 // Soft lower-lip shadow and a tapered, broken ink line at rest.
 float under=bell(vec2((u+.05)*1.94,(r-3.3)/2.6))*width;
 rgb*=1.-vec3(.012,.064,.059)*under;
 float inside=smoothstep(-aa,aa,d)*fade(-aa,aa,r)*width*smoothstep(0.,2.,h);
 rgb=mix(rgb,throat,inside);
 float stroke=.83+.28*depth+.1*pout;
 float ink=fade(max(.0,stroke-aa),stroke+aa,abs(d));
 ink*=.87-.26*(1.-open)*bell(vec2((u-.16)*4.6,0.));
 float lower=fade(.0,.68+aa,abs(r))*(.27+.34*x+.26*depth);
 float taper=fade(.85,1.1,x);
 float corner=bell(vec2((abs(dx)-span+1.52)/1.86,d/1.43));
 float outline=max(max(ink,lower)*width*mix(.57,1.,taper),.78*corner);
 rgb=mix(rgb,edge,outline);
 float shine=bell(vec2((q.x+2.3)/4.1,(r-4.6)/1.22));
 rgb+=.069*shine;
 return rgb;
}
// Cheek colour, hatch marks and sweat follow the same near/far projection
// as the eyes. The drop slides down as it beads, without crossing the lips.
vec3 cheekArt(vec3 rgb,vec2 q,bool far){
 if(abs(q.x)>2.2||abs(q.y)>2.9)return rgb;
 float flush=cheekFx.x*bell(q*vec2(.79,1.22));
 float hatch=fade(.1,.3,abs(fract((q.x-.32*q.y)*3.9)-.5))*fade(.21,.56,abs(q.y));
 rgb=mix(rgb,vec3(1.,.265,.334),flush*(.29+.17*hatch));
 if(!far&&cheekFx.z>.001){
   vec2 v=(q-vec2(-.72,.13+.96*pins.w))*vec2(2.73,1.52);
   float d=length(vec2(v.x*(1.38-.49*v.y),v.y));
   float alpha=fade(.91,1.13,d)*cheekFx.z;
   vec3 drop=mix(vec3(.43,.69,.93),vec3(.91,.98,1.),smoothstep(-.61,.78,v.y));
   drop=mix(drop,vec3(.34,.44,.66),.63*smoothstep(.72,1.,d));
   rgb=mix(rgb,drop,alpha*.91);
   rgb+=alpha*(.68*bell((v+vec2(.19,.19))*3.9)+.36*bell((v-vec2(.19,.58))*4.));
 }
 return rgb;
}
vec3 face(vec3 rgb){
 #ifdef GPT
 bool far=p.x>551.;
 vec2 cheek=vec2(434.,461.);
 #elif defined(CAST)
 bool far=p.x>mix(nearEdge.y,farEdge.x,.5);
 vec2 cheek=vec2(nearIris.x-10.,nearCurve.y+21.);
 #else
 bool far=p.x>581.;
 vec2 cheek=vec2(478.,453.);
 #endif
 #ifdef CAST
 vec3 painted=rgb;
 if(p.y>min(farCurve.z,nearCurve.z)-47.&&p.y<max(farCurve.y,nearCurve.y)+33.)rgb=eyes(rgb,far);
 if(accessory.x>.5){
  float l=length((p-vec2(504.,394.))/vec2(64.,64.));
  float r=length((p-vec2(663.,369.))/vec2(51.,57.));
  float keep=smoothstep(.81,.938,min(l,r));
  rgb=mix(rgb,painted,keep);
 }
 #else
 if(p.y>260.&&p.y<479.&&p.x>366.&&p.x<703.)rgb=eyes(rgb,far);
 #endif
 #ifdef CAST
 vec2 anchor=far?farIris.xy:nearIris.xy;
 float scale=nearIris.w;
 #elif defined(GPT)
 vec2 anchor=far?vec2(602.,426.):vec2(456.6,424.6);
 float scale=23.;
 #else
 vec2 anchor=far?vec2(638.,388.):vec2(493.,405.3);
 float scale=28.6;
 #endif
 vec2 q=(p-anchor)/scale;
 if(cheekFx.w>.001){
   float shade=bell((p-cheek-vec2(scale*2.5,-scale*3.22))/vec2(scale*5.9,scale*2.36));
   rgb=mix(rgb,vec3(.15,.19,.43),.49*shade*cheekFx.w);
 }
 rgb=mouth(rgb);
 float blush=bell((p-cheek)/vec2(43.,18.))+bell((p-cheek-vec2(152.,-16.))/vec2(29.,16.));
 rgb=mix(rgb,vec3(.988,.282,.285),(.185*mood.y+.095*nuance.z+.109*mood.z)*blush);
 if(cheekFx.x+cheekFx.z>.001){
   vec2 blushAt=vec2(q.x*(far?-1.:1.),q.y);
   rgb=cheekArt(rgb,(blushAt-vec2(-.22,1.63))/vec2(far?.91:1.28,.84),far);
 }
 #if !defined(GPT) && !defined(CAST)
 if(mood.z>.001&&p.x>454.&&p.x<522.&&p.y>425.&&p.y<533.){
   float dr=extra.w;
   vec2 v=p-vec2(473.+7.*dr,432.+76.*dr*dr);
   float mask=length(v/vec2(5.,7.));
   float trail=bell(vec2((p.x-473.-7.*sqrt(max(0.,p.y-432.)/76.))/1.5,0.))*smoothstep(431.,437.,p.y)*fade(-3.,0.,v.y);
   rgb=mix(rgb,vec3(.914,.954,1.),mood.z*(.38*trail+.48*fade(.69,1.,mask)));
   rgb+=mood.z*(bell((v-vec2(1.3,3.2))/2.46)*.75-.227*bell((v+vec2(1.,1.7))/2.55)+bell((v+vec2(1.8,2.5))/1.18)*.72);
 }
 #endif
 return rgb;
}

void main(){
 vec4 b=part==1?dress():tex(p);
 if(b.a<.03)discard;
 if(part==2)b.rgb=face(b.rgb);
 b.a=smoothstep(.031,.947,b.a)*opacity;
 color=vec4(b.rgb*b.a*light,b.a);
}
