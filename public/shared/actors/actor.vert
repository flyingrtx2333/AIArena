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
#ifdef PORTRAIT
uniform mat3 headBase,headRest;
uniform vec3 turnFit,wind;
uniform vec4 lips;
layout(location=1) in vec4 weights;
layout(location=2) in vec4 strand;
uniform vec4 sizeFit,jaw,shouldersFit;
uniform vec4 pendants;
uniform vec4 hairRoots[16];
uniform vec4 nearEdge,farEdge,nearLens,farLens;
out vec4 thread;

mat2 turnLock(float a){
 float c=cos(a),s=sin(a);
 return mat2(c,s,-s,c);
}

// Free locks have two articulated segments in the skull's coordinate frame.
// Rotate about the root and then the travelling joint. A gust can take a tip
// across the silhouette without moving the cloth or skin behind it.
vec3 hairCard(vec2 src,vec3 mount,mat3 head){
 vec2 pin=weights.xy, hinge=weights.zw;
 float t=strand.z, id=abs(strand.w);
 float side=step(jaw.x,pin.x);
 float seed=id*2.41+side*1.17;
 float clock=pins.z*(2.21+.24*sin(seed));
 float mid=mix(swing.z,swing.w,side)*164.;
 float end=mix(locks.z,locks.w,side);
 float drag=mix(locks.x,locks.y,side);
 float weight=clamp(92./(length(hinge-pin)+48.),.64,1.13);
 float push=.012*drag+.007*mid+.095*wind.x*sin(clock+seed);
 float flick=.014*end+wind.x*(.12*sin(clock+seed-1.25)+.055*sin(1.67*clock+seed));
 float twist=.48*wind.x*sin(clock+seed-3.2*t)+.024*mid;
 // Wind blowing into the face loses travel as a lock meets the temple.
 float direction=2.*side-1.;
 float resistance=.58+.42*smoothstep(-.14,.16,direction*push);
 float turn=-.25*resistance*tanh(weight*(push+.06*sin(seed-2.4*t))/.28);
 float curl=-.36*resistance*tanh(weight*flick/.4)*smoothstep(.26,.65,t);
 vec2 edge=strand.xy*cos(twist);
 vec2 local=hinge-pin+turnLock(curl)*(src-hinge+edge);
 vec2 center=turnLock(turn)*local;
 // Keep the centre line outside the lashes and spectacle rims. Blend the
 // contact along the strand so the tip can swing back under the cheek.
 vec2 at=center+pin;
 float line=mix(nearEdge.x,farEdge.y,side)/sizeFit.w;
 float rim=mix(nearLens.x-nearLens.z,farLens.x+farLens.z,side);
 float gap=(at.x-mix(line,rim,shouldersFit.w))*direction-11.;
 float contact=fade(13.,39.,abs(at.y-jaw.y))*smoothstep(.0,.28,t);
 center.x+=direction*contact*.5*(sqrt(gap*gap+36.)-gap);
 float z=sin(twist)*length(strand.xy)*sign(strand.w)+t*13.*wind.x*sin(clock+seed);
 thread=vec4(t,id,sign(strand.w),twist+skull[2].x);
 return mount+head*vec3(center*sizeFit.z,z);
}

// Bind in the local frame of the moving head or coat. The mounting point
// receives the same displacement as the illustration, once.
vec3 paintedPart(vec3 mount,mat3 frame){
 float id=strand.w, t=strand.z;
 float side=step(1.5,id);
 vec2 q=weights.zw*sizeFit.z;
 float roll=frame[0].y;
 float z=0.;
 float glint=0.;
 if(id>=10.){
   // Loose front hair, braids and cloth keep their painted silhouette.
   // Curvature propagates down the length, with a fixed seam at the root.
   float wave=pins.z*2.83+id*.83;
   float side=step(jaw.x,weights.x);
   float angle=0.;
   float twist=wind.x*sin(wave-3.2*t);
   if(id<=12. || id==18.){
     float high=mix(locks.x,locks.y,side);
     float mid=mix(swing.z,swing.w,side)*164.;
     float end=mix(locks.z,locks.w,side);
     float drag=mix(high,mid,smoothstep(0.,.63,t));
     drag=mix(drag,end,smoothstep(.51,1.,t));
     float gain=id==11. ? .083 : id==12. ? .105 : id==18. ? .24 : .155;
     float swingOut=gain*(tanh(.079*drag)+.34*twist+.14*wind.x*sin(wave*1.63-5.*t));
     angle=(-.76*roll-swingOut)*smoothstep(.0,.48,t);
     // Long locks brush the raised shoulder. Reduce inward travel and
     // carry part of the lift into the tips without moving the roots.
     float shoulder=mix(shoulders.x,shoulders.y,side)-mix(folds.x,folds.y,side);
     float contact=smoothstep(shouldersFit.y-9.,shouldersFit.y+36.,weights.y+weights.w+.5*shoulder);
     contact*=smoothstep(.22,.8,t);
     angle*=1.-.46*contact*smoothstep(-.02,.09,angle*(2.*side-1.));
     q.y-=contact*.38*shoulder;
     // A temple braid can lift away from the cheek, but the brow limits
     // inward travel. Hair ties below the ears have no such constraint.
     if(id==18. && weights.y<jaw.y){
       if(abs(weights.x-jaw.x)<.45*jaw.z)angle=max(angle,-.04*smoothstep(0.,.6,t));
       else angle*=.74*smoothstep(.18,.62,t);
     }
     z=12.*t*(.63+.37*twist);
   }else if(id==13. || id==14. || id==23. || id==24.){
     // Paired ribbons separate at the ends. Stiffer woven cloth responds
     // to the shoulder lift as well as the air moving past it.
     float gain=id==14. ? .16 : id==13. ? .24 : id==24. ? .18 : .115;
     float push=id<20. ? locks.z*.06 : fabric.y*.12-.063*folds.w+.035*wind.y;
     angle=(-.46*roll+gain*(.67*twist-.52*tanh(push)+.24*wind.x*sin(1.47*wave-4.*t)))*smoothstep(.0,.55,t);
     z=t*(12.+7.*twist);
   }else if(id==19.){
     // Glasses chain. Both ends are supported, with slack at the bend.
     angle=(pendants.x-roll)*.43*sin(3.141593*t);
     z=4.*sin(3.141593*t)*twist;
   }else{
     float a=id==15. || id==17. ? pendants.x : id==16. ? pendants.y
       : id==20. || id==22. ? pendants.z : pendants.w;
     float gain=id==25. ? .7 : id==20. ? .83 : 1.;
     angle=gain*(a-roll);
     if(id==17. || id==20. || id==21.){
       angle+=smoothstep(.36,1.,t)*(.042*twist-.22*angle);
     }
     z=3.*t*twist;
   }
   q=turnLock(angle)*q;
   glint=angle+.16*t*twist;
 }else if(id>3.5 && id<5.5){
   // The knotted ends of the headband fly in the same wind. Drag delays
   // the long, heavier tail. Rotate the successive folds from tip to root.
   float longTail=id-4.;
   float wave=pins.z*3.35-.71*longTail;
   float a=.12*wind.x*sin(wave)+.09*tanh(swing.z*18.)-.44*roll;
   float b=.19*wind.x*sin(wave-1.53)+.09*tanh(locks.z*.08);
   float c=wind.x*(.27*sin(wave-2.76)+.055*cos(1.65*wave));
   vec2 mid=mix(vec2(-37.,0.),vec2(-33.,33.),longTail);
   vec2 edge=mix(vec2(-71.,8.),vec2(-86.,60.),longTail);
   q=edge+turnLock(c*smoothstep(.46,.82,t))*(q-edge);
   q=mid+turnLock(b*smoothstep(.15,.47,t))*(q-mid);
   q=turnLock(a*smoothstep(0.,.27,t))*q;
   z=16.*sin(wave-3.4*t)*t;
   glint=.49*sin(wave-4.*t);
 }else if(id>2.5){
   // Rigid glass, a hinged earring and three pendants on the coat.
   float angle=pendants.x-roll;
   if(id>5.5){
     angle=pendants[int(id)-6]-roll;
     vec2 hinge=vec2(0.,id<6.5 ? 34. : id<7.5 ? 21. : 86.);
     float flutter=.05*sin(pins.z*4.1+id-1.8*t)-.27*angle;
     if(id<8.5)q=hinge+turnLock(flutter*smoothstep(.0,21.,q.y-hinge.y))*(q-hinge);
     z=3.*t*cos(pins.z*3.4+id);
   }
   q=turnLock(angle)*q;
   glint=angle;
 }else{
   float wave=pins.z*2.75+side*1.46;
   float high=mix(locks.x,locks.y,side);
   float middle=mix(swing.z,swing.w,side)*164.;
   float end=mix(locks.z,locks.w,side);
   float a=-.69*roll-.099*tanh(high*.088)-.033*wind.x*sin(wave);
   float b=-.12*tanh((middle-.43*high)*.065)-.035*wind.x*sin(wave-1.3);
   float c=-.16*tanh((end-.43*middle)*.06)-.07*wind.x*sin(wave-2.2);
   // Knots at the collar, shoulder and the curl. Apply the tip first.
   vec2 neck=mix(vec2(11.,67.),vec2(-7.,58.),side);
   vec2 curl=mix(vec2(-6.,144.),vec2(33.,122.),side);
   q=curl+turnLock(c*smoothstep(.5,.82,t))*(q-curl);
   q=neck+turnLock(b*smoothstep(.16,.48,t))*(q-neck);
   q=turnLock(a)*q;
   z=t*(11.+7.*cos(wave-3.*t))+.06*q.x*t;
   glint=.31*sin(wave-3.4*t)+a;
 }
 p=coord;
 thread=vec4(t,id,glint,z);
 light=1.;
 vec3 pos=mount+frame*vec3(q,z);
 if(id==19.){
   // The far end of the chain rests on the collar as the head turns.
   vec2 end=vec2(676.,610.)*(sizeFit.y/1448.);
   vec3 tip=mount+frame*vec3((end-weights.xy)*sizeFit.z,0.);
   vec2 n=(end-vec2(shouldersFit.x,180.))*sizeFit.z;
   vec3 collar=root+neckFrame*vec3(n.x,n.y-74.,21.);
   pos+=smoothstep(.12,1.,t)*(collar-tip);
 }
 if(part==2)pos.xy+=vec2(2.2,3.2)+vec2(.08,.16)*z;
 return pos;
}

vec3 portrait(){
 bool card=part==0 && abs(strand.w)>.5;
 vec2 src=part==0 && !card ? coord*sizeFit.xy : weights.xy;
 p=src*sizeFit.w;
 thread=vec4(0.);
 vec2 face=(src-jaw.xy)/jaw.zw;
 float skin=weights.x,lock=weights.y,sleeve=weights.w;
 bool coatPart=part!=0 && ((strand.w>=7. && strand.w<=9.) || strand.w>=20.);
 if(coatPart){lock=strand.x;sleeve=strand.y;}
 float side=smoothstep(-.27,.27,face.x);
 // The painted mesh carries travel and the transverse component of a lock.
 float travel=part==0?weights.z:strand.x;
 float horizontal=part==0?strand.x:strand.y;
 if(card){
   vec4 binding=hairRoots[int(abs(strand.w))-1];
   skin=binding.x;
   lock=binding.y;
   sleeve=0.;
   travel=binding.z;
   horizontal=binding.w;
 }
 float rootBend=mix(locks.x,locks.y,side);
 float middle=mix(swing.z,swing.w,side)*164.;
 float tip=mix(locks.z,locks.w,side);
 float lengthwise=clamp((src.y-jaw.y+43.)/155.,0.,1.);
 float flow=mix(rootBend,middle,smoothstep(.0,.61,lengthwise));
 flow=mix(flow,tip,smoothstep(.51,1.,lengthwise));
 // A wave travels from root to tip. A sideways tail lifts across its
 // length instead of stretching straight out from the attachment.
 float phase=pins.z*2.87+face.x*2.15-face.y*1.48+.045*wind.z;
 float ripple=wind.x*(sin(phase)+.46*sin(phase*1.47+face.x));
 float bend=(travel-.32*horizontal)*29.*tanh((flow+3.75*ripple)/29.);
 float rise=horizontal*(.65*middle+2.6*ripple)+travel*2.6*wind.x*cos(phase);
 float depth=travel*(5.*ripple-.24*flow);
 vec2 v=(src-vec2(shouldersFit.x,180.))*sizeFit.z;
 float bangs=bell((face-vec2(-.22,-.72))/vec2(.91,.47))*fade(-.4,-.17,face.y);
 // The portrait already contains perspective. Keep the eyes, temples
 // and glasses on one plane, rolling off gently towards the outer hair.
 float relief=67.-32.*smoothstep(.52,2.25,dot(face,face))+3.*bangs;
 // The mandible drops back as the jaw opens. A smile raises the cheek
 // pads under the eyes, with the corners pulling towards the cheekbones.
 float hinge=bell((face-vec2(.03,.88))/vec2(.50,.22))*lip.x;
 float liftCheek=bell((vec2(abs(face.x),face.y)-vec2(.42,.34))/vec2(.26,.18))*max(0.,lip.w);
 float lower=smoothstep(.15,.42,face.y);
 vec2 muscle=lower*vec2(1.3*face.x*liftCheek,3.1*hinge-1.35*liftCheek);
 // Rotate around the ear line, not the portrait's origin in the chest.
 // Preserve pre-turn depth for projection. Otherwise the crown approaches
 // the camera much faster than the jaw and stretches the painted face.
 mat3 head=skull;
 head[0].z=headBase[0].z;
 head[1].z=headBase[1].z;
 head[2].z=headBase[2].z;
 vec2 ear=(jaw.xy-vec2(shouldersFit.x,175.))*sizeFit.z;
 vec3 origin=pivot+(headBase[1]-head[1])*ear.y+(headBase[0]-headRest[0])*ear.x;
 origin.z=pivot.z;
 vec3 headPoint=origin+head*vec3(v+muscle,relief-1.8*lower*hinge);
 // A shallow curved shell gives the nearer cheek more travel than the
 // receding temple. Only apply the difference on turns, never on a nod.
 float axis=(lips.x/sizeFit.w-jaw.x)/jaw.z;
 float temple=smoothstep(.55,1.45,abs(face.x))*fade(.52,1.45,abs(face.y));
 float ridge=bell((face-vec2(axis+.06,.35))/vec2(.25,.23));
 float chin=bell((face-vec2(axis,.81))/vec2(.49,.27));
 headPoint.xy+=(headRest[2].xy-headBase[2].xy)*dot(turnFit,vec3(-temple,ridge,chin));
 vec3 offset=vec3(bend,rise-.0038*bend*bend,depth);
 if(part!=0 && !coatPart)return paintedPart(headPoint+head*offset,head);
 float throat=bell((src-vec2(jaw.x,jaw.y+jaw.w))/vec2(45.,42.));
 vec3 neckPoint=root+neckFrame*vec3(v.x,v.y-74.,21.);
 // The neckline follows the clavicles. The sleeve lags a shoulder lift,
 // folds across its width and settles towards the hem under gravity.
 float lateral=smoothstep(-74.,74.,v.x);
 float shoulder=mix(shoulders.x,shoulders.y,lateral);
 float hem=smoothstep(shouldersFit.z,350.,src.y);
 float elbow=mix(folds.x,folds.y,lateral),cuff=mix(folds.z,folds.w,lateral);
 float drag=mix(elbow,cuff,hem);
 float loose=sleeve+.41*hem*(1.-lock)*(1.-sleeve);
 float fold=sin(.082*v.x+.033*v.y-.075*drag+.05*fabric.w);
 float pleat=fold*(2.8+.38*drag);
 float lift=shoulder*smoothstep(42.,136.,abs(v.x))*(1.-.46*hem);
 v.y+=loose*(drag+.36*pleat-gesture.y*.32)-lift;
 v.x+=loose*(mix(fabric.x,fabric.y,hem)+pleat*.46-gesture.x*.36)-lift*.22*sign(v.x);
 float z=36.*bell(vec2(v.x/193.,(v.y-215.)/161.))+pleat*loose-29.*sleeve;
 vec3 outfit=waist+chest*vec3(v.x,v.y-382.,z);
 vec3 body=mix(outfit,neckPoint,throat*(1.-lock));
 if(coatPart)return paintedPart(body,chest);
 // Bend in the local bone frame after skinning. The inverse pendulum
 // arc shortens the vertical reach as the ends swing out.
 vec3 hair=mix(chest*offset,head*offset,skin);
 light=1.+.014*loose*pleat-.023*throat*(1.-skin)+.026*travel*ripple;
 vec3 pos=mix(body,headPoint,skin)+hair;
 if(card)return hairCard(coord*sizeFit.xy,pos,head);
 return pos;
}
#else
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
#endif
void main(){
 #ifdef PORTRAIT
 vec3 pt=portrait();
 #else
 vec3 pt;
 if(part==0)pt=curtain();else if(part==1)pt=costume();else pt=head();
 #endif
 float f=1.-pt.z/2110.;
 vec2 pos=camera.xy+pt.xy*vec2(camera.w,1.)*camera.z/f;
 // Reserve a transparent gutter for the widest wings, curls and cuffs.
 // Only ease the silhouette as it approaches the edge of its seat.
 float dx=pos.x-camera.x;
 if(abs(dx)>192.)pos.x=camera.x+sign(dx)*(192.+72.*tanh((abs(dx)-192.)/72.));
 #ifdef PORTRAIT
 // Atlas coordinates are unrelated to the portrait's lower edge. Long
 // braids must fade at the same height as the costume underneath.
 float row=part==0 ? coord.y : (weights.y+weights.w)/sizeFit.y;
 opacity=smoothstep(0.,.15,1.-row);
 #else
 opacity=smoothstep(0.,76.,732.-pos.y);
 #endif
 gl_Position=vec4((pos/vec2(270.,-366.)+vec2(-1.,1.))*f,0.,f);
}
