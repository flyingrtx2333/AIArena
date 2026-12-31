// Run at repository root. Three r180 is shared with the other games.
// Only the imported addon classes are packaged. Avoid fetching embedded GLB
// images through blob URLs so the game works under the arena's existing CSP.
const esbuild=require('esbuild')
const fs=require('node:fs')
const imports=new Map()
const dir='public/games/prophunt/'
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.js')&&!f.endsWith('.min.js'))){
 for(const match of fs.readFileSync(dir+f,'utf8').matchAll(/import\s*\{([^}]+)\}\s*from '\.\/addons.min.js'/g)){
  for(const name of match[1].split(','))imports.set(name.trim(),true)
 }
}
const folders={
 OrbitControls:'controls', RoundedBoxGeometry:'geometries',
 GLTFLoader:'loaders',HDRLoader:'loaders',SkeletonUtils:'utils',BufferGeometryUtils:'utils'
}
const parts=Array.from(imports.keys(),key=>{
 const src=({clone:'SkeletonUtils',mergeGeometries:'BufferGeometryUtils'})[key]||key
 return 'export {'+key+'} from "three/addons/'+(folders[src]||'postprocessing')+'/'+src+'.js"'
})
esbuild.build({
 stdin:{contents:parts.join('\n'),resolveDir:process.cwd()},bundle:true,minify:true,format:'esm',
 banner:{js:'/* Three.js r180 addons | MIT | see /three.LICENSE | tools/web/prophunt-addons.cjs */'},
 outfile:dir+'addons.min.js',
 plugins:[{name:'arena-three',setup(b){
   b.onResolve({filter:/^three$/},()=>({path:'/three.module.min.js',external:true}))
   b.onLoad({filter:/GLTFLoader\.js$/},({path})=>{
    const original=fs.readFileSync(path,'utf8')
    const code=original.replace(/isObjectURL = true;[\s\S]*?return sourceURI;/,`
      const blob=new Blob([bufferView],{type:sourceDef.mimeType})
      if (typeof createImageBitmap==='function')return blob
      return new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result)
        reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(blob)
      })`).replace('loader.load( LoaderUtils.resolveURL( sourceURI, options.path )',`
       if(sourceURI instanceof Blob){
         createImageBitmap(sourceURI,{colorSpaceConversion:'none',premultiplyAlpha:'none'}).then(image=>{
           const t=new Texture(image);t.needsUpdate=true;resolve(t)
         },reject)
         return
       }
       loader.load( LoaderUtils.resolveURL( sourceURI, options.path )`)
    if(code.includes('isObjectURL = true;')||!code.includes('sourceURI instanceof Blob'))throw Error('Check GLTFLoader version')
    return {contents:code,loader:'js'}
   })
 }}]
 }).then(()=>{
  const out=dir+'addons.min.js'
  const code=fs.readFileSync(out,'utf8')
  fs.writeFileSync(out,code.replace(/^ +\t+/gm,'  '))
})
