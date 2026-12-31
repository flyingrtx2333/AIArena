import {DefaultLoadingManager as loading} from '/three.module.min.js'

const label=document.getElementById('loading'),bar=document.getElementById('progress')
const retry=document.getElementById('retry'),curtain=document.getElementById('load')
retry.onclick=()=>location.reload()
function error(message){
 document.exitPointerLock?.()
 curtain.hidden=false
 bar.hidden=true
 label.textContent=message
 retry.hidden=false
}
document.getElementById('world').addEventListener('webglcontextlost',()=>error('图形设备已断开，请重新加载'))
loading.setURLModifier(url=>new URL(url,import.meta.url).href)
loading.onProgress=(_,done,total)=>{
 if(retry.hidden&&total>10){
  bar.value=Math.max(bar.value,Math.floor(done*95/total))
  label.textContent=bar.value>=94?'正在编译着色器':'正在载入场景　'+bar.value+'%'
 }
}
try{
 const {start}=await import('./main.js')
 await start()
}catch(e){
 console.error(e)
 error(/WebGL|context/i.test(e?.message)?'无法启动 WebGL 2，请检查浏览器硬件加速':'场景载入失败，请检查网络后重试')
}
