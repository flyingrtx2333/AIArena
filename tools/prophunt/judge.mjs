import {createInterface} from 'node:readline'
import {Match} from '../../public/games/prophunt/game.js'
import {precision} from './headless.mjs'
import {writeFileSync} from 'node:fs'

const [id,filename]=process.argv.slice(2)
const a=new Match(id,4,await precision(id))
const reader=createInterface({input:process.stdin})[Symbol.asyncIterator]()
let turn=0
while(!a.winner){
 const views=a.actors.map(u=>a.observe(u.id))
 const obs=[0,2].map(offset=>({
  role:offset?'seek':'hide',turn,map:id,
  actors:views.slice(offset,offset+2),limit:60
 }))
 process.stdout.write(JSON.stringify(obs)+'\n')
 const result=await reader.next()
 if(result.done)throw Error('decision stream closed')
 const commands=JSON.parse(result.value)
 const action=commands.flat().map((u,i)=>a.order(i,u,views[i]))
 for(let n=0;n<10&&!a.winner;n++)a.step(n===0?action:action.map(cmd=>({...cmd,jump:false})))
 turn++
}
writeFileSync(filename,JSON.stringify(a.tape()))
process.stdout.write(JSON.stringify({winner:a.winner,steps:turn,time:a.t})+'\n')
