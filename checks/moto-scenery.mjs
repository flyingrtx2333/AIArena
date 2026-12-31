import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planSites, reserved } from '../public/games/moto/sites.js'

const worlds = ['city', 'coast', 'dunes', 'forest', 'pass', 'snow']
const variants = [...worlds.map(world => ({world})), ...[0,1,2].map(kind => ({kind}))]

test('six tour worlds and three legacy courses have distinct, replayable scenery', () => {
  const starts = new Set()
  for (const variant of variants) {
    const track = Object.freeze({...variant, length:1850, sun:1042})
    const sites = planSites(track)
    assert.deepEqual(sites,planSites(track))
    assert.notDeepEqual(sites,planSites({...track,sun:7201}))
    assert.ok(new Set(sites.map(p=>p.name)).size>=3)
    starts.add(sites[0].name)
  }
  assert.equal(starts.size,variants.length)
})

test('endurance sectors leave the repair lane and service towns open on every route', () => {
  const pits = [4092,8184]
  for (let sun=0;sun<10000;sun+=227) {
    for (const variant of variants) {
      const sites = planSites({...variant,sun,length:12400,pits})
      for (const [i,site] of sites.entries()){
        const {s,side,both,name} = site
        assert.ok(s>67 && s<12400-67)
        assert.ok(side===1 || side===-1)
        assert.ok(pits.every(p=>s<=p-32 || s>=p+132))
        if(i){
          assert.ok(s-sites[i-1].s>100)
          assert.notEqual(sites[i-1].name,name)
        }
        if(!['coast','city'].includes(variant.world)){
          const town=Math.round((s-182)/437)
          if(Math.abs(s-182-town*437)<72){
            assert.ok(!both)
            assert.notEqual(side,town%2?1:-1)
          }
        }
      }
      if (variant.world==='city')assert.equal(sites.filter(p=>p.name==='wheel').length,1)
    }
  }
})

test('cable cars reserve both shoulders, other lots keep the opposite forest or skyline', () => {
  const sites=planSites({world:'snow',sun:27,length:3200})
  for(const {s,side,name} of sites){
    assert.equal(reserved(sites,s,side),true)
    assert.equal(reserved(sites,s,-side),name==='lift')
    assert.equal(reserved(sites,s-25,side),false)
    assert.equal(reserved(sites,s-25,side,8),true)
  }
})
