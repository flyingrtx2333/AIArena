const assert = require('node:assert/strict')
const { test } = require('node:test')
const { tankCue, councilCue } = require('../public/shared/seat-cues.js')
const { junqiCue } = require('../public/games/junqi/performance.js')
const { createBubbles } = require('../public/games/junqi/bubbles.js')
const { perform, dialogue, turnCue, say } = require('../public/shared/actors/performance.js')
const { speechPose } = require('../public/shared/actors/articulation.js')
const { createMotion } = require('../public/shared/actors/dynamics.js')
const { gaze, blinkAt } = require('../public/shared/actors/gaze.js')
const cast = require('../public/shared/actors/cast.json')
const { publicCast } = require('../public/shared/model-names.js')
const { publicRig, hasRig } = require('../public/shared/actors/public-rigs.js')
const { expressionNames } = require('../public/shared/actors/expressions.js')

test('long hair moves separately from the sleeve beneath it', () => {
  const n = 72
  for (const [key,lockX] of [['wutong',105],['moli',99],['yuelan',143]]) {
    const {vertices,uniforms:{sizeFit:[w,h]}} = publicRig(key,1086,1448,n)
    // Sample the front lock and the middle of the sleeve at the same height.
    const at = x => (Math.round(245*n/h)*(n+1) + Math.round(x*n/w))*10
    const lock = at(lockX), sleeve = at(52)
    assert.ok(vertices[lock+3] > .5 && vertices[lock+5] < .1, key)
    assert.ok(vertices[sleeve+3] < .1 && vertices[sleeve+5] > .5, key)
  }
})

test('each public portrait drives its painted hair ends independently of the face and collar', () => {
  // Landmarks sampled on the original art, including the lock below Xiaoyu's hood
  // and the end of Nanxing's headband, not just the extra flyaway geometry.
  const tips = {
    xiaoyu:[100,238], xiaobai:[90,43], tangli:[43,215], qingshan:[90,53],
    aliya:[207,305], wutong:[106,273], nanxing:[29,110], moli:[101,247],
    shian:[204,95], zhixia:[204,111], mingchuan:[118,90], yuelan:[138,243],
  }
  const n = 72
  for (const key of publicCast) {
    const {vertices, uniforms:u} = publicRig(key,1086,1448,n)
    const [width,height] = u.sizeFit
    const weight = (x,y) => vertices[10*(Math.round(y*n/height)*(n+1)+Math.round(x*n/width))+4]
    assert.ok(weight(...tips[key]) > .3, key)
    assert.ok(weight(...u.shouldersFit) < .1, key)
    for (const [x,y] of [u.nearIris,u.farIris,u.lips]) assert.equal(weight(x/3,y/3),0,key)
    if (key === 'xiaobai') {
      for (const [x,y,r,h] of [u.nearLens,u.farLens]) {
        for (let i=0; i<32; i++) {
          const angle = i*Math.PI/16
          assert.equal(weight(x+r*Math.cos(angle),y+h*Math.sin(angle)),0,key)
        }
      }
    }
  }
})

test('idle wind reaches the tips on a stationary head at both 15 and 60 Hz', () => {
  const body = { pivot:[0,0], skull:[1,0,0,0,1,0,0], root:[0,0], chest:[1,0], waist:[0,360], shoulders:[0,0] }
  const track = (key,fps) => {
    const m = createMotion(key)
    const samples = []
    for (let i=0; i<=fps*6; i++) {
      m.advance(1/fps)
      const {locks} = m.sample(body,i*.76/fps,1,true)
      if (i%(fps/15) === 0) samples.push(locks)
    }
    return samples
  }
  for (const key of publicCast) {
    const slow = track(key,15), fast = track(key,60)
    for (const side of [0,1]) {
      const tips = slow.map(p => p[side+2])
      assert.ok(Math.max(...tips)-Math.min(...tips) > 30,key)
      assert.ok(tips.every((v,i) => Math.abs(v-fast[i][side+2]) < .2),key)
      assert.ok(tips.some((v,i) => Math.abs(v-slow[i][side]) > 8),key)
    }
  }
})

test('idle gusts settle smoothly and replay at the same pressure after a seek', () => {
  const body = {pivot:[0,0],skull:[1,0,0,0,1,0,0],root:[0,0],chest:[1,0],waist:[0,360],shoulders:[0,0]}
  const motion = createMotion('tangli')
  const pressures = []
  for (let n=0;n<480;n++) {
    motion.advance(1/30)
    const phase = n/30
    const {wind} = motion.sample(body,phase,1,true)
    pressures.push(wind[0])
    if (n%48===0) assert.deepEqual(wind,createMotion('tangli').sample(body,phase,1,true).wind)
  }
  assert.ok(Math.min(...pressures)<.3 && Math.max(...pressures)>1.1)
  assert.ok(pressures.slice(1).every((v,i)=>Math.abs(v-pressures[i])<.04))
})

test('free hair has front and rear layers with closed strip ends and independent hinges', () => {
  for (const key of publicCast) {
    const {rear,start,count,length,vertices:v,uniforms} = publicRig(key,1086,1448,4)
    const roots = uniforms['hairRoots[0]']
    assert.equal(roots.length, count*4, key)
    assert.ok(count <= 16 && roots.every(Number.isFinite), key)
    assert.ok(rear >= 1 && count > rear, key)
    for (let k=0; k<count; k++) {
      const i = (start+k*length)*10
      assert.ok(Math.hypot(v[i+4]-v[i+2],v[i+5]-v[i+3]) > 1,key)
      for (const j of [i,i+(length-2)*10]) {
        // Each pair must collapse to one vertex so that joining adjacent
        // locks in a single draw does not leave a triangle across the face.
        assert.deepEqual(v.slice(j,j+6),v.slice(j+10,j+16),key)
        assert.equal(Math.hypot(v[j+6],v[j+7],v[j+16],v[j+17]),0,key)
        assert.equal(v[j+9],-v[j+19],key)
      }
      const middle = i+10*(length/2-1)
      assert.ok(Math.hypot(v[middle+6],v[middle+7]) > 0,key)
      assert.equal(v[middle+6],-v[middle+16],key)
      assert.equal(v[middle+7],-v[middle+17],key)
    }
  }
})

test('painted layers have independent grids and a complete one-piece fallback', () => {
  const pieces = {
    xiaoyu:[1,2,3], nanxing:[4,5,6,7,8,9], xiaobai:[18,19,20], qingshan:[18,21,23],
    tangli:[12,21], aliya:[11,15,16,22], wutong:[11,14,16,17], moli:[10,15,16,23,24],
    yuelan:[10,16,17,22], shian:[18,22,25], zhixia:[13,14,18,23,24], mingchuan:[10,15,18,20,21,22],
  }
  assert.deepEqual(Object.keys(pieces).sort(),[...publicCast].sort())
  for (const [key,ids] of Object.entries(pieces)) {
    const original = publicRig(key,1086,1448,4)
    const rig = publicRig(key,1086,1448,4,true)
    assert.equal(original.pieces, null)
    assert.equal(rig.uniforms['hairRoots[0]'].length,rig.count*4)
    for (const k of ['nearIris','farIris','lips','jaw']) assert.deepEqual(rig.uniforms[k],original.uniforms[k])
    const {vertices:v,indices,behind} = rig.pieces
    assert.ok(v.every(Number.isFinite) && indices.length>0)
    assert.equal(behind%3,0,key)
    assert.ok(behind>=0 && behind<indices.length,key)
    const mounts = new Map()
    for(let i=0;i<v.length;i+=10) {
      const id=v[i+9], pin=v.slice(i+2,i+4)
      if (!mounts.has(id)) mounts.set(id,pin)
      assert.deepEqual(pin,mounts.get(id))
      for(const k of [0,1,8]) assert.ok(v[i+k]>=0 && v[i+k]<=1,key)
    }
    assert.deepEqual([...mounts.keys()].sort((a,b)=>a-b),ids,key)
    for(let i=0;i<indices.length;i+=3) {
      const triangle=indices.slice(i,i+3)
      assert.equal(i<behind,key==='wutong' && v[triangle[0]*10+9]===14,key)
      assert.ok(triangle.every(k=>k*10<v.length && v[k*10+9]===v[triangle[0]*10+9]),key)
    }
  }
})

test('pendants follow their moving supports, overshoot and return to vertical', () => {
  const channels = {
    xiaoyu:[0], nanxing:[0,1,2,3], xiaobai:[0,2], qingshan:[3], tangli:[3], aliya:[0,1,2],
    wutong:[0,1], moli:[0,1], yuelan:[0,1,2], shian:[2,3], mingchuan:[0,2,3], zhixia:[],
  }
  for (const [key,active] of Object.entries(channels)) {
    const track = fps => {
      const m = createMotion(key)
      const body = {pivot:[0,0],skull:[1,0,0,0,1,0,0],root:[0,0],chest:[1,0],waist:[0,360],shoulders:[0,0]}
      const samples = []
      for(let i=0;i<=4*fps;i++) {
        body.pivot[0]=body.root[0]=14*(1-Math.cos(Math.PI*Math.min(1,2*i/fps)))
        m.advance(1/fps)
        samples.push(m.sample(body,0,0,true).pendants)
      }
      return samples
    }
    const slow=track(15), fast=track(60)
    for(let k=0;k<4;k++) {
      const angles=slow.map(p=>p[k])
      if (!active.includes(k)) {
        assert.ok(angles.every(a=>a===0),key)
        continue
      }
      assert.ok(Math.min(...angles)<-.05 && Math.max(...angles)>.05,key)
      assert.ok(Math.abs(angles.at(-1))<.001,key)
      assert.ok(angles.every((angle,i)=>Math.abs(angle-fast[4*i][k])<.025),key)
    }
  }
})

test('the public gallery previews the same breathing and head movement as the table', () => {
  const idle = {line:dialogue(),reply:dialogue(),turn:0,start:null,rate:1,impact:0,power:.7}
  for (const key of publicCast) {
    const {index,energy} = publicRig(key,1086,1448,2)
    const play = preview => {
      const m = createMotion(key)
      return Array.from({length:60},(_,i)=>{
        m.advance(1/15)
        const p = perform({...idle,preview},i*1000/15,0,cast.length+index,0,energy,m)
        return [p.pivot,p.skull,p.locks]
      })
    }
    const frames = play(true)
    assert.deepEqual(frames,play(false),key)
    const x = frames.map(([pivot]) => pivot[0])
    assert.ok(Math.max(...x)-Math.min(...x) > 3,key)
  }
})

test('public rigs have fitted eyes, fabric and separate hair geometry for every facial cue', () => {
  assert.equal(expressionNames.length, 26)
  assert.ok(cast.every(m => !hasRig(m.key)))
  for (const key of publicCast) {
    const rig = publicRig(key,1086,1448,72)
    assert.ok(hasRig(key) && rig.count >= 2 && rig.vertices.every(Number.isFinite), key)
    assert.equal(rig.vertices.length,(rig.start + rig.count*rig.length)*10)
    assert.ok(rig.uniforms.nearEdge[1] < rig.uniforms.farEdge[0])
    const {expressionFit, smileFit, lips, nearCurve, farCurve} = rig.uniforms
    assert.equal(expressionFit.length, 4, key)
    assert.ok(expressionFit.every(v => Number.isFinite(v) && v > 0), key)
    assert.equal(smileFit.length, 3, key)
    assert.ok(smileFit.every(Number.isFinite) && smileFit.slice(1).every(v => v >= 0 && v <= 1), key)
    assert.deepEqual(publicRig(key,543,724,2).uniforms, rig.uniforms, key)
    for (const anchor of ['inkNear', 'inkFar', 'inkLip']) {
      const fit = rig.uniforms[anchor]
      assert.equal(fit.length, 4)
      assert.ok(fit.every(n => Number.isFinite(n) && n > 0 && n < 251), key)
    }
    for (const side of ['near', 'far']) {
      const [l,r] = rig.uniforms[side+'Edge']
      const [x,y,rx,ry] = rig.uniforms[side+'Iris']
      const [top,bottom] = rig.uniforms[side+'Curve']
      assert.ok(l < x && x < r && top < y && y < bottom && rx > 0 && ry > 0, key)
    }
    assert.ok(lips[1] > Math.max(nearCurve[1], farCurve[1]) && lips[2] > Math.abs(lips[3]), key)
    const signatures = new Set()
    for (const expression of expressionNames) {
      const cue = {line:dialogue(), reply:dialogue(), start:0, duration:2.25, turn:1, impact:0,
        power:.7,rate:1,poses:[{at:0,expression,intensity:1,gesture:'nod'}]}
      const motion = createMotion(key)
      const pose = perform(cue,950,0,cast.length+rig.index,0,rig.energy,motion)
      assert.ok(Object.values(pose).flat().every(Number.isFinite), key + ' ' + expression)
      const slot = expressionNames.indexOf(expression)
      assert.equal(pose.ink[0], slot, key)
      assert.equal(pose.ink[2], slot, key)
      assert.equal(pose.ink[3] > 0, slot !== 0, key)
      assert.equal(pose.paint.length,3)
      assert.ok(pose.paint[0] > 0 && pose.paint[0] <= 1, key)
      signatures.add(JSON.stringify([pose.eye,pose.mood,pose.lip,pose.nuance,pose.lidFx,pose.irisFx,pose.cheekFx,pose.lipFx]))
    }
    assert.equal(signatures.size,expressionNames.length,key)
  }
})

test('a blink has a faster downstroke, a shut frame at 30 Hz and a gentle reopening', () => {
  const lids = Array.from({length:321},(_,i)=>blinkAt(i/1000))
  assert.equal(lids[0],0)
  assert.equal(lids.at(-1),0)
  const shut = lids.indexOf(1)
  const lift = lids.lastIndexOf(1)
  assert.ok(shut > 50 && lift - shut > 1000/30)
  assert.ok(lids.findLastIndex(v => v>0) - lift > 1.5 * shut)
  for (let i=1;i<lids.length;i++) {
    assert.ok(i<=lift ? lids[i]>=lids[i-1] : lids[i]<=lids[i-1])
  }
  assert.ok(lids[260] < .1)
})

test('every painted beat recovers on time, with fast surprise and slower reflection', () => {
  const cue = {preview:true,line:dialogue(),reply:dialogue(),start:0,turn:0,impact:0,rate:1,power:.7,blink:0}
  for (const key of publicCast) {
    const rig = publicRig(key,1086,1448,2)
    const at = (expression,ms,duration=2.25) => perform({...cue,duration,poses:[{at:0,expression,intensity:1}]},
      ms,0,cast.length+rig.index,0,rig.energy,createMotion(key))
    for (const name of expressionNames) {
      for (const ms of [0,2249]) {
        const frame = at(name,ms)
        assert.ok(frame.ink[1]<.001 && frame.ink[3]<.001 && Math.max(...frame.lidArt.slice(0,2))<.001,key+' '+name)
      }
    }
    assert.ok(at('startle',210).ink[1] > at('ponder',210).ink[1],key)
    assert.ok(at('startle',500).paint[0] > at('startle',1450).paint[0],key)
    assert.ok(at('sigh',850,8).lidArt[0] > .98,key)
    assert.equal(at('sigh',2400,8).lidArt[0],0,key)
  }
})

test('speech uses the same drawing on both sides of a vowel, pause or lip press', () => {
  const line = dialogue('啊鹅衣哦乌，别怕妈')
  const at = (beat, u) => (beat.start+u*beat.length)*line.duration/line.span
  const mid = line.beats.map(b=>speechPose(line,at(b,.47)))
  assert.deepEqual(mid.map(p=>p[0]),[2,3,4,5,6,1,4,2,2])
  assert.equal(speechPose(line,at(line.beats[2],.47),.75)[3],1)
  assert.equal(speechPose(line,at(line.beats[3],.47),.75)[3],0)
  // Compare effective weights, since primary and secondary swap at a join.
  const weights = t => {
    const [a,b,m,s] = speechPose(line,t,.5)
    const w = Array(8).fill(0)
    w[a]+=(1-m)*(1-s)
    w[b]+=m*(1-s)
    w[7]=s
    return w
  }
  for (const beat of line.beats.slice(1)) {
    const t = at(beat,0)
    const left = weights(t-.00001), right = weights(t+.00001)
    assert.ok(left.every((v,k)=>Math.abs(v-right[k])<.001))
    if (beat.seal) assert.equal(right[0],1)
  }
  assert.deepEqual(speechPose(dialogue(),0),[1,1,0,0])
})

test('speech follows the audio clock and keeps a continuous single-drawing fallback', () => {
  const line = dialogue('啊哦一啊')
  line.envelope = new Float32Array(35).fill(.64)
  const cue = {line,reply:dialogue(),turn:0,rate:1,start:0,impact:0,power:.7,expression:'neutral'}
  for (const key of publicCast) {
    const motion = createMotion(key)
    const frames = Array.from({length:120},(_,i)=>{
      motion.advance(.005)
      return perform(cue,i*5,0,1,0,1,motion)
    })
    assert.equal(new Set(frames.map(p=>p.ink[2])).size,1,key)
    assert.deepEqual([...new Set(frames.map(p=>p.speech[0]))],[2,5,4],key)
    const widths = frames.map(p=>p.lipMotion[0])
    assert.ok(Math.max(...widths)-Math.min(...widths)>.3,key)
    assert.ok(widths.slice(1).every((v,i)=>Math.abs(v-widths[i])<.05),key)
    assert.ok(frames.every(p=>p.lip[0]===.83*line.envelope[0]),key)
  }
})

test('each portrait has a distinct gesture and an independent bounded turn', () => {
  const cue = {preview:true,line:dialogue(),reply:dialogue(),turn:0,start:null,rate:1,impact:0,power:.7}
  const gestures = new Set()
  for (const key of publicCast) {
    const frame = changes => perform({...cue,...changes},1050,0,12,0,1,createMotion(key))
    const rest = frame({mannerAt:0})
    const peak = frame({mannerAt:.6})
    assert.deepEqual(frame({mannerAt:2.25}).skull,rest.skull,key)
    gestures.add(JSON.stringify([peak.skull,peak.shoulders]))
    const left = frame({headAim:[-10,0]}), right = frame({headAim:[10,0]})
    assert.deepEqual(left.headBase,right.headBase,key)
    assert.deepEqual(left.pivot,right.pivot,key)
    assert.ok(right.skull[6]-left.skull[6]>.30,key)
    assert.deepEqual(right.skull,frame({headAim:[90,0]}).skull,key)
    assert.ok(frame({headAim:[0,6]}).skull[7] > frame({headAim:[0,-6]}).skull[7]+.18,key)
    assert.deepEqual(frame({preview:false,headAim:[10,1],mannerAt:.6}),frame({preview:false}),key)
  }
  assert.equal(gestures.size,publicCast.length)
})

test('interrupting a smile releases the drawing locally without holding the mouth over speech', () => {
  const cue = {preview:true,start:0,duration:2.25,turn:0,rate:1,impact:0,power:.7,line:dialogue(),reply:dialogue(),blink:0}
  for (const key of publicCast) {
    const motion = createMotion(key)
    const sample = (expression,ms,options={})=>{
      motion.advance(1/30)
      return perform({...cue,start:expression==='cackle'?0:934,poses:[{at:0,expression,intensity:1}],...options},
        ms,0,1,0,1,motion)
    }
    const peak = sample('cackle',900)
    const first = sample('fierce',934)
    assert.ok(first.ink[3]>0 && first.ink[3]<peak.ink[3],key)
    assert.ok(first.lidArt[0]>0 && first.lidArt[0]<peak.lidArt[0],key)
    const line = dialogue('啊')
    line.envelope = new Float32Array(10)
    const pause = sample('fierce',967,{line,blink:1})
    assert.deepEqual(pause.lidArt.slice(0,2),[1,1])
    assert.equal(pause.ink[3],0,key)
    const next = sample('fierce',1034)
    assert.equal(next.ink[0],expressionNames.indexOf('fierce'),key)
    assert.equal(next.ink[2],next.ink[0],key)
    assert.equal(next.lidArt[0],0,key)
  }
})

test('a natural blink changes only the eyelids, including during a painted expression', () => {
  const cue = {line:dialogue(), reply:dialogue(), start:null, turn:0, rate:1, impact:0, power:.7}
  for (const key of publicCast) {
    const rig = publicRig(key,1086,1448,2)
    assert.equal(rig.uniforms.lashFit.length, 3)
    assert.ok(rig.uniforms.lashFit.every(Number.isFinite))
    for (const expression of expressionNames) {
      if (expression === 'wink') continue
      const sample = blink => perform({...cue,expression,blink},3500,0,cast.length+rig.index,0,rig.energy,createMotion(key))
      const open = sample(0)
      for (const blink of [.52,1]) {
        const shut = sample(blink)
        const alreadyClosed = ['sigh','cackle'].includes(expression) ||
          (expression === 'relief' && ['xiaobai','tangli','qingshan','nanxing','shian'].includes(key))
        assert.deepEqual(shut.lidArt.slice(0,2), alreadyClosed ? [1,1] : [blink,blink], key + ' ' + expression)
        assert.equal(shut.lidArt[2], expressionNames.indexOf(alreadyClosed ? expression : 'sigh'))
        assert.equal(shut.lidArt[3], open.lidArt[3])
        assert.equal(shut.eye[0], Math.max(open.eye[0],blink))
        assert.deepEqual({...shut,eye:[open.eye[0],...shut.eye.slice(1)],lidArt:open.lidArt},open,key + ' ' + expression)
      }
    }
  }
})

test('a portrait nod turns the head without pushing the neck or the projection plane forward', () => {
  const cue = {line:dialogue(),reply:dialogue(),start:0,duration:2.25,turn:0,rate:1,impact:0,power:.7}
  for (const key of publicCast) {
    const {index,energy} = publicRig(key,1086,1448,2)
    const frame = (ms,gesture) => perform({...cue,poses:[{at:0,expression:'neutral',intensity:1,gesture}]},
      ms,0,cast.length+index,0,energy,createMotion(key))
    for (const ms of [0,120,240,450,840]) {
      const base=frame(ms), nod=frame(ms,'nod')
      for (const joint of ['waist','chest','root','neckFrame','pivot']) {
        assert.deepEqual(nod[joint],base[joint],key+' '+joint)
      }
      assert.deepEqual(nod.headRest,base.skull,key)
      if (ms===0 || ms===840) assert.deepEqual(nod.skull,base.skull,key)
      if (ms===240) {
        // The nose descends and the upper forehead advances in profile.
        assert.ok(nod.skull[7]-base.skull[7]>.08,key)
        assert.ok(nod.skull[3]<base.skull[3]-.02,key)
      }
    }
  }
})

test('a painted wink closes the eye in the drawing once without moving the skull', () => {
  const idle = {preview:true, line:dialogue(), reply:dialogue(), start:null, turn:0, rate:1, impact:0, power:.7}
  const cue = {...idle, start:1000, duration:2.25, poses:[{at:0,expression:'wink',intensity:1}]}
  for (const key of publicCast) {
    const rig = publicRig(key,1086,1448,2)
    const side = ['qingshan','wutong','nanxing','shian','zhixia'].includes(key) ? 1 : 0
    const frame = (cue,time) => perform(cue,1000+time,0,cast.length+rig.index,0,rig.energy,createMotion(key))
    let peak = 0, duration = 0
    for (let ms=0; ms<2250; ms+=25) {
      const actual = frame({...cue,blink:1},ms)
      const rest = frame(idle,ms)
      for (const joint of ['skull','pivot','neckFrame','chest','waist','shoulders']) {
        assert.deepEqual(actual[joint],rest[joint],key + ' ' + joint)
      }
      const amount = actual.lidArt[side]
      assert.equal(actual.lidArt[1-side],0,key)
      assert.deepEqual(actual.lidArt.slice(0,2), actual.nuance.slice(0,2), key)
      assert.equal(actual.ink[1],0)
      if (amount) assert.equal(actual.lidArt[2],expressionNames.indexOf('wink'))
      if (amount > 0) duration+=25
      if (amount === 1) peak++
    }
    assert.ok(peak>=5 && duration>=400 && duration<=475,key)
    const nod = {...cue, poses:[{...cue.poses[0],gesture:'nod'}]}
    assert.notDeepEqual(frame(nod,240).skull,frame(cue,240).skull,key)
  }
})

test('public laughter lifts the corners before the jaw and settles in two breaths', () => {
  const cue = {line:dialogue(), reply:dialogue(), start:0, duration:2.25, turn:1, impact:0,
    power:.7, rate:1, poses:[{at:0, expression:'cackle', intensity:1, gesture:'back'}]}
  const peaks = {}
  for (const key of publicCast) {
    const rig = publicRig(key,1086,1448,2)
    const motion = createMotion(key)
    const samples = Array.from({length:67}, (_,i) => {
      motion.advance(1/30)
      return perform(cue,i*1000/30,0,cast.length+rig.index,0,rig.energy,motion)
    })
    const jaw = samples.map(s => s.lip[0])
    assert.equal(samples[0].ink[3], 0, key)
    assert.equal(samples[9].paint[1], expressionNames.indexOf('agree'), key)
    assert.ok(samples[9].paint[2] < .5 && samples[25].paint[2] === 1, key)
    assert.ok(samples.slice(43).some(s => s.paint[2] === 0 && s.ink[3] > .2), key)
    assert.ok(samples.at(-1).ink[3] === 0, key)
    const peak = Math.max(...jaw)
    const on = jaw.findIndex(v => v >= peak*.4)
    assert.ok(samples[on].lip[3] > .3 && samples[on].cheekFx[1] < .3, key)
    const breaths = jaw.flatMap((v,i) => v >= jaw[i-1] && v > jaw[i+1] ? [i] : [])
    assert.equal(breaths.length,2,key)
    const [first,second] = breaths
    assert.ok(jaw[first] > jaw[second] && Math.min(...jaw.slice(first,second)) < jaw[second]*.82,key)
    assert.ok(samples[32].cheekFx[1] > .8 && jaw.at(-1) < peak*.05, key)
    peaks[key] = peak
  }
  assert.ok(peaks.xiaobai < peaks.wutong && peaks.wutong < peaks.qingshan)
})

test('studio arms keep rigid link lengths on both sides, including folded and unreachable targets', () => {
  const { solve, upperLength, foreLength } = require('../public/shared/actors/studio/arms.js')
  const { v } = require('../public/shared/actors/studio/mesh.js')
  for (const side of [-1, 1]) {
    const shoulder = v(side * 1.093, -1.875, 0.044)
    for (const target of [shoulder, v(9, 2, 0), shoulder.clone().add(v(0.53 * side, -1, -0.34)),
      v(side * 0.634, -3.791, 0.887), v(side * 1.592, -1.263, 1.211), v(side * 1.17, -1.462, 1.66)]) {
      const { elbow, wrist } = solve(shoulder, target, side)
      assert.ok(Math.abs(elbow.distanceTo(shoulder) - upperLength) < 1e-6)
      assert.ok(Math.abs(elbow.distanceTo(wrist) - foreLength) < 1e-6)
      const distance = shoulder.distanceTo(target)
      if (distance > Math.abs(upperLength - foreLength) && distance < upperLength + foreLength)
        assert.ok(wrist.distanceTo(target) < 1e-6)
    }
  }
})

test('all studio profiles support the same face and hand controls without pixel landmarks', () => {
  const { design } = require('../public/shared/actors/studio/designs.js')
  const { sample } = require('../public/shared/actors/studio/show.js')
  for (const { key } of cast) {
    const profile = design(key)
    assert.ok([profile.hair, profile.iris, profile.coat].every(Number.isFinite))
    assert.equal(profile.bind, undefined)
    for (const face of ['smile', 'wink', 'laugh', 'shock', 'angry', 'sad']) {
      const a = sample(key, 1, { auto: false, hand: 'v', face })
      assert.equal(a.view.hand, 'v')
      assert.ok(Object.values(a.view.face).flat().every(Number.isFinite))
    }
    const yaw = t => sample(key, t).view.yaw
    assert.ok(Math.abs(yaw(12) - yaw(0) - Math.PI * 2) < 1e-6)
  }
})

const pose = (cue, time) => perform(cue, time, 0, 1, 0, 1)

test('public lines select distinct manga expressions on all three shader variants', () => {
  const examples = {
    startle: '不会吧？', squeeze: '哼', fury: '可恶！', pout: '太过分了', sigh: '唉',
    cackle: '笑死我了', laugh: '哈哈', cry: '呜呜', sweat: '手滑了', doubt: '你认真的？',
    smug: '别急', wink: '嘻嘻', fierce: '接招！', star: '太精彩了', love: '爱了',
    dizzy: '看晕了', blank: '完蛋', bashful: '过奖了', grit: '顶住！',
  }
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: 0, rate: 1, power: 1 }
  assert.equal(dialogue('我先过').expression, undefined)
  for (const [name, text] of Object.entries(examples)) assert.equal(dialogue(text).expression, name)
  for (const [i, actor] of cast.entries()) {
    const render = expression => perform({ ...cue, expression }, 450, 0, i, 0, actor.energy, createMotion(actor.key))
    const rest = render()
    assert.deepEqual(render('unknown'), rest)
    assert.deepEqual(render({ name: 'fury', strength: 0 }), rest)
    const seen = new Set()
    for (const name of Object.keys(examples)) {
      const p = render(name)
      assert.ok(Object.values(p).flat().every(Number.isFinite))
      for (const key of ['waist', 'root', 'pivot', 'skull', 'shoulders', 'gesture']) {
        assert.deepEqual(p[key], rest[key], actor.key + ' ' + name + ' ' + key)
      }
      seen.add(JSON.stringify([p.lidFx, p.irisFx, p.cheekFx, p.lipFx]))
    }
    assert.equal(seen.size, Object.keys(examples).length, actor.key)
  }
})

test('a model may override a keyword, soften an expression, or explicitly stay neutral', () => {
  const text = '哈哈哈，接招！'
  const render = acting => pose({ start: 0, turn: 1, line: dialogue(text, 2, acting), reply: dialogue(),
    impact: 0, power: .5, rate: 1 }, 400)
  assert.equal(render({ expression: 'love', intensity: .4 }).irisFx[1], .4)
  assert.equal(render({ expression: 'love', intensity: 0 }).irisFx[1], 0)
  assert.equal(render({ expression: 'neutral' }).cheekFx[1], 0)
  assert.deepEqual(render({ expression: '__proto__', intensity: .2 }), render())
  assert.equal(render({ expression: 'love', intensity: 'bad' }).irisFx[1], 1)
  assert.equal(render().cheekFx[1], 1)
})

test('four players listen to the actual speaking seat, with the attack aimed at one player', () => {
  const seats = ['A', 'B', 'C', 'D']
  const players = Object.fromEntries(seats.map(s => [s, { board: [[0]], alive: true }]))
  Object.assign(players.D, { taunt: '看好了', expression: 'smug', intensity: .8 })
  const frame = { state: { turn: 1, seats, players },
    events: [{ type: 'clear', lines: 4, garbage: 4, seat: 'D', target: 'A' }] }
  const cue = seat => turnCue(frame, seat, { start: 0, dur: 1000 }, false)
  assert.equal(cue('A').reply.intensity, .8)
  assert.equal(cue('D').line.expression, 'smug')
  assert.equal(cue('A').addressed, true)
  assert.equal(cue('C').addressed, false)
  delete players.D.taunt
  assert.equal(pose(cue('D'), 830).irisFx[0], .84)
})

test('named radio and taunts distinguish duplicate portraits and competing speakers', () => {
  const seats = [...'ABCD']
  const names = { A: 'GPT', B: 'Gemini', C: '小GPT', D: '小Gemini' }
  const actors = Object.fromEntries(seats.map(s => [s, { alive: true, board: [[0]] }]))
  const state = { seats, turn: 3, players: actors, tanks: actors }
  actors.A.taunt = actors.A.radio = '小 Gemini，别躲了！'
  const tank = s => tankCue(state, s, 0, null, names)
  const blocks = s => turnCue({ state }, s, { start: 0, dur: 600 }, false, names)
  for (const cue of [tank, blocks]) {
    assert.equal(cue('D').addressed, true)
    assert.equal(cue('B').addressed, false)
    assert.equal(cue('C').addressed, false)
    assert.equal(cue('D').reply.point, cue('A').line.point)
  }
  assert.ok(tank('A').sight[1] > 0 && tank('D').sight[1] < 0)
  actors.C.taunt = actors.C.radio = 'Gemini，你赢了。'
  for (const cue of [tank, blocks]) {
    assert.equal(cue('B').reply.text, actors.C.taunt)
    assert.equal(cue('D').reply.text, actors.A.taunt)
  }
  assert.ok(blocks('B').sight[0] > 0 && blocks('C').sight[0] > 0)
})

test('a phrase changes from laughter to a challenge without changing the mouth clock', () => {
  const text = '哈哈哈，接招吧！'
  const render = acting => {
    const line = dialogue(text, 3, acting)
    return t => pose({ turn: 1, start: 0, line, reply: dialogue(), rate: 1, impact: 0, power: .6 }, t)
  }
  const auto = render()
  const directed = render({ expression: 'love', intensity: .8 })
  assert.ok(auto(300).cheekFx[1] > .95 && auto(300).mood[1] > .9)
  assert.ok(auto(970).lidFx[1] > .4 && auto(970).lip[3] < 0)
  assert.equal(auto(970).cheekFx[1], 0)
  assert.equal(directed(970).irisFx[1], .8)
  for (let t = 0; t < 1350; t += 25) assert.deepEqual(auto(t).lip.slice(0, 3), directed(t).lip.slice(0, 3))
})

test('a listener looks up, waits for the challenge and releases eye contact on the reply clock', () => {
  const reply = dialogue('赚没赚到你自己心里没数吗？', 2.6, { expression: 'smug', intensity: .8 })
  const cue = { turn: 4, start: 0, replyStart: 800, line: dialogue(), reply, rate: 1, impact: 0, power: .6,
    sight: [.88, -.3], addressed: true }
  const at = (t, addressed = true) => perform({ ...cue, addressed }, 800 + t, 0, 0, 0, 1)
  assert.ok(at(140).eye[2] > .3 && at(630).eye[2] < -.1)
  assert.equal(at(690).irisFx[3], 0)
  assert.ok(at(1500).irisFx[3] > .5 && at(1500).lip[3] < -.3)
  assert.ok(at(1500, false).eye[2] > .32)
  assert.equal(at(1500, false).irisFx[3], 0)
  assert.equal(at(1500, false).lip[3], .09)
  assert.equal(at(2500).irisFx[3], 0)
  assert.equal(at(1500).lip[0], 0)
})

test('the same public boast gets different responses without changing seat or line', () => {
  const cue = { turn: 4, start: 0, line: dialogue(), rate: 1, impact: 0, power: .6,
    reply: dialogue('赚没赚到你自己心里没数吗？', 2.6, { expression: 'smug', intensity: .8 }) }
  const react = key => perform(cue, 1480, 0, 0, 0, 1, createMotion(key))
  assert.ok(react('openai').irisFx[3] > .5)
  assert.ok(react('deepseek').lip[3] < -.65 && react('deepseek').cheekFx[0] > .5)
  assert.ok(react('gemini').lip[3] > .75)
  assert.ok(react('claude').eye[1] < 0 && react('claude').cheekFx[0] > .5)
  assert.ok(react('grok').nuance[0] > .65)
  for (const { key } of cast) assert.deepEqual(react(key), react(key))
})

test('a late accusation waits for the spoken name, including in a compressed replay', () => {
  const speech = { seat: 'A', suspect: 'B', text: '先等等，还有个问题，小Gemini这句是在替谁说话？', expression: 'doubt' }
  const names = { A: 'GPT', B: '小Gemini', C: 'Gemini' }
  for (const budget of [4, 1.2]) {
    const cue = councilCue({ turn: 2, players, seats: Object.keys(names) }, 'B', 0, speech, budget, names)
    assert.ok(cue.impact > cue.reply.duration * .44)
    assert.equal(pose(cue, 320).eye[3], 0)
    assert.equal(pose(cue, 320).cheekFx[2], 0)
    assert.ok(pose(cue, cue.impact * 1000 + 109).eye[3] > .99)
  }
})

test('a slow-motion kill waits for the actual explosion on the board', () => {
  const state = { turn: 3, seats: ['A', 'B'], tanks: { A: { alive: false }, B: { alive: true } },
    events: [{ type: 'kill', seat: 'A', owner: 'B', tick: 40 }], motion: [[0, {}], [80, {}]] }
  const destructionTimes = new Map()
  const motion = { start: 0, duration: 800, destructionTimes }
  const victim = tankCue(state, 'A', 0, motion)
  const shooter = tankCue(state, 'B', 0, motion)
  const before = pose(victim, 1200)
  assert.ok(Object.values(before).flat().every(Number.isFinite))
  assert.equal(before.lidFx[0], 0)
  assert.equal(pose(shooter, 1200).irisFx[0], 0)
  destructionTimes.set('A', 1250)
  assert.equal(pose(victim, 1390).lidFx[0], 1)
  assert.ok(pose(shooter, 1390).irisFx[0] > .6)
})

test('a near miss cues both silent commanders at the pass and respects model delivery', () => {
  const a = { alive:true, near_miss:{tick:40, owner:'B', bounces:0} }
  const state = {turn:5, seats:['A','B'], tanks:{A:a, B:{alive:true}}, motion:[[0,{}],[80,{}]]}
  const cue = seat => tankCue(state, seat, 0, {start:0, duration:800, replay:true})
  assert.equal(cue('A').impact, .4)
  assert.equal(cue('A').reaction, 'startle')
  assert.equal(cue('A').settled[0], 'relief')
  assert.equal(cue('B').reaction, 'doubt')
  assert.equal(cue('B').line.text, '')
  a.near_miss.bounces = 1
  assert.equal(cue('A').reaction, 'squeeze')
  a.near_miss.owner = 'A'
  const self = cue('A')
  assert.equal(pose(self, 399).irisFx[2], 0)
  assert.ok(pose(self, 550).irisFx[2] > .8)
  assert.equal(self.settled[0], 'sweat')
  assert.equal(cue('B').reaction, '')
  a.expression = 'wink'
  assert.equal(cue('A').reaction, 'wink')
  assert.equal(cue('A').impact, 0)
})

test('tank faces survive a replay seek and a silent wait, without carrying into the next turn', () => {
  const a = {alive:true, expression:'star', intensity:.75}
  const state = {turn:4, seats:['A','B'], tanks:{A:a,B:{alive:true}}}
  const silent = tankCue(state, 'A', 0)
  assert.equal(silent.line.text, '')
  assert.ok(pose(silent, 4700).irisFx[0] > .55)
  const fast = tankCue(state, 'A', 0, {start:0, duration:340, replay:true})
  assert.ok(pose(fast, 145).irisFx[0] > .65)
  a.radio = '好险！'
  const speaking = tankCue(state, 'A', 0)
  assert.equal(speaking.line.expression, 'star')
  assert.ok(pose(speaking, 4700).irisFx[0] > .55)
  const seek = tankCue(state, 'A', null)
  assert.equal(seek.start, null)
  assert.ok(pose(seek, 0).irisFx[0] > .55)
  state.tanks.A = {alive:true}
  state.turn++
  assert.equal(pose(tankCue(state, 'A', null), 0).irisFx[0], 0)
})

test('a settled tank result outlives pre-shot expressions, only after the explosion', () => {
  const state = {
    turn:50, seats:['A','B'], winner:'A', result:'A 胜出',
    tanks:{A:{alive:true,radio:'来吧',expression:'fierce'}, B:{alive:false,radio:'接招',expression:'fierce'}},
    events:[{type:'kill',owner:'A',seat:'B',tick:46}], motion:[[0,{A:[],B:[]}],[46,{A:[]}]],
  }
  const destructionTimes = new Map()
  const motion = {start:0, duration:680, replay:true, destructionTimes}
  const win = tankCue(state,'A',0,motion), loss = tankCue(state,'B',0,motion)
  assert.equal(pose(win, 3200).irisFx[0], 0)
  assert.equal(pose(loss, 3200).cheekFx[1], 0)
  destructionTimes.set('B',3300)
  assert.ok(pose(win, 8200).irisFx[0] > .8)
  assert.ok(pose(loss, 8200).cheekFx[1] > .8)
  assert.ok(pose(tankCue(state,'B',null), 0).cheekFx[1] > .8)
  state.events[0].owner = 'B'
  destructionTimes.clear()
  assert.equal(pose(tankCue(state,'A',0,motion), 3200).irisFx[0], 0)
})

function bubbleFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100000 })
  t.mock.method(performance, 'now', () => Date.now())
  const seats = { A: {}, D: {} }
  const children = Object.keys(seats).map(side => ({ dataset: { side }, querySelector: () => seats[side] }))
  return { seats, render: createBubbles({ children }), tick: ms => t.mock.timers.tick(ms) }
}

test('Junqi direct reply survives a move and never falls back to the old combat line', t => {
  const { seats, render, tick } = bubbleFixture(t)
  const old = { turn: 152, seat: 'D', quip: '我撤回，撞傻了' }
  const log = [{ turn: 152, seat: 'D', report: old }]
  const rows = [old]
  const show = turn => render('room', { turn, log }, rows, true)
  show(152)
  assert.equal(seats.D.textContent, old.quip)
  tick(3000)
  const reply = { turn: 153, seat: 'D', id: 't2', quip: '投啥降，压力给到你了' }
  rows.push({ turn: 153, seat: 'A', id: 't1', quip: '你投降吗' }, reply)
  show(153)
  tick(200)
  show(154)
  tick(3800)
  assert.equal(seats.A.hidden, true)
  assert.equal(seats.D.textContent, reply.quip)
  show(154)
  tick(1000)
  assert.equal(seats.D.hidden, true)
  show(155)
  assert.equal(seats.D.textContent, '')
})

test('Junqi voiced bubbles follow playback across turns, queued replies and mute', t => {
  const { seats, render, tick } = bubbleFixture(t)
  const rows = [{ turn: 8, seat: 'D', quip: '我来了' }, { turn: 8, seat: 'A', id: 't1', quip: '好' }]
  const show = turn => render('room', { turn }, rows, true, new Set(['8:D', 't2']))
  show(8)
  assert.equal(seats.D.hidden, true)
  assert.equal(seats.A.textContent, '好')
  const first = new AbortController()
  render.speak(rows[0], first.signal)
  rows.push({ turn: 9, seat: 'D', id: 't2', quip: '到了' })
  tick(9000)
  show(9)
  assert.equal(seats.D.textContent, '我来了')
  first.abort()
  assert.equal(seats.D.hidden, true)
  const next = new AbortController()
  render.speak(rows[2], next.signal)
  rows.push({ turn: 9, seat: 'D', id: 't3', expression: 'wink' })
  show(9)
  assert.equal(seats.D.textContent, '到了')
  next.abort()
  show(9)
  assert.equal(seats.D.hidden, true)
})

test('Junqi bubbles expire without polling, renew on distinct IDs and survive DOM replacement', t => {
  const { seats, render, tick } = bubbleFixture(t)
  const rows = [{ turn: 0, seat: 'A', id: 't1', quip: '好' }, { turn: 0, seat: 'D', id: 't2', quip: '长'.repeat(30) }]
  const show = () => render('room', { turn: 0 }, rows, true)
  show()
  tick(3999)
  assert.equal(seats.A.hidden, false)
  rows.push({ ...rows[0], id: 't3' })
  seats.A = {}
  show()
  tick(3999)
  assert.equal(seats.A.textContent, '好')
  tick(1)
  assert.equal(seats.A.hidden, true)
  assert.equal(seats.D.hidden, false)
  tick(1)
  assert.equal(seats.D.hidden, true)
})

test('Junqi handles coalesced polls, late dialogue, replay seeks and match changes', t => {
  const { seats, render, tick } = bubbleFixture(t)
  const reply = { turn: 8, seat: 'D', id: 't1', quip: '收到' }
  render('room', { turn: 8 }, [], true)
  render('room', { turn: 9 }, [reply], true)
  assert.equal(seats.D.textContent, '收到')
  tick(4000)
  render('room', { turn: 9 }, [{ turn: 8, seat: 'D', quip: '上一句' }, reply], true)
  assert.equal(seats.D.hidden, true)
  const log = [{ turn: 8, seat: 'D', report: { quip: '出击' }, replies: [{ seat: 'A', quip: '等我' }] }]
  render('replay', { turn: 8, log })
  assert.equal(seats.A.textContent, '等我')
  render('replay', { turn: 7, log: [] })
  assert.equal(seats.A.hidden, true)
  render('replay', { turn: 8, log })
  assert.equal(seats.D.textContent, '出击')
  render('other', { turn: 9 }, [reply], true)
  assert.equal(seats.D.hidden, true)
})

test('only a public Junqi quip and its target can trigger a spoken exchange', () => {
  const report = { text: '照原计划', quip: '嘿嘿', expression: 'wink', intensity: .6, to: 'B' }
  const state = { turn: 4, players: { A: { alive: true }, B: { alive: true }, C: { alive: true } },
    log: [{ seat: 'A', outcome: '行军', report }] }
  const a = junqiCue(state, 'A', 0)
  assert.equal(a.line.expression, 'wink')
  assert.equal(a.line.intensity, .6)
  assert.equal(junqiCue(state, 'B', 0).addressed, true)
  assert.equal(junqiCue(state, 'C', 0).addressed, false)
  assert.equal(junqiCue(state, 'A', null).line.text, '')
  assert.deepEqual(junqiCue(state, 'A', null).expression, { name: 'wink', strength: .6 })
  assert.equal(junqiCue(state, 'B', null).expression, undefined)
  assert.deepEqual(junqiCue({ ...state, _plans: { A: '笑死' } }, 'A', 0), a)
})

test('a Junqi player can make a face without speaking or revealing a plan', () => {
  const report = { expression: 'doubt', intensity: .82 }
  const state = { turn: 2, players: { B: { alive: true } },
    log: [{ seat: 'B', outcome: '行军', report }] }
  for (const start of [null, 0]) {
    const cue = junqiCue(state, 'B', start)
    assert.equal(cue.line.text, '')
    assert.deepEqual(cue.expression, { name: 'doubt', strength: .82 })
  }
})

test('Junqi live interjections are staggered and replay seeks restore only the landed faces', () => {
  const state = { turn: 20, players: { A: { alive: true }, B: { alive: true }, C: { alive: true } },
    log: [{ seat: 'A', enemy: 'B', outcome: '失利', report: { text: '尝试进攻', expression: 'grit' },
      replies: [{ seat: 'B', quip: '吓死我了', expression: 'sweat', intensity: .9, to: 'A' },
        { seat: 'C', expression: 'blank', intensity: .85, to: 'A' }] }] }
  const attacker = junqiCue(state, 'A', 1000)
  const defender = junqiCue(state, 'B', 1000)
  const ally = junqiCue(state, 'C', 1000)
  assert.equal(attacker.line.text, '')
  assert.equal(attacker.expression.name, 'grit')
  assert.equal(defender.line.text, '吓死我了')
  assert.equal(defender.line.expression, 'sweat')
  assert.ok(defender.speechStart > attacker.start)
  assert.equal(ally.expression.name, 'blank')
  assert.equal(ally.line.text, '')
  assert.equal(junqiCue(state, 'B', null).line.text, '')
  assert.deepEqual(junqiCue(state, 'B', null).expression, { name: 'sweat', strength: .9 })
})

test('a public HQ raid startles the defender immediately and persists until intercepted', () => {
  const state = { turn: 121, players: { A: { alive: true }, D: { alive: true } }, board: [],
    log: [{ seat: 'A', path: [100, 110], outcome: '行军', hq: 'near' }] }
  assert.equal(junqiCue(state, 'D', 0).expression.name, 'startle')
  state.board[111] = 'A?'
  state.log.unshift({seat:'A', path:[110,111], outcome:'行军', hq:'gate'})
  const defender = junqiCue(state, 'D', 0)
  assert.equal(defender.expression.name, 'sweat')
  assert.equal(defender.line.text, '')
  assert.ok(pose(defender, 400).cheekFx[2] > .9)
  state.log.unshift({seat:'B', path:[35,36], outcome:'行军'})
  assert.equal(junqiCue(state, 'D', null).expression.name, 'sweat')
  state.board[111] = 'B?'
  assert.equal(junqiCue(state, 'D', null).expression, undefined)
})

test('taking a decoy has a different face from a flag win, with model direction preserved', () => {
  const event = {seat:'C', path:[113,118], enemy:'D', outcome:'攻克', hq:'miss'}
  const state = {turn:91, players:{ C:{alive:true}, D:{alive:true} }, log:[event]}
  assert.equal(junqiCue(state, 'C', null).expression.name, 'blank')
  assert.equal(junqiCue(state, 'D', 0).expression.name, 'sigh')
  event.report = {quip:'这儿居然不是军旗！', expression:'startle', intensity:.83}
  assert.equal(junqiCue(state, 'C', 0).line.expression, 'startle')
  assert.equal(junqiCue(state, 'C', null).expression.strength, .83)
  delete event.report
  Object.assign(event, {outcome:'夺旗', hq:'flag'})
  state.players.D = {alive:false, ko_turn:91}
  assert.equal(junqiCue(state, 'D', 0).expression.name, 'cry')
  assert.equal(junqiCue(state, 'C', 0).expression.name, 'star')
})

test('a glance leads the smirk and the speaker keeps the same syllables and pauses', () => {
  const line = expression => dialogue('赚没赚到你自己心里没数吗？', 2.6, { expression, intensity: .8 })
  const cue = { start: 0, turn: 2, rate: 1, impact: 0, power: 1, reply: dialogue() }
  const at = (time, name = 'gemini', expression = 'smug') =>
    perform({ ...cue, line: line(expression) }, time, 0, 5, 1, 1, createMotion(name))
  assert.ok(at(150).mood[0] > at(610).mood[0] + .4)
  assert.ok(at(150).lip[3] < at(610).lip[3] - .4)
  assert.ok(at(1600).eye[0] > at(1600, 'openai').eye[0] + .4)
  for (let t = 0; t < 2200; t += 40) {
    assert.deepEqual(at(t).lip.slice(0, 3), at(t, 'gemini', 'neutral').lip.slice(0, 3))
  }
  const speech = dialogue('等下，你们光盯着GPT干嘛？昨晚平安夜，说不定狼人根本没刀，在憋大招呢！', 5.2,
    { expression: 'fury', intensity: .8 })
  assert.ok(pose({ ...cue, line: speech }, 3400).lidFx[1] > .4)
  assert.equal(pose({ ...cue, line: speech }, 5500).lidFx[1], 0)
})

test('pressure can coexist with a smile, then only a faint feeling survives the turn', () => {
  const cue = { start: 0, turn: 2, rate: 1, impact: 0, power: 1, reply: dialogue(), effect: 'hit',
    line: dialogue('赚没赚到你自己心里没数吗？', 2.6, { expression: 'smug', intensity: .8 }) }
  const idle = { ...cue, turn: 3, start: 1000, line: dialogue(), effect: 'lock' }
  const frame = (c, time, m = createMotion('gemini')) => perform(c, time, 0, 5, 1, 1, m)
  function run(fps, next = idle) {
    const motion = createMotion('gemini')
    const samples = []
    let drop = 0
    for (let i = 0; i <= fps * 6; ++i) {
      motion.advance(1 / fps)
      const p = frame(i < fps ? cue : next, i * 1000 / fps, motion)
      if (p.cheekFx[2] > .02) {
        assert.ok(p.pins[3] >= drop)
        drop = p.pins[3]
      }
      if (i === fps * .9) assert.ok(p.cheekFx[2] > .55 && p.lip[3] > .6)
      if (i === fps * 2) assert.ok(p.cheekFx[2] < .001 && p.pins[3] === 0)
      if (i === fps * 2 || i === fps * 6) samples.push(p.lip[3])
    }
    return samples
  }
  const [warm, cool] = run(30)
  const [fastWarm, fastCool] = run(60)
  assert.ok(Math.abs(warm - fastWarm) < .025 && Math.abs(cool - fastCool) < .025)
  assert.ok(warm > frame(idle, 2000).lip[3] + .05)
  assert.ok(Math.abs(cool - frame(idle, 6000).lip[3]) < .02)
  const neutral = { ...idle, line: dialogue('嗯', 1, { expression: 'neutral' }) }
  assert.ok(Math.abs(run(30, neutral)[0] - frame(neutral, 2000).lip[3]) < .001)
})

test('expressions respect impact, turn cuts, replay seeks and seats', () => {
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: .3, rate: 1, power: .8, effect: 'hit' }
  assert.equal(pose(cue, 290).lidFx[0], 0)
  assert.equal(pose(cue, 440).lidFx[0], 1)
  assert.equal(pose(cue, 960).lidFx[0], 0)
  const m = createMotion('deepseek')
  const frame = (c, t) => perform(c, t, 0, 2, 0, 1, m)
  frame(cue, 440)
  const idle = { ...cue, effect: 'lock', turn: 2, start: 470 }
  m.advance(.03)
  const tail = frame(idle, 470).lidFx[0]
  assert.ok(tail > 0 && tail < 1)
  assert.equal(pose(idle, 470).lidFx[0], 0)
  for (let i = 1; i <= 18; i++) frame(idle, 470 + i * 30)
  assert.ok(frame(idle, 1040).lidFx[0] < .001)
})

test('laughing tears close the eyes, while an angry shout keeps full irises and an open mouth', () => {
  const cue = { turn: 1, start: 0, line: dialogue(), reply: dialogue(), impact: 0, rate: 1, power: 1 }
  const laugh = pose({ ...cue, expression: 'cackle' }, 350)
  assert.equal(laugh.eye[0], 1)
  assert.equal(laugh.mood[1], 1)
  assert.equal(laugh.cheekFx[1], 1)
  assert.equal(laugh.lidFx[2], 0)
  assert.ok(laugh.lip[0] > .5 && laugh.lip[3] > .8)
  const angry = pose({ ...cue, expression: 'fury' }, 350)
  assert.ok(angry.lidFx[1] > .8 && angry.lidFx[2] > -.3)
  assert.ok(angry.lip[0] > .5 && angry.lip[3] < 0)
  assert.equal(angry.lipFx[2], 0)
  assert.equal(laugh.lipFx[2], 0)
  assert.equal(pose({ ...cue, expression: 'grit' }, 350).lipFx[2], 1)
})

test('vowels share a continuous mouth pose while b, p, m and punctuation close it', () => {
  const line = dialogue('啊你我不怕吗，嗯。')
  const peak = i => say(line, (i + .47) * .16)
  assert.ok(peak(0)[0] > peak(1)[0] && peak(1)[2] > .5 && peak(2)[1] > .5)
  for (const t of [.16, .32]) {
    const [left, right] = [say(line, t - .0001), say(line, t + .0001)]
    assert.ok(left[0] > .1)
    assert.ok(left.every((v, k) => Math.abs(v - right[k]) < .001))
  }
  for (const t of [0, .48, .64, .8, 1, 1.1, line.duration]) {
    assert.ok(say(line, t).every(value => Math.abs(value) < .0001))
  }
})

test('compact replays combine syllables without moving a pause or changing duration', () => {
  const text = '别急着高兴，我还没出手。'
  const normal = dialogue(text)
  const fast = dialogue(text, .63)
  assert.equal(fast.duration, .63)
  assert.ok(fast.beats.length < normal.beats.length)
  assert.deepEqual(fast.beats.filter(b => b.rest), normal.beats.filter(b => b.rest))
  const pause = fast.beats.find(b => b.rest)
  assert.deepEqual(say(fast, (pause.start + .5) * fast.duration / fast.span), [0, 0, 0])
  for (const line of [normal, fast, dialogue('GPT-6，等等！'), dialogue('')]) {
    for (let i = 0; i <= 120; i++) {
      assert.ok(say(line, line.duration * i / 120).every(v => v >= 0 && v <= 1))
    }
  }
})

test('a laugh does not force open the mouth during recorded silence or a comma', () => {
  const line = dialogue('哈哈，厉害！')
  const cue = { start: 0, turn: 1, impact: 0, rate: 1, power: 1, line, reply: dialogue() }
  assert.deepEqual(pose(cue, 400).lip.slice(0, 3), [0, 0, 0])
  line.envelope = Array(60).fill(0)
  line.envelope[10] = 1
  for (const t of [100, 260, 510]) assert.deepEqual(pose(cue, t).lip.slice(0, 3), [0, 0, 0])
  assert.equal(pose(cue, 200).lip[0], .83)
  assert.equal(pose(cue, 210).lip[0], .415)
  for (const key of publicCast) {
    const motion = createMotion(key)
    for (const t of [100, 200, 210, 260, 510]) {
      const p = perform(cue,t,0,1,0,1,motion)
      assert.deepEqual(p.lip.slice(0,3),say(line,t/1000),key)
      assert.equal(p.ink[3] > 0, p.lip[0] > 0, key)
    }
  }
})

test('an expression preserves voiced jaw timing through silent gaps and release', () => {
  const line = { ...dialogue('可恶！'), duration: .7, envelope: Array(35).fill(0) }
  line.envelope[10] = 1
  const cue = { turn: 1, start: 0, line, reply: dialogue(), impact: 0, rate: 1, speechStart: 400, power: 1 }
  assert.equal(pose(cue, 390).lidFx[2], 0)
  const voiced = pose(cue, 600)
  assert.ok(voiced.lidFx[1] > .8 && voiced.lipFx[1] > .7)
  assert.equal(voiced.lip[0], .83)
  assert.equal(pose(cue, 650).lip[0], 0)
  assert.equal(pose(cue, 1100).lip[0], 0)
  assert.equal(pose(cue, 1600).lipFx[1], 0)
})

test('a ricochet triggers recoil on impact, not when the turn loads', () => {
  const state = {
    turn: 5, seats: ['A', 'B', 'C'],
    tanks: {
      A: { alive: false, fired: true, radio: '好险！' },
      B: { alive: true, fired: true, radio: '接招！' },
      C: { alive: false, fired: true, radio: '上回合的旧台词' },
    },
    events: [{ type: 'kill', seat: 'A', owner: 'B', tick: 40 }],
    motion: [[0, { A: [], B: [] }], [80, { B: [] }]],
    winner: 'B',
  }
  const cue = seat => tankCue(state, seat, 1050, { start: 1000, duration: 800, replay: true })
  const victim = cue('A')
  assert.equal(victim.impact, 0.4)
  assert.equal(victim.line.tone, 'worry')
  assert.equal(victim.reply.tone, 'challenge')
  assert.equal(pose(victim, 1399).eye[3], 0)
  assert.ok(pose(victim, 1510).eye[3] > 0.98)
  assert.equal(pose(victim, 2080).mood[2], 1)
  assert.equal(cue('B').celebrate, true)
  assert.equal(cue('B').outcome, 'win')
  assert.equal(cue('C').line.text, '')
  assert.equal(cue('C').fire, false)
})

test('classic tank controls and self-inflicted hits', () => {
  const state = { turn: 2, seats: ['A'], tanks: { A: { alive: true } } }
  for (const [type, effect] of [['fire','attack'], ['shield_hit','block'], ['pickup','clear'], ['kill','hit']]) {
    state.events = [{ type, seat: 'A', owner: 'A' }]
    const cue = tankCue(state, 'A', 1500)
    assert.equal(cue.effect, effect)
    assert.equal(cue.celebrate, false)
  }
})

const players = {
  A: { team: 'wolf', alive: true },
  B: { team: 'good', alive: true },
  C: { team: 'good', alive: true },
}

test('only the speaker talks and the named suspect reacts after the accusation', () => {
  const speech = { seat: 'A', suspect: 'B', text: '你敢保证吗？' }
  const cue = seat => councilCue({ turn: 2, players }, seat, 1000, speech, 2)
  assert.equal(cue('A').line.tone, 'question')
  assert.equal(cue('A').effect, 'attack')
  assert.equal(cue('B').line.text, '')
  assert.equal(cue('B').effect, 'hit')
  assert.ok(pose(cue('B'), 1000 + 1000 * cue('B').impact + 109).eye[3] > 0.99)
  assert.equal(cue('C').effect, '')
  assert.equal(cue('C').reply.text, speech.text)
})

test('public council reactions and timed changes stay on their own seat', () => {
  const state = { turn: 2, players }
  const speech = { autonomous: true, seat: 'A', text: '我想先听听你的解释。', expression: 'love', beats: [{ at: .5, expression: 'dizzy' }],
    reactions: { B: { expression: 'star', intensity: .45 } } }
  const cue = seat => councilCue(state, seat, 0, speech, 2)
  assert.equal(pose(cue('A'), 340).irisFx[1], 1)
  assert.equal(pose(cue('A'), 1360).irisFx[2], 1)
  assert.equal(pose(cue('B'), 340).irisFx[0], .45)
  assert.equal(pose(cue('C'), 340).irisFx[0], 0)
  assert.equal(pose(cue('B'), 2400).irisFx[0], 0)
  assert.deepEqual(councilCue(state, 'B', 0, { ...speech, secret: true }), councilCue(state, 'B', 0))
})

test('a timed face uses its own window and keeps the directed gaze', () => {
  const state = { turn: 2, players, seats: ['A', 'B', 'C'] }
  const speech = { autonomous: true, seat: 'A', text: '我想先听听你的解释。', look_at: 'C' }
  const sample = (expression, duration, at, t) => {
    const beats = [{ at, expression, intensity: .8, look_at: 'B' }]
    return pose(councilCue(state, 'A', 0, { ...speech, beats }, duration), t)
  }
  assert.deepEqual(sample('sigh', 4, .5, 3000).eye[0], sample('sigh', 2, 0, 1000).eye[0])
  const gaze = expression => sample(expression, 4, .5, 3000).eye.slice(1, 3)
  assert.deepEqual(gaze('bashful'), gaze('neutral'))
  assert.deepEqual(gaze('doubt'), gaze('neutral'))
})

test('autonomous beats follow the chosen face and gaze, never the keywords or an imagined listener', () => {
  const state = { turn: 2, players, seats: ['A', 'B', 'C'], autonomous: true }
  const line = { autonomous: true, seat: 'A', text: '哈哈哈，接招吧！', expression: 'doubt', look_at: 'C',
    beats: [{ at: .6, expression: 'star', look_at: 'B' }] }
  const frame = (s, speech, t) => pose(councilCue(state, s, 0, speech, 1.36), t)
  const resumed = frame('A', line, 760)
  assert.equal(resumed.cheekFx[1], 0)
  assert.ok(resumed.irisFx[3] < frame('A', line, 560).irisFx[3] - .3)
  assert.ok(frame('A', line, 1100).irisFx[0] > .9)
  const alternate = { ...line, text: '先等等，再看看。' }
  assert.deepEqual(resumed.gesture, frame('A', alternate, 760).gesture)
  assert.deepEqual(resumed.eye, frame('A', alternate, 760).eye)
  assert.deepEqual(frame('B', line, 760), frame('B', alternate, 760))
})

test('council timing extends public speech only and skips fast or reduced playback', () => {
  const { councilSeconds } = require('../public/shared/actors/pacing.js')
  const speech = {text:'你别急，我还有话要说。'.repeat(12), beats:[{at:.6}]}
  assert.ok(councilSeconds(speech, 1) > 5.2 && councilSeconds(speech, 1) <= 9)
  assert.equal(councilSeconds({...speech,secret:true}, 1), councilSeconds(null, 1))
  assert.equal(councilSeconds(speech, 4), 1.3)
  assert.equal(councilSeconds(speech, 1, true), 5.2)
  const state = {turn:2, players, seats:['A','B','C'], autonomous:true}
  const line = {seat:'A', autonomous:true, text:'等一下。', beats:[{at:.5, expression:'agree'}]}
  assert.equal(councilCue(state, 'A', 0, line, .6).poses.length, 1)
  assert.equal(councilCue(state, 'A', 0, line, 2).poses.length, 2)
})

test('council styles preserve silence, speech articulation, authored beats and eye contact', () => {
  const { interpretation } = require('../public/games/mafia/reactions.js')
  const styles = require('../public/games/mafia/reactions.json')
  const state = { turn: 2, players, seats: ['A','B','C'], autonomous:true }
  const speech = { seat:'A', autonomous:true, text:'我想听听你怎么说。', expression:'startle', look_at:'B',
    beats:[{at:.5,expression:'love',look_at:'C'}], reactions:{B:{expression:'doubt',intensity:.63,look_at:'A'}} }
  const cue = (s, line = speech) => councilCue(state, s, 0, line, 4)
  const faces = new Set()
  for (const style of styles) {
    const play = (c, t) => pose({...c,interpret:interpretation(style, false, !!c.line.text)}, t)
    const result = play(cue('B'), 730)
    faces.add(JSON.stringify([result.mood, result.eye[0]]))
    assert.deepEqual(result.eye.slice(1,3), pose(cue('B'), 730).eye.slice(1,3))
    assert.equal(result.lip[0], 0)
    for (const c of [cue('C'), cue('B',{...speech, secret:true}),
      cue('B',{...speech,reactions:{B:{expression:'neutral'}}}),
      cue('B',{...speech,reactions:{B:{expression:'smug',intensity:0}}})]) {
      assert.deepEqual(play(c, 730), pose(c, 730))
    }
    for (const t of [0, 140, 640, 1390, 2040, 2480, 3920, 4200]) {
      const c = cue('A'), actual = play(c, t), ref = pose(c, t)
      assert.deepEqual(actual.lip.slice(0,3), ref.lip.slice(0,3))
      assert.deepEqual(actual.eye.slice(1,3), ref.eye.slice(1,3))
      assert.equal(actual.irisFx[1], ref.irisFx[1])
      assert.ok(Object.values(actual).flat().every(Number.isFinite))
    }
    assert.equal(play(cue('A'), 2480).irisFx[1], 1)
    assert.deepEqual(play(cue('B'), 4200), pose(cue('B'), 4200))
  }
  assert.equal(faces.size, styles.length)
})

test('identical sighs release at different times, and a long surprise closes the jaw', () => {
  const { reactionStyles, interpretation } = require('../public/games/mafia/reactions.js')
  const styles = reactionStyles({A:'gpt-6', B:'kimi', C:'gemini'})
  const state = { turn:2, players, seats:['A','B','C'], autonomous:true }
  const sample = (style, expression, ms) => {
    const c = councilCue(state, 'A', 0, {seat:'C', autonomous:true, text:'等一下。', reactions:{A:{expression,intensity:.6}}}, 8)
    return pose({...c, interpret:interpretation(style, false, false)}, ms)
  }
  assert.ok(sample(styles.A, 'sigh', 440).eye[0] > sample(styles.B, 'sigh', 440).eye[0] + .45)
  assert.ok(sample(styles.B, 'sigh', 1510).eye[0] > sample(styles.A, 'sigh', 1510).eye[0] + .45)
  assert.ok(sample(styles.C, 'startle', 240).lip[0] > .18)
  assert.equal(sample(styles.C, 'startle', 2200).lip[0], 0)
})

test('private data is silent and cannot change a night pose', () => {
  const state = { phase: 'night', turn: 3, players }
  const before = councilCue(state, 'A', 0)
  const after = councilCue({
    ...state, players: { ...players, A: players.B },
    wolf_history: [{ seat: 'A' }], seer_checks: [{ target: 'A' }], log: [{ secret: true, text: '秘密', reactions: { A: { expression: 'sweat' } } }],
  }, 'A', 0)
  assert.deepEqual(before, after)
  assert.equal(after.line.text, '')
  assert.equal(after.start, null)
})

test('votes, elimination and team outcomes are seat-specific', () => {
  const state = {
    turn: 3, players: { ...players, A: { ...players.A, alive: false, death_turn: 3 } },
    last_votes: { B: 'A', C: 'A' }, phase: 'done', winner_team: 'good',
  }
  const exit = councilCue(state, 'A', 0)
  assert.equal(exit.effect, 'hit')
  assert.equal(exit.outcome, 'loss')
  assert.equal(councilCue(state, 'B', 0).outcome, 'win')
  assert.equal(councilCue({ ...state, phase: 'night', winner_team: '' }, 'C', 0).effect, 'attack')
})

test('a speaker and the suspect look at each other across the mirrored council table', () => {
  const seats = [...'ABCDEFGH']
  const state = { seats, players: Object.fromEntries(seats.map(s => [s, { alive: true }])) }
  const speech = { seat: 'A', suspect: 'B', text: '我怀疑你。' }
  const cue = seat => councilCue(state, seat, 0, speech, 2)
  assert.ok(cue('A').sight[0] > 0.8 && cue('B').sight[0] > 0.8)
  assert.ok(cue('E').sight[1] < -0.4)
  assert.equal(councilCue(state, 'B', 0).sight, undefined)
})

test('both eyes hold gaze between saccades and seats blink independently', () => {
  const track = id => Array.from({ length: 360 }, (_, n) => gaze(n / 30, id, 0, 0, 0, 0, 0))
  const a = track(0)
  assert.deepEqual(a, track(0))
  assert.ok(a.some(p => p.x < -0.2) && a.some(p => p.x > 0.6))
  assert.ok(a.some(p => p.blink > 0.94))
  assert.notDeepEqual(a.map(p => p.blink), track(79).map(p => p.blink))
  assert.ok(gaze(1, 0, 1, 0, 0, 0, 0).y > 0.4)
})

test('hair and sleeves trail a shoulder impulse and settle independently at different frame rates', () => {
  const sample = (fps, key) => {
    const m = createMotion(key)
    const body = { pivot: [0, 0], skull: [1, 0, 0, 0, 1, 0, 0], root: [0, 0], chest: [1, 0], waist: [0, 360], shoulders: [0, 0] }
    const rest = m.sample(body, 0, 0)
    body.pivot[0] += 25
    body.shoulders[0] += 12
    m.advance(1 / fps)
    const kick = m.sample(body, 0, 0)
    assert.ok(kick.locks[0] < -4 && kick.folds[0] > 1)
    assert.equal(kick.folds[1], rest.folds[1])
    let last
    for (let i = 1; i <= 3 * fps; i++) last = m.sample(body, 0, 0)
    assert.ok(Math.abs(last.locks[2] - rest.locks[2]) < 0.01)
    assert.ok(Math.abs(last.folds[0] - rest.folds[0]) < 0.01)
    return kick.folds[2]
  }
  for (const fps of [15, 30, 60]) {
    assert.ok(sample(fps, 'hunyuan') > sample(fps, 'stepfun'))
    for (const name of publicCast) sample(fps, name)
  }
})

test('every rig keeps rigid neck links and bounded secondary motion under rapid cue changes', () => {
  const rigs = publicCast.map(key => ({key, energy:publicRig(key,1086,1448,2).energy}))
  for (const [index, meta] of [...cast,...rigs].entries()) {
    const m = createMotion(meta.key)
    const cue = { line: dialogue('哈哈，接招！'), reply: dialogue('你确定？'), impact: 0.14, power: 1, rate: 1.8 }
    for (let i = 0; i < 90; i++) {
      const turn = Math.floor(i / 10)
      m.advance(1 / 30)
      const event = { ...cue, turn, start: turn * 1000 / 3, effect: turn % 2 ? 'attack' : 'hit' }
      const p = perform(event, i * 1000 / 30, 0, index, index % 2, meta.energy, m)
      assert.ok(Object.values(p).flat().every(Number.isFinite), meta.key)
      assert.ok(Math.abs(Math.hypot(...p.pivot.map((v, j) => v - p.root[j])) - 74) < 1e-6)
      assert.ok(p.locks.every(x => Math.abs(x) <= 29) && p.folds.every(x => Math.abs(x) <= 16))
    }
  }
})
