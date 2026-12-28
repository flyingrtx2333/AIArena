// Original poster plates for the three cases. Run with node tools/web/mystery-art.cjs.
// Draw the ink and paper grain once at export, leave only the light and weather live.
const { chromium } = require('playwright')
const fs = require('node:fs')
const folder = require('node:path').resolve(__dirname, '../../public/games/mystery')

function draw(key) {
  const canvas = document.createElement('canvas')
  const W = canvas.width = 2240, H = canvas.height = 1260
  const c = canvas.getContext('2d', { willReadFrequently:true })
  c.scale(W/1600, H/900)
  let seed = 694
  const rand = (max=1,min=0) => min+(max-min)*((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const path = (d,col) => { c.fillStyle=col; c.fill(new Path2D(d)) }
  const box = (x,y,w,h,col) => { c.fillStyle=col; c.fillRect(x,y,w,h) }
  const dot = (x,y,r,col) => { c.fillStyle=col; c.beginPath(); c.arc(x,y,r,0,7); c.fill() }
  const stroke = (d,col,w=1) => { c.lineWidth=w; c.strokeStyle=col; c.stroke(new Path2D(d)) }
  const line = (x,y,X,Y,col,w=1) => stroke('M'+x+' '+y+'L'+X+' '+Y,col,w)
  const fill = (g,colors) => { colors.forEach((col,i)=>g.addColorStop(i/(colors.length-1),col));return g }
  const ramp = (y,h,...colors) => fill(c.createLinearGradient(0,y,0,y+h),colors)
  const glow = (x,y,r,col) => {
    const g=c.createRadialGradient(x,y,0,x,y,r)
    fill(g,[col,col.slice(0,7)+'00'])
    box(x-r,y-r,2*r,2*r,g)
  }
  const at=(x,y,s,fn)=>{ c.save();c.translate(x,y);c.scale(s,s);fn();c.restore() }
  const fog = key==='fog', rail=key==='rail', snow=key==='snow'
  const ink = rail?'#150f18':snow?'#0b1728':'#081a22'
  const fire = '#ffd591'
  const sun = rail?'#ffcc73':snow?'#ffefe0':'#ffe7ae'
  const field = Float32Array.from({length:65536},()=>rand())
  function noise(x,y) {
    const X = Math.floor(x), Y = Math.floor(y)
    const u=x-X,v=y-Y,i=(Y*256+X)&65535
    const a=u*u*(3-2*u),b=v*v*(3-2*v)
    const p=field[i],q=field[(i+1)&65535],r=field[(i+256)&65535],s=field[(i+257)&65535]
    return (p+(q-p)*a)*(1-b)+(r+(s-r)*a)*b
  }
  function cloud(x,y) {
    let v=0,w=.54
    for(let j=0;j<7;j++) { v+=noise(x,y)*w;x*=2.06;y*=2.07;w*=.48 }
    return v
  }
  const sky = fog ? ['#030f1b','#104457','#5e9999','#f1bf85'] :
    rail ? ['#170f23','#7b3340','#ff8651','#ffd699'] : ['#0b1b37','#295785','#dbb8bc','#f6d7ae']
  box(0,0,1600,900,ramp(0,584,...sky))
  glow(1120,345,490,snow?'#eddcff70':rail?'#ffb132a0':'#77e2de88')
  for(let i=0;i<650;i++) dot(rand(1600),rand(400),rand(1.15,.15),'#fff5ce99')
  const mx=rail?1214:snow?1030:1090, my=rail?313:snow?292:312, radius=rail?155:snow?99:166
  glow(mx,my,radius*1.6,sun+'94')
  dot(mx,my,radius,ramp(my-radius,radius*2,sun,rail?'#ffae58':snow?'#ffd6ad':'#efab66'))
  const cloudscape=c.getImageData(0,0,W,Math.floor(H*.68))
  const a=cloudscape.data
  for(let k=0;k<a.length;k+=4) {
    const x=(k/4%W)*1600/W,y=Math.floor(k/4/W)*900/H
    const u=cloud(x/262,y/105+x*.0011)
    const v=cloud((x+251)/482,(y+u*100)/82)
    const e=Math.hypot(x-mx,y-my)/radius
    const edge=Math.min(1,Math.max(0,e-.8))
    const f=(v-.51)*7.5
    let opacity=Math.min(1,Math.max(0,f+.2+edge*.6))*Math.min(1,Math.max(0,e*.52))*.8
    const z=(u-.4)*38
    for(let j=0;j<3;j++) {
      const dark=rail?[54,26,38]:snow?[43,63,101]:[9,41,55]
      a[k+j]=a[k+j]*(1-opacity)+(dark[j]+Math.max(0,1-f)*63+y/8)*opacity+z
    }
  }
  c.putImageData(cloudscape,0,0)
  function torn(points,scale=1) {
    const chain=[]
    function cut(x,y,X,Y,depth) {
      const d=Math.hypot(X-x,Y-y)
      if(depth<1||d<3) return chain.push([x,y])
      const skew=rand(.12,-.12)*scale
      const hx=(x+X)/2+(Y-y)*skew,hy=(y+Y)/2-(X-x)*skew
      cut(x,y,hx,hy,depth-1);cut(hx,hy,X,Y,depth-1)
    }
    points.slice(1).forEach((p,i)=>cut(...points[i],...p,7))
    return 'M'+chain.concat([points.at(-1)]).map(pair=>pair.join(' ')).join('L')
  }
  function ridge(top,color,h=920,k=1) {
    const d=torn(top,k)+'L'+top.at(-1)[0]+' '+h+'H'+top[0][0]+'Z'
    path(d,color)
    return d
  }
  function fir(x,y,h,col,frost=false) {
    line(x,y,x,y-h,col,h*.017)
    for(let n=0;n<14;n++) {
      const b=y-h+n*h*.066,w=h*(n+1)*.011*rand(1.35,.6)
      for(const sign of [-1,1]){
        const p=x+sign*w,q=b+h*rand(.16,.08)
        path('M'+x+' '+b+'L'+p+' '+q+'l'+(-w*sign*.4)+' '+(-h*.018)+'l'+(w*sign*.27)+' '+(h*.043)+'L'+x+' '+(q-h*.03),col)
        if(frost && sign<0) line(x,b+3,p,q,'#b2d4f2a1',h*.009)
      }
    }
  }
  function forest(y,col,h) {
    for(let x=0;x<1640;x+=rand(8,2)) fir(x,y+noise(x/128,13)*61,rand(h,10),col)
  }
  function mountain(x,y,w,h,col,light) {
    const tip=[x,y],right=[x+w*.55,y+h*.67]
    ridge([[x-w,y+h],tip,right,[x+w,y+h]],col,y+h+65)
    path(torn([tip,[x-w*.64,y+h*.54],[x-w*.82,y+h*.83],[x-w*.28,y+h*.36],
      [x-w*.38,y+h*.74],[x-w*.19,y+h*.43],[x-w*.1,y+h*.51],[x-w*.08,y+h*.21],
      [x+w*.05,y+h*.32],[x+w*.05,y+h*.15],right],1.3)+'Z',light)
  }
  function cabin(x,y,s,lit,snowCap=false) {
    at(x,y,s,()=>{
      box(-44,-50,84,50,ink)
      path('M-45 -50L-13 -84L11 -50V0H-45Z',lit)
      box(17,-88,8,28,ink)
      path('M-54 -46L-15 -86H21L50 -46H6L-15 -76L-43 -46Z',ink)
      stroke('M-54 -46L-15 -86H21L50 -46',snowCap?'#c0d9ea':'#e9aa67',snowCap?5:1)
      for(let j=0;j<4;j++){
        const X=-36+j*20
        box(X,-36,10,18,'#081524')
        box(X+1,-35,7,14,rand()>.78?'#a75d2c':fire)
        glow(X+5,-28,25,'#ff7b3066')
        box(X+4,-35,1.4,14,ink);box(X,-29,10,1.4,ink)
      }
      box(-19,-58,6,10,fire)
      box(-20,-18,12,19,ink)
    })
  }
  function figure(x,y,s) {
    at(x,y,s,()=>{
      path('M-8 0L-10 -34L-6 -45H8L7 -28L12 -2L19 2H6L0 -25L-3 3L-13 3Z',ink)
      path('M-9 -68L-17 -64L-22 -34L-17 -32L-13 -47L-22 -19L-3 -22L6 -17L21 -22L13 -51L19 -38L22 -40L12 -66L6 -69L10 -76L-13 -74Z',ink)
      path('M-5 -70L-8 -84L-17 -87L-8 -89L-6 -98L8 -98L10 -89L19 -86L8 -84L8 -75L5 -72Z',ink)
      path('M-12 -74L8 -73L-8 -68Q-36 -58 -41 -67L-68 -61Q-57 -72 -36 -73Z','#a53128')
      stroke('M-16 -87L-8 -89L-6 -98H8M-22 -34L-17 -64L-9 -68M-22 -19L-15 -42',sun,1.2)
    })
  }
  if(fog) {
    ridge([[0,218],[315,298],[442,425],[565,390],[702,456],[814,438],[873,483],[964,497],[1056,555]],'#365d69')
    ridge([[0,295],[224,362],[346,332],[492,483],[690,464],[808,524],[904,520],[964,553]],'#193b49')
    ridge([[1244,558],[1358,460],[1430,452],[1522,362],[1600,317]],'#355764')
    for(let i=0;i<9;i++) {
      const x=rand(1480,665),y=rand(300,115)
      at(x,y,rand(1,.34),()=>path('M-25 -9Q-12 -9 0 0Q10 -12 21 -8Q7 -6 0 5Z',ink))
    }
    box(0,544,1600,360,ramp(544,220,'#36767e','#0c364b','#071a29'))
    for(let i=0;i<6500;i++) {
      const x=rand(1600),z=rand()**1.6,y=544+z*260
      const sheen=Math.abs(x-1040)<rand(100,20)+z*180
      line(x,y,x+rand(8+z*65,1),y+rand(1),sheen?'#ffcc8ca3':rand()>.6?'#8ec5c06b':'#09233496',rand(1.4+z*3,.5))
    }
    // Small fishing craft and masts across the light on the water.
    for(const [x,y,s] of [[737,556,.43],[974,571,.7],[657,581,.8]]) at(x,y,s,()=>{
      path('M-40 -13L31 -10L45 -18L33 0H-26Z M-17 -29H5V-11H-17Z',ink)
      stroke('M-3 -14V-72L32 -15M-3 -65L-32 -14',ink,1.6); box(-11,-25,9,5,fire)
      line(-5,4,32,4,ink,2)
    })
    const cliff=ridge([[929,609],[1004,552],[1023,504],[1095,477],[1160,460],[1227,450],[1340,500],[1430,490],[1600,373]],ink,672,1.2)
    c.save(); c.clip(new Path2D(cliff))
    for(let i=0;i<320;i++){
      const x=rand(1600,990),y=rand(620,432)
      path(torn([[x,y],[x+rand(39),y-rand(16)],[x-rand(55),y+rand(130)]])+'Z',rand()>.4?'#36707540':'#030d1c6b')
    }
    c.restore()
    ridge([[909,607],[946,587],[992,590],[1023,553],[1126,536],[1190,499],[1310,481],[1438,518],[1600,396]],'#0a1822',668)
    for(let i=0;i<9;i++) cabin(1219+i*29,rand(490,468)+i*3,rand(.68,.31),'#754537')
    cabin(1108,486,.69,'#8c522d')
    cabin(1244,469,.92,'#985d35')
    // Tapered masonry and cast-iron gallery.
    at(1170,238,1,()=>{
      const tower=fill(c.createLinearGradient(-49,0,49,0),['#a86a38','#f8d187','#a77046','#213642','#101d27'])
      path('M-26 32H26L48 232H-48Z',tower)
      for(let i=0;i<27;i++){
        const y=41+i*7,w=26+(y-32)*.107
        line(-w,y,w,y,'#2019224d',1)
        for(let j=-1;j<3;j++)line(j*14-i%2*8,y,j*14-i%2*8,y+6,'#21182335')
      }
      for(let i=0;i<3;i++){
        const x=-7+i*5,y=65+i*50
        box(x-3,y-2,12,22,'#f9d893')
        box(x-2,y-2,11,20,ink);box(x,y,5,13,i===1?fire:'#102530')
      }
      path('M-38 22H38L31 34H-31Z M-33 37H33V42H-33Z M-51 230H51V217H-51Z M-12 229V192Q-4 179 5 192V229Z',ink)
      box(-25,-19,50,40,'#ffa535')
      path('M-32 -17L-22 -22Q-13 -36 0 -38Q16 -35 22 -22L30 -17Z',ink)
      line(0,-36,0,-69,ink,2);dot(0,-65,2.6,ink)
      for(let x=-36;x<=36;x+=9)line(x,5,x,22,ink,1.7)
      for(const x of [-25,-14,14,25])box(x,-18,3,39,ink)
      for(const y of [5,12,20])box(-38,y,76,2.4,ink)
      glow(0,0,83,'#ff9e2188');glow(0,0,32,'#ffedab')
      dot(0,0,7,'#ffffed')
    })
    for(let i=0;i<10;i++) {
      const x=1004+i*11,y=528-i*4
      line(x,y-13,x,y+3,ink,2);line(x,y-10,x+11,y-14,ink)
    }
    // Harbour wall, breaking foam, foreground promontory.
    ridge([[910,607],[1042,593],[1144,576],[1277,596],[1388,539],[1600,482]],ink,930)
    ridge([[795,679],[911,629],[1003,639],[1118,614],[1265,629],[1390,564],[1600,514]],'#07131c')
    ridge([[0,433],[514,560],[646,628],[727,603],[795,622],[840,601],[864,607],[906,593],[973,730],[1600,799]],ink)
    figure(863,603,.87)
    for(let i=0;i<430;i++){
      const x=rand(1600,1280),y=751-(x-1280)*.53+rand(24)
      line(x,y,x+rand(35,-20),y-rand(108,11),'#061017',rand(6,1))
    }
  }
  if(rail){
    mountain(884,222,345,332,'#743f47','#bc6950')
    mountain(1476,193,425,354,'#542c3a','#a05146')
    ridge([[0,253],[732,453],[943,366],[1082,525],[1412,463],[1600,194]],'#371e2c')
    forest(491,'#271c27',128)
    ridge([[0,590],[640,551],[1440,529],[1600,479]],'#1d1721')
    for(let i=0;i<30;i++){
      const x=rand(1570,700),y=rand(900,543)
      stroke('M'+x+' '+y+'l88 -5','#f97c3838',rand(5))
    }
    // Rails converge at the curve beyond the pass.
    for(let i=0;i<20;i++){
      const z=(i/18)**2,y=535+z*360
      line(1282-990*z,y,1570-398*z,y-24,'#0f101b',2+z*18)
    }
    for(const x of [1090,1200]) {
      line(x,555,x-690,920,ink,10)
      line(x-4,554,x-700,915,'#ffaf62',2.5)
    }
    for(let i=0;i<7;i++){
      const s=1-i*.12,x=781+520*(1-s),y=601-(1-s)*92
      at(x,y,s,()=>{
        box(-5,-255,10,255,ink)
        for(const a of [-249,-226,-191]){
          box(-34,a,68,5,ink);box(-25,a-6,5,8,ink);box(20,a-6,5,8,ink)
        }
      })
    }
    for(const y of [349,373,405]) stroke('M510 '+(y-52)+' Q646 '+(y+31)+' 781 '+y+' q31 34 62 20 t55 20 l65 21',ink,2)
    // Lacquered sleeper carriages on a curve.
    for(let i=12;i>0;i--) {
      const x=1241+430*(1-.87**i),s=.87**i
      at(x,535,s,()=>{
        box(0,-149,88,138,'#311724')
        path('M0 -145L5 -161H83L87 -146Z',ink)
        line(6,-141,83,-141,fire,2)
        for(let j=0;j<4;j++){
          box(9+18*j,-130,15,49,rand()>.4?'#fa994a':'#cd5326')
          box(9+18*j,-120,15,4,ink)
          line(9+18*j,-131,9+18*j,-80,fire,2)
        }
        box(2,-71,85,9,'#982720')
        dot(17,-17,18,ink);dot(70,-17,18,ink)
      })
    }
    // Smoke plume layers cut across the setting sun.
    for(let i=0;i<550;i++){
      const t=rand(),x=1158+t*470,y=300-(1-Math.exp(-t*6))*156+Math.sin(t*14)*23
      dot(x+rand(25,-25),y+rand(83,-47)*t,rand(66,9)*(.4+1.6*t),'#39203218')
    }
    path('M1149 441L1294 378L1337 380L1337 488L1203 526L1136 527Z','#391f24')
    path('M1212 463V340L1296 363V455Z M1206 339L1219 324L1304 348L1306 367Z',ink)
    for(let i=0;i<3;i++) {
      box(1238+19*i,357+i*5,13,43,'#ffaf57')
      box(1238+19*i,364+i*5,14,2,ink)
    }
    stroke('M1211 339L1220 325L1304 349M1222 341L1294 361',fire,2)
    for(let j=0;j<5;j++){
      dot(1100+43*j,505-4*j,41-j*2,ink)
      dot(1100+43*j,505-4*j,34-j*2,'#9b4224')
      for(let z=0;z<7;z++){
        const dx=Math.cos(z*.45)*(33-j*2),dy=Math.sin(z*.45)*(33-j*2)
        line(1100+43*j-dx,505-4*j-dy,1100+43*j+dx,505-4*j+dy,ink,6)
      }
    }
    line(1113,510,1289,492,ink,14);line(1113,509,1289,491,'#e59855',2)
    path('M1130 383L1141 318H1131V303H1189V318H1179L1184 383Z M1196 358V331L1207 319L1220 331V354Z',ink)
    box(1131,304,58,3,fire)
    path('M1106 357L1204 366L1238 445H1104Z',ink)
    for(let i=6;i>=0;i--){
      dot(1109+i*16,418-i*2,77-i*5,'#ca6b3e')
      dot(1110+i*16,420-i*2,77-i*5,ink)
    }
    for(const r of [66,56,36]) {
      dot(1110,420,r,'#89402b');dot(1110,420,r-2,ink)
    }
    for(let k=0;k<18;k++)dot(1110+61*Math.cos(k*.349),420+61*Math.sin(k*.349),2,'#bc683f')
    path('M1024 466H1205V494H1024ZM1054 491L1176 489L1162 548L989 568Z',ink)
    for(let i=0;i<10;i++)line(1056+12*i,499,1007+16*i,555-i*1.6,'#a54023',3)
    line(1025,473,1200,473,'#c53720',6)
    for(const x of [1048,1181]) {
      dot(x,486,9,fire);glow(x,486,64,'#f74816ba')
    }
    dot(1110,380,19,'#cf7134');dot(1110,380,15,'#fff9d6')
    glow(1110,380,98,'#ffa633b9')
    for(let i=0;i<230;i++) {
      const x=rand(1450,1130)
      dot(x,rand(550,511),rand(37),'#ffe2ae0c')
    }
    ridge([[0,350],[590,537],[785,584],[910,640],[960,766],[1640,820]],ink)
    figure(876,630,1.26)
    for(let i=0;i<450;i++){
      const x=rand(1600,1100),y=rand(850,585)
      line(x,y,x+rand(77),y-rand(31),rand()>.45?'#fd6e423d':ink,rand(5))
    }
  }
  if(snow) {
    mountain(1295,149,415,421,'#486285','#eccbbf')
    mountain(940,194,340,318,'#4a6a8a','#ffdfcf')
    mountain(1518,262,442,372,'#304663','#a8b4ce')
    mountain(620,222,418,435,'#233e5e','#9aaac8')
    mountain(1030,331,360,265,'#344f6c','#a5bfd5')
    forest(488,'#263f56',131)
    ridge([[0,476],[634,520],[1027,501],[1302,487],[1600,524]],'#7596b4')
    forest(547,'#142c44',102)
    ridge([[0,676],[775,615],[1112,540],[1436,532],[1600,472]],ramp(483,285,'#c4d6e9','#476998','#132540'))
    const x=1251
    for(const end of [1010,1142,1370,1466]) line(x,249,end,516,'#25324d',1)
    for(let j=0;j<17;j++){
      const y=170+j*21,w=3+j*2
      for(const d of [-1,1]) {
        line(x-d*w,y,x+d*(w+2),y+21,ink,1.5)
        line(x-d*w,y,x-d*(w+2),y+21,ink,3)
        line(x-w,y,x+w,y,ink,2)
        if(j%3===1)line(x-w*1.3-9,y,x+w*1.3+9,y,ink,4)
      }
    }
    line(x,145,x,175,ink,3);dot(x,148,5,'#ff4624');glow(x,148,31,'#ff5343c9')
    for(let i=0;i<27;i++){
      const x=rand(1460,930)
      fir(x,rand(543,495),rand(110,47),ink,true)
    }
    cabin(1242,530,.98,'#39455b',true)
    cabin(1106,539,.88,'#233849',true)
    cabin(1164,536,1.46,'#394358',true)
    glow(1130,505,124,'#ffaf5c80')
    ridge([[0,519],[540,577],[911,606],[1167,537],[1372,567],[1600,472]],ramp(537,190,'#d5e2ea','#6684ad','#162938'),904,.36)
    path(torn([[1179,539],[1128,573],[1115,605],[893,642],[719,769],[658,911],[860,901],[940,685],[1162,612],[1152,568],[1187,539]],.42),'#486589')
    for(let i=0;i<53;i++){
      const x=rand(1600)
      if(x<758||x>1340) fir(x,703+rand(35),rand(377,140),ink,true)
    }
    ridge([[0,550],[652,661],[825,704],[1144,685],[1428,634],[1600,581]],'#0d2339')
    figure(960,642,.93)
    for(let i=0;i<3500;i++){
      dot(rand(1600),rand(850),rand()**3*2.8,'#e3f7ff97')
    }
  }
  const vignette=c.createLinearGradient(0,0,1600,0)
  for(const [t,opacity] of [[0,.94],[.24,.81],[.44,.44],[.6,.02],[.87,.03],[1,.36]]) vignette.addColorStop(t,'rgba(3,11,18,'+opacity+')')
  box(0,0,1600,900,vignette)
  box(0,560,1600,340,ramp(560,335,'#07101500','#071015af','#071015'))
  const im=c.getImageData(0,0,W,H),d=im.data
  for(let k=0;k<d.length;k+=4) {
    const y=k/(4*W),x=(k/4)%W
    const grain=(rand()+rand()-1)*Math.min(27,6+d[k+1]*.19)+2*Math.sin(.97*x+.65*y)
    for(let j=0;j<3;j++) d[k+j]+=grain
  }
  c.putImageData(im,0,0)
  const webp = surface=>surface.toDataURL('image/webp',.84).split(',')[1]
  const out = { [key+'.webp']:webp(canvas) }
  if (fog) {
    const beam = fill(c.createLinearGradient(512,235,1170,235),['#fff0c800','#fff0c846','#ffedb9a8'])
    path('M512 144L1170 236L1170 240L512 355Z',beam)
    for (const [file,width,height] of [['../../game-previews/mystery.webp',576,360],['../../shared/room-mystery.webp',840,496]]) {
      const small=document.createElement('canvas')
      small.width=width
      small.height=height
      const ctx=small.getContext('2d')
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(canvas,535,0,W-535,(W-535)*height/width,0,0,width,height)
      out[file]=webp(small)
    }
  }
  return out
}

async function render() {
  const browser=await chromium.launch({channel:'chrome'})
  try {
    const page=await browser.newPage()
    for (const key of ['fog','rail','snow']) {
      const plates = await page.evaluate(draw,key)
      for(const [name,image] of Object.entries(plates))
        fs.writeFileSync(folder+'/'+name,Buffer.from(image,'base64'))
    }
  } finally { await browser.close() }
}
render().catch(err=>{ console.error(err);process.exitCode=1 })
