// Astra — standalone 1v1 sparring strategy for the public tank programming SDK.
// No access to the opponent's orders. All trajectories start at the same tick.
function decide(g) {
    const me = g.me,
        foe = g.enemy,
        N = g.steps,
        V = g.moveSpeed,
        R = g.hitRadius;
    const speed = g.speed,
        rad = Math.PI / 180,
        memory = g.memory;
    const sq = (v) => v * v;
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    const heading = (x, y) => (Math.round(Math.atan2(y, x) / rad) + 360) % 360;
    const nx = (foe.x - me.x) / g.distance,
        ny = (foe.y - me.y) / g.distance;
    const previous = Math.hypot(foe.vx, foe.vy);
    const pursue = -(foe.vx * nx + foe.vy * ny) / V;
    const across = (foe.vx * ny - foe.vy * nx) / V;
    if (g.turn > 1) {
        memory.rush = 0.65 * (memory.rush || 0) + 0.35 * pursue;
        memory.side = 0.65 * (memory.side || 0) + 0.35 * across;
    }

    // Index the fixed grid walls. The edge flags describe strips inside
    // each tile. Corner flags include the tip of a wall in an adjacent tile.
    const W = g.width,
        H = g.height,
        stride = W + 1;
    const vertical = new Uint8Array(stride * (H + 1)),
        horizontal = vertical.slice(),
        end = vertical.slice();
    for (const [x, y, u, v] of g.walls) {
        if (x === u) {
            for (let j = Math.min(y, v); j < Math.max(y, v); j++) {
                const i = j * stride + x;
                vertical[i] = end[i] = end[i + stride] = 1;
            }
        } else {
            for (let j = Math.min(x, u); j < Math.max(x, u); j++) {
                const i = y * stride + j;
                horizontal[i] = end[i] = end[i + 1] = 1;
            }
        }
    }
    function blocked(x, y, r) {
        if (x < r || x > W - r || y < r || y > H - r) return true;
        const ix = x | 0,
            iy = y | 0;
        const a = x < ix + r ? ix : x > ix + 1 - r ? ix + 1 : -1;
        const b = y < iy + r ? iy : y > iy + 1 - r ? iy + 1 : -1;
        if (a < 0) return b >= 0 && horizontal[b * stride + ix];
        return b < 0 ? vertical[iy * stride + a] : end[b * stride + a];
    }

    // Store a ray only until its bounce limit. Check x then y exactly as in
    // the fixed-step arena, including corners that reflect on both axes.
    const horizon = 2 * N,
        X = new Float64Array(3 * N + 1),
        Y = X.slice(),
        bank = new Uint16Array(X.length);
    function ray(from, dx, dy, ticks, bounces) {
        let x = from.x,
            y = from.y;
        const r = g.shellRadius;
        for (let i = 1; i <= ticks; i++) {
            let bounced = false;
            x += dx;
            if (blocked(x, y, r)) {
                x -= dx;
                dx = -dx;
                bounced = true;
            }
            y += dy;
            if (blocked(x, y, r)) {
                y -= dy;
                dy = -dy;
                bounced = true;
            }
            if (bounced && ++bounces > g.maxBounces) return i - 1;
            X[i] = x;
            Y[i] = y;
            bank[i] = bounces;
        }
        return ticks;
    }
    function shoot(from, aim, ticks) {
        return ray(from, (Math.cos(aim * rad) * speed) / N, (Math.sin(aim * rad) * speed) / N, ticks, 0);
    }

    // At 5+ tiles per turn, a four-tick sample can skip 0.25 to 0.40 tiles.
    // Keep the wall slide and shot samples on the arena's 80-tick clock.
    const fast = speed >= 5;
    // Like the public movement hints, use the other tank's current
    // position as an obstacle. Its next command is unknown.
    function drive(from, other, angle, ticks) {
        const dx = angle < 0 ? 0 : (Math.cos(angle * rad) * V) / N,
            dy = angle < 0 ? 0 : (Math.sin(angle * rad) * V) / N;
        return route(from, other, dx, dy, ticks);
    }
    function route(from, other, dx, dy, ticks) {
        let x = from.x,
            y = from.y;
        const tx = new Float64Array(ticks + 1),
            ty = tx.slice();
        for (let t = 1; t <= ticks; t++) {
            if (
                !blocked(x + dx, y, g.tankRadius) &&
                sq(x + dx - other.x) + sq(y - other.y) >= sq(2 * g.tankRadius)
            )
                x += dx;
            if (
                !blocked(x, y + dy, g.tankRadius) &&
                sq(x - other.x) + sq(y + dy - other.y) >= sq(2 * g.tankRadius)
            )
                y += dy;
            tx[t] = x;
            ty[t] = y;
        }
        return { tx, ty };
    }

    // Shortlist distinct end positions before running the reverse fire search.
    // Keep a late dying move available for a last shot when every route is hit.
    const waypoint = g.findPath(me, foe)[0] || foe;
    const quiet = memory.quiet || 0;
    const range = fast ? speed * 0.84 : clip(speed * 0.86, 2.3, 5.35);
    const options = [];
    for (const m of g.moves) {
        const x = m.x - me.x,
            y = m.y - me.y;
        const lateral = Math.abs(x * ny - y * nx);
        const close = Math.max(0, range - m.dist);
        const far = Math.max(0, m.dist - range);
        let score =
            1.6 * m.travel +
            1.3 * lateral +
            3.2 * Math.min(1.2, m.nextGap) +
            0.65 * Math.min(m.gap, 0.9) -
            3.8 * close -
            0.65 * far;
        if (g.distance > range + 1 || quiet >= 4) score -= (quiet >= 4 ? 4.2 : 1.5) * dist(m, waypoint);
        if (m.oldHit) score -= 10000 - 12 * m.oldHit;
        options.push({ m, score, risk: 0 });
    }
    options.sort((a, b) => b.score - a.score);
    const moves = [];
    for (const p of options) {
        if (moves.length >= 34 || (p.m.oldHit && moves.length)) break;
        const m = p.m;
        if (moves.some((q) => sq(q.m.x - m.x) + sq(q.m.y - m.y) < 0.012)) continue;
        const sight = g.lineOfSight(m, foe, g.shellRadius);
        if (sight && m.dist < speed + 0.9) p.score -= 1.4;
        if (!sight && m.dist < range) p.score += 1.0;
        const exits = g.mobility(m.move);
        p.score += (fast ? 1.15 : 0.73) * exits - (exits ? 0 : 110);
        p.vx = (m.x - me.x) / N;
        p.vy = (m.y - me.y) / N;
        moves.push(p);
    }
    // Evaluate new enemy shots separately from the old shells in the SDK.
    // Weight rays at our current and extrapolated positions most heavily.
    if (!moves[0].m.oldHit && g.distance < speed * 1.5 + V + R) {
        const lead = Math.hypot(me.vx, me.vy) > 0.05 ? g.moves[heading(me.vx, me.vy) + 1] : g.moves[0];
        const lx = (lead.x - me.x) / N,
            ly = (lead.y - me.y) / N;
        const reach = V + R + 0.3,
            ticks = N + 40;
        const dt = fast ? 1 : 2;
        const projected = fast ? drive(me, foe, lead.move, ticks) : null;
        // The visible shells persist at their original speed. When an incoming
        // ray crosses the turn boundary, try the next nine driving orders
        // against that ray AND the old wave. Cache viable routes per landing.
        const fronts = []; // (tick in next turn, x, y) triples
        function continuations(p) {
            if (p.forward) return p.forward;
            const routes = [];
            for (const a of [-1, 0, 45, 90, 135, 180, 225, 270, 315]) {
                const route = drive(p.m, foe, a, N);
                let safe = true;
                if (p.m.nextGap <= V + R + 1e-8) {
                    for (let j = 0; j < fronts.length; j += 3) {
                        const t = fronts[j];
                        if (sq(route.tx[t] - fronts[j + 1]) + sq(route.ty[t] - fronts[j + 2]) < R * R) {
                            safe = false;
                            break;
                        }
                    }
                }
                if (safe) routes.push(route);
            }
            p.forward = routes;
            return routes;
        }
        if (fast && g.turn < g.maxTurns) {
            for (const b of g.bullets) {
                const last = ray(b, b.vx / N, b.vy / N, 2 * N, b.bounces);
                for (let t = N + 1; t <= last; t++) {
                    if (b.owner === me.seat && !bank[t]) continue;
                    if (sq(X[t] - me.x) + sq(Y[t] - me.y) < sq(2 * V + R + 1e-8))
                        fronts.push(t - N, X[t], Y[t]);
                }
            }
        }
        let weight = 0;
        if (fast) {
            for (const p of moves) p.path = drive(me, foe, p.m.move, N);
        }
        for (let a = 0; a < 360; a++) {
            const last = shoot(foe, a, ticks);
            let near = 2,
                start = 0,
                stop = 0,
                reflects = 0;
            for (let t = dt; t <= last; t += dt) {
                const x = X[t] - me.x,
                    y = Y[t] - me.y,
                    r = x * x + y * y;
                if (r > reach * reach) continue;
                if (!start) start = t;
                stop = t;
                const d = Math.min(
                    r,
                    fast
                        ? sq(X[t] - projected.tx[t]) + sq(Y[t] - projected.ty[t])
                        : sq(x - t * lx) + sq(y - t * ly)
                );
                if (d < near) {
                    near = d;
                    reflects = bank[t];
                }
            }
            if (!start) continue;
            const w =
                ((fast ? 0.08 : 0.035) + 1.4 * Math.exp(-near / 0.045) + (near < R * R ? 0.55 : 0)) /
                (1 + (fast ? 0.4 : 0.8) * reflects);
            weight += w;
            for (const p of moves) {
                // A ray may revisit a route after bouncing. Count each blocked
                // exit only once, even if it stays in range over several ticks.
                let danger = 0,
                    mask = 0,
                    seen = 0;
                for (let t = start; t <= stop; t += dt) {
                    const u = Math.min(t, N);
                    const x = fast ? X[t] - p.path.tx[u] : X[t] - me.x - u * p.vx,
                        y = fast ? Y[t] - p.path.ty[u] : Y[t] - me.y - u * p.vy;
                    const rr = x * x + y * y;
                    if (fast && t > N) {
                        if (g.turn === g.maxTurns) break;
                        if (rr > sq(R + ((t - N) * V) / N)) continue;
                        const routes = continuations(p);
                        for (let k = 0; k < routes.length; k++) {
                            if ((mask >> k) & 1) continue;
                            const q = routes[k];
                            if (sq(X[t] - q.tx[t - N]) + sq(Y[t] - q.ty[t - N]) < R * R) {
                                mask |= 1 << k;
                                seen++;
                            }
                        }
                        if (seen === routes.length) {
                            danger = 1;
                            break;
                        }
                        const fraction = seen / routes.length;
                        danger = Math.max(danger, 0.45 * fraction + 0.35 * fraction * fraction);
                        continue;
                    }
                    if (rr > 0.25) continue;
                    const cost = rr < 0.08 ? 1 : (0.25 - rr) * 3.2;
                    danger = Math.max(danger, cost * (t <= N ? 1 : (N + 41 - t) / 42));
                    if (danger === 1) break;
                }
                p.risk += w * danger;
            }
        }
        if (weight > 0) for (const p of moves) p.score -= ((fast ? 205 : 138) * p.risk) / (weight + 2.5);
    }
    moves.sort((a, b) => b.score - a.score);

    // A small ensemble of opponent paths. Reject paths already swept by a
    // shell. Give additional mass to pursuit, recent drift and wall slides.
    // While there is little incoming fire, the opponent can freely
    // pursue. When lanes fill, predict which endpoints stay open.
    const contested = fast && (g.bullets.length >= 8 || g.moves[0].oldHit > 0);
    const targets = [];
    const theirGoal = g.findPath(foe, me)[0] || me;
    const step = fast ? 1 : 4;
    for (let i = -1; i < 32; i++) {
        const a = (i * Math.PI) / 16,
            dx = i < 0 ? 0 : (Math.cos(a) * V * step) / N,
            dy = i < 0 ? 0 : (Math.sin(a) * V * step) / N;
        const { tx, ty } = route(foe, me, dx, dy, horizon / step);
        const ex = tx[N / step] - foe.x,
            ey = ty[N / step] - foe.y;
        const travel = Math.hypot(ex, ey);
        const progress =
            dist(foe, theirGoal) - Math.hypot(tx[N / step] - theirGoal.x, ty[N / step] - theirGoal.y);
        const persistence = previous > 0.06 ? (ex * foe.vx + ey * foe.vy) / (V * previous) : 0;
        // At speed, favour the gaps the opponent can still escape into.
        // Rounded weights from offline replays of public movement, with no
        // player identifiers. Previous heading alone has little predictive value.
        const lateral = ex * ny - ey * nx;
        const advance = g.distance - Math.hypot(tx[N / step] - me.x, ty[N / step] - me.y);
        const score = contested
            ? 2.3 * travel + (0.65 + 0.95 * (memory.rush || 0)) * advance - 0.85 * Math.abs(lateral)
            : 1.2 * travel +
              (0.7 + (memory.rush || 0) * 1.3) * progress +
              0.9 * persistence +
              1.4 * (memory.side || 0) * lateral;
        const w = !contested && i < 0 ? (previous < 0.05 ? 5 : 1.1) : Math.exp(score);
        targets.push({ tx, ty, w, gap: 1, exit: 1 });
    }
    for (const b of g.bullets) {
        const last = ray(b, b.vx / N, b.vy / N, contested ? horizon : N, b.bounces);
        for (let t = step; t <= last; t += step) {
            if (b.owner === foe.seat && !bank[t]) continue;
            if (sq(X[t] - foe.x) + sq(Y[t] - foe.y) > sq(V + 1)) continue;
            // Compare each trajectory with the moving projectile this turn,
            // then measure how exposed that landing is to the next bank.
            const j = Math.min(t, N) / step;
            for (const q of targets) {
                const r = sq(q.tx[j] - X[t]) + sq(q.ty[j] - Y[t]);
                if (t > N) q.exit = Math.min(q.exit, r);
                else if (r < q.gap) q.gap = r;
            }
        }
    }
    let total = 0;
    for (const q of targets) {
        if (contested) {
            const safe = 3.4 * Math.sqrt(q.gap) + 4.1 * Math.sqrt(q.exit);
            q.w *= Math.exp(safe - (q.gap < R * R ? 4 : 0) - (q.exit < R * R ? 1.3 : 0));
        } else q.w *= q.gap < (fast ? R * R : 0.062) ? 0.002 : 0.25 + Math.min(0.75, q.gap);
        total += q.w;
    }
    const shots = [];
    const scan = Math.min(horizon, N * (g.maxTurns - g.turn + 1));
    for (const s of g.shots) {
        if (Math.min(s.miss, s.leadMiss) > 1.85) continue;
        const last = shoot(me, s.aim, scan);
        let start = 0,
            stop = 0;
        for (let t = step; t <= last; t += step) {
            if (sq(X[t] - foe.x) + sq(Y[t] - foe.y) > sq((V * t) / N + R + 0.24)) continue;
            if (!start) start = t;
            stop = t;
        }
        if (!start) continue;
        let value = 0;
        for (const q of targets) {
            let best = 0;
            for (let t = start; t <= stop; t += step) {
                const j = t / step;
                const x = q.tx[j] - X[t],
                    y = q.ty[j] - Y[t],
                    rr = x * x + y * y;
                if (rr > 0.25) continue;
                const quality = rr < 0.081 ? 1 - 2 * rr : (0.25 - rr) * 2;
                const discount = t <= N ? 1.25 - (0.25 * t) / N : 0.88 * Math.exp(-(t - N) / 29);
                let score = (quality * discount) / (1 + 0.07 * bank[t]);
                if (fast && t > N) {
                    const drift = ((t - N) * V) / N;
                    const d2 = sq(X[t] - q.tx[N]) + sq(Y[t] - q.ty[N]);
                    const forced = drift < R && d2 < sq(R - drift);
                    // Early in turn two even reversing at full speed may
                    // not get the target out of the hit disc in time.
                    if (forced) score = 1 / (1 + 0.04 * bank[t]);
                    else score *= 0.72;
                }
                if (score > best) best = score;
            }
            value += q.w * best;
        }
        if (value > 0) shots.push({ aim: s.aim, score: (100 * value) / total });
    }
    shots.sort((a, b) => b.score - a.score);
    const best = moves[0];
    let move = best.m.move,
        aim = g.bearing,
        fire = false,
        high = best.score;
    const desperate = !!best.m.oldHit;
    for (const s of shots.slice(0, 10)) {
        if (!desperate && s.score < 5) break;
        for (const p of moves.slice(0, 5)) {
            const score = p.score + s.score;
            if (score <= high || g.selfHit(p.m.move, s.aim)) continue;
            const exits = desperate ? 9 : g.shotMobility(p.m.move, s.aim);
            if (!exits && !desperate) continue;
            const net = score - (desperate ? 0 : 1.1 * (p.m.mobility - exits));
            if (net > high) {
                high = net;
                move = p.m.move;
                aim = s.aim;
                fire = true;
            }
        }
    }
    memory.quiet = fire ? 0 : quiet + 1;
    // At high speed, build early pressure until the arena fills up.
    // Aimed suppression while closing distance. Prefer shots that can cross
    // both the enemy's current location and its lead line. Keep relocating
    // until a high-confidence shot appears, even when firing at long range.
    if (
        !fire &&
        !desperate &&
        ((fast && g.bullets.length <= 12 && g.distance >= speed) ||
            (quiet >= 5 &&
                g.distance > speed * 0.85 &&
                g.bullets.length >= 5 &&
                g.bullets.filter((b) => b.owner === me.seat).length < 2 &&
                g.bullets.filter((b) => b.owner === foe.seat).length >= 5))
    ) {
        const attempts = [];
        for (const s of g.shots) {
            const gap = Math.min(s.miss, s.leadMiss);
            if (gap > 0.38 || g.selfHit(move, s.aim)) continue;
            const time = Math.min(s.hit || 4 * N, s.leadHit || 4 * N);
            const spread = Math.min(1.3, s.miss + s.leadMiss);
            const b = s.hit && s.hit === time ? s.bounces : s.leadBounces;
            attempts.push({ aim: s.aim, cost: time / N + 0.14 * b + 1.3 * gap + 0.9 * spread });
        }
        attempts.sort((a, b) => a.cost - b.cost);
        for (const choice of attempts.slice(0, 5)) {
            const m = g.moves[move + 1];
            if (!m.mobility || g.shotMobility(move, choice.aim) < m.mobility) continue;
            const last = shoot(me, choice.aim, 3 * N);
            let close = false;
            for (let t = N + 1; t <= last; t += fast ? 1 : 2) {
                if (bank[t] && sq(X[t] - m.x) + sq(Y[t] - m.y) < 0.36) {
                    close = true;
                    break;
                }
            }
            if (close) continue;
            aim = choice.aim;
            fire = true;
            break;
        }
    }
    // Spend more effort only when our preferred move approaches an existing
    // shell. Verify that several *different* endpoints remain viable against
    // the next two waves, including the return of our own proposed shot.
    const selected = g.moves[move + 1];
    if (
        !desperate &&
        g.turn + 1 < g.maxTurns &&
        g.bullets.length &&
        (selected.nextGap < 0.61 || (fast && fire && g.shotMobility(move, aim) < 6))
    ) {
        const wave = Array.from({ length: (2 * N) / step + 1 }, () => []);
        function track(last, own) {
            for (let t = N + step; t <= last; t += step) {
                if (own && !bank[t]) continue;
                if (sq(X[t] - me.x) + sq(Y[t] - me.y) > sq((V * t) / N + 0.48)) continue;
                wave[(t - N) / step].push(X[t], Y[t]);
            }
        }
        for (const b of g.bullets) track(ray(b, b.vx / N, b.vy / N, 3 * N, b.bounces), b.owner === me.seat);
        if (fire) track(shoot(me, aim, 3 * N), true);
        const headings = [];
        for (let i = -1; i < 16; i++) {
            const d = i < 0 ? 0 : (V * step) / N;
            headings.push([d * Math.cos((i * Math.PI) / 8), d * Math.sin((i * Math.PI) / 8)]);
        }
        function go(x, y, offset, delta) {
            const [dx, dy] = delta;
            let clearance = 0.22;
            for (let j = 1; j <= N / step; j++) {
                if (
                    !blocked(x + dx, y, g.tankRadius) &&
                    (!fast || sq(x + dx - foe.x) + sq(y - foe.y) >= sq(2 * g.tankRadius))
                )
                    x += dx;
                if (
                    !blocked(x, y + dy, g.tankRadius) &&
                    (!fast || sq(x - foe.x) + sq(y + dy - foe.y) >= sq(2 * g.tankRadius))
                )
                    y += dy;
                const points = wave[offset + j];
                for (let k = 0; k < points.length; k += 2) {
                    const r = sq(x - points[k]) + sq(y - points[k + 1]);
                    if (r < 0.076) return null;
                    if (r < clearance) clearance = r;
                }
            }
            return { x, y, clearance };
        }
        function retreat(m) {
            let total = 0;
            const ends = [];
            for (const delta of headings) {
                const q = go(m.x, m.y, 0, delta);
                if (!q || ends.some((p) => sq(p.x - q.x) + sq(p.y - q.y) < 0.028)) continue;
                let next = 0;
                for (let i = 0; i < headings.length && next < 2; i += 2) {
                    const r = go(q.x, q.y, N / step, headings[i]);
                    if (r) next += r.clearance > 0.1 ? 1 : 0.5;
                }
                if (!next) continue;
                ends.push(q);
                total += Math.min(1, next * 0.5) * (0.35 + Math.min(0.65, 7 * (q.clearance - 0.075)));
                if (total >= 3) return 3;
            }
            return total;
        }
        const room = retreat(selected);
        if (room < (fast ? 2.2 : 1.8)) {
            const chosen = moves.find((p) => p.m.move === move);
            const bonus = fast ? 8 : 4;
            let highest = chosen.score + bonus * room;
            for (const p of moves.slice(0, 14)) {
                if (p === chosen || p.score + 3 * bonus <= highest || !p.m.mobility) continue;
                if (fire && (g.selfHit(p.m.move, aim) || !g.shotMobility(p.m.move, aim))) continue;
                const value = p.score + bonus * retreat(p.m);
                if (value > highest) {
                    highest = value;
                    move = p.m.move;
                }
            }
        }
    }
    return { move, aim, fire };
}
