globalThis.ProgressEvent??=class extends Event{}
import {readFileSync} from 'node:fs'
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {layout,forms} from '../../public/games/prophunt/maps.js'
import {narrowPhase} from '../../public/games/prophunt/precision.js'

export async function precision(id){
 const map=layout(id),models={}
 for(const skin of map.pool){
 const file=readFileSync(new URL('../../public/games/prophunt/'+(map.port?'city/':'stock/')+skin+'.glb',import.meta.url))
 const n=file.readUInt32LE(12),json=JSON.parse(file.toString('utf8',20,n+20))
 delete json.images;delete json.textures;delete json.extensionsRequired
 json.materials=json.materials.map(m=>({doubleSided:m.doubleSided}))
 json.buffers[0].uri='data:application/octet-stream;base64,'+file.subarray(28+n).toString('base64')
 const {scene}=await new GLTFLoader().parseAsync(JSON.stringify(json),'')
 const box=new T.Box3().setFromObject(scene,true),size=box.getSize(new T.Vector3()),c=box.getCenter(new T.Vector3())
 const [,w,h,d]=forms[skin],group=new T.Group()
 scene.position.set(-c.x,-box.min.y,-c.z);group.add(scene);group.scale.set(w/size.x,h/size.y,d/size.z)
 models[skin]=group
 }
 return narrowPhase(k=>models[k],new T.Raycaster())
}
