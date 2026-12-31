// Grab3D Soldier and Female Soldier, CC0. See actors/SOURCES.md.
// Each clone gets its own skeleton and uniform. Geometry and PBR maps are shared.
import * as THREE from '/three.module.min.js'
import { GLTFLoader } from './addons.min.js'
import { clone } from './addons.min.js'

const TAU = Math.PI * 2
const {clamp, smoothstep} = THREE.MathUtils
const rig = new GLTFLoader()

function uniform(mesh, red, height) {
  const material = mesh.material.clone()
  material.side = THREE.FrontSide
  material.map.anisotropy = 4
  // The model is a single mesh with one texture atlas. Mask in bind space
  // before skinning, keeping all original seams, fabric normals and buckles.
  material.onBeforeCompile = shader => {
    shader.uniforms.unitTint = { value: new THREE.Color(red ? 0xff3727 : 0x1686ff) }
    shader.uniforms.rigHeight = { value: height }
    shader.vertexShader = 'varying vec3 bindPoint;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nbindPoint = position;')
    shader.fragmentShader = 'uniform vec3 unitTint; uniform float rigHeight; varying vec3 bindPoint;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        float y = bindPoint.y / rigHeight;
        float x = abs(bindPoint.x);
        float z = bindPoint.z;
        float compact = 1.0 - step(1.75,rigHeight);
        float luminance = dot(diffuseColor.rgb, vec3(0.22,0.69,0.09));
        float vest = smoothstep(0.563,0.568,y) * (1.0 - smoothstep(0.797,0.829,y));
        float helmet = smoothstep(0.936,0.942,y);
        vec2 elbow = mix(vec2(0.64,-0.77),vec2(0.50,-0.866),compact);
        vec2 shoulder = mix(vec2(0.186,1.407),vec2(0.165,1.312),compact);
        float along = dot(vec2(x,bindPoint.y) - shoulder,elbow)/mix(0.28,0.22,compact);
        float sleeve = smoothstep(0.211,0.237,x);
        float armband = sleeve * step(0.44,along)*(1.0-step(0.74,along));
        float reflective = sleeve * step(0.51,along)*(1.0-step(0.63,along));
        float glove = sleeve*smoothstep(1.77,1.85,along);
        float leg = smoothstep(0.12,0.17,y)*(1.0-smoothstep(0.556,0.564,y));
        vec3 graphite = vec3(0.213,0.27,0.34) * luminance;
        vec3 shaded = mix(diffuseColor.rgb,graphite,max(leg*0.86,glove));
        vec3 fabric = vec3(0.095,0.135,0.18) + unitTint*(2.68+1.25*armband);
        shaded = mix(shaded, luminance*fabric, max(vest,helmet)*(1.0-glove));
        // Pouches, belt and the two shoulder harnesses retain their own finish.
        float pocket = smoothstep(0.167,0.18,z+compact*0.037)*step(y,0.696);
        float strap = smoothstep(0.093,0.113,x)*(1.0-smoothstep(0.145,0.165,x))*step(0.74,y);
        shaded = mix(shaded,graphite,vest*max(pocket,strap)*0.91);
        shaded = mix(shaded,graphite,armband*0.41);
        diffuseColor.rgb = mix(shaded,vec3(0.79,0.84,0.875)*sqrt(luminance)*1.7,reflective);
      `)
  }
  mesh.material = material
  mesh.castShadow = mesh.receiveShadow = true
  // GLTFLoader's bind-pose sphere is not conservative for a full stride.
  mesh.frustumCulled = false
}

function tracks(gltf, name) {
  const clip = THREE.AnimationClip.findByName(gltf.animations, name)
  const channels = new Map()
  for (const track of clip.tracks) {
    const sampler = track.createInterpolant()
    channels.set(track.name, phase => sampler.evaluate(phase * clip.duration))
  }
  return channels
}

// Sample a small distributed set of toe and heel vertices in skin space.
// Bone offsets alone miss the soles and can make a crouch hover.
function contactSamples(mesh) {
  const p = mesh.geometry.attributes.position
  const regions = new Map()
  const hands = [new Map(),new Map()]
  const joints = mesh.geometry.attributes.skinIndex
  for (let i = 0; i < p.count; i++) {
    const joint = joints.getX(i)
    if (joint === 15 || joint === 23) {
      const hand = hands[joint === 15 ? 0 : 1]
      const key = Math.floor(p.getX(i)*44)*64+Math.floor(p.getZ(i)*48)
      if (!hand.has(key) || p.getY(i) < p.getY(hand.get(key))) hand.set(key,i)
    }
    if (p.getY(i) > 0.075) continue
    const key = Math.floor(p.getX(i)*18) * 32 + Math.floor(p.getZ(i)*23)
    if (!regions.has(key) || p.getY(i) < p.getY(regions.get(key))) regions.set(key,i)
  }
  return {soles:Array.from(regions.values()), fingers:hands.map(h => Array.from(h.values()))}
}

function operator(gltf, red, female) {
  const root = new THREE.Group(), body = clone(gltf.scene)
  const height = female ? 1.7 : 1.8
  root.add(body)
  body.scale.setScalar(1.7/height)
  const mesh = body.getObjectByProperty('isSkinnedMesh', true)
  uniform(mesh, red, height)
  const {soles,fingers} = contactSamples(mesh)
  const joints = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name,b]))
  const rest = new Map(mesh.skeleton.bones.map(b => [b,b.quaternion.clone()]))
  const walk = tracks(gltf, 'walk'), run = tracks(gltf,'run')
  const clips = mesh.skeleton.bones.map(b => ({
    bone:b, step:walk.get(b.name+'.quaternion'), sprint:run.get(b.name+'.quaternion'),
    from: new THREE.Quaternion(),
  }))
  const hips = joints.Hips, base = hips.position.clone()
  const top = new THREE.Quaternion(), parent = new THREE.Quaternion(), rotation = new THREE.Quaternion()
  const start = new THREE.Vector3(), finish = new THREE.Vector3()
  const local = new THREE.Matrix4(), point = new THREE.Vector3()
  const axisX = new THREE.Vector3(1,0,0), axisY = new THREE.Vector3(0,1,0)
  const hipStart = new THREE.Vector3()
  let lastYaw = null, turn = 0, lastTime, lastMode, changeStart, changeLength, reachStart = 0

  // Aim a segment in actor space using the bind joint as its twist reference.
  // The two rigs have different rest axes and different arm proportions.
  function aim(bone, child, x, y, z, weight = 1) {
    const bind = rest.get(bone)
    start.copy(child.position).normalize().applyQuaternion(bind)
    bone.parent.getWorldQuaternion(parent).invert()
    finish.set(x,y,z).normalize().applyQuaternion(top).applyQuaternion(parent)
    rotation.setFromUnitVectors(start,finish).multiply(bind)
    bone.quaternion.slerp(rotation,weight)
  }

  function pose(phase, speed, grip, air, caught, crouch, time, distance) {
    const dt = time - lastTime
    const continuous = Number.isFinite(dt) && dt >= 0 && dt < 0.16
    const mode = (caught ? 16 : 0) + (air ? 8 : 0) + (grip ? 4 : 0) + (crouch ? 2 : 0) + (speed > 0.15 ? 1 : 0)
    if (!continuous) {
      changeStart = undefined
      turn = 0
    } else if (mode !== lastMode) {
      // Crossfade from the actual displayed pose, even when a grab cuts a stride short.
      changeStart = lastTime
      changeLength = caught ? 0.32 : ((mode ^ lastMode) & 2) ? 0.24 : 0.145
      reachStart = body.position.z
      hipStart.copy(hips.position)
      for (const {bone,from} of clips) from.copy(bone.quaternion)
    }
    const t = phase / TAU - Math.floor(phase / TAU)
    const stride = Math.sin(phase), moving = caught ? 0 : smoothstep(speed,0.01,0.37)
    const running = smoothstep(speed,0.31,0.85), low = caught || crouch
    const bob = Math.sin(phase * 2)
    const yaw = root.rotation.y
    if (continuous && dt > 0 && lastYaw !== null) {
      const rate = clamp(Math.sin(yaw - lastYaw)/(dt*6), -1, 1)
      turn += (rate - turn)*(1 - Math.exp(-dt*13))
    }
    lastYaw = yaw
    lastTime = time
    lastMode = mode
    root.getWorldQuaternion(top)
    body.position.set(0,0,0)
    // Seek by phase instead of elapsed time, including on pause and rewind.
    for (const {bone,step,sprint} of clips) {
      bone.quaternion.copy(rest.get(bone))
      if (moving && step && sprint) {
        rotation.fromArray(step(t))
        parent.fromArray(sprint(t))
        bone.quaternion.slerp(rotation.slerp(parent,running),moving)
      }
    }
    hips.position.copy(base)
    if (moving) {
      start.fromArray(walk.get('Hips.position')(t))
      finish.fromArray(run.get('Hips.position')(t))
      hips.position.lerp(start.lerp(finish,running),moving)
    }
    if (grip && !caught) {
      // Brace the shoulder girdle so locomotion does not swing one hand
      // through the crate while pulling the other away.
      for (const bone of [hips, joints.Spine, joints.Spine01, joints.Spine02,
        joints.LeftShoulder,joints.RightShoulder,joints.LeftHand,joints.RightHand]) {
        bone.quaternion.slerp(rest.get(bone),0.96)
      }
    }
    const breath = Math.sin((time || 0)*2.5 + (female ? 1.6 : 0))*(1-moving)
    const target = Number.isFinite(distance) ? clamp(distance,0.37,0.81) : 0.655
    const reach = smoothstep(target,0.42,0.71)
    const lean = caught ? 0.52 : crouch ? 0.32 : grip ? (female ? 0.39 : 0.16)*reach : 0.045 * (1-moving)
    joints.Spine02.rotateOnAxis(axisX,lean)
    joints.Spine01.rotateX(0.012*breath)
    joints.Spine01.rotateZ(-turn * 0.105)
    joints.Spine.rotateY(turn * (grip ? 0.016 : 0.14))
    joints.Head.rotateOnAxis(axisX,caught ? 0.64 : -lean * 0.56)
    joints.Head.rotateOnAxis(axisY,turn * 0.24 + (1-moving)*0.075*Math.sin(phase))
    if (low) hips.position.z -= caught ? 14 : 8.5
    for (const [side, sign] of [['Left',1],['Right',-1]]) {
      const arm = joints[side+'Arm'], elbow = joints[side+'ForeArm'], hand = joints[side+'Hand']
      const thigh = joints[side+'UpLeg'], knee = joints[side+'Leg'], ankle = joints[side+'Foot']
      const toe = joints[side+'ToeBase']
      const swing = sign * stride * moving
      if (low) {
        const a = (caught ? 1.24 : 0.96) + swing * 0.32
        const b = (caught ? -0.94 : -0.72) + swing * 0.29
        aim(thigh,knee,sign*0.18,-Math.cos(a),Math.sin(a))
        aim(knee,ankle,sign*0.035,-Math.cos(b),Math.sin(b))
        aim(ankle,toe,sign*0.22,-0.82 + swing*0.15,1)
      } else if (air) {
        aim(thigh,knee,sign*0.1,-0.82,0.51 + sign*0.32)
        aim(knee,ankle,0,-0.64,-0.72 + sign*0.27)
      }
      if (grip && !caught) {
        aim(arm,elbow,sign*0.19,-0.91 + reach*0.53,0.29 + reach*0.65)
        aim(elbow,hand,-sign*0.13,0.44 - reach*0.29,1)
      } else if (air) {
        aim(arm,elbow,sign*0.79,-0.5,-0.24)
        aim(elbow,hand,sign*0.32,-0.35,0.87)
      } else if (low || moving < 1) {
        const amount = low ? 1 : 1-moving
        aim(arm,elbow,sign*0.23,-1,low ? 0.28 - swing*0.3 : -0.13,amount)
        aim(elbow,hand,-sign*0.1,caught ? -0.88 : crouch ? -0.28 : -0.84,low ? 0.84 : 0.35,amount)
      }
    }

    let progress = 1
    if (changeStart !== undefined) {
      progress = smoothstep(time-changeStart,0,changeLength)
      hips.position.lerp(hipStart,1-progress)
      for (const {bone,from} of clips) bone.quaternion.slerp(from,1-progress)
      if (progress >= 1) changeStart = undefined
    }
    body.updateMatrixWorld(true)
    local.copy(root.matrixWorld).invert().multiply(mesh.matrixWorld)
    // Measure fingertip reach on the actual skinned gloves. Take a small
    // half-step to make contact rather than extending arm bone lengths.
    let step = 0
    if (grip && !caught) {
      for (const hand of fingers) {
        let front = -Infinity
        for (const i of hand) front = Math.max(front,mesh.getVertexPosition(i,point).applyMatrix4(local).z)
        step += (target - front)*0.5
      }
    }
    body.position.z = THREE.MathUtils.lerp(reachStart,clamp(step,-0.095,0.14),progress)
    if (!air) {
      let min = Infinity
      for (const i of soles) min = Math.min(min,mesh.getVertexPosition(i,point).applyMatrix4(local).y)
      if (Number.isFinite(min)) {
        const lift = low ? 0 : running * 0.038 * Math.max(0,bob)
        body.position.y = lift - min
      }
    }
  }
  pose(0,0,false,false,false,false)
  return {root,pose}
}

export async function squad() {
  const get = name => rig.loadAsync(new URL('./actors/'+name+'-play.glb',import.meta.url).href)
  const [male,female] = await Promise.all([get('soldier'),get('female-soldier')])
  return [operator(male,false,false),operator(female,false,true),operator(male,true,false),operator(female,true,true)]
}
