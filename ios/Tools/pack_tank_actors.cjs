// Bake the web actors into the standalone iOS project. No network or WebView at runtime.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname,'../../public/shared/actors')
const out = path.resolve(__dirname,'../Arena/Resources')
const read = file => fs.readFileSync(path.join(root,file),'utf8')
const cast = JSON.parse(read('cast.json'))
const fields = new Map()
function metal(source) {
  // Both shaders use the same parameter block. Pad float3 and every matrix column
  // to 16 bytes, keeping the exact column order of the WebGL rig.
  return source.replace(/^ *(?:#version|precision |in |out |layout\().*$/gm,'')
    .replace(/^ *uniform (\w+) (.*);/gm, (_,type,list) => {
      if (type !== 'int' && type !== 'sampler2D')
        for (const key of list.split(',')) fields.set(key,type)
      return ''
    })
    .replace(/\bvec([234])\b/g,'float$1')
    .replace(/\batan\(/g,'atan2(')
    .replace(/float\[11\]\((.*)\);/,'{$1};')
    .replace('discard;', 'discard_fragment();')
}
const vert = metal(read('actor.vert')).replace('void main()', 'Varyings run()')
  .replace(/gl_Position=(.*);/,'return { $1, p, light, opacity };')
const frag = metal(read('actor.frag')).replace('void main()', 'float4 run()')
  .replace('color=float4','return float4')
  .replace(/return textureLod\(.*?;/,`
    constexpr sampler s(filter::linear,address::clamp_to_edge);
    float4 c=base.sample(s,a/float2(1536.,1024.),level(0));
    return float4(c.rgb/max(c.a,0.0001f),c.a);`)
const types = {mat3:'float3x3',vec3:'float3',vec4:'float4'}
const params = [...fields].map(([k,t]) => types[t]+' '+k+';').join('\n')
const bind = source => source.replace(new RegExp('\\b('+[...fields.keys()].join('|')+')\\b','g'), 'params.$1')
const shader = `#include <metal_stdlib>
using namespace metal;
struct Uniforms {
${params}
};
struct Varyings { float4 position [[position]]; float2 p; float light,opacity; };
struct Skeleton {
 constant Uniforms &params;
 int part;
 float2 coord,p;
 float light,opacity;
 ${bind(vert)}
};
vertex Varyings skeleton(uint id [[vertex_id]],uint part [[instance_id]],constant Uniforms &u [[buffer(0)]]) {
 Skeleton rig{u,int(part),float2(id%73,id/73)/72.0f,{},1,1};
 return rig.run();
}
struct Features {
 constant Uniforms &params;
 texture2d<float> base;
 int part;
 float2 p;
 float light,opacity;
 ${bind(frag)}
};
fragment float4 features(Varyings v [[stage_in]],constant Uniforms &u [[buffer(0)]],
                        texture2d<float> atlas [[texture(0)]],constant int &part [[buffer(1)]]) {
 Features rig{u,atlas,part,v.p,v.light,v.opacity};
 return rig.run();
}`

// The shared animation modules are pure functions. Keep their local variables
// private and expose only named exports in dependency order to JavaScriptCore.
function moduleBody(file) {
  const names = []
  const source = read(file).replace(/^import .*$/gm,'').replace(/^export \{ .* \}$/gm,'')
    .replace(/^export (function|const) (\w+)/gm, (_,kind,key) => {
      names.push(key)
      return kind+' '+key
    })
  return 'const {'+names+'} = (()=>{\n'+source+'\nreturn {'+names+'};\n})();\n'
}
const binding = read('renderer.js').match(/function binding\([\s\S]*?\n\}/)[0]
const modules = ['pacing','dynamics','gaze','expressions','articulation','conversation','performance','../seat-cues']
const script = modules.map(f=>moduleBody(f+'.js')).join('') + binding + '\n' +
  'const cast='+JSON.stringify(cast)+', fields='+JSON.stringify([...fields])+';\n' +
  fs.readFileSync(path.join(__dirname,'tank_performance.cjs'),'utf8')
let stride = 0
const offsets = {}
for (const [key,type] of fields) {
  offsets[key] = stride
  stride += type === 'mat3' ? 12 : 4
}
new Function(script)
fs.writeFileSync(path.join(out,'tank-rig.json'), JSON.stringify({script,shader,stride,offsets},null,2)+'\n')
for (const {key} of cast) {
  const atlas = path.join(out,'rig-'+key+'.webp')
  const bytes = fs.readFileSync(path.join(root,key+'.webp'))
  if (!fs.existsSync(atlas) || !bytes.equals(fs.readFileSync(atlas))) fs.writeFileSync(atlas, bytes)
}
console.log(cast.length,'actors,',stride,'floats per pose')
