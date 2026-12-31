import * as T from '/three.module.min.js'
import {OrbitControls} from './addons.min.js'
import {layout,forms,titles,exhibitionSeed} from './maps.js'
import {Match,hz,prep,limit,mag,wrap,clamp,enter} from './game.js'
import {scenery} from './scenery.js'
import {squad} from './actors.js'
import {tagger} from './weapon.js'
import {lighting} from './light.js'
import {poseAt,frameBudget} from './presentation.js'
import {townShadows} from './shadows.js'
import {narrowPhase} from './precision.js'

const el=id=>document.getElementById(id),arg=new URL(location.href).searchParams
const id=Object.hasOwn(titles,arg.get('map'))?arg.get('map'):'borgo',map=layout(id)
const views=map.town?{
 avenue:['钟楼街',[20.92,1.68,25.33],[19.36,6.32,6],62],
 arcade:['东拱廊',[32.9,2.57,17.51],[34.7,4.65,9.8],62],
 wash:['洗衣巷',[10.78,1.78,26],[11.87,3.73,16.36],67]
}:{}
const seed=Number(arg.get('seed'))||exhibitionSeed[id]
const screen=el('world'),V=(...a)=>new T.Vector3(...a),scene=new T.Scene(),cam=new T.PerspectiveCamera(59,16/9,.047,120)
const gl=new T.WebGLRenderer({canvas:screen,powerPreference:'high-performance',antialias:true})
gl.shadowMap.enabled=true;gl.shadowMap.type=T.PCFShadowMap
gl.toneMapping=T.ACESFilmicToneMapping;gl.toneMappingExposure=map.town?1:map.port?1.06:1.11
gl.shadowMap.autoUpdate=false;gl.info.autoReset=false
const orbit=new OrbitControls(cam,screen)
orbit.enabled=false;orbit.minDistance=.64;orbit.maxDistance=50;orbit.maxPolarAngle=1.56
const positions=()=>[0,1,2,3].map(()=>V())
let pipeline,stage,gun,rigs,precise,mode='auto',dirty=true,paused=arg.has('paused'),speed=1
let current,tape,who=-1,time=0,past=0,lag=0,low=innerWidth<740||arg.has('fast'),lastVoice=-1
let ultra=arg.has('ultra')&&!low
let auto=!low&&!ultra,scale=1,budget=frameBudget()
const looks=[{},{}],point=positions(),keys=new Set(),press={},joy={x:0,z:0}
let yaw=0,pitch=0,shooting=false,ads=false,zoom=0,drag
let ctx,on=false
const nowText=t=>'00:'+String(Math.max(0,Math.floor(t))).padStart(2,'0')
const clock=t=>t>=60?'01:00':nowText(t)
const name=i=>(i<2?'躲藏':'搜捕')+' 0'+(i%2+1)
function resize(){
 const dpi=ultra?Math.min(2,3840/screen.clientWidth,2160/screen.clientHeight):
   Math.min(devicePixelRatio,1920/screen.clientWidth,1680/screen.clientHeight)*(auto?scale:low?.72:1)
 const w=Math.round(screen.clientWidth*dpi),h=Math.round(screen.clientHeight*dpi)
 cam.aspect=w/h;cam.updateProjectionMatrix()
 gl.setSize(w,h,false);pipeline.resize(w,h);dirty=true
 el('quality').textContent=auto?'自动':ultra?'超清':low?'流畅':'精细'
}
function tone(freq,length,level,type='sine',end=freq){
 if(!on||!ctx)return
 const now=ctx.currentTime,o=ctx.createOscillator(),g=ctx.createGain()
 o.type=type;o.frequency.setValueAtTime(freq,now);o.frequency.exponentialRampToValueAtTime(end,now+length)
 g.gain.setValueAtTime(level,now);g.gain.exponentialRampToValueAtTime(.0001,now+length)
 o.connect(g);g.connect(ctx.destination);o.start();o.stop(now+length)
}
function sound(e){
 if(e.kind==='shot'){tone(175,.17,.092,'sawtooth',28);tone(1485,.075,.038,'square',163);if(e.victim!=null)tone(880,.164,.041,'sine',1568)}
 if(e.kind==='whistle')tone(950,.58,.061,'sine',1970)
 if(e.kind==='morph')tone(610,.12,.046,'triangle',284)
 if(e.kind==='open'||e.kind==='end')tone(330,.75,.084,'triangle',990)
}
function change(m){
 mode=m;el('camera').value=m
 orbit.enabled=m==='free';orbit.update();dirty=true
}
function controls(){
 const k=code=>+keys.has(code)
 const front=k('KeyW')-k('KeyS')-joy.z,side=k('KeyD')-k('KeyA')+joy.x
 yaw+=.058*(k('ArrowLeft')-k('ArrowRight'));pitch=clamp(pitch+.04*(k('ArrowUp')-k('ArrowDown')),-1.36,1.36)
 const u={dx:Math.sin(yaw)*front-Math.cos(yaw)*side,dz:Math.cos(yaw)*front+Math.sin(yaw)*side,yaw,pitch,direct:true,fire:shooting,...press}
 for(const k in press)delete press[k]
 return {[who]:u}
}
function release(){keys.clear();shooting=ads=false;joy.x=joy.z=0;drag=null;for(const k in press)delete press[k]}
function viewControls(){
 const live=who!==-1
 for(const k of ['join','watch'])el(k).hidden=live
 for(const k of ['controls','player','mobile','leave'])el(k).hidden=!live
 el('trace').hidden=true;el('result').hidden=true;el('map').disabled=live
 el('keys').textContent=who===0?'WASD 移动　空格 跳跃　Q / 1–6 拟物　F 锁定':'WASD 移动　空格 跳跃　左键 标记　右键 瞄准　R 换弹'
 el('tap').textContent=who===0?'变身':'标记';el('alt').textContent=who===0?'锁定':'换弹'
}
function join(i,fresh=true){
 past=performance.now()
 const s=fresh?seed:current?.seed||seed
 current=new Match(id,s,precise)
 tape=current.tape();who=i;time=0;lag=0;paused=false;speed=1;lastVoice=-1;zoom=0
 release();yaw=current.actors[i].yaw;pitch=i===0?-.24:map.town?.124:-.087
 viewControls();change(i===0?'0':'fps2')
 // Reveal the new role and its preparation mask before the first animation tick.
 hud(tape.frames[0],i===2?2:-1,null)
 if(matchMedia('(pointer:fine)').matches)screen.requestPointerLock?.()?.catch(()=>{})
}
function watch(record){
 who=-1;tape=record;current=null;zoom=0;time=0;past=performance.now();lastVoice=-1
 el('timebar').max=(tape.frames.length-1)/hz
 el('duration').textContent=clock(Math.ceil(+el('timebar').max))
 el('marks').replaceChildren()
 for(const e of tape.events.filter(e=>e.kind==='out'||e.kind==='open')){
   const mark=document.createElement('i');mark.style.left=100*e.t/el('timebar').max+'%';el('marks').append(mark)
 }
 el('speed').textContent=speed+'×'
 release();document.exitPointerLock?.();viewControls();change('auto')
}
function review(){
 const record=current?.tape()||tape
 paused=false;watch(record)
}
function end(){
 document.exitPointerLock?.();release()
 el('result').hidden=false
 const hiding=current.winner==='hide'
 el('outcome').textContent=hiding?'躲藏方胜利':'搜捕方胜利'
 el('reason').textContent=(hiding?time>=limit?'搜索超时':'搜捕方体力耗尽':'所有伪装者已被识破')+' · '+clock(time)
 el('result').querySelector('strong').style.color=hiding?'var(--blue)':'var(--red)'
}
function leaving(){
 if(current?.winner){review();return}
 watch(demo);paused=false
}
function nextForm(){
 if(who===0)press.form=(map.pool.indexOf(current.actors[0].skin)+1)%map.pool.length
}
function toggle(){
 if(who>=0)return
 if(time>=(tape.frames.length-1)/hz){time=0;lastVoice=-1}
 paused=!paused;dirty=true
}
function notice(message){
 const box=el('trace')
 box.textContent=message;box.hidden=false
 setTimeout(()=>{if(box.textContent===message)box.hidden=true},3200)
}
function input(){
 window.addEventListener('resize',resize)
 el('quality').onclick=()=>{
  scale=1;budget=frameBudget()
  if(auto){auto=false;low=true}
  else if(low)low=false
  else if(!ultra&&innerWidth>=1024&&gl.capabilities.maxTextureSize>=4096)ultra=true
  else{ultra=false;low=innerWidth<740;auto=!low}
  resize()
 }
 el('map').value=id;el('map').onchange=e=>{location.search='?map='+e.target.value}
 for(const [key,[name]] of Object.entries(views))el('camera').add(new Option(name,key))
 el('camera').onchange=e=>change(e.target.value)
 el('timebar').oninput=e=>{paused=true;time=+e.target.value;lastVoice=time;dirty=true}
 el('speed').onclick=()=>{speed=speed===2?.5:speed*2;el('speed').textContent=speed+'×'}
 el('play').onclick=toggle
 el('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.body.requestFullscreen?.()
 el('audio').onclick=()=>{
  ctx??=new AudioContext();ctx.resume();on=!on
  el('audio').setAttribute('aria-pressed',on)
  el('soundPath').setAttribute('d',on?'M16 8q4 4 0 8M19 5q7 7 0 14':'M17 10l5 5m0-5-5 5')
  if(on)tone(635,.23,.065,'sine',975)
 }
 el('seek').onclick=()=>join(2);el('hide').onclick=()=>join(0)
 el('leave').onclick=leaving;el('review').onclick=review
 el('again').onclick=()=>join(who);el('swap').onclick=()=>join(2-who,false)
 el('save').onclick=()=>{
  const link=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(tape)],{type:'application/json'}))
  link.href=u;link.download='prop-'+id+'-'+tape.seed+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(u),3000)
 }
 el('open').onclick=()=>el('file').click()
 el('file').onchange=async e=>{
  try{
   const f=e.target.files[0];if(!f||f.size>8000000)throw Error()
   const data=JSON.parse(await f.text())
   if(data.id!==id){notice('请先切换到对应地图再读入回放');return}
   if(data.version!==1||!Array.isArray(data.frames)||data.frames.length<1||data.frames.length>hz*limit+1||!Array.isArray(data.events)||data.events.length>600)throw Error()
   for(const frame of data.frames)if(!Array.isArray(frame)||frame.length!==4||frame.some((a,i)=>a.id!==i||(i<2?!map.pool.includes(a.skin):a.skin!==null)||!['x','y','z','pitch','yaw','hp','speed','path','cool','reload','ammo'].every(k=>Number.isFinite(a[k]))))throw Error()
   if(data.events.some(e=>typeof e.kind!=='string'||!Number.isFinite(e.t)||!Number.isInteger(e.by)||e.by>3||e.by< -1||e.kind==='shot'&&(![2,3].includes(e.by)||!['x','y','z'].every(k=>Number.isFinite(e.end[k])))))throw Error()
   watch(data);paused=false
  }catch{notice('回放文件无法识别')}
  finally{e.target.value=''}
 }
 window.onkeydown=e=>{
  if(e.code==='Escape'){document.body.classList.remove('clean');return}
  if(e.code==='KeyH'&&who===-1)document.body.classList.toggle('clean')
  if(e.repeat)return
  if(e.code==='Space'){
   e.preventDefault()
   if(who===-1)toggle();else press.jump=true
  }
  if(who===-1)return
  keys.add(e.code)
  if(e.code==='KeyQ')nextForm()
  if(e.code==='KeyF')press.lock=true
  if(e.code==='KeyR')press.reload=true
  if(/^Digit[1-6]$/.test(e.code))press.form=+e.code.slice(-1)-1
 }
 window.onkeyup=e=>keys.delete(e.code)
 window.addEventListener('blur',release)
 const look=(x,y,rate)=>{yaw-=x*rate;pitch=clamp(pitch-y*rate,-1.36,1.36)}
 document.addEventListener('mousemove',e=>{if(document.pointerLockElement===screen&&who>=0)look(e.movementX,e.movementY,ads?.00125:.0023)})
 screen.oncontextmenu=e=>e.preventDefault()
 screen.onpointerdown=e=>{
  if(who<0){
   if(mode!=='free')change('free')
   return
  }
  if(e.pointerType==='mouse'){
    if(!document.pointerLockElement)screen.requestPointerLock?.()?.catch(()=>{})
    if(!e.button)shooting=press.fire=true
    if(e.button===2)ads=true
  }
  drag={id:e.pointerId,x:e.clientX,y:e.clientY}
  if(e.pointerType!=='mouse'&&!document.pointerLockElement)screen.setPointerCapture(e.pointerId)
 }
 screen.onpointermove=e=>{
  if(!document.pointerLockElement&&drag?.id===e.pointerId){
   look(e.clientX-drag.x,e.clientY-drag.y,.005)
   drag.x=e.clientX;drag.y=e.clientY
  }
 }
 window.addEventListener('pointerup',e=>{if(e.pointerType==='mouse'){if(!e.button)shooting=false;if(e.button===2)ads=false}if(e.pointerId===drag?.id)drag=null})
 const pad=el('pad')
 function stick(e){
   const b=pad.getBoundingClientRect()
   joy.x=clamp((e.clientX-b.left-b.width/2)/42,-1,1);joy.z=clamp((e.clientY-b.top-b.height/2)/42,-1,1)
   pad.firstChild.style.transform='translate('+joy.x*33+'px,'+joy.z*33+'px)'
 }
 pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);stick(e)}
 pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))stick(e)}
 pad.onlostpointercapture=()=>{joy.x=joy.z=0;pad.firstChild.style.transform=''}
 el('jump').onpointerdown=()=>press.jump=true
 el('alt').onpointerdown=()=>who===0?press.lock=true:press.reload=true
 el('tap').onpointerdown=e=>{el('tap').setPointerCapture(e.pointerId);if(who===0)nextForm();else shooting=press.fire=true}
 el('tap').onlostpointercapture=()=>shooting=false
 orbit.addEventListener('change',()=>dirty=true)
}
const sample=(t,live)=>poseAt(tape.frames,t,live)
const sight=V(),follow=V(),origin=V()
const cover=map.solid.slice()
if(map.port)for(const o of map.solid){
 if(o.kind==='stall')cover.push({...o,y:1.03,h:2,d:1.5})
 if(o.kind==='garden')cover.push({...o,y:1,h:4,w:.63,d:.63})
 if(o.kind==='hall')cover.push({...o,z:o.z+(o.z<12?3:-3),d:2.7,y:3.96,h:2})
}
function followPoint(a,lookYaw,angle,dist){
 const y=a.skin?forms[a.skin][2]*.62:1.26
 origin.set(a.x,a.y+y,a.z)
 follow.set(-Math.sin(lookYaw)*Math.cos(angle),-Math.sin(angle),-Math.cos(lookYaw)*Math.cos(angle))
 let d=dist
 for(const o of cover)d=Math.min(d,enter(o,origin,follow,d)-.18)
 for(const k of ['x','z']){
   const n=follow[k]
   if(Math.abs(n)>.001)d=Math.min(d,((n>0?(k==='x'?map.w-.33:map.d-.33):.33)-origin[k])/n)
 }
 if(d<1.16){
   follow.y=Math.max(.45,follow.y)
   follow.normalize()
   origin.y+=Math.min(1.08,1.2-d)
   d=dist
   for(const o of cover)d=Math.min(d,enter(o,origin,follow,d)-.165)
   for(const k of ['x','z'])if(Math.abs(follow[k])>.001)d=Math.min(d,((follow[k]>0?(k==='x'?map.w-.26:map.d-.26):.26)-origin[k])/follow[k])
 }
 cam.position.copy(origin).addScaledVector(follow,Math.max(.15,d))
 cam.position.y=Math.max((map.ground?.(cam.position.z)??0)+.27,cam.position.y)
 sight.set(a.x,a.y+y,a.z).addScaledVector(follow,-.4)
}
let observed=''
function camera(units){
 const a=cam.aspect
 let fp=false,i=who,fov=57,dist=4.6
 let fixed
 const setView=key=>{
  const [title,at,aim,field]=views[key]
  cam.position.set(...at);sight.set(...aim);fov=field;fixed=title
 }
 if(current&&units[who].hp===0)i=who+1
 if(!current){
  if(mode==='free'){observed='自由镜头';return -1}
  if(mode==='auto'){
   if(time<3.7){
    const s=time/3.7
    if(map.town){cam.position.set(20.91-s*1.21,1.68+s*.2,25.33-s*2.74);sight.set(19.36+s*.64,6.317+s*.19,6);fov=62}
    else if(map.port){cam.position.set(9.84+s*1.35,1.66+s*.25,14.74-s*.8);sight.set(16,2.08,9.43)}
    else{cam.position.set(4.38+s*1.55,1.75+s*.31,9.86+s);sight.set(15,2.2,13.7)}
   }else if(time<prep)i=time<6.1?0:1
   else {
    const action=tape.events.find(e=>e.kind==='shot'&&e.victim!=null&&e.t>=time-.65&&e.t<time+2.8)
    i=action?.by??(Math.floor((time-prep)/5.8)%2+2)
    if(units[i].hp<=0)i=5-i
    fp=!!action||Math.floor((time-prep)/4)%3===1
    // Use the archway angle only for an actual southbound crossing.
    if(map.town&&!action&&units.some(u=>!u.skin&&u.hp&&u.x>32.28&&u.x<35.86&&u.z>7.81&&u.z<13.98&&Math.cos(u.yaw)>.39)){
     i=-1;fp=false;setView('arcade')
    }
   }
  }else if(Object.hasOwn(views,mode)){
   setView(mode)
  }else if(mode==='map'){
   cam.position.set(map.w/2,Math.max(map.d*1.18,map.w*1.12/a),map.d/2+.025);sight.set(map.w/2,0,map.d/2);fov=57
  }else{
   fp=mode.startsWith('fps');i=Number(mode.replace('fps',''))
   if(!units[i]?.hp&&units[i^1]?.hp)i^=1
  }
 }else fp=i>=2

 if(i>=0){
  const u=units[i]
  observed=name(i)+(u.skin?'  ·  '+forms[u.skin][0]:fp?'  ·  第一人称':'  ·  跟随')
  if(fp){
   fov=67-zoom*23
   const y=current&&i===who?yaw:u.yaw,p=current&&i===who?pitch:u.pitch
   cam.position.set(u.x,u.y+1.55,u.z)
   sight.set(Math.sin(y)*Math.cos(p),Math.sin(p),Math.cos(y)*Math.cos(p)).multiplyScalar(8).add(cam.position)
  }else{
   let y=u.yaw,p=-.23
   if(current&&i===who){y=yaw;p=clamp(pitch,-1.22,.126)}
   else if(u.skin){y=Math.atan2(map.w/2-u.x,map.d/2-u.z)+.3;p=-.36;dist=3.5}
   else {
    const old=sample(Math.max(0,time-.32))[i]
    y=old.yaw+wrap(y-old.yaw)*.33
    p=-.21;dist=4.35
   }
   followPoint(u,y,p,dist)
  }
 }else observed=fixed||(mode==='map'?'全场俯瞰':titles[id]+'  ·  本地对战')
 cam.fov=fov+(a<1&&mode!=='map'?13:0)
 cam.updateProjectionMatrix();cam.lookAt(sight);orbit.target.copy(sight)
 return fp?i:-1
}
function label(id,value){
 const node=el(id),s=String(value)
 if(node.textContent!==s)node.textContent=s
}
function hud(units,fp,shot){
 const alive=units.filter(u=>u.hp>0)
 label('hideN',alive.filter(u=>u.skin).length)
 label('seekN',alive.filter(u=>!u.skin).length)
 label('phase',!current&&time>=(tape.frames.length-1)/hz?'回放结束':time<prep?'藏身准备':'搜捕中')
 label('clock',clock(Math.ceil((time<prep?prep:limit)-time)))
 el('reticle').toggleAttribute('hidden',fp<0||zoom>.8)
 const localShot=shot&&shot.by===fp&&time-shot.t<.32
 el('hit').toggleAttribute('hidden',!(localShot&&shot.victim!=null))
 const last=tape.events.findLast(e=>e.t<=time&&e.t>time-1.83&&['out','open','end'].includes(e.kind))
 const eliminated=last?.kind==='out'
 label('tip',eliminated?name(last.by)+' 已出局':last?.kind==='open'?'开始搜捕':last?.kind==='end'?(last.winner==='seek'?'搜捕方胜利':'躲藏方胜利'):'')
 el('blind').hidden=who!==2||time>=prep;el('mobile').hidden=who<0||!el('blind').hidden||!units[who].hp
 label('count',Math.max(0,Math.ceil(prep-time)))
 let clue=''
 if(who===2){
  const a=units[who],sound=tape.events.filter(e=>e.kind==='whistle'&&e.t<=time&&e.t>time-2.7)
  if(sound.length)clue='哨声　'+sound.map(e=>{
   const d=wrap(Math.atan2(e.x-a.x,e.z-a.z)-yaw)
   return (Math.abs(d)>2.4?'后方':Math.abs(d)<.68?'前方':d<0?'右侧':'左侧')+'约 '+Math.round(Math.hypot(e.x-a.x,e.z-a.z))+' 米'
  }).join('  /  ')
  if(localShot)clue=shot.victim!=null?'标记命中':'误射  −12 HP'
 }
 if(who===0&&time>prep&&time<56)clue='下次哨声  '+(12-(Math.floor(time)-prep)%12)+' 秒'
 if(who>=0){label('trace',clue);el('trace').hidden=!clue}
 if(who!==-1){
  const u=units[who]
  label('identity',u.hp?u.skin?forms[u.skin][0]+(u.locked?'　已锁定':'　可移动'):'搜捕 01　·　误射扣 12 HP':'已出局　观战队友')
  label('hp',u.hp)
  label('alt',who===0?u.locked?'解锁':'锁定':'换弹')
  label('detail',u.skin?u.cool>0?'变身 '+u.cool.toFixed(1)+' 秒':'拟物就绪':u.reload?'换弹中':u.ammo+' / '+mag)
 }else{
  label('elapsed',clock(time>=(tape.frames.length-1)/hz?Math.ceil(time):time));el('timebar').value=time
  el('played').style.width=100*time/(+el('timebar').max||1)+'%'
  label('play',paused?'▶':'Ⅱ')
  label('caption',mode==='auto'?observed:'')
 }
}
let demo
const trace=new T.Mesh(new T.CylinderGeometry(.009,.003,1,6),new T.MeshBasicMaterial({color:0xffd492}))
const flash=new T.PointLight(0xffaf65,0,3)
function render(){
 // Interpolate motion between completed simulation ticks. Input, hit tests,
 // inventory and the recorded tape stay on the authoritative 30 Hz clock.
 const live=current&&!current.winner
 const frameTime=live?Math.max(0,time-1/hz+lag):time
 const units=sample(frameTime,live)
 // The searcher's preparation mask is opaque. Keep simulating under it
 // without rendering the entire town behind the countdown.
 if(who===2&&time<prep){
  hud(units,2,null)
  return
 }
 const fp=camera(units)
 const shot=tape.events.findLast(e=>e.kind==='shot'&&e.t<=time),since=shot?time-shot.t:99
 for(const u of units){
  const i=u.id,p=point[i].set(u.x,u.y,u.z)
  if(i<2){
   for(const [skin,mesh] of Object.entries(looks[i])){
    mesh.visible=u.hp>0&&skin===u.skin
    if(mesh.visible)mesh.position.copy(p)
   }
  }else{
   const rig=rigs[i]
   rig.root.visible=i!==fp&&u.hp>0
   if(rig.root.visible){
    rig.root.position.copy(p);rig.root.rotation.y=u.yaw;rig.root.updateMatrixWorld(true)
    rig.pose(u.path*3.29+i*1.57,clamp(u.speed/4,0,1),true,!u.ground,false,false,frameTime,.505)
    rig.rifle.rotation.x=-u.pitch+.055+(shot?.by===i?.09*Math.exp(-since*18):0)
    rig.rifle.position.set(.096,i===3?1.123:1.205,.187)
   }
  }
  if(stage.feet){
   if(!u.hp)stage.feet[i*3].set(0,12,0)
   else stage.feet[i*3].copy(p)
   if(i>=2)for(let k=0;k<2;k++){
    const foot=stage.feet[i*3+k+1]
    if(rigs[i].root.visible)rigs[i].boots[k].getWorldPosition(foot)
    else foot.set(0,12,0)
   }
  }
 }
 trace.visible=since<.085&&shot.by!==fp
 flash.intensity=since<.1?3*Math.exp(-since*29):0
 if(since<.1){
  const q=units[shot.by]
  const a=V(q.x+.72*Math.sin(q.yaw),q.y+1.26,q.z+.72*Math.cos(q.yaw)),b=V().copy(shot.end)
  flash.position.copy(a);trace.position.lerpVectors(a,b,.5);trace.scale.y=a.distanceTo(b)
  trace.quaternion.setFromUnitVectors(V(0,1,0),b.sub(a).normalize())
 }
 if(cam.position.y>7.66)cam.layers.disable(1);else cam.layers.enable(1)
 cam.updateMatrixWorld();stage.animate?.(frameTime)
 gl.info.reset()
 if(stage.updateShadows)stage.updateShadows(gl)
 else gl.shadowMap.needsUpdate=true
 stage.reflections?.update(gl,cam,low?0:ultra?2:1)
 if(low)gl.render(scene,cam)
 else pipeline.render(mode==='map'||mode==='free'?16:fp>=0?12:Math.max(3.7,cam.position.distanceTo(orbit.target)))
 if(fp>=0){
  const l=stage.sun.position.clone().sub(stage.sun.target.position).normalize()
  gun.draw(gl,cam,units[fp],frameTime,shot?.by===fp?since:99,zoom,map.solid.some(o=>enter(o,cam.position,l)<40))
 }
 hud(units,fp,shot)
 if(on&&!paused)for(const e of tape.events)if(e.t>lastVoice&&e.t<=time&&time-e.t<.2&&!(who===2&&time<prep))sound(e)
 lastVoice=time
}
function draw(now){
 const interval=(now-past)/1000;past=now
 const dt=clamp(interval,0,.12)
 if(auto&&!paused&&!document.hidden&&!(who===2&&time<prep)){
  const next=budget(interval)
  if(next){scale=next;low=scale<.7;resize()}
 }
 if(current&&!current.winner){
  lag+=dt;zoom+=(+ads-zoom)*(1-Math.exp(-dt*19))
  while(lag>=1/hz&&!current.winner){current.step(controls());lag-=1/hz}
  time=current.t;dirty=true
  if(current.winner)end()
 }else if(!current&&!paused){
  time=Math.min(time+dt*speed,(tape.frames.length-1)/hz);dirty=true
  if(time>=(tape.frames.length-1)/hz)paused=true
 }
 if(dirty){render();dirty=false}
 requestAnimationFrame(draw)
}
export async function start(){
 el('loading').textContent=titles[id]+'　/　正在装载地图'
 if(arg.has('clean'))document.body.classList.add('clean')
 ;[stage,rigs,gun]=await Promise.all([scenery(scene,map),squad(),tagger(scene)])
 precise=narrowPhase(stage.form,new T.Raycaster())
 scene.add(trace,flash)
 for(let i=0;i<2;i++){
  for(const k of map.pool){
    const obj=looks[i][k]=stage.form(k);obj.visible=false;scene.add(obj)
  }
  const rig=rigs[i+2],rifle=rig.rifle=new T.Group()
  rig.boots=['LeftFoot','RightFoot'].map(n=>rig.root.getObjectByName(n))
  const gunBody=gun.third.clone();gunBody.rotation.y=Math.PI;rifle.add(gunBody);rig.root.add(rifle);scene.add(rig.root)
  rig.root.visible=false
 }
 if(map.town){
  const moving=[...stage.cloth,rigs[2].root,rigs[3].root,...looks.flatMap(Object.values)]
  stage.updateShadows=townShadows(scene,stage.sun,moving,low)
  stage.updateShadows(gl)
  if(!low)stage.reflections.capture(gl)
 }
 const opening=new Match(id,seed,precise)
 while(!opening.winner)opening.step()
 demo=opening.tape()
 pipeline=lighting(gl,scene,cam,stage.sun);resize();input()
 watch(demo);time=clamp(+arg.get('t')||0,0,opening.t);change(Array.from(el('camera').options).some(o=>o.value===arg.get('cam'))?arg.get('cam'):'auto')
 render();el('load').hidden=true
 past=performance.now();requestAnimationFrame(draw)
}
