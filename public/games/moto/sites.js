// Sites use the same chainage as the centreline. Reserve space before laying
// down trees, buildings and outcrops so the approach is visible from a bike.
const routes = {
  coast: ['beacon', 'regatta', 'port', 'regatta', 'breakwater'],
  forest: ['lookout', 'logging', 'camp', 'lodge', 'logging'],
  pass: ['falls', 'retaining', 'viaduct', 'falls', 'retaining'],
  snow: ['lift', 'lodge', 'slalom', 'lift', 'slalom'],
  dunes: ['solar', 'derrick', 'oasis', 'solar', 'oasis'],
  city: ['wheel', 'station', 'market', 'station', 'spire', 'market', 'station'],
  classic0: ['silo', 'mill', 'corral', 'mill'],
  classic1: ['trestle', 'water', 'derrick', 'trestle', 'water'],
  classic2: ['festival', 'arch', 'market', 'arch'],
}
export function planSites(track) {
  const key = track.world || 'classic' + track.kind
  const route = routes[key] || []
  const sites = []
  const urban = key === 'city',
    sea = key === 'coast'
  // Leave clear space around the start, finish, pits and service villages.
  for (let s = 108, i = 0; route.length && s < track.length - 67; i++) {
    // Introduce the signature landmark first, then vary the order and bank
    // between sectors without interfering with the track or traffic RNG.
    let index = sites.length % route.length
    if (sites.length >= route.length) {
      const offset = Math.abs(Math.floor(71 * Math.sin(track.sun + i * 5)))
      index = (index + offset) % route.length
      while (route[index] === sites.at(-1).name || (urban && route[index] === 'wheel'))
        index = (index + 1) % route.length
    }
    const name = route[index]
    let side = i && Math.sin(i * 4.2 + track.sun) > 0 ? 1 : -1
    const town = Math.round((s - 182) / 437)
    const nearTown = !urban && !sea && Math.abs(s - (182 + town * 437)) < 72
    if (nearTown) side = town % 2 ? -1 : 1
    const both = name === 'lift'
    const pit = (track.pits || []).some((start) => s > start - 32 && s < start + 132)
    if (!pit && !(both && nearTown)) sites.push({ s, side, name, both })
    s += (urban ? 231 : sea ? 131 : 148) + Math.round(24 * Math.sin(i * 3.7 + track.sun))
  }
  return sites
}

export function reserved(sites, s, side, margin = 0) {
  return sites.some(
    (site) =>
      (site.both || site.side === side) && Math.abs(s - site.s) < (site.name === 'wheel' ? 38 : 22) + margin,
  )
}
