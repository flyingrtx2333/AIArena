import { Color, SRGBColorSpace } from '../../three.module.min.js'

const defaults = { A: '#55e4ff', B: '#ffab62', C: '#63edbd', D: '#ce9aff' }
const palette = [
  '#36e896', '#ff639e', '#4cd8ff', '#ff9d42', '#bf88ff', '#f3dc54',
  '#ff605b', '#6c99ff', '#95eb4f', '#36e6d7', '#ee73fa', '#9d89ff',
]
const hue = hex => new Color(hex).getHSL({}, SRGBColorSpace).h
const candidates = palette.map(hex => ({ hex, h: hue(hex) }))
const distance = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b))
const gap = (h, used) => Math.min(...used.map(other => distance(h, other)))

function contrast(used) {
  return candidates.reduce((best, tint) => gap(tint.h, used) > gap(best.h, used) ? tint : best)
}

// Resolve in seat order, including fallen countries. Roster sorting, fog and
// elimination must never change another country's identity during a replay.
export function realmColors(s) {
  const seats = Object.keys(s.nations).sort()
  const result = {}
  const used = []
  const separation = seats.length>10 ? 0.48/seats.length : seats.length > 5 ? 0.08 : 0.12
  if(seats.length>10){
    for(const [i,c] of seats.entries()){
      const h=(i*.61803398875)%1
      result[c]='#'+new Color().setHSL(h,.77,.62+(i%2)*.09,SRGBColorSpace).getHexString()
    }
    return result
  }
  // Keep distinct original colours first, so a replacement can't displace one.
  for (const c of seats) {
    const hex = s.nations[c].color || defaults[c]
    if (!hex) continue
    const h = hue(hex)
    if (gap(h, used) < separation) continue
    result[c] = hex
    used.push(h)
  }
  for (const c of seats) {
    if (result[c]) continue
    const tint = contrast(used)
    result[c] = tint.hex
    used.push(tint.h)
  }
  if (s.ruleset >= 17) {
    for (const [a, b] of s.allies) {
      const blend = new Color(result[a]).lerp(new Color(result[b]), 0.5)
      const hsl = blend.getHSL({}, SRGBColorSpace)
      const rivals = seats.filter(c => c !== a && c !== b).map(c => hue(result[c]))
      result[a] = result[b] = hsl.s >= 0.35 && gap(hsl.h, rivals) >= separation
        ? '#' + blend.getHexString() : contrast(rivals).hex
    }
  }
  return result
}
