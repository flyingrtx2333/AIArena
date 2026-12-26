#version 300 es
precision highp float;
layout(location=0) in vec2 coord;
uniform mat3 chest,neckFrame,skull;
uniform vec3 waist,root,pivot;
uniform vec4 swing,pins,shoulders,camera,lip;
uniform int part;
out vec2 p;
out float light,opacity;
float fade(float a,float b,float v){return 1.-smoothstep(a,b,v);}
float bell(vec2 v){return exp(-dot(v,v));}
#ifdef GPT
 const float width0=1124.;
 const vec2 occiput=vec2(461.,520.);
 const float headScale=.451;
#elif defined(CAST)
 uniform vec4 headFit,bodyFit,backFit,neckFit,prop,accessory;
 #define width0 bodyFit.x
 #define occiput headFit.xy
 #define headScale headFit.z
#else
 const float width0=1122.;
 const vec2 occiput=vec2(515.,499.);
 const float headScale=.498;
#endif
vec3 curtain(){
 #ifdef CAST
 p=mix(vec2(headFit.w,bodyFit.w),vec2(1536.,1024.),coord);
 float a=(p.y-backFit.y)/(1024.-backFit.y);
 vec3 hair=vec3((p.x-backFit.x)*backFit.z+neckFit.y,(p.y-backFit.y)*backFit.w+neckFit.z,-82.);
 #else
 p=mix(vec2(846.,458.),vec2(1422.,1024.),coord);
 float a=(p.y-461.)/559.;
 vec3 hair=vec3((p.x-1135.)*.97-38.,(p.y-461.)*1.11-151.,-82.);
 #ifdef GPT
 hair.x*=.94;
 #endif
 #endif
 float k=smoothstep(.062,.86,a);
 vec3 upper=pivot+skull*(hair+vec3(0.,30.,0.));
 vec3 lower=root+chest*(hair-vec3(0.,52.,0.));
 vec3 pt=mix(upper,lower,k);
 float h=mix(swing.z,swing.w,smoothstep(980.,1280.,p.x));
 pt.x+=k*(147.*h+6.7*sin(1.96*pins.z-6.*a+p.x*.011));
 pt.y+=k*6.*sin(pins.z*2.1+3.3*a+.012*p.x);
 light=.887+.047*k;
 return pt;
}
vec3 costume(){
 #ifdef CAST
 p=mix(vec2(headFit.w,-75.),vec2(1536.,bodyFit.w),coord);
 vec2 v=(p-vec2(width0,neckFit.x))*bodyFit.z;
 #else
 p=mix(vec2(832.,-70.),vec2(1428.,454.),coord);
 vec2 v=p-vec2(width0,0.);
 #endif
 float x=v.x,y=v.y;
 float s=smoothstep(-42.,51.,x);
 float clavicle=mix(shoulders.x,shoulders.y,s)*smoothstep(25.,91.,abs(x));
 float arm=fade(123.,310.,y);
 float hand=bell((v-vec2(80.,341.))/vec2(88.,70.));
 float lift=clavicle*arm;
 v.y-=lift+hand*(shoulders.z*16.+shoulders.w*3.9);
 v.x-=lift*.21*sign(x)+hand*shoulders.z*5.2;
 #ifdef CAST
 // Small wrist impulse lifts the fan around its grip, with a soft fall-off into the sleeve.
 float fan=prop.z*bell((v-vec2(-38.,255.))/vec2(118.,114.));
 v.x+=fan*(320.-y)*(pins.y*.37+.034*sin(3.1*pins.z));
 v.y-=fan*(3.2*sin(3.3*pins.z)+shoulders.z*13.);
 if(accessory.y==11.){
   float scarf=fade(-188.,-86.,x)*fade(121.,214.,y);
   v.y+=scarf*(8.*sin(4.36*pins.z+x*.012)+swing.w*43.);
 }
 #endif
 float z=29.*bell((v-vec2(36.,157.))/vec2(120.,112.))+34.*hand;
 #ifdef GPT
 float wing=smoothstep(139.,202.,abs(x))*fade(205.,333.,y);
 v.x+=wing*sign(x)*(6.*sin(3.54*pins.z)+8.*shoulders.z);
 v.y+=wing*(7.*sin(3.54*pins.z+.8)-.67*clavicle);
 z-=66.*wing;
 #endif
 float sleeve=smoothstep(111.,204.,abs(x))*smoothstep(185.,420.,y);
 v.x+=sleeve*(40.*swing.w+sin(2.46*pins.z+.013*y)*2.6);
 vec3 pt=waist+chest*vec3(v.x,v.y-360.,z);
 // The entire neck is its own link. The lower insertion follows the clavicles.
 float throat=fade(31.,48.,abs(x))*fade(33.,63.,y);
 vec3 link=root+neckFrame*vec3(x,y-52.,0.);
 pt=mix(pt,link,throat);
 float jawline=9.5+skull[2].y*55.+.28*x;
 light=1.-throat*(.07*fade(3.,42.,y)+.09*fade(-3.,17.,y-jawline));
 #ifndef GPT
 light-=.104*throat*fade(17.,44.,y);
 #endif
 return pt;
}
vec3 head(){
 #ifdef CAST
 p=mix(vec2(0.),vec2(headFit.w,1024.),coord);
 #else
 p=mix(vec2(72.,0.),vec2(831.,1024.),coord);
 #endif
 vec2 q=(p-occiput)*headScale;
 // All features use one rigid frame. The relief is fixed at bind time, including cheek and nose.
 vec2 d=q-vec2(21.,-52.);
 float z=67.*sqrt(max(.015,1.-dot(d/vec2(184.,179.),d/vec2(184.,179.))));
 z+=13.*bell((q-vec2(49.,-18.))/vec2(23.,24.));
 float x=p.x,y=p.y;
 #ifdef GPT
 float l=fade(421.,540.,x)*smoothstep(472.,730.,y);
 float r=smoothstep(511.,605.,x)*smoothstep(471.,722.,y);
 float chain=smoothstep(683.,707.,x)*smoothstep(367.,426.,y)*fade(614.,658.,y);
 float curl=fade(104.,146.,y)*fade(78.,134.,abs(x-458.));
 q.x+=chain*swing.y*max(0.,y-366.)*.449;
 q.x-=curl*pins.y*max(0.,131.-y)*.31;
 q.y+=curl*pins.y*(x-464.)*.24;
 light=1.+chain*.057*sin(pins.z*7.+y*.05);
 #elif defined(CAST)
 float l=fade(-46.,-8.,q.x)*smoothstep(3.,119.,q.y);
 float r=smoothstep(47.,89.,q.x)*smoothstep(5.,119.,q.y);
 float side=sign(q.x);
 float pin=smoothstep(72.,124.,abs(q.x-20.))*smoothstep(-41.,24.,q.y)*fade(62.,126.,q.y);
 float crown=fade(-172.,-120.,q.y);
 q.x+=pin*prop.x*(side<0.?swing.x:swing.y)*max(0.,q.y+33.);
 q.x+=prop.y*crown*max(0.,-q.y-135.)*pins.y*.5;
 q.y-=prop.y*crown*pins.y*q.x*.225;
 // Dedicated local flex for paired ears, fins, streamer ends and twin tails.
 float who=accessory.y;
 if(who==5.||who==12.){
   float reach=who==12.?-150.:-130.;
   float hinge=fade(reach-85.,reach,q.y)*smoothstep(12.,66.,abs(q.x+19.));
   float twitch=accessory.z+sin(4.7*pins.z+side*.95)*.035;
   q.x+=hinge*(reach-q.y)*(side*twitch+pins.y*.48);
   q.y+=hinge*side*(q.x+19.-side*61.)*twitch;
 }
 if(who==2.){
   float fin=smoothstep(110.,167.,abs(q.x+18.))*fade(18.,44.,abs(q.y+24.));
   q.y+=fin*(swing.x*33.+accessory.z*44.+4.*sin(pins.z*3.7));
 }
 if(who==8.){
   float tails=smoothstep(73.,115.,abs(q.x+33.))*smoothstep(-132.,34.,q.y);
   q.x+=tails*(q.y+132.)*.71*(q.x<0.?swing.z:swing.w);
 }
 light=1.+pin*.027*sin(pins.z*7.+y*.058);
 #else
 float l=fade(433.,496.,x)*smoothstep(494.,738.,y);
 float r=smoothstep(557.,646.,x)*smoothstep(485.,716.,y);
 float chain=fade(216.,259.,x)*smoothstep(319.,418.,y);
 float other=smoothstep(701.,741.,x)*smoothstep(294.,404.,y);
 float shortPin=fade(19.,35.,abs(x-282.))*smoothstep(305.,402.,y)*fade(464.,512.,y);
 float earring=fade(17.,35.,abs(x-405.))*smoothstep(483.,518.,y)*fade(570.,589.,y);
 q.x+=(chain*swing.x*max(0.,y-325.)+other*swing.y*max(0.,y-304.)+shortPin*pins.x*max(0.,y-295.)+earring*pins.y*max(0.,y-480.))*.46;
 light=1.+(chain+other+shortPin+earring)*.061*sin(pins.z*7.+y*.058);
 #endif
 #ifdef CAST
 float freeEnd=max(0.,q.y)*prop.w;
 #else
 float freeEnd=max(0.,y-495.)*headScale;
 #endif
 q.x+=freeEnd*(l*swing.z+r*swing.w)*.72;
 q.y-=(l*swing.z*swing.z+r*swing.w*swing.w)*freeEnd*.28;
 z+=14.*(l+r);
 // A small jaw hinge is local to the chin. The neck never samples this layer.
 float jaw=smoothstep(6.,36.,q.y)*fade(27.,68.,abs(q.x-38.));
 q.y+=jaw*lip.x*3.2;
 vec3 pt=pivot+skull*vec3(q,z);
 return pt;
}
void main(){
 vec3 pt;
 if(part==0)pt=curtain();else if(part==1)pt=costume();else pt=head();
 float f=1.-pt.z/2110.;
 vec2 pos=camera.xy+pt.xy*vec2(camera.w,1.)*camera.z/f;
 opacity=smoothstep(0.,76.,732.-pos.y);
 gl_Position=vec4((pos/vec2(270.,-366.)+vec2(-1.,1.))*f,0.,f);
}
