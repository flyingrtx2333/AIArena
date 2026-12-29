function prepare(g) {
  Object.assign(g, g.targets[0]);
  let seed = Math.imul(g.turn, 2654435761) >>> 0;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const unsafe = g.unsafe.map(xs => new Set(xs));
  delete g.unsafe;
  g.selfHit = (move, aim) => unsafe[aim].has(move);
  g.diff = (a,b) => Math.abs(((a-b)%360 + 540)%360 - 180);
  g.best = (arr, score) => {
    let value = -Infinity, chosen = null;
    for (const item of arr) {
      const s = score(item);
      if (chosen === null || s > value) { value=s; chosen=item; }
    }
    return chosen;
  };
  return g;
}
