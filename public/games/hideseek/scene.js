import * as T from '/three.module.min.js'
import {environment, prop, robot} from './art.js'

export const legend = [['#48adff','躲藏'],['#ff6351','搜索']]
const clamp = T.MathUtils.clamp
const vec = (x,y,z)=>new T.Vector3(x,y,z)
const labels = document.documentElement.lang.startsWith('en')
  ? ['Auto','Follow','Overhead','Free','Drag to orbit · Shift-drag to pan · Scroll to zoom','Spotted','Caught','Locked','Carrying','Camera','Player']
  : ['导播','跟随','俯瞰','自由','拖动旋转 · Shift 拖动平移 · 滚轮缩放','暴露','被抓','已锁','搬运','观战镜头','跟随队员']

function controls(canvas) {
  const panel=document.createElement('div')
  panel.className='hs-camera'
  panel.setAttribute('role','group')
  panel.setAttribute('aria-label',labels[9])
  panel.innerHTML=labels.slice(0,4).map((name,i)=>'<button data-view="'+i+'">'+name+'</button>').join('')+
    '<select aria-label="'+labels[10]+'"></select>'
  canvas.after(panel)
  const picker=panel.querySelector('select'), buttons=panel.querySelectorAll('button')
  const pointers=new Map()
  const view={mode:0,focus:0,cut:true,yaw:-.44,pitch:.45,radius:10,center:vec(16,1,12)}
  function select(mode) {
    view.cut=true
    view.mode=mode
    for(const [i,b] of buttons.entries()) b.setAttribute('aria-pressed',mode===i)
    picker.hidden=mode!==1
    canvas.title=mode===3?labels[4]:''
  }
  panel.onclick=e=>{
    if(e.target.matches('button')) select(Number(e.target.dataset.view))
  }
  picker.onchange=()=>{view.focus=picker.selectedIndex;view.cut=true}
  view.roster=units=>{
    const ids=units.map(u=>u.id)
    if (picker.dataset.ids===ids.join()) return
    picker.dataset.ids=ids.join()
    picker.replaceChildren(...ids.map(id=>new Option(id,id)))
    picker.selectedIndex=view.focus
  }
  const gap=()=>{
    const [a,b]=pointers.values()
    return b?Math.hypot(a[0]-b[0],a[1]-b[1]):0
  }
  const zoom=k=>{view.radius=clamp(view.radius*k,2.6,54);view.cut=true}
  canvas.oncontextmenu=e=>e.preventDefault()
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId,[e.clientX,e.clientY])
  }
  canvas.onpointerup=canvas.onpointercancel=e=>pointers.delete(e.pointerId)
  canvas.onpointermove=e=>{
    if(!pointers.has(e.pointerId)) return
    const [x,y]=pointers.get(e.pointerId)
    const dx=e.clientX-x,dy=e.clientY-y, dist=gap()
    pointers.set(e.pointerId,[e.clientX,e.clientY])
    if(!dx&&!dy) return
    if(view.mode!==3) select(3)
    view.cut=true
    if(e.shiftKey || e.buttons===2 || dist) {
      if(dist) zoom(dist/Math.max(1,gap()))
      const step=view.radius/canvas.clientHeight*(dist ? .5 : 1)
      const c=Math.cos(view.yaw),s=Math.sin(view.yaw)
      view.center.x=clamp(view.center.x-step*(dx*c+dy*s),0,32)
      view.center.z=clamp(view.center.z-step*(dy*c-dx*s),0,24)
    } else {
      view.yaw-=dx*.008
      view.pitch=clamp(view.pitch+dy*.007,.04,1.56)
    }
  }
  canvas.addEventListener('wheel',e=>{
    e.preventDefault()
    if(view.mode!==3) select(3)
    zoom(Math.exp(e.deltaY*.0014))
  },{passive:false})
  select(0)
  return view
}

// Keep the chase in frame. Prefer the active ramp or carrier, then a nearby pair.
function direct(view,actors,board,aspect) {
  const pos=i=>actors[i].root.position
  if(view.mode===2) return [vec(16,0,12.4),0,1.43,Math.max(30,40/aspect)]
  if(view.mode===1) return [pos(view.focus).clone().add(vec(0,.95,0)),view.focus<2?-.58:.65,.44,7.7]
  const time=board.turn
  let focus=actors.findIndex(a=>a.grip||a.root.position.y>1.2)
  if(focus<0) {
    if(time<=board.prep) focus=time<4?0:1
    else if(time<=board.prep+7) focus=2
    else {
      const pair=actors.slice(0,2).map((a,i)=>a.caught && !a.justCaught?Infinity:
        Math.min(pos(i).distanceTo(pos(2)),pos(i).distanceTo(pos(3))))
      focus=pair[1]<pair[0]?1:0
    }
  }
  const center=pos(focus).clone().add(vec(0,1,0))
  const confined=center.x<10.3 && center.z<10.4
  let pitch=confined ? .53 : .32, yaw=focus<2 ? -.51 : .32, radius=confined ? 8.5 : 9.5
  if(time>board.prep && !actors[focus].grip) {
    const candidates=(focus<2?[2,3]:[0,1]).filter(i=>!actors[i].caught || actors[i].justCaught)
    candidates.sort((i,j)=>center.distanceTo(pos(i))-center.distanceTo(pos(j)))
    if(candidates.length) {
      const other=pos(candidates[0]), gap=center.distanceTo(other)
      if(gap<10) {
        center.lerp(other.clone().add(vec(0,.8,0)),.42)
        radius=clamp((gap+5)*Math.max(1.05,1.35/aspect),8.5,17)
        pitch=confined ? .72 : .48
      }
    }
    if(pos(focus).y>.45) {pitch=.38;radius=Math.max(11,radius)}
  }
  return [center,yaw,pitch,radius]
}

function pose(o) { return [o.x,o.y,o.z,o.grip,o.caught,o.yaw] }
function snapshot(b) { return [...b.units,...b.objects.filter(o=>o.kind!=='wall')].map(pose) }

export function createScene(canvas) {
  const gl=new T.WebGLRenderer({canvas,antialias:true,alpha:false})
  gl.shadowMap.enabled=true
  gl.shadowMap.type=T.PCFShadowMap
  const camera=new T.PerspectiveCamera(48,1,.07,240)
  const scene=new T.Scene(), controls3d=controls(canvas)
  canvas.addEventListener('webglcontextrestored',()=>{controls3d.cut=true})
  const actors=[], fixtures=[], markers=[]
  const layer=document.createElement('div')
  layer.className='hs-labels'
  canvas.after(layer)
  let initialized=false, lastTime=0, lastStep=-1, lastRound='', lastBoard, lastProgress=-1, idle=0
  function badge() {
    const el=document.createElement('span')
    layer.appendChild(el)
    return el
  }
  function init(b) {
    environment(scene,b)
    b.objects.forEach(o=>{
      const root=prop(o)
      scene.add(root)
      fixtures.push({root,tag:o.kind==='wall'?null:badge()})
    })
    b.units.forEach((_,i)=>{
      const bot=robot(i<2?0x188cff:0xff483d,i%2)
      scene.add(bot.root)
      actors.push({...bot,phase:0,tag:badge()})
    })
    initialized=true
  }
  function place(tag,position,offset,text,team,state='') {
    const p=position.clone().add(vec(0,offset,0)).project(camera)
    const {width,height}=controls3d
    let x=(p.x+1)*width/2,y=(1-p.y)*height/2
    const span=state==='lock'?18:text.length>2?32:16
    tag.hidden=!text || p.z>=1 || p.z<=-1 || x<span || x>width-span || y<20 || y>height
    if(tag.hidden) return
    for(let i=0;i<4;i++) {
      const over=markers.find(m=>Math.abs(m.x-x)<m.span+span && Math.abs(m.y-y)<24)
      if(!over) break
      if(state==='lock' || over.y<48) {tag.hidden=true; return}
      y=over.y-24
    }
    markers.push({x,y,span})
    if(tag.className!==team+' '+state) tag.className=team+' '+state
    tag.style.left=x+'px'
    tag.style.top=y+'px'
    if(tag.textContent!==text) tag.textContent=text
  }
  // Raise the broadcast camera if a solid sits between it and the target.
  const ray=new T.Raycaster()
  function cameraPose(view,board,dt,cut) {
    if(view.mode!==3) {
      const [point,yaw,pitch,radius]=direct(view,actors,board,camera.aspect)
      const alpha=cut||view.cut||point.distanceTo(view.center)>7?1:1-Math.exp(-dt*6)
      view.center.lerp(point,alpha)
      view.yaw+=(yaw-view.yaw)*alpha
      view.radius+=(radius-view.radius)*alpha
      view.pitch+=(pitch-view.pitch)*alpha
    }
    const {center,yaw,radius}=view
    for(let pitch=view.pitch;;pitch+=.085) {
      const flat=radius*Math.cos(pitch)
      camera.position.copy(center).add(vec(flat*Math.sin(yaw),radius*Math.sin(pitch),flat*Math.cos(yaw)))
      if(view.mode>=2 || pitch>=1.25) break
      ray.set(center,camera.position.clone().sub(center).normalize())
      ray.far=radius
      if(!fixtures.some(f=>ray.intersectObject(f.root,true).length)) break
    }
    view.cut=false
    camera.lookAt(center)
    camera.updateMatrixWorld()
  }
  function render(board,{previous,progress,width,height,now}) {
    if(!board.units) return
    if(!initialized) init(board)
    const view=controls3d
    const key=board.seed+'-'+board.seats.join()
    const cut=lastRound!==key || board.turn<lastStep || board.turn>lastStep+1 || !lastTime
    const dpr=Math.min(window.devicePixelRatio,2)
    const resizing=gl.domElement.width!==Math.floor(width*dpr) || gl.domElement.height!==Math.floor(height*dpr)
    if(!resizing && !view.cut && board===lastBoard && progress===lastProgress) {
      if(++idle>36) return
    } else idle=0
    lastProgress=progress
    lastBoard=board
    if(lastRound!==key) view.roster(board.units)
    const dt=clamp((now-lastTime)/1000,.001,.1)
    lastTime=now
    lastStep=board.turn
    lastRound=key
    if(resizing) {
      gl.setPixelRatio(dpr)
      gl.setSize(width,height,false)
    }
    view.width=width
    view.height=height
    camera.aspect=width/height
    camera.updateProjectionMatrix()
    const n=board.samples.length
    const t=previous?n*progress:n
    const i=Math.max(0,Math.min(n-1,Math.floor(t)))
    const a=i?board.samples[i-1]:snapshot(previous||board)
    const b=board.samples[i]||a
    const k=t-i
    function interpolate(root,j) {
      root.position.fromArray(a[j]).lerp(vec(...b[j].slice(0,3)),k)
    }
    let j=4
    for(const [index,o] of board.objects.entries()) {
      const f=fixtures[index]
      if(o.kind==='wall') f.root.position.set(o.x,o.y,o.z)
      else interpolate(f.root,j++)
      f.root.rotation.y=o.yaw
      f.root.updateMatrixWorld(true)
      f.obj=o
    }
    actors.forEach((bot,j)=>{
      const {root}=bot
      interpolate(root,j)
      const x=a[j], y=b[j]
      const speed=Math.min(1,Math.hypot(x[0]-y[0],x[2]-y[2])/.27)
      const angle=y[5]??0
      const delta=angle-(x[5]??angle)
      root.rotation.y=angle-(1-k)*Math.atan2(Math.sin(delta),Math.cos(delta))
      bot.grip=y[3]
      bot.caught=k>=1?y[4]:x[4]
      bot.justCaught=bot.caught && !previous?.units[j].caught && board.samples.some(row=>!row[j][4])
      bot.spotted=k<1 && x.length>6 ? x[6] : y[6]
      bot.phase=(board.turn-1+t/Math.max(1,n))*12+j
      bot.pose(bot.phase,speed,!!bot.grip,y[1]-x[1]<-.15,bot.caught)
    })
    cameraPose(view,board,dt,cut)
    markers.length=0
    actors.forEach((bot,j)=>{
      const state=bot.caught?labels[6]:bot.grip?labels[8]:bot.spotted?labels[5]:''
      place(bot.tag,bot.root.position,1.92,board.units[j].id+(state?' '+state:''),j<2?'blue':'red',bot.caught?'caught':bot.spotted?'seen':'')
    })
    for(const {tag,root,obj:o} of fixtures) {
      if(tag) place(tag,root.position,o.h+.15,o.lock,o.lock===board.seats[0]?'blue':'red','lock')
    }
    gl.render(scene,camera)
  }
  return render
}
