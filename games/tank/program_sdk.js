function prepare(g, checking = false) {
  Object.assign(g, g.targets[0]);
  // Replay-stable, with independent streams for cars sharing the same script.
  let seed = Math.imul(g.turn, 2654435761) ^ Math.imul(g.me.seat.charCodeAt(0), 2246822519);
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const unsafe = g.unsafe.map(xs => new Set(xs));
  const future = g.future;
  delete g.unsafe;
  delete g.future;
  function angle(tool, arg, n, min) {
    if (!Number.isInteger(n)) {
      const type = Number.isNaN(n) ? 'NaN' : typeof n === 'number' ? 'noninteger' : typeof n;
      throw new TypeError('sdk:' + tool + ':' + arg + ':' + type);
    }
    if (n < min || n > 359)
      throw new RangeError('sdk:' + tool + ':' + arg + ':' + (Math.abs(n)<100000 ? n : 'range'));
  }
  g.selfHit = (move, aim) => {
    angle('selfHit', 'move', move, -1);
    angle('selfHit', 'aim', aim, 0);
    return unsafe[aim].has(move);
  };
  g.diff = (a,b) => Math.abs(((a-b)%360 + 540)%360 - 180);
  g.best = (arr, score) => {
    let value = -Infinity, chosen = null;
    for (const item of arr) {
      const s = score(item);
      if (checking && (typeof s !== 'number' || Number.isNaN(s))) {
        throw new TypeError('sdk:score:best:NaN');
      }
      if (chosen === null || s > value) { value=s; chosen=item; }
    }
    return chosen;
  };

  const rad = a => a * (Math.PI / 180);
  const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
  const rects = g.walls.map(([x,y,u,v]) =>
    [Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)]);
  // First intersection with radius-expanded, axis-aligned walls.
  function intersection(pos, dx, dy, radius, limit) {
    let best = Infinity;
    // Reject walls outside the segment's swept box before doing slab divisions.
    // Infinite rays and contacts near a boundary still use the exact test.
    const segment = limit === 1;
    const reach = radius + 1e-9;
    const left = pos.x + Math.min(0,dx) - reach, right = pos.x + Math.max(0,dx) + reach;
    const top = pos.y + Math.min(0,dy) - reach, bottom = pos.y + Math.max(0,dy) + reach;
    for (let i=0; i<rects.length; ++i) {
      const wall = rects[i];
      if (segment && (wall[0]>right || wall[2]<left || wall[1]>bottom || wall[3]<top)) continue;
      const l=wall[0], t=wall[1], r=wall[2], b=wall[3];
      let lo = 0, hi = Math.min(best, limit);
      if (dx === 0) {
        if (pos.x < l-radius || pos.x > r+radius) continue;
      } else {
        const u = (l-radius-pos.x)/dx, v = (r+radius-pos.x)/dx;
        lo = Math.max(lo, Math.min(u,v));
        hi = Math.min(hi, Math.max(u,v));
        if (lo > hi) continue;
      }
      if (dy === 0) {
        if (pos.y < t-radius || pos.y > b+radius) continue;
      } else {
        const u = (t-radius-pos.y)/dy, v = (b+radius-pos.y)/dy;
        lo = Math.max(lo, Math.min(u,v));
        hi = Math.min(hi, Math.max(u,v));
      }
      if (lo <= hi) best = lo;
    }
    return best;
  }
  g.lineOfSight = (a,b,radius=0) => intersection(a,b.x-a.x,b.y-a.y,radius,1) === Infinity;
  g.wallDistance = (pos,angle,radius=0) =>
    intersection(pos,Math.cos(rad(angle)),Math.sin(rad(angle)),radius,Infinity);

  // Walls lie on integer tile edges. Cache a reverse BFS per destination
  // tile and smooth the waypoints only across full tank-width sight lines.
  const W = g.width, size = W*g.height;
  const tile = p => Math.floor(p.y)*W + Math.floor(p.x);
  const center = i => ({x:i%W+.5, y:Math.floor(i/W)+.5});
  const clear = (a,b) => g.lineOfSight(a,b,g.tankRadius);
  const routes = new Map();
  let graph;
  function field(goal) {
    if (routes.has(goal)) return routes.get(goal);
    if (!graph) {
      graph = Array.from({length:size}, () => []);
      for (let i=0; i<size; i++) {
        for (const j of [i+1,i+W]) {
          if (j>=size || (j===i+1 && j%W===0) || !clear(center(i),center(j))) continue;
          graph[i].push(j);
          graph[j].push(i);
        }
      }
    }
    const next = new Int32Array(size).fill(-1), queue = [goal];
    next[goal] = goal;
    for (let i=0; i<queue.length; i++) {
      for (const j of graph[queue[i]]) if (next[j] < 0) {
        next[j] = queue[i];
        queue.push(j);
      }
    }
    routes.set(goal,next);
    return next;
  }
  g.findPath = (from,to) => {
    if (clear(from,to)) return [{x:to.x,y:to.y}];
    const goal = tile(to), start = tile(from);
    if (start<0 || start>=size || goal<0 || goal>=size) return [];
    const next = field(goal);
    if (next[start]<0 || !clear(from,center(start)) || !clear(center(goal),to)) return [];
    const path = [];
    let anchor = from, prev = from;
    for (let i=start;; i=next[i]) {
      const point = center(i);
      if (!clear(anchor,point)) {
        path.push(prev);
        anchor = prev;
      }
      prev = point;
      if (i===goal) break;
    }
    if (!clear(anchor,to)) path.push(prev);
    path.push({x:to.x,y:to.y});
    return path;
  };
  g.pathDistance = (a,b) => {
    const path = g.findPath(a,b);
    if (!path.length) return Infinity;
    let d = 0;
    for (const p of path) { d += distance(a,p); a = p; }
    return d;
  };

  // Use the engine's strict wall edges, X then Y, one bounce per tick.
  function blocked(x,y,r,walls=rects) {
    for (let i=0; i<walls.length; ++i) {
      const w = walls[i];
      if (w[0]-r < x && x < w[2]+r && w[1]-r < y && y < w[3]+r) return true;
    }
    return false;
  }
  g.raycast = (pos,aim,turns=6) => {
    let x=pos.x, y=pos.y, bounces=0;
    let dx=Math.cos(rad(aim))*g.speed/g.steps, dy=Math.sin(rad(aim))*g.speed/g.steps;
    const points = [];
    const limit = Math.min(6,Math.max(0,Math.floor(turns)))*g.steps;
    for (let tick=1; tick<=limit; ++tick) {
      let bounced = false;
      x += dx;
      if (blocked(x,y,g.shellRadius)) { x -= dx; dx = -dx; bounced = true; }
      y += dy;
      if (blocked(x,y,g.shellRadius)) { y -= dy; dy = -dy; bounced = true; }
      if (bounced && ++bounces>g.maxBounces) break;
      points.push({x,y,tick,bounces});
    }
    return points;
  };
  const reach = 2*g.moveSpeed + g.tankRadius + 1e-8;
  const walls = rects.filter(([l,t,r,b]) => l<=g.me.x+reach && r>=g.me.x-reach &&
    t<=g.me.y+reach && b>=g.me.y-reach);
  const cars = g.allies.concat(g.targets.map(t=>t.enemy)).filter(
    p => distance(g.me,p) <= reach + g.tankRadius);
  const sep2 = (2*g.tankRadius)**2;
  function free(x,y) {
    if (blocked(x,y,g.tankRadius,walls)) return false;
    for (let i=0; i<cars.length; ++i) {
      const p = cars[i];
      if ((x-p.x)**2+(y-p.y)**2 < sep2) return false;
    }
    return true;
  }
  const samples = new Map();
  const positions = g.moves.slice();
  function exits(pos, shot) {
    let count = 0;
    directions: for (const angle of [-1,0,45,90,135,180,225,270,315]) {
      let x=pos.x, y=pos.y;
      const d = angle<0 ? 0 : g.moveSpeed/g.steps;
      const dx=d*Math.cos(rad(angle)), dy=d*Math.sin(rad(angle));
      for (let i=0; i<future.length; i++) {
        const points = future[i];
        if (free(x+dx,y)) x+=dx;
        if (free(x,y+dy)) y+=dy;
        const b = shot && shot[i];
        if (b && b.bounces && (x-b.x)**2+(y-b.y)**2 < g.hitRadius**2) continue directions;
        for (let j=0; j<points.length; j+=2) {
          if ((x-points[j])**2+(y-points[j+1])**2 < g.hitRadius**2) continue directions;
        }
      }
      ++count;
    }
    return count;
  }
  g.mobility = move => {
    angle('mobility', 'move', move, -1);
    if (samples.has(move)) return samples.get(move);
    const pos = positions[move+1];
    if (pos.nextGap > g.moveSpeed + g.hitRadius + 1e-8) return 9;
    const count = exits(pos,null);
    samples.set(move,count);
    return count;
  };
  // The new shell retains its launch speed across the turn boundary.
  const returns = new Map();
  g.shotMobility = (move, aim) => {
    angle('shotMobility', 'move', move, -1);
    angle('shotMobility', 'aim', aim, 0);
    const pos = positions[move+1];
    if (pos.oldHit || g.selfHit(move,aim)) return 0;
    if (!returns.has(aim)) {
      const path = g.raycast(g.me,aim,2).slice(g.steps);
      returns.set(aim,path.some(b => b.bounces && distance(g.me,b)<=2*g.moveSpeed+g.hitRadius+1e-8)
        ? path : null);
    }
    const shot = returns.get(aim);
    return shot ? exits(pos,shot) : g.mobility(move);
  };
  // Use the same lazy cache as g.mobility, even when a script sorts g.moves.
  for (const m of positions) {
    const angle = m.move;
    Object.defineProperty(m, 'mobility', {get: () => g.mobility(angle)});
  }
  if (!checking) return g;

  // Only probe the documented observation during submission. Do not proxy
  // strategy memory, or change how an accepted script runs in a later turn.
  const guard = (obj, kind) => new Proxy(obj, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key !== 'toJSON' && !(key in target)
          && /^[a-zA-Z_$][a-zA-Z0-9_$]{0,47}$/.test(key)) {
        throw new TypeError('sdk:field:' + kind + ':' + key);
      }
      return Reflect.get(target, key, receiver);
    }
  });
  g.moves = g.moves.map(m => guard(m, 'move'));
  g.me = guard(g.me, 'tank');
  g.allies = g.allies.map(t => guard(t, 'tank'));
  g.bullets = g.bullets.map(b => guard(b, 'bullet'));
  g.targets = g.targets.map(t => {
    t.enemy = guard(t.enemy, 'tank');
    t.shots = t.shots.map(s => guard(s, 'shot'));
    return guard(t, 'target');
  });
  Object.assign(g, g.targets[0]);
  return g;
}
