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
#ifdef PORTRAIT
in vec4 thread;
uniform vec4 sizeFit,shouldersFit;
uniform vec3 hairTone,hairEnds,smileFit,glance;
uniform vec4 expressionFit,nearLens,farLens;
float detail;
vec4 tex(vec2 a){return textureLod(base,a/(sizeFit.xy*sizeFit.w),detail);}
#else
vec4 tex(vec2 a){return textureLod(base,a/vec2(1536.,1024.),0.);}
#endif
float sat(float n){return clamp(n,0.,1.);}
float fade(float a,float b,float v){return 1.-smoothstep(a,b,v);}
float bell(vec2 v){return exp(-dot(v,v));}
#ifdef PAINTED
uniform sampler2D sheet;
uniform vec4 inkNear,inkFar,inkLip,ink;
uniform vec3 paint; // aperture, leading cel, progress to the main cel
uniform vec4 lipMotion; // spread, corner lift, minimum height, seam offset
uniform vec4 lidArt; // near and far closure, closed lash cel, underlying squint
uniform vec3 lashFit;
#ifdef SPEECH
uniform sampler2D mouths;
uniform vec4 speech;
// Half width relative to the resting lip seam, then opening in face units.
// Keep the upper lip near the seam as the jaw descends.
const vec2 mouthFit[8]=vec2[8](
 vec2(.96,2.08),vec2(.78,3.0),vec2(.94,9.6),vec2(1.03,6.1),
 vec2(1.12,4.4),vec2(.66,9.8),vec2(.43,5.7),vec2(1.16,6.3));
vec4 syllable(float index,vec2 local,float level){
 vec2 uv=vec2((index+.5+local.x*.8)/8.,.5+local.y*.75);
 return textureLod(mouths,uv,level);
}
vec3 pronounce(vec3 clear,vec2 pos,float radius){
 vec2 shape=mix(mouthFit[int(speech.x)],mouthFit[int(speech.y)],speech.z);
 shape=mix(shape,mouthFit[7],speech.w);
 float opening=smoothstep(.008,.76,lip.x);
 float contact=speech.y==0.?speech.z:0.;
 float halfWidth=radius*shape.x*mix(.69+.23*expressionFit.z+.054*opening+.046*lip.w,1.,contact);
 float height=shape.y*mix(.4+(.39+.37*expressionFit.y)*opening,1.,contact);
 float u=pos.x/halfWidth;
 // Small follow-through at the corners while the two cels share one contour.
 float y=pos.y+.85*lip.w*min(1.,u*u)-.24*(height-1.);
 vec2 local=vec2(.5*u,y/height);
 if(any(greaterThan(abs(local),vec2(.61,.65))))return clear;
 float level=max(0.,detail+log2(max(64./halfWidth,23./height)/sizeFit.w)-.16);
 vec4 art=mix(syllable(speech.x,local,level),syllable(speech.y,local,level),speech.z);
 if(speech.w>0.)art=mix(art,syllable(7.,local,level),speech.w);
 return clear*(1.-art.a)+art.rgb;
}
#endif
// The 5x5 expression sheet has a fixed camera. Sample separate landmarks
// on the animated head mesh so hair, earrings and silhouette stay untouched.
vec3 cel(float id,vec2 point){
 float i=id-1.;
 vec2 tile=vec2(mod(i,5.),floor(i/5.));
 vec2 uv=clamp(point/250.8,.015,.985);
 return textureLod(sheet,(tile+uv)*.2,max(0.,detail-.32)).rgb;
}
vec3 drawnEyes(vec3 rgb,bool far){
 float shut=far?lidArt.y:lidArt.x;
 if(ink.y<=.001&&shut<=.001)return rgb;
 vec4 edge=far?farEdge:nearEdge;
 vec4 fit=far?inkFar:inkNear;
 vec4 curve=far?farCurve:nearCurve;
 vec2 mid=vec2(edge.x+edge.y,edge.z+edge.w)*.5;
 vec2 q=(p-mid)/sizeFit.w;
 float halfEye=(edge.y-edge.x)*.5/sizeFit.w;
 float across=abs(q.x)/halfEye;
 float high=(mid.y-curve.z)/sizeFit.w;
 float low=(curve.y-mid.y)/sizeFit.w;
 float mask=fade(1.02,1.42,across)*smoothstep(-high-5.,-high+1.5,q.y)*fade(low+2.,low+6.,q.y);
 if(mask<.001)return rgb;
 vec2 at=fit.xy+q*fit.zw;
 mask*=fade(239.,247.,at.x);
 if(shouldersFit.w>.5){
   vec4 lens=far?farLens:nearLens;
   float rim=length((p/sizeFit.w-lens.xy)/lens.zw);
   // The metal rim belongs to the portrait and stays on top of the eye.
   mask*=1.-smoothstep(.82,.94,rim)*fade(1.03,1.19,rim);
 }
 // A blink is clipped between the brow and the lower lash. Never cut
 // the whole expression (or its overhanging fringe) back to the base.
 float top=(curve.x-mid.y)/sizeFit.w;
 float slope=(edge.w-edge.z)/(edge.y-edge.x);
 float y=q.y-slope*q.x;
 // Clear the original lash tips, leaving a gap below low brows.
 float pad=clamp(.58*(high+top),3.2,6.4);
 float lid=smoothstep(top-pad,top-.41*pad,y)*fade(low+.85,low+4.1,y)*fade(1.01,1.29,across);
 bool closing=ink.x==lidArt.z&&ink.y>.001;
 if(ink.y>.001){
   // Sighs and laughing tears already have shut eyes. Bring in their
   // brows separately, so the iris never dissolves through the lash.
   float area=closing?1.-lid:1.;
   // Keep the linework at the corners and the brow still. Only the
   // exposed iris tracks a glance under an open expression.
   vec2 sampleAt=at;
   if(!closing){
     float socket=fade(.48,.96,across)*smoothstep(top,top+2.,y)*fade(low-2.,low,y);
     sampleAt-=eye.yz*vec2(.92,.42)*socket*fit.zw;
   }
   // Hand the iris over quickly. A long dissolve between two different
   // sight lines leaves two pupils superimposed during a soft expression.
   float iris=smoothstep(.2,.39,ink.y);
   float weight=mix(smoothstep(.04,.82,ink.y),iris,lid);
   rgb=mix(rgb,cel(ink.x,sampleAt),area*mask*weight);
 }
 if(shut<=.001||lid<=.001)return rgb;
 // Sweep the painted lash across the stationary iris. The upper lid
 // travels further on a blink, the lower one rises more for a wink.
 float arc=pow(max(0.,1.-across*across),.69);
 bool wink=!closing&&(far?nuance.y:nuance.x)>.0;
 float level=wink?lashFit.z:(far?lashFit.y:lashFit.x);
 float meet=mix(level*.68,level,arc);
 float rise=(level-top)*arc*(1.-shut);
 float lower=mix(low*arc,meet,shut*shut);
 float upper=meet-rise;
 float cover=fade(upper+.65,upper+2.1,y);
 cover=max(cover,smoothstep(lower-1.,lower+.47,y)*smoothstep(.52,.88,shut));
 cover=mix(cover,1.,smoothstep(.71,.94,shut));
 vec2 lash=at;
 lash.y+=rise*fit.w*smoothstep(top-pad,top+.2,y);
 return mix(rgb,cel(lidArt.z,lash),mask*lid*cover*smoothstep(.01,.29,shut));
}
vec3 lipCel(vec3 clear,vec3 skin,float id,vec2 pos,float height,float radius){
 vec2 at=inkLip.xy+pos*inkLip.zw;
 vec2 outline=vec2(pos.x/(1.46*radius),(height-.65)/10.2);
 float mask=fade(.86,1.09,length(outline))*smoothstep(-8.,-5.1,height);
 // Stop short of the far cheek and chin in three-quarter views.
 mask*=fade(40.,47.,dot(at-inkLip.xy,vec2(1.,.73)));
 if(mask<.001)return clear;
 vec3 brush=cel(id,at);
 // Match the paper around the lips without tinting the linework or teeth.
 vec3 paper=cel(id,inkLip.xy+vec2(-radius*inkLip.z*1.46,1.));
 vec3 pigment=brush+clamp(skin-paper,vec3(-.075),vec3(.075))*fade(.032,.2,length(brush-paper));
 return mix(clear,pigment,mask);
}
vec3 drawnMouth(vec3 rgb){
 if(ink.w<.001)return rgb;
 vec2 q=(p-lips.xy)/sizeFit.w;
 float radius=lips.z/sizeFit.w;
 float slope=lips.w/lips.z;
 float localY=q.y-slope*q.x;
 if(abs(q.x)>radius*1.95||localY < -10.||localY>14.)return rgb;
 // Clear the original seam before revealing a cel, never overlay two
 // mouths. The jaw hinge is animated in the vertex shader.
 float seam=fade(1.12,1.38,abs(q.x)/radius)*fade(1.65,3.65,abs(localY));
 vec3 above=tex(p-vec2(0.,(localY+3.15)*sizeFit.w)).rgb;
 vec3 below=tex(p+vec2(0.,(3.65-localY)*sizeFit.w)).rgb;
 vec3 skin=mix(above,below,smoothstep(-3.15,3.65,localY));
 vec3 clear=mix(rgb,skin,seam);
#ifdef SPEECH
 if(speech.x>0.){
   vec3 talking=pronounce(clear,vec2(q.x,localY),radius);
   return mix(rgb,talking,smoothstep(.01,.46,ink.w));
 }
#endif
 // Animate the aperture about the upper lip, preserving the painted
 // line and the width of both corners.
 float phase=smoothstep(.04,.71,paint.z);
 float travel=smoothstep(.03,.86,ink.w);
 float aperture=mix(lipMotion.z,paint.x,travel);
 aperture=mix(.22,aperture,paint.z);
 float x=q.x/lipMotion.x;
 float corner=min(1.,abs(x)/radius);
 // Draw through one moving seam. Sample the resting and incoming ink
 // on opposite sides of the same offset, even when a smile leads a laugh.
 float offset=lipMotion.w;
 float incoming=(1.-travel)*offset;
 float height=(localY+incoming+lipMotion.y*corner*corner)/aperture;
 vec2 pos=vec2(x,height+slope*x);
 vec3 drawn=lipCel(clear,skin,ink.z,pos,height,radius);
 if(phase<1.){
   float shift=incoming+phase*travel*offset;
   drawn=mix(lipCel(clear,skin,paint.y,q+vec2(0.,shift),localY+shift,radius),drawn,phase);
 }
 float reveal=smoothstep(.015,.42,ink.w);
 if(reveal<1.&&offset!=0.)rgb=mix(rgb,tex(p-vec2(0.,travel*offset*sizeFit.w)).rgb,seam);
 return mix(rgb,drawn,reveal);
}
#endif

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
#ifdef PORTRAIT
// A thin film of water reflects the eyelid above and the cheek below it.
// Keep the underlying skin visible through the centre of each drop.
vec3 moisture(vec3 rgb,vec2 v,float amount){
 float d=length(v);
 if(d>1.55)return rgb;
 vec3 glass=mix(rgb,vec3(.75,.88,.96),.19+.33*smoothstep(.13,1.,v.y));
 glass*=1.-.26*bell(vec2(v.x,(v.y+.58)*2.8));
 glass+=vec3(.39,.45,.52)*bell((v-vec2(.11,.62))*vec2(1.76,4.8));
 glass+=.84*bell((v+vec2(.39,.29))*3.55);
 float shadow=bell(vec2(v.x,(v.y-1.)*3.8));
 return mix(rgb*(1.-.18*shadow*amount),glass,amount*fade(.73,1.2,d));
}
#endif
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
 #ifdef PORTRAIT
 vec3 skin=mix(tint,tex(vec2(mix(center.x,p.x,.46),contour.y+17.)).rgb,.51);
 #else
 vec3 skin=tint;
 #endif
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
 #ifdef PORTRAIT
 float by=contour.z+(corners.w-corners.z)*(x-.5);
 #else
 float by=contour.z-7.*(x-.5);
 #endif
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
 #ifdef PORTRAIT
 tilt*=.76;
 wide*=.69;
 #endif
 if(y<by-46.||y>low+32.)return rgb;
 float delta=tilt*.77-10.3*mood.x+side*5.7*mood.w-18.*side*(x-.5)*mood.z;
 #ifdef PORTRAIT
 delta*=expressionFit.w;
 #endif
 // Leave the brow anchored when the eyelid closes, even on narrow eyes.
 #ifdef PORTRAIT
 float clearance=clamp(high-by,14.,35.);
 // Start easing at the displaced brow. On narrow eyes a strong question
 // used to fold the sampling interval back across the same stroke twice.
 float travel=clamp(delta*contour.w,-.57*clearance,.34*clearance);
 float browFade=fade(high-clearance+travel,high-2.,y);
 delta=travel;
 #else
 float browFade=fade(high-38.,high-19.,y);
 #endif
 float brow=fade(6.,35.,abs(y-by))*smoothstep(-.17,.18,u)*fade(.81,1.19,u)*browFade;
 #if defined(CAST) && !defined(PORTRAIT)
 brow*=contour.w;
 #endif
 vec3 rest=tex(p-vec2(0.,delta*brow)).rgb;
 if(y<high-39.)return rest;
 float wink=far?nuance.y:nuance.x;
 float lid=sat(max(wink,eye.x)+eye.z*.044*fade(.5,1.,eye.x));
 #ifdef PAINTED
 // The painted eyelid is composited once, after the expression.
 if((far?lidArt.y:lidArt.x)>0.)wink=0.;
 lid=sat(max(wink,lidArt.w)+eye.z*.044*fade(.5,1.,lidArt.w));
 #endif
 float joy=max(mood.y,.94*wink);
 float resting=mix(low-3.4*f,mix(high,low,.48)+f*13.8,.38);
 float meet=mix(resting,high+6.9*f,joy);
 #ifdef PORTRAIT
 float along=far?1.-u:u;
 // Closing lashes follow the lower lid at rest and arch over a raised
 // cheek when laughing. A tight squint pulls the outer corner inward.
 // The cheeks lift from below. Keep the pupil in view until the eye
 // actually closes, with the smile higher at the outer third.
 float arc=baseline+width*(.1-(.1+smileFit.z)*f+.22*(along-.5))*f;
 meet=mix(low-2.2*f,arc,joy);
 meet=mix(meet,baseline+(along-.35)*width*f,lidFx.x);
 #endif
 float up=mix(high,meet,lid)+(-eye.w*6.+eye.z*2.5)*f*(1.-lid);
 float down=mix(low,meet,lid)+(eye.w*4.+eye.z*1.8-nuance.z*3.1)*f*(1.-lid);
 #ifdef PORTRAIT
 // In a squint the cheek rises first but the iris is still visible.
 // Fold the remainder of the aperture only on the final part of a blink.
 down+=joy*(low-high)*.33*4.*lid*(1.-lid)*f;
 #endif
 // Keep the corners on their painted anchors as the lids open and tilt.
 float reach=f*(1.-lid);
 float flatLid=irisFx.w;
 up+=reach*(tilt-.49*width*wide)+flatLid*(center.y-width*.04-up)*f*(1.-smoothstep(.6,.96,lid));
 down+=reach*(.28*tilt+.28*width*wide);
 up=min(up,down);
 float sy=y-up,dy=y-down;
 float rim=smoothstep(-.09,.048,u)*fade(.95,1.1,u);
 float b=(down-low)*fade(down+6.,max(down+12.,low+26.),y);
 #ifdef PORTRAIT
 float a=(up-high)*smoothstep(min(high-13.,up-10.),up-4.,y);
 vec3 top=tex(p-vec2(0.,a+delta*brow)).rgb;
 #else
 float a=(up-high)*smoothstep(min(high-33.,up-23.),up-15.,y);
 vec3 top=tex(p-vec2(0.,a+delta*brow*fade(high-38.,high-23.,y))).rgb;
 #endif
 vec3 bot=tex(p-vec2(0.,b)).rgb;
 // Extend skin above the closing lid. Keep the original painted lash tips at their leading edge.
 vec3 lidSkin=skin-vec3(.006,.037,.033)*exp(-.06*abs(sy));
 #ifdef PORTRAIT
 // The exposed lid starts below the eyebrow and ends just above
 // the moving lash. Keep the small gap on deep-set eyes.
 float fringe=smoothstep(19.,34.,clearance);
 float cover=smoothstep(.2,.88,lid)*smoothstep(high-.82*clearance,high-.38*clearance,y)
   *fade(-9.-7.*fringe,-3.5-4.*fringe,sy)*smoothstep(-.055,.14,u)*fade(.89,1.05,u);
 #else
 float cover=smoothstep(.19,.93,lid)*smoothstep(high-30.,high-13.,y)*fade(-20.,-9.,sy)*smoothstep(-.07,.14,u)*fade(.9,1.08,u);
 #endif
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
 #ifdef PAINTED
 // Bring the underlying pupil towards the cel's gaze before the handoff.
 // A blink over the live eye must leave its optical axis alone.
 if(ink.x!=lidArt.z)offset=mix(offset,eye.yz*vec2(2.76,1.26),smoothstep(.01,.24,ink.y));
 #endif
 float pin=sat(-lidFx.z*1.52+irisFx.z);
 offset=mix(offset,vec2(left+span*.5-center.x+.06*span*eye.y,0.),pin);
 vec2 uv=(p-center-offset)/radius/((1.-eye.w*.123+.018*nuance.w-extra.z)*(1.+lidFx.z));
 #ifdef PORTRAIT
 // Resist shrinking below the visible painted iris during a sharp glance.
 uv*=mix(1.,.84,smoothstep(.04,.24,-lidFx.z)*fade(.37,.73,-lidFx.z));
 uv*=mix(1.,.34,smoothstep(.37,.79,-lidFx.z));
 #endif
 vec2 gaze=eye.yz;
 uv+=gaze*dot(gaze,uv)*.065;
 vec2 unit=vec2(uv.x+(far?.254:.007)*uv.y,uv.y);
 #ifdef CAST
 unit=vec2(uv.x+(far?.159:.002)*uv.y,uv.y);
 #endif
 float rr=length(unit);
 vec3 iris=tex(center+uv*radius).rgb;
 #ifdef PORTRAIT
 // Preserve the painted refraction and catchlights. Shade only the
 // upper crescent concealed by the original upper lid.
 iris=mix(iris,shade,.8*fade(-.91,-.6,uv.y));
 #else
 float dark=fade(-.53,-.247,uv.y)*.9;
 iris=mix(iris,shade,dark);
 #endif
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
 #ifdef PORTRAIT
 white=mix(white,skin,.12);
 #endif
 vec3 ball=mix(white,iris,fade(.964,1.04,rr));
 ball*=1.-.183*fade(0.,9.,sy);
 float mask=smoothstep(-1.22,.46,sy)*fade(-.88,1.24,dy)*smoothstep(-.012,.033,u)*fade(.974,1.012,u);
 vec3 result=mix(lids,ball,mask*fade(.91,.995,lid));
 #ifdef PORTRAIT
 float lash=fade(.51,3.4,abs(sy+1.))*rim*(.64+.27*f);
 result=mix(result,ink,lash);
 float waterline=fade(.1,1.55,abs(dy))*f*fade(.42,.95,lid);
 result=mix(result,ink,.27*waterline);
 #endif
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
 #ifndef PORTRAIT
 float stroke=smoothstep(.42,.98,lid)*fade(.63,2.1,abs(sy+.38))*smoothstep(-.03,.046,u)*fade(.96,1.03,u);
 result=mix(result,ink,.83*stroke);
 #endif
 float wet=mood.z*fade(.56,.96,lid);
 result+=wet*(vec3(.23,.28,.37)*bell(vec2((dy+1.8)/1.96,(u-.512)/.371))+.74*bell(vec2((dy+1.5)/1.44,(u-.267)/.049)));
 result=mix(rest,result,rim*smoothstep(high-36.,high-23.,y));
 vec2 q=vec2((u-.5)*2.*side,(y-center.y)/width);
 if(pin>.001){
   float lower=smoothstep(-1.,2.,dy)*fade(4.,10.,dy)*smoothstep(.04,.27,u)*fade(.75,.94,u);
   result=mix(result,lidSkin,pin*lower);
   result=mix(result,ink,.62*pin*fade(.18,1.84,abs(dy))*rim);
 }
 #ifdef PORTRAIT
 float shut=smoothstep(.26,.96,lid);
 if(shut>.001){
   float tip=smoothstep(-.064,.15,along)*fade(.54,1.02,along);
   float fold=sy+width*(.38+.18*f);
   float crease=bell(vec2((along-.45)*3.3,fold/2.9));
   float shadow=bell(vec2((along-.37)*2.55,(sy+3.)/8.));
   result*=1.-shut*(.12*crease+.24*shadow);
   vec3 lashes=ink*vec3(.69,.73,.81);
   float lashWidth=(.056+.154*tip)*width;
   float liner=fade(lashWidth*.29,lashWidth+2.,abs(sy+.78))*smoothstep(-.04,.06,along)*fade(.82,1.,along);
   // Fan the tips out from the outer third of the lash line.
   float tips=0.;
   for(int j=0;j<3;j++){
     float root=.12+.086*float(j);
     float s=(root-along)/(.123-.017*float(j));
     float arc=sy+width*(.076+.29*s*s);
     tips=max(tips,fade(.4,2.15,abs(arc))*smoothstep(-.22,.12,s)*fade(.28,1.,s));
   }
   result=mix(result,lashes,shut*max(.92*liner,.83*tips));
   float scrunch=bell(vec2((along-.23)*5.3,(sy+width*(.42-.9*along))/2.3));
   result*=1.-.35*scrunch*lidFx.x;
 }
 if(cheekFx.y>.001){
   float smile=joy*smoothstep(.15,.7,lip.w);
   float at=mix(far?.31:.23,far?.155:.128,smile);
   float arch=4.*at*(1.-at);
   float anchor=mix(corners.z,corners.w,far?1.-at:at);
   float pool=anchor+(contour.y-.5*(corners.z+corners.w))*pow(arch,.58);
   float bead=mix(pool+.32*width,anchor+width*(.33-.41*arch),lid*smile);
   vec2 v=vec2(span*(along-at),y-bead)/width;
   float wetness=cheekFx.y*(1.-(far?.39:.07)*smile);
   result+=wetness*vec3(.24,.29,.35)*bell(vec2((along-.29)*5.2,(dy-1.)/2.35));
   result=moisture(result,v/vec2(.36,mix(.46,.36,smile)),wetness);
 }
 #else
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
 #endif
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
 #ifdef PORTRAIT
 // Match the line weight of the high resolution art. Opening is relative
 // to the measured smile, so a vowel cannot reach the nose or the chin.
 float unit=27./halfWidth;
 q*=unit;
 slant*=unit;
 halfWidth*=unit;
 vec3 painted=rgb;
 #endif
 if(abs(q.x)>78.||abs(q.y)>69.)return rgb;
 float jaw=sat(lip.x),rounding=sat(lip.y),wide=sat(lip.z),smile=clamp(lip.w,-1.,1.);
 float depth=lipFx.y,grit=lipFx.z;
 float smirk=max(0.,-lipFx.w),wave=max(0.,lipFx.w);
 float pout=smoothstep(.4,.97,-smile)*smoothstep(.01,.2,length(lipFx));
 // Size the aperture from the character's landmarks. Rounded vowels pull
 // the corners inward and flatten the smile.
 float span=halfWidth*(.855+.137*smile+.109*wide-.465*rounding+.104*jaw+.045*eye.w);
 span+=halfWidth*lipFx.x*mix(.71,.94,jaw);
 #ifdef PORTRAIT
 span*=mix(1.,expressionFit.x,max(sat(smile),max(grit,jaw)));
 span=max(span,16.*(1.-rounding));
 pout*=.34;
 wave*=.36;
 #endif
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
 #ifdef PORTRAIT
 gap*=expressionFit.y*(.94-.15*depth);
 #endif
 float open=smoothstep(0.,14.,gap);
 #ifdef PORTRAIT
 float arch=pow(f,.92-.42*rounding-.22*depth)*(1.-.1*u);
 #else
 float arch=pow(f,.87-.31*rounding-.19*depth);
 #endif
 float h=gap*arch;
 float upper=.19+.21*rounding+.11*depth;
 line=mix(line,axis-4.*u*u*smile,depth*open);
 float top=line-upper*h-gap*depth*(.14+.13*x*x);
 #ifdef PORTRAIT
 // The cheeks pull the corners up during a laugh. A shout tensions
 // the upper lip across the incisors and drops the corners instead.
 float grin=sat(smile)*expressionFit.z;
 float tension=smoothstep(.22,.87,-smile)*(1.-rounding);
 float arc=axis+(.5+6.8*tension)*u*u-h*(.26+.13*tension)-1.6*tension;
 top=mix(top,arc,open*depth*(1.-rounding));
 // The two corners are on different planes. Keep a shallow bow at the
 // centre and draw the near corner up first, even with the lips together.
 float pull=(2.9+4.*grin)*u*u*(.51+.49*x);
 float seam=axis-pull+u*(smileFit.x+1.6*smirk-.74*mood.w);
 seam+=f*(.42*cos(7.2*u)-.17-.69*u)-h*.19;
 top=mix(top,seam,smoothstep(.06,.58,smile)*(1.-rounding));
 #endif
 float bottom=top+h;
 // Erase the baked smile locally using the original skin on both sides.
 #ifdef PORTRAIT
 // Follow the slant of the original mouth. A fixed vertical sample can
 // drag the nose shadow down through the mouth on a three-quarter face.
 float seamY=slant*clamp(q.x/halfWidth,-1.,1.);
 float localY=q.y-seamY;
 vec3 clear=mix(tex(p-vec2(0.,(localY+9.)/unit)).rgb,tex(p+vec2(0.,(11.-localY)/unit)).rgb,smoothstep(-9.,11.,localY));
 float clean=fade(halfWidth+2.,halfWidth+7.,abs(q.x))*fade(4.,10.,abs(localY));
 #else
 vec3 clear=mix(tex(p-vec2(0.,q.y+18.)).rgb,tex(p+vec2(0.,19.-q.y)).rgb,smoothstep(-18.,19.,q.y));
 float clean=fade(halfWidth+3.6,halfWidth+10.,abs(q.x))*fade(10.,17.,abs(q.y));
 #endif
 rgb=mix(rgb,clear,clean);
 float d=q.y-top,r=q.y-bottom;
 float aa=clamp(fwidth(q.y)*.49,.68,2.65);
 float width=smoothstep(-aa,aa,span-abs(dx));
 float v=sat(d/max(.5,h));
 // The upper lip casts a soft shadow. The tongue stays behind the lower
 // lip in a small opening, and rises into view on a laugh or a shout.
 #ifdef PORTRAIT
 // The teeth sit behind the lip. They show more on a broad grin than
 // during speech. The lower lip picks up reflected light from the cheek.
 float toothy=smoothstep(.14,.49,jaw)*smoothstep(.23,.74,smile)*smileFit.y;
 float rim=min((.18+.58*toothy)*h,(2.1+6.5*toothy)*pow(f,.83));
 float teeth=sat(.31*smoothstep(12.,24.,gap)+1.34*toothy)*(1.-rounding);
 vec3 throat=mix(vec3(.45,.15,.18),vec3(.97,.57,.53),smoothstep(.05,1.06,v));
 throat=mix(throat,vec3(.99,.62,.6),.58*smoothstep(.68-.21*depth,.85,v-.24*u*u));
 throat*=mix(vec3(1.),tint,.16);
 vec3 enamel=vec3(.984,.925,.888)-vec3(.15,.19,.21)*fade(0.,3.6,d);
 enamel*=1.-.32*smoothstep(.43,.97,x);
 teeth*=fade(.65,.96,x);
 throat*=1.-.21*x*x;
 #else
 vec3 throat=mix(vec3(.34,.115,.162),vec3(.765,.345,.391),smoothstep(0.,1.,v));
 throat*=1.-.19*fade(.0,4.3,d)-.1*x*x;
 float tongue=.62-.16*depth+.28*u*u+.036*u;
 vec3 pink=mix(vec3(.845,.385,.442),vec3(1.,.652,.656),v);
 pink+=.14*bell(vec2((u+.32)*7.8,(v-.74)*19.));
 throat=mix(throat,pink,smoothstep(tongue-.055,tongue+.055,v)*smoothstep(5.,20.,gap));
 float teeth=smoothstep(16.,38.,gap)*(.38+.62*max(depth,max(0.,smile)))*(1.-rounding);
 float rim=min(.19*h,4.8*f);
 vec3 enamel=vec3(.998,.944,.92)-vec3(.128,.156,.173)*fade(0.,3.4,d);
 #endif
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
 #ifdef PORTRAIT
 // Ink collects at the corners, fading across the lower lip. Tint the
 // contour with the local complexion so it stays fine in close-up.
 outline*=.64+.18*x;
 edge=mix(edge,rgb,.15*(1.-x));
 rgb*=1.-vec3(.026,.09,.073)*bell(vec2((abs(dx)-span)/3.7,(q.y-top)/2.7));
 #endif
 rgb=mix(rgb,edge,outline);
 float shine=bell(vec2((q.x+2.3)/4.1,(r-4.6)/1.22));
 rgb+=.069*shine;
 #ifdef PORTRAIT
 float activity=max(max(abs(smile-.12),jaw*3.),max(abs(lipFx.x),abs(lipFx.w)));
 rgb=mix(painted,rgb,smoothstep(.03,.38,activity));
 #endif
 return rgb;
}
// Cheek colour, hatch marks and sweat follow the same near/far projection
// as the eyes. The drop slides down as it beads, without crossing the lips.
vec3 cheekArt(vec3 rgb,vec2 q,bool far){
 if(abs(q.x)>2.2||abs(q.y)>2.9)return rgb;
 #ifdef PORTRAIT
 if(!far&&cheekFx.z>.001){
   vec2 v=(q-vec2(-.91,.16+.96*pins.w))*vec2(3.75,1.79);
   v.x*=1.21-.3*v.y;
   rgb=moisture(rgb,v,cheekFx.z);
 }
 #else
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
 #endif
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
 #ifdef PORTRAIT
 if(shouldersFit.w>.5){
  vec4 lens=far?farLens:nearLens;
  float rim=length((p/sizeFit.w-lens.xy)/lens.zw);
  rgb=mix(rgb,painted,smoothstep(.86,.968,rim));
 }
 #else
 if(accessory.x>.5){
  float l=length((p-vec2(504.,394.))/vec2(64.,64.));
  float r=length((p-vec2(663.,369.))/vec2(51.,57.));
  float keep=smoothstep(.81,.938,min(l,r));
  rgb=mix(rgb,painted,keep);
 }
 #endif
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
 #ifdef PAINTED
 rgb=drawnEyes(rgb,far);
 #endif
 if(cheekFx.w>.001){
   float shade=bell((p-cheek-vec2(scale*2.5,-scale*3.22))/vec2(scale*5.9,scale*2.36));
   rgb=mix(rgb,vec3(.15,.19,.43),.49*shade*cheekFx.w);
 }
 #ifdef PAINTED
 rgb=drawnMouth(rgb);
 #else
 rgb=mouth(rgb);
 #endif
 #ifdef PORTRAIT
 if(shouldersFit.w>.5 && glance.z>.001){
   vec4 lens=far?farLens:nearLens;
   vec2 uv=(p/sizeFit.w-lens.xy)/lens.zw;
   float streak=uv.x+.52*uv.y+4.2*glance.x-3.6*glance.y+.25;
   float gleam=fade(.82,.98,length(uv))*exp(-38.*streak*streak);
   rgb=mix(rgb,vec3(.91,.96,1.),.18*gleam*glance.z);
 }
 // Use one wash of colour over the cheekbone, below the lower lid.
 vec2 localCheek=far?vec2(farIris.x+6.,farCurve.y+21.):cheek;
 vec2 offset=p-localCheek;
 offset.y+=offset.x*(far?.24:-.16);
 float blush=bell(offset/vec2(far?34.:42.,21.));
 float warmth=.036*mood.y+.043*nuance.z+.06*mood.z+.13*cheekFx.x;
 rgb=mix(rgb,vec3(.98,.32,.32),warmth*blush);
 #else
 float blush=bell((p-cheek)/vec2(43.,18.))+bell((p-cheek-vec2(152.,-16.))/vec2(29.,16.));
 rgb=mix(rgb,vec3(.988,.282,.285),(.185*mood.y+.095*nuance.z+.109*mood.z)*blush);
 #endif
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
 #ifdef PORTRAIT
 // One continuous screen footprint for the hair, costume and displaced
 // facial samples, including across eyelid and lip branches.
 vec2 pixel=(part==0?p/(sizeFit.xy*sizeFit.w):p)*vec2(textureSize(base,0));
 detail=max(0.,log2(max(length(dFdx(pixel)),length(dFdy(pixel))))-.29);
 if(part!=0){
   // The same mesh casts a soft contact shadow onto the layers below.
   float t=thread.x, id=thread.y, tilt=thread.z;
   vec4 art=texture(base,p);
   if(part==2){
     float level=clamp(max(detail,1.)+1.2+.026*thread.w,1.5,4.5);
     float alpha=textureLod(base,p,level).a*.29*opacity;
     color=vec4(vec3(.12,.074,.15)*alpha,alpha);
   }else{
     float spec=bell(vec2((t-.66-.29*tilt)*12.,0.));
     if(id>2.5 && id<3.5){
       vec2 center=vec2(.242+.026*tilt,.259-.011*tilt);
       spec=bell((p-center)/vec2(.005,.003))*.75;
     }else if(id>3.5){
       spec*=.45;
       art.rgb*=1.+.12*tilt;
     }
     art.rgb+=spec*.19*(1.-art.rgb);
     color=vec4(art.rgb*art.a,art.a)*opacity;
   }
   return;
 }
 if(thread.y>.5){
   // A darker rim, broken longitudinal fibres and a travelling specular
   // band give a card volume as it turns. Split the ends into finer locks.
   float t=thread.x, id=thread.y, twist=thread.w;
   float u=thread.z+.095*sin(8.*t+id)*(1.-thread.z*thread.z);
   float edge=abs(u);
   float aa=clamp(fwidth(u),.035,.95);
   float fibre=sin(16.*u+1.3*sin(5.*t+id))*fade(.12,.49,aa);
   float gloss=bell(vec2((u+.24-.32*twist)*2.,0.));
   float streak=bell(vec2((t-.32-.12*sin(id)-.052*u-.087*twist)*14.,0.));
   float rim=smoothstep(.65,.95,edge);
   vec3 tintLock=mix(hairTone,hairEnds,smoothstep(.36,.94,t)*.97);
   vec3 tone=tintLock*(.77+.23*gloss+.05*fibre-.34*rim);
   tone+=vec3(1.,.93,.88)*(.052*gloss+.21*streak)*(.69+.31*fibre)*(1.-rim);
   float split=fade(.023,.11+.13*aa,abs(u-.28-.14*sin(6.*t+id)));
   float alpha=opacity*smoothstep(0.,.31,t)*fade(.85,1.,t)*fade(1.-aa,1.,edge);
   alpha*=1.-split*smoothstep(.34,.59,t);
   color=vec4(tone*alpha,alpha);
   return;
 }
 vec4 b=tex(p);
 if(b.a<.03)discard;
 b.rgb=face(b.rgb);
 #else
 vec4 b=part==1?dress():tex(p);
 if(b.a<.03)discard;
 if(part==2)b.rgb=face(b.rgb);
 #endif
 b.a=smoothstep(.031,.947,b.a)*opacity;
 color=vec4(b.rgb*b.a*light,b.a);
}
