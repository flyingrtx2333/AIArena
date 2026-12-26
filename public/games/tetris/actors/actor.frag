#version 300 es
precision highp float;
precision highp int;
in vec2 p;
in float light,opacity;
uniform sampler2D base;
uniform int part;
uniform vec4 nuance,eye,mood,lip,extra,pins;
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
 if(u<-.34||u>1.3)return rgb;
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
 if(y<by-46.||y>low+32.)return rgb;
 float delta=-10.3*mood.x+side*5.7*mood.w-18.*side*(x-.5)*mood.z;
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
 float sy=y-up,dy=y-down;
 float rim=smoothstep(-.09,.048,u)*fade(.95,1.1,u);
 float a=(up-high)*smoothstep(high-33.,up-15.,y);
 float b=(down-low)*fade(down+6.,low+26.,y);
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
 vec2 uv=(p-center-offset)/radius/(1.-eye.w*.123+.018*nuance.w-extra.z);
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
 return mix(rest,result,rim*smoothstep(high-36.,high-23.,y));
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
 if(abs(q.x)>54.||abs(q.y)>54.)return rgb;
 float jaw=lip.x,rounding=lip.y,wide=lip.z,smile=lip.w;
 float span=halfWidth*(1.+.246*smile+.14*wide-.433*rounding+.117*jaw+.083*eye.w);
 float ux=(q.x-rounding*1.7)/span;
 float u=clamp(ux,-1.,1.);
 float x=abs(ux);
 float f=max(0.,1.-u*u);
 float lift=3.65+smile*6.61+nuance.z*1.6-3.2*rounding-extra.x*2.;
 float h=jaw*(33.-wide*5.+rounding*3.+eye.w*6.5)*pow(f,.69-rounding*.16);
 float line=slant*u+nuance.x*2.3*u-lift*u*u+.3*sin(3.14159*u);
 float top=line-h*.239;
 float bottom=top+h;
 // Use neighbouring skin to close the original short smile before drawing phonemes.
 vec3 clear=mix(tex(p-vec2(0.,q.y+18.)).rgb,tex(p+vec2(0.,19.-q.y)).rgb,smoothstep(-18.,19.,q.y));
 float clean=fade(halfWidth+3.6,halfWidth+10.,abs(q.x))*fade(10.,17.,abs(q.y));
 rgb=mix(rgb,clear,clean);
 float d=q.y-top,r=q.y-bottom;
 float width=smoothstep(-1.15,.93,(1.-x)*span);
 float v=sat(d/max(.5,h));
 vec3 throat=mix(vec3(.276,.084,.151),vec3(.675,.28,.31),v);
 float tongue=smoothstep(.52,.668,v-.183*u*u);
 throat=mix(throat,mix(vec3(.906,.414,.473),vec3(1.,.631,.637),v),tongue*(1.-.69*rounding));
 float teeth=(1.-rounding)*smoothstep(.18,.45,jaw)*smoothstep(-.69,.8,4.-d-u*u*2.)*fade(.74,.97,x);
 throat=mix(throat,vec3(1.,.945,.932),teeth);
 float inside=smoothstep(-.96,.86,d)*fade(-.8,.99,r)*width;
 rgb=mix(rgb,throat,inside);
 float outline=fade(.23,1.68,abs(d))*(.73+.23*abs(u)+.18*jaw);
 outline=max(outline,fade(.08,1.36,abs(r))*(.32+.51*abs(u)));
 rgb=mix(rgb,edge,outline*width);
 rgb=mix(rgb,edge,.71*bell(vec2((abs(q.x-rounding*1.7)-span+1.2)/1.68,d/1.2)));
 float shine=bell(vec2((q.x+1.7)/2.6,(r-3.98)/.99));
 rgb+=.126*shine;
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
 rgb=mouth(rgb);
 float blush=bell((p-cheek)/vec2(43.,18.))+bell((p-cheek-vec2(152.,-16.))/vec2(29.,16.));
 rgb=mix(rgb,vec3(.988,.282,.285),(.185*mood.y+.095*nuance.z+.109*mood.z)*blush);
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
