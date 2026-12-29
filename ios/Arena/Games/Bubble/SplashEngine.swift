import Foundation

// Same simultaneous-turn rules and seeded practice opponents as the public arena.
struct SplashEngine: Encodable {
  struct Pawn: Encodable {
    var pos: Int, alive = true, reach = 2, capacity = 1, shield = false, kills = 0, crates = 0,
      score = 0
    var move = "S", dropped = false, trail = [Int]()
  }
  struct Bomb: Encodable {
    let owner: String, pos: Int, reach: Int
    var fuse = 5
  }
  struct Tick {
    let blocked: Set<Int>, hits: Set<Int>, water: Int
  }
  struct Forecast {
    let ticks: [Tick], blast: [Int], grid: [String]
  }
  let seed: Int, seats: [String], max_turns: Int
  var turn = 0, players = [String: Pawn](), grid = [String](), bombs = [Bomb](),
    items = [Int: String]()
  var winner = "", result = ""
  var bursts = [Int: [Int]]()
  static let dirs = ["U", "R", "D", "L"]
  static let neighbors = (0..<143).map { i in dirs.map { next(i, $0) }.filter { $0 >= 0 } }
  static func next(_ i: Int, _ m: String) -> Int {
    let j = i + (["U": -13, "R": 1, "D": 13, "L": -1][m] ?? 0)
    return j >= 0 && j < 143 && abs(i % 13 - j % 13) <= 1 ? j : -1
  }
  static func x(_ i: Int) -> Int { min(i % 13, 12 - i % 13) }
  static func y(_ i: Int) -> Int { min(i / 13, 10 - i / 13) }
  static func edge(_ i: Int) -> Int { min(x(i), y(i)) }
  static func hash(_ i: Int) -> UInt32 {
    let n = UInt32(truncatingIfNeeded: i) &* 2_654_435_761
    return (n ^ (n >> 16)) &* 2_246_822_519
  }
  static func tile(_ seed: Int, _ i: Int) -> String {
    let a = x(i)
    let b = y(i)
    if a % 2 == 1 && b % 2 == 1 { return "#" }
    if a + b <= 1 || a == 2 && b <= 1 || a == 6 && b >= 4 { return "." }
    return a + b == 2 || hash(seed + b * 13 + a) % 100 < 51 ? "+" : "."
  }
  init(seed: Int, count: Int = 4, limit: Int = 80) {
    self.seed = seed
    max_turns = limit
    seats = Array(["A", "B", "C", "D"].prefix(count))
    for (i, seat) in seats.enumerated() { players[seat] = Pawn(pos: [0, 142, 12, 130][i]) }
    grid = (0..<143).map { Self.tile(seed, $0) }
  }
  var field: Field {
    guard let data = try? JSONEncoder().encode(self) else { return Field() }
    return Field(try? JSONSerialization.jsonObject(with: data))
  }
  func depth(_ t: Int) -> Int { max(0, min(4, t * 8 / max_turns - 3)) }
  var live: [String] { seats.filter { players[$0]!.alive } }
  func legal(_ seat: String) -> [String] {
    let p = players[seat]!
    let blocked = Set(bombs.map(\.pos))
    var list =
      ["S"]
      + Self.dirs.filter {
        let j = Self.next(p.pos, $0)
        return j >= 0 && grid[j] == "." && !blocked.contains(j)
      }
    if !blocked.contains(p.pos) && bombs.filter({ $0.owner == seat }).count < p.capacity {
      list += list.map { $0 + "!" }
    }
    return list
  }
  @discardableResult mutating func step(_ human: String) -> [[String: Any]] {
    guard result.isEmpty else { return [] }
    var events: [[String: Any]] = []
    let active = live
    var targets = [String: Int]()
    for seat in active {
      let a = seat == "A" ? (legal(seat).contains(human) ? human : "S") : bot(seat)
      players[seat]!.move = String(a.prefix(1))
      players[seat]!.dropped = a.hasSuffix("!")
      let p = players[seat]!
      targets[seat] = Self.next(p.pos, p.move)
    }
    turn += 1
    for seat in active {
      let p = players[seat]!
      if p.dropped {
        events.append(["type": "plant", "seat": seat, "pos": p.pos])
        bombs.append(Bomb(owner: seat, pos: p.pos, reach: p.reach))
      }
    }
    while true {
      let stuck = active.filter { s in
        targets[s] != players[s]!.pos
          && (bombs.contains { $0.pos == targets[s] }
            || active.contains { $0 != s && targets[$0] == targets[s] })
      }
      if stuck.isEmpty { break }
      for seat in stuck { targets[seat] = players[seat]!.pos }
    }
    for seat in active {
      var p = players[seat]!
      p.trail = Array(p.trail.suffix(7)) + [p.pos]
      p.pos = targets[seat]!
      if let item = items.removeValue(forKey: p.pos) {
        events.append(["type": "pickup", "seat": seat, "pos": p.pos])
        if item == "shield" {
          p.shield = true
        } else if item == "reach" {
          p.reach = min(5, p.reach + 1)
        } else {
          p.capacity = min(3, p.capacity + 1)
        }
        p.score += 2
      }
      players[seat] = p
    }
    let priorBombs = bombs
    let previous = grid
    let hits = burst()
    for bomb in priorBombs {
      if let cells = bursts[bomb.pos] {
        events.append(["type": "burst", "seat": bomb.owner, "pos": bomb.pos, "cells": cells])
      }
    }
    for pos in hits.keys.sorted() where previous[pos] == "+" {
      events.append(["type": "break", "pos": pos])
    }
    if depth(turn) > depth(turn - 1) {
      events.append(["type": "tide", "depth": depth(turn)])
    }
    flood(turn)
    for seat in active {
      let p = players[seat]!
      let water = Self.edge(p.pos) < depth(turn)
      guard water || hits[p.pos] != nil else { continue }
      if !water && p.shield {
        events.append(["type": "guard", "seat": seat, "pos": p.pos])
        players[seat]!.shield = false
        continue
      }
      events.append(["type": "ko", "seat": seat, "pos": p.pos, "owner": water ? "" : hits[p.pos] ?? ""])
      players[seat]!.alive = false
      if !water, let owner = hits[p.pos], owner != seat {
        players[owner]!.kills += 1
        players[owner]!.score += 20
      }
    }
    if live.count <= 1 || turn >= max_turns {
      let best = live.map { players[$0]!.score }.max()
      let top = live.filter { players[$0]!.score == best }
      if top.count == 1 {
        winner = top[0]
        result = winner + (live.count == 1 ? " 生存获胜" : " 积分获胜")
      } else {
        result = "平局"
      }
    }
    return events
  }
  private mutating func flood(_ turn: Int) {
    let water = depth(turn)
    if water <= depth(turn - 1) { return }
    for i in grid.indices where Self.edge(i) < water {
      items[i] = nil
      grid[i] = "~"
    }
    bombs.removeAll { Self.edge($0.pos) < water }
  }
  private mutating func burst() -> [Int: String] {
    bursts = [:]
    for i in bombs.indices { bombs[i].fuse -= 1 }
    var queue = bombs.filter { $0.fuse == 0 }
    var hits = [Int: String]()
    while !queue.isEmpty {
      let b = queue.removeFirst()
      guard let index = bombs.firstIndex(where: { $0.pos == b.pos }) else { continue }
      bombs.remove(at: index)
      var cells = [b.pos]
      for m in Self.dirs {
        var i = b.pos
        for _ in 0..<b.reach {
          i = Self.next(i, m)
          if i < 0 || grid[i] == "#" || grid[i] == "~" { break }
          cells.append(i)
          if grid[i] == "+" { break }
        }
      }
      bursts[b.pos] = cells
      for i in cells {
        if hits[i] == nil { hits[i] = b.owner }
        if let chain = bombs.first(where: { $0.pos == i }) { queue.append(chain) }
      }
    }
    for (pos, seat) in hits {
      items[pos] = nil
      guard grid[pos] == "+" else { continue }
      grid[pos] = "."
      players[seat]!.crates += 1
      players[seat]!.score += 1
      let i = ((seed + Self.x(pos) * 5 + Self.y(pos) * 3) % 7 + 7) % 7
      if i < 4 { items[pos] = ["reach", "capacity", "shield", "reach"][i] }
    }
    return hits
  }
  private func forecast(_ extra: Bomb? = nil) -> Forecast {
    var sim = self
    var ticks = [Tick]()
    var blast = [Int]()
    if let extra { sim.bombs.append(extra) }
    var end = min(turn + 5, max_turns)
    if end < max_turns && depth(end + 1) > depth(end) { end += 1 }
    for t in (turn + 1)...end {
      let blocked = Set(sim.bombs.map(\.pos) + grid.indices.filter { sim.grid[$0] != "." })
      let hits = sim.burst()
      if let extra, let cells = sim.bursts[extra.pos] { blast = cells }
      ticks.append(Tick(blocked: blocked, hits: Set(hits.keys), water: depth(t)))
      sim.flood(t)
    }
    return Forecast(ticks: ticks, blast: blast, grid: sim.grid)
  }
  private func distance(_ a: Int, _ b: Int) -> Int { abs(a % 13 - b % 13) + abs(a / 13 - b / 13) }
  private func escape(
    _ ticks: [Tick], _ start: Int, _ shield: Bool, _ foes: [Int], _ planting: Bool
  ) -> (steps: Int, cost: Int, space: Int) {
    var cells = [start: 0]
    var cost = 0
    for (t, tick) in ticks.enumerated() {
      var out = [Int: Int]()
      for (i, prev) in cells {
        for j in t == 0 ? [i] : [i] + Self.neighbors[i] {
          if j != i && tick.blocked.contains(j) || Self.edge(j) < tick.water { continue }
          let hit = tick.hits.contains(j)
          if hit && (!shield || prev >= 100) { continue }
          var risk = prev + (hit ? 100 : 0)
          if ticks[t...].contains(where: { $0.hits.contains(j) }) { risk += 1 }
          if t < 3 && foes.contains(j) { risk += 5 }
          if planting && t > 0 && t < 3
            && ticks[(t - 1)...].contains(where: { $0.hits.contains(i) })
            && foes.contains(where: { distance($0, j) <= t + 1 })
          {
            risk += 3
          }
          out[j] = min(out[j] ?? Int.max, risk)
        }
      }
      guard let best = out.values.min() else { return (t, cost, 0) }
      cost = best
      cells = out
    }
    return (ticks.count, cost, min(6, cells.count))
  }
  private func field(_ grid: [String], _ goals: [Int], _ crates: Bool) -> [Int] {
    var cost = Array(repeating: 999, count: 143)
    var queue = goals
    var n = 0
    for i in goals { cost[i] = 0 }
    while n < queue.count {
      let i = queue[n]
      n += 1
      for j in Self.neighbors[i] {
        let next = cost[i] + (grid[j] == "." ? 1 : crates && grid[j] == "+" ? 5 : 999)
        if next < cost[j] {
          cost[j] = next
          queue.append(j)
        }
      }
    }
    return cost
  }
  func bot(_ seat: String) -> String {
    let p = players[seat]!
    let pos = p.pos
    let foes = live.filter { $0 != seat }.map { players[$0]!.pos }
    let legal = legal(seat)
    let before = forecast()
    let layout = grid.indices.map { before.grid[$0] == "~" ? grid[$0] : before.grid[$0] }
    let core = grid.indices.filter { Self.edge($0) >= 4 && layout[$0] == "." }
    let pursuit = field(layout, foes, true)
    let inland = field(layout, core, true)
    let loot = field(layout, Array(items.keys), false)
    let isolated =
      turn + 2 * inland[pos] >= max_turns * 7 / 8 && field(layout, core, false)[pos] == 999
    let upcoming = depth(turn + 10)
    let stalled = p.trail.suffix(4).contains(pos) && !bombs.contains { $0.owner == seat }
    let retreat = before.ticks.contains { $0.hits.contains(pos) }
    var best = (-1, 0, -Double.infinity)
    var choice = "S"
    for drop in [false, true] {
      if drop && !legal.contains("S!") { continue }
      let sim = drop ? forecast(Bomb(owner: seat, pos: pos, reach: p.reach)) : before
      let boxes = grid.indices.filter { sim.grid[$0] == "." && before.grid[$0] == "+" }.count
      let targets = foes.filter { sim.blast.contains($0) }.count
      var pressure = targets * 12 + boxes * 5
      if stalled && targets == 0
        && foes.contains(where: {
          Self.neighbors[$0].contains { grid[$0] == "." && sim.blast.contains($0) }
        })
      {
        pressure += 7
      }
      if isolated && boxes > 0 {
        let opened = grid.indices.map { sim.grid[$0] == "~" ? layout[$0] : sim.grid[$0] }
        pressure += 2 * max(0, inland[pos] - field(opened, core, true)[pos])
      }
      let held = escape(sim.ticks, pos, p.shield, foes, drop)
      let water = sim.ticks.last!.water
      for a in legal where a.hasSuffix("!") == drop {
        let dir = String(a.prefix(1))
        let j = Self.next(pos, dir)
        let shield = p.shield || items[j] == "shield"
        let path = j == pos ? held : escape(sim.ticks, j, shield, foes, drop)
        let contested = j != pos && foes.contains { distance($0, j) <= 1 }
        let retry = contested && p.trail.last == pos && p.move == dir
        let exposed =
          Self.edge(j) < water && Self.edge(pos) >= water
          || contested && (held.steps < sim.ticks.count || retry && !retreat)
          || drop && (pressure == 0 || !shield && (retreat || path.cost > 2 || contested))
        let weight = isolated || upcoming > 0 && Self.edge(pos) <= upcoming ? 5 : 1
        var score = Double(3 * (pursuit[pos] - pursuit[j]) + weight * (inland[pos] - inland[j]))
        score += (items[j] != nil ? 9 : 0) + 1.6 * Double(max(0, 5 - loot[j]))
        if drop { score += Double(pressure - 1) + (stalled ? 6 : 0) }
        score -= (contested ? 8 : 0) + (upcoming > Self.edge(j) ? 9 : 0)
        if stalled && !retreat && (contested || j == pos) { score -= 5 }
        score -= (j == pos ? 3 : 0) + (stalled ? 3 : 1) * Double(p.trail.filter { $0 == j }.count)
        score +=
          Double(path.space) * 0.65 - Double(path.cost % 100) * (drop ? 1.4 : 4)
          - (path.cost >= 100 ? 6 : 0)
        let salt = seed + turn * 997 + Int(seat.utf8.first!) * 67 + j * 17 + (drop ? 1 : 0)
        score += Double(Self.hash(salt)) / 2_147_483_648
        let plan = (path.steps, exposed ? 0 : 1, score)
        if plan > best {
          best = plan
          choice = a
        }
      }
    }
    return choice
  }
}
