import * as T from '/three.module.min.js'
import { group } from './shapes.js'

// See tools/web/life_rig.py. All four parts share the original bone hierarchy,
// so the costume moves with the body without a separate animation mixer.
async function readRig(file) {
  const response = await fetch('/games/life/' + file)
  if (!response.ok) throw Error(file + ' ' + response.status)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const buffer = await new Response(stream).arrayBuffer()
  const length = new DataView(buffer).getUint32(0, true)
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)))
  const data = buffer.slice(length + 4)
  let offset = 0
  function read(Type, n) {
    const view = new Type(data, offset, n)
    offset += view.byteLength
    return view
  }
  const parts = {}
  for (const [part, [count, size]] of Object.entries(info.groups)) {
    const geometry = new T.BufferGeometry()
    geometry.setIndex(new T.BufferAttribute(read(Uint16Array, size), 1))
    const points = Float32Array.from(read(Int16Array, count * 3), (v, k) => v / 30000 + (k % 3 === 1 ? 1 : 0))
    geometry.setAttribute('position', new T.BufferAttribute(points, 3))
    geometry.setAttribute('normal', new T.BufferAttribute(read(Int8Array, count * 3), 3, true))
    geometry.setAttribute(
      'color',
      new T.BufferAttribute(
        Float32Array.from(read(Uint8Array, count * 3), (v) => (v / 255) ** 2),
        3,
      ),
    )
    geometry.setAttribute('skinIndex', new T.BufferAttribute(read(Uint8Array, count * 4), 4))
    geometry.setAttribute('skinWeight', new T.BufferAttribute(read(Uint8Array, count * 4), 4, true))
    geometry.morphTargetsRelative = true
    if (part === 'face') {
      geometry.morphAttributes.position = info.morphs.map((name) => {
        const a = new T.BufferAttribute(
          Float32Array.from(read(Int16Array, count * 3), (v) => v / 1e6),
          3,
        )
        a.name = name
        return a
      })
    }
    parts[part] = geometry
  }
  if (offset !== data.byteLength) throw Error(file)
  return { parts, info }
}
export const loadResidents = () => Promise.all(['tide-6.rig', 'iris-23.rig'].map(readRig))

// Drape the long, layered skirts over the knees as the wearer sits.
// The same displacement field covers ribbons, trim, petticoat and apron.
function drape(geometry, hips, knee) {
  const base = geometry.attributes.position
  const seated = new Float32Array(base.count * 3)
  const tucked = new Float32Array(base.count * 3)
  for (let i = 0; i < base.count; i++) {
    const x = base.getX(i),
      y = base.getY(i),
      z = base.getZ(i)
    const length = Math.max(0, hips - y)
    const front = T.MathUtils.smoothstep(z, -0.13, 0.09)
    const bend = T.MathUtils.smoothstep(length, 0, 0.19)
    const fold = Math.min(length, knee)
    const drop = Math.max(0, length - knee)
    const height = (0.035 + 0.48 * z) * front - 0.099 * (1 - front)
    seated[3 * i] = x * 0.079 * bend
    seated[3 * i + 1] = bend * (length + height - drop * (0.26 + 0.88 * front))
    seated[3 * i + 2] = bend * ((0.46 + 0.54 * front) * fold + 0.46 * z + 0.12 * drop - z)
    tucked[3 * i] = -x * 0.22 * bend
    tucked[3 * i + 2] = -z * 0.81 * bend
  }
  geometry.morphAttributes.position = [new T.BufferAttribute(seated, 3), new T.BufferAttribute(tucked, 3)]
}

function surface(part) {
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  // Preserve the cel palette and painted eye highlights under the house lights.
  // Retain ambient colour and time of day even on the bright side of a face.
  material.customProgramCacheKey = () => part
  material.onBeforeCompile = (shader) => {
    // Centroid interpolation keeps tiny trim triangles from extrapolating
    // colours beyond the edge of a pixel when MSAA is enabled.
    for (const stage of ['vertex', 'fragment']) {
      const chunk = 'color_pars_' + stage
      shader[stage + 'Shader'] = shader[stage + 'Shader'].replace(
        '#include <' + chunk + '>',
        T.ShaderChunk[chunk].replaceAll('varying ', 'centroid varying '),
      )
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 lit = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb,vec3(.001));
      float key = dot(lit,vec3(.24,.61,.15));
      vec3 tone = mix(lit,vec3(.52 + .48 * smoothstep(.56,.88,key)),.35);
      outgoingLight = diffuseColor.rgb * tone;
      ${part === 'face' ? 'outgoingLight = diffuseColor.rgb * mix(tone,vec3(.98,.97,1.),.57);' : ''}
      ${
        part === 'hair'
          ? `
        float edge = 1.-abs(dot(normal,vec3(0.,0.,1.)));
        float band = smoothstep(.57,.82,normal.y)*(1.-smoothstep(.84,.98,normal.y));
        outgoingLight += (diffuseColor.rgb + .07)*(.24*edge*edge+.27*band)*min(1.,key);
      `
          : ''
      }
      #include <opaque_fragment>
    `,
    )
  }
  return material
}

export function rig(root, { parts, info }) {
  const model = group(root)
  model.name = info.source
  const bones = [],
    byName = {}
  for (const [name, parent, x, y, z] of info.bones) {
    const bone = new T.Bone()
    bone.name = name
    bone.position.set(x, y, z)
    ;(bones[parent] ?? model).add(bone)
    bones.push(bone)
    byName[name] = bone
  }
  model.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(bones)
  const hip = byName.Hips.position.y
  drape(parts.dress, hip, -byName.LeftLeg.position.y)
  const meshes = {}
  for (const [name, geometry] of Object.entries(parts)) {
    const mesh = new T.SkinnedMesh(geometry, surface(name))
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = name !== 'face'
    mesh.bind(skeleton, new T.Matrix4())
    // Bounding the original standing pose would discard extended arms and sleepers.
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.85, 0), 1.65)
    model.add(mesh)
    meshes[name] = mesh
  }
  return {
    bones: byName,
    hip,
    dress: meshes.dress.morphTargetInfluences,
    express(key, value) {
      const face = meshes.face
      face.morphTargetInfluences[face.morphTargetDictionary[key]] = value
    },
  }
}
