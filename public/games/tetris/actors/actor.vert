#version 300 es
precision highp float;
layout(location=0) in vec2 coord;
uniform mat3 chest,neckFrame,skull;
uniform vec3 waist,root,pivot;
uniform vec4 swing,pins,shoulders,camera,lip;
uniform vec4 locks,folds,fabric,gesture;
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
 // Keep the crown fixed. The bottom fans into soft sections that catch up
 // independently, with a little lift as a curl swings away from vertical.
 float u=coord.x;
 float mid=mix(locks.x,locks.y,smoothstep(.28,.71,u));
 float tip=mix(locks.z,locks.w,smoothstep(.24,.69,u));
 float bend=mix(mid,tip,smoothstep(.33,1.,a));
 float strand=sin(29.*u+2.2*a);
 float ripple=3.5*sin(pins.z*2.1-6.8*a+u*9.)+1.65*strand*sin(pins.z*2.8-7.2*a);
 pt.x+=k*(bend*(1.+strand*.105)+ripple);
 pt.y+=k*(3.*sin(pins.z*1.84+3.6*a+u*6.)-.003*bend*bend);
 pt.z+=k*strand*(3.+.16*bend);
 light=.887+.047*k+.013*k*strand*clamp(bend*.08,-1.,1.);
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
 float hand=bell((v-vec2(50.,341.))/vec2(115.,77.));
 float lift=clavicle*arm;
 v.y-=lift+hand*(shoulders.z*15.+shoulders.w*3.9+gesture.y);
 v.x-=lift*.21*sign(x)+hand*(shoulders.z*5.2-gesture.x);
 #ifdef CAST
 // Small wrist impulse lifts the fan around its grip, with a soft fall-off into the sleeve.
 float fan=prop.z*bell((v-vec2(-38.,255.))/vec2(118.,114.));
 v.x+=fan*(320.-y)*(pins.y*.32+.032*sin(3.1*pins.z)-.132*gesture.z);
 v.y-=fan*(3.2*sin(3.3*pins.z)+shoulders.z*13.+gesture.z*9.);
 if(accessory.y==11.){
   float scarf=fade(-188.,-86.,x)*fade(121.,214.,y);
   v.y+=scarf*(7.*sin(4.36*pins.z+x*.012)+folds.z+locks.z*.48);
   v.x+=scarf*.45*fabric.y;
 }else if(accessory.y==6.||accessory.y==12.){
   // Knitted scarf ends are attached to the collar, not the sleeve.
   float scarf=bell((v-vec2(36.,205.))/vec2(50.,106.))*smoothstep(92.,206.,y);
   v.x+=scarf*(.96*fabric.y+2.*sin(pins.z*2.47));
   v.y+=scarf*folds.w*.69;
 }else if(accessory.y==7.){
   float cape=fade(-195.,-76.,x)*smoothstep(94.,318.,y);
   v.x+=cape*(fabric.y*.86-7.*gesture.w);
   v.y+=cape*folds.z;
 }
 #endif
 float z=29.*bell((v-vec2(36.,157.))/vec2(120.,112.))+34.*hand;
 #ifdef GPT
 float wing=smoothstep(139.,202.,abs(x))*fade(205.,333.,y);
 float beat=sin(2.86*pins.z+.004*y)+1.65*gesture.w;
 v.x+=wing*sign(x)*(4.3*beat+folds.x*.47);
 v.y+=wing*(8.*sin(2.86*pins.z+.8)-.67*clavicle-13.*gesture.w+folds.w);
 z-=wing*(67.+13.*beat);
 #endif
 // Pin the collar, bodice and grip. Move the outer drape from shoulder to
 // elbow to hem. Folds compress on the side the hand is travelling toward.
 float loose=smoothstep(68.,185.,abs(x))*smoothstep(92.,232.,y)*(1.-hand*.86);
 float hem=smoothstep(216.,413.,y);
 float elbow=mix(folds.x,folds.y,s);
 float cuff=mix(folds.z,folds.w,s);
 float fall=mix(elbow,cuff,hem);
 float wave=sin(.045*y+.063*abs(x)-.08*fall+.23*fabric.w);
 float pleat=(fall*.29+fabric.x*.21)*wave;
 v.x+=loose*(mix(fabric.x,fabric.y,hem)+sign(x)*(pleat-.39*fall)-.52*gesture.x);
 v.y+=loose*(fall+.47*pleat-.31*gesture.y);
 z+=loose*(pleat*1.64+.39*fall);
 vec3 pt=waist+chest*vec3(v.x,v.y-360.,z);
 // The entire neck is its own link. The lower insertion follows the clavicles.
 float throat=fade(31.,48.,abs(x))*fade(33.,63.,y);
 vec3 link=root+neckFrame*vec3(x,y-52.,0.);
 pt=mix(pt,link,throat);
 float jawline=9.5+skull[2].y*55.+.28*x;
 light=1.+loose*clamp(.008*pleat,-.036,.036)-throat*(.07*fade(3.,42.,y)+.09*fade(-3.,17.,y-jawline));
 #ifndef GPT
 light-=.104*throat*fade(17.,44.,y);
 #endif
 return pt;
}
vec3 head(){
 #ifdef CAST
 // The rear hair can extend under the outer tips of the front hair.
 p=mix(vec2(0.),vec2(headFit.w,accessory.w),coord);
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
   float twitch=accessory.z+.14*gesture.z+sin(4.7*pins.z+side*.95)*.031;
   twitch+=.13*pow(max(0.,cos(pins.z*1.58+side*.54)),24.);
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
 if(who==9.||who==10.){
   float pony=fade(-126.,-84.,q.x)*smoothstep(-192.,-58.,q.y);
   q.x+=pony*locks.x*.76;
   q.y+=pony*(.61*locks.y+gesture.w*5.);
 }else if(who==13.||who==17.||who==4.){
   float ribbon=fade(-117.,-77.,q.x)*smoothstep(-83.,32.,q.y);
   q.x+=ribbon*(.82*locks.x+.11*locks.z);
   q.y+=ribbon*locks.y*.38;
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
 // The middle follows a shorter spring than the ends. Maintain length
 // through a turn and keep the central chin outside the free-hair weights.
 float lengthScale=1.;
 #ifdef CAST
 lengthScale=prop.w;
 if(lengthScale<.5){
   l=fade(-74.,-27.,q.x)*smoothstep(-57.,51.,q.y);
   r=smoothstep(62.,105.,q.x)*smoothstep(-56.,50.,q.y);
 }
 #endif
 float a=smoothstep(-6.,203.,q.y);
 vec2 ends=mix(locks.xy*1.33,swing.zw*161.,a);
 if(lengthScale<.5)ends=locks.xy*1.46;
 float chin=fade(29.,63.,abs(q.x-35.))*fade(28.,59.,q.y);
 float offset=dot(ends,vec2(l,r))*lengthScale*(1.-chin);
 q.x+=offset;
 q.y-=.0029*offset*offset;
 z+=14.*(l+r);
 // Forelock moves from the hairline. Keep the lid and brow region rigid.
 float temples=smoothstep(66.,106.,abs(q.x-23.));
 float fringe=bell((q-vec2(21.,-113.))/vec2(98.,57.))*fade(-87.,-64.,q.y);
 float sideLocks=temples*bell((q-vec2(12.,-35.))/vec2(162.,69.));
 q.x+=fabric.z*(.61*fringe+.51*sideLocks);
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
 // Reserve a transparent gutter for the widest wings, curls and cuffs.
 // Only ease the silhouette as it approaches the edge of its seat.
 float dx=pos.x-camera.x;
 if(abs(dx)>192.)pos.x=camera.x+sign(dx)*(192.+72.*tanh((abs(dx)-192.)/72.));
 opacity=smoothstep(0.,76.,732.-pos.y);
 gl_Position=vec4((pos/vec2(270.,-366.)+vec2(-1.,1.))*f,0.,f);
}
