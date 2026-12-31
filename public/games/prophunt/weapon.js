import * as T from '/three.module.min.js'
import {RoundedBoxGeometry} from './addons.min.js'
import {mergeGeometries} from './addons.min.js'

// Original optical tagger. Local muzzle faces -Z. The same body is used for the
// first-person viewmodel and carried in world space by the search party.
export async function tagger(scene){
 const loader=new T.TextureLoader()
 const [map,normalMap,arm]=await Promise.all(['color','normal','arm'].map(n=>loader.loadAsync('./props/metal_plate_02_'+n+'.jpg')))
 map.colorSpace=T.SRGBColorSpace
 for(const t of [map,normalMap,arm])t.anisotropy=8
 function surface(r,g,b,metalness=.68,roughness=.82){
  return new T.MeshStandardMaterial({map,normalMap,aoMap:arm,roughnessMap:arm,normalScale:new T.Vector2(.47,.47),color:new T.Color(r,g,b),metalness,roughness})
 }
 const graphite=surface(.71,.92,1.12),black=surface(.255,.31,.37,.32,.85),gunmetal=surface(1.43,1.65,1.85),silver=surface(4.1,4.5,4.9,.84,.57),brass=surface(6.6,2.76,.19,.36),white=surface(8.8,8.8,8.1,.42),grip=surface(.38,.3,.21,.03,1)
 const led=new T.MeshBasicMaterial({color:0x83ffff,toneMapped:false}),hot=new T.MeshBasicMaterial({color:0xff663e})
 const batches=new Map(),root=new T.Group()
 function add(m,g,x,y,z,ax=0,ay=0,az=0){
  g.rotateX(ax);g.rotateY(ay);g.rotateZ(az);g.translate(x,y,z)
  if(!batches.has(m))batches.set(m,[])
  batches.get(m).push(g.index?g.toNonIndexed():g)
 }
 function body(m,x,y,z,w,h,d,r=.004,rx=0,ry=0,rz=0){add(m,new RoundedBoxGeometry(w,h,d,1,r),x,y,z,rx,ry,rz)}
 function tube(m,x,y,z,r,d,sides=24,axis='z'){
  add(m,new T.CylinderGeometry(r,r,d,sides),x,y,z,axis==='z'?Math.PI/2:0,0,axis==='x'?Math.PI/2:0)
 }
 function bolt(x,y,z){
  tube(black,x,y,z,.0068,.004,12,'x');tube(silver,x-.002,y,z,.0048,.004,6,'x');tube(black,x-.0045,y,z,.0021,.001,6,'x')
 }
 body(black,0,-.033,-.126,.079,.102,.235,.01)
 body(graphite,0,0,-.204,.088,.082,.393,.009)
 body(gunmetal,0,-.012,-.352,.084,.117,.122,.014)
 body(brass,0,0,-.447,.095,.1,.177,.016)
 body(black,0,-.002,-.554,.086,.089,.05,.009)
 body(black,0,-.134,-.24,.048,.163,.082,.008,-.19)
 for(let i=-2;i<=2;i++)body(graphite,-.024,-.123,-.24+i*.013,.006,.098,.006,.002,-.19)
 body(black,0,-.11,-.063,.047,.144,.06,.01,-.36)
 // Compensator, knurled rings and the exposed optical barrel.
 tube(gunmetal,0,0,-.61,.032,.12)
 tube(black,0,0,-.697,.043,.114)
 for(let i=0;i<8;i++)tube(i===4?brass:graphite,0,0,-.65-i*.012,.045,.006)
 tube(silver,0,0,-.764,.039,.019)
 tube(black,0,0,-.774,.029,.006)
 for(let i=0;i<6;i++){
  body(black,-.047,.01,-.401-.021*i,.005,.043,.012,.002,-.3)
  body(graphite,-.05,.01,-.401-.021*i,.002,.035,.007,.001,-.3)
 }
 body(black,0,.042,-.265,.052,.023,.525)
 for(let k=0;k<31;k++)body(k%3?graphite:gunmetal,0,.057,-.017-k*.016,.069,.01,.009,.001)
 body(black,0,.073,-.264,.082,.027,.129)
 body(gunmetal,0,.091,-.264,.081,.017,.105)
 for(const s of [-1,1]){
  body(black,s*.038,.126,-.264,.012,.076,.048,.004,0,0,s*.07)
  body(brass,s*.038,.151,-.264,.013,.008,.049,.001)
  tube(black,s*.052,.093,-.253,.018,.035,28,'x')
  tube(silver,s*.07,.093,-.253,.015,.004,24,'x')
  tube(black,s*.072,.093,-.253,.009,.004,6,'x')
 }
 body(black,0,.163,-.264,.083,.011,.051)
 for(const side of [-1,1]){
   for(let j=0;j<5;j++)body(gunmetal,side*.039,.115+j*.006,-.239,.009,.002,.002,.0006)
   for(let k of [-.282,-.245])bolt(-.045,.145,k)
   tube(gunmetal,side*.031,.092,-.207,.006,.005,6)
   tube(black,side*.031,.092,-.204,.003,.003,6)
   body(led,side*.031,.084,-.197,.008,.003,.005,.00075)
  }
  body(gunmetal,0,.16,-.237,.06,.004,.005,.001)
  body(graphite,0,.077,-.193,.079,.02,.014)
  for(let j=-4;j<=4;j++)body(silver,j*.007,.079,-.185,.001,j%2?.004:.009,.001,.00031)
  body(led,0,.119,-.24,.0025,.0025,.002)
 body(graphite,0,.074,-.123,.058,.033,.031)
 for(const k of [-1,1])body(led,k*.018,.077,-.106,.004,.007,.002)
 body(brass,-.044,-.018,-.137,.006,.062,.199)
 body(black,-.048,-.016,-.143,.004,.044,.175)
 for(let i=0;i<5;i++)body(i<4?led:hot,-.051,-.011,-.186-i*.008,.002,.016,.004,.001,.25)
 for(let z of [-.04,-.238,-.31,-.39,-.522])for(let y of [-.024,.018])bolt(-.049,y,z)
 body(black,0,0,-.029,.098,.117,.067,.015)
 for(let i=0;i<3;i++)body(silver,-.048,.012,-.268-i*.011,.004,.023,.005,.001,.36)
 // Screen-printed data plate on a recessed panel.
 const label=document.createElement('canvas');label.width=512;label.height=160
 const c=label.getContext('2d')
 c.fillStyle='#14191d';c.fillRect(0,0,512,160);c.fillStyle='#eee6da'
 c.font='bold italic 96px Helvetica';c.fillText('VX / 07',16,94)
 c.font='bold 24px monospace';c.fillText('SPECTRAL   SYSTEMS    0427',21,136)
 for(let i=0;i<23;i++)c.fillRect(351+i*6,21,i%3+1,72)
 const t=new T.CanvasTexture(label);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8
 add(new T.MeshStandardMaterial({map:t}),new T.PlaneGeometry(.115,.037),-.0503,-.016,-.116,0,-Math.PI/2)
 // Protective foregrip, wiring and raised friction ribs.
 body(black,0,-.066,-.451,.076,.044,.152)
 for(let j=0;j<9;j++)body(grip,0,-.069,-.393-j*.014,.085,.047,.009,.003)
 tube(black,-.058,.009,-.492,.022,.154)
 tube(brass,-.058,.009,-.549,.024,.013)
 tube(gunmetal,-.058,.009,-.426,.023,.021)
 tube(led,-.058,.009,-.414,.012,.003)
 for(let i=0;i<7;i++)body(graphite,-.078,.009,-.502+i*.009,.008,.013,.005)
 function flush(group){
  for(const [m,gs] of batches){
   const mesh=new T.Mesh(mergeGeometries(gs),m);mesh.castShadow=mesh.receiveShadow=true
   group.add(mesh)
   for(const g of gs)g.dispose()
  }
  batches.clear()
 }
 flush(root)
 const third=root.clone()
 const glove=new T.Group()
 body(grip,-.053,-.085,-.433,.087,.108,.134,.031,0,0,-.23)
 for(let j=0;j<4;j++){
  body(black,-.079,-.073,-.394-j*.027,.047,.064,.026,.011,.07,0,.26)
  body(graphite,-.101,-.068,-.394-j*.027,.009,.023,.022,.004,0,0,.27)
 }
 body(grip,-.101,-.097,-.398,.049,.053,.116,.019,.41,.45)
 body(black,-.161,-.178,-.382,.106,.134,.136,.028,0,0,-.59)
 body(grip,-.249,-.261,-.356,.153,.287,.157,.032,.13,-.19,-.81)
 for(let i=0;i<4;i++)body(black,-.134-.009*i,-.134-.01*i,-.388,.107,.008,.14,.003,0,0,-.74)
 flush(glove)
 root.add(glove)
 const view=new T.Scene(),cam=new T.PerspectiveCamera(57,1,.02,3)
 view.environment=scene.environment;view.environmentIntensity=1.4
 const sun=new T.DirectionalLight(0xffe5b2,3.1);sun.position.set(-4,6,2)
 const edge=new T.DirectionalLight(0x99d6ff,2.2);edge.position.set(4,2,-3)
 view.add(root,sun,edge,new T.HemisphereLight(0xd6e7ff,0xb2a48a,.9))
 const flash=new T.PointLight(0xff9849,0,1.7)
 flash.position.set(0,0,-.795);root.add(flash)
 const spark=new T.Mesh(new T.IcosahedronGeometry(.043,1),new T.MeshBasicMaterial({color:new T.Color(5,2,.4)}))
 spark.position.z=-.828;root.add(spark)
 return {
  third,
  draw(gl,camera,a,t,since,zoom,shade){
    view.environment=scene.environment
    view.environmentIntensity=shade?.64:1.16
    const kick=Math.exp(-since*18),reload=Math.sin(Math.PI*a.reload/1.52)
    const sway=Math.sin(a.path*3.1)*.006*(1-zoom)
    cam.aspect=camera.aspect;cam.updateProjectionMatrix()
    root.position.set((.211+sway)*Math.min(1,cam.aspect)*(1-zoom),-.22+zoom*.101+Math.sin(t*2)*.002-reload*.09+Math.abs(sway),-.149+kick*.065-reload*.061)
    root.rotation.set(.044*(1-zoom)+kick*.07+reload*.35,.175*(1-zoom)+reload*.29,-.059*(1-zoom)-reload*.76)
    flash.intensity=kick*.54;spark.visible=since<.065;spark.scale.set(.65,.64,2.45)
    sun.intensity=shade?2.24:4.33
    gl.autoClear=false;gl.clearDepth();gl.render(view,cam);gl.autoClear=true
  }
 }
}
