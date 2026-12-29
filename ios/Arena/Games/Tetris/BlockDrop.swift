import SwiftUI

// Decode the recorded boards and work out the paths once per turn, including
// seats outside the current focus. A seek replaces the entire snapshot.
@MainActor @Observable final class BlockTurn {
  enum Phase {
    case falling, locked, incoming, settled
    init(_ progress: Double) {
      self = progress < 0.56 ? .falling : progress < 0.8 ? .locked : progress < 1 ? .incoming : .settled
    }
    var arrived: Bool { self == .incoming || self == .settled }
  }
  struct Lane {
    private let before, after: Field
    let grid: [[Int]]
    let move: BlockDrop?
    let clear: Field
    let garbage: Int
    let canceled: Int

    init(player: Field, prior: Field, events: [Field]) {
      before = prior
      after = player
      grid = player["board"].rows.map(\.numbers)
      move = events.first { $0["type"].text == "place" }.flatMap {
        BlockDrop(prior["board"].rows.map(\.numbers), $0)
      }
      clear = events.first { $0["type"].text == "clear" } ?? Field()
      garbage = min(20, max(0, events.first { $0["type"].text == "garbage_in" }?["count"].int ?? 0))
      canceled = BlockDrop.canceled(prior, clear)
    }

    // The server has already scored the move when the falling piece first appears.
    func player(at phase: Phase) -> Field {
      phase == .falling && before.exists ? before : after
    }
  }

  let lanes: [String: Lane]
  let attacks: [Field]
  let hasGarbage: Bool
  private(set) var phase: Phase

  init(state: Field, previous: Field, events: [Field], progress: Double) {
    let grouped = Dictionary(grouping: events) { $0["seat"].text }
    var seats = [String: Lane]()
    for seat in state["seats"].strings {
      seats[seat] = Lane(player: state["players"][seat], prior: previous["players"][seat],
        events: grouped[seat] ?? [])
    }
    lanes = seats
    attacks = events.filter { $0["type"].text == "clear" && $0["garbage"].int > 0 }
    hasGarbage = events.contains { $0["type"].text == "garbage_in" }
    phase = Phase(progress)
  }

  func advance(to progress: Double) {
    let next = Phase(progress)
    if next != phase { phase = next }
  }
}

// Rebuild only animation cells. The recorded board always wins at the end,
// including garbage pushed by other seats on the same turn.
struct BlockDrop {
  static let colors = [0, 0x22d3ee, 0xfacc15, 0xc084fc, 0x4ade80, 0xfb7185, 0x60a5fa, 0xfb923c, 0x64748b]
  static let rotations = Field.load("rotations")
  let grid: [[Int]]
  let cells: [[Int]]
  let spawn: [[Int]]
  let landing: Int
  let column: Int
  let color: Int
  let cleared: [Int]

  init?(_ board: [[Int]], _ move: Field) {
    let key = move["piece"].text
    let options = Self.rotations[key].rows
    guard board.count == 20, board.allSatisfy({ $0.count == 10 }),
      let id = ["I", "O", "T", "S", "Z", "J", "L"].firstIndex(of: key),
      !options.isEmpty, (-3..<10).contains(move["x"].int)
    else { return nil }
    let x = move["x"].int
    let shape = options[max(0, move["rot"].int) % options.count].rows.map(\.numbers)
    guard shape.count == 4, shape.allSatisfy({ $0.count == 2 && (0..<10).contains(x + $0[0]) })
    else { return nil }
    func fits(_ y: Int) -> Bool {
      shape.allSatisfy { cell in
        let row = y + cell[1]
        return board.indices.contains(row) && board[row][x + cell[0]] == 0
      }
    }
    var y = -(shape.map { $0[1] }.min() ?? 0)
    guard fits(y) else { return nil }
    while fits(y + 1) { y += 1 }
    var placed = board
    for c in shape { placed[y + c[1]][x + c[0]] = id + 1 }
    grid = board
    cells = shape
    spawn = options[0].rows.map(\.numbers)
    column = x
    landing = y
    color = id + 1
    cleared = placed.indices.filter { !placed[$0].contains(0) }
  }

  static let pieces = ["", "I", "O", "T", "S", "Z", "J", "L"]
  static func upcoming(_ state: Field) -> [String] {
    let q = state["queue"].strings
    let start = state["turn"].int + 1
    return Array(
      q.prefix(state["max_turns"].exists ? max(0, state["max_turns"].int) : q.count).dropFirst(
        max(0, start)
      ).prefix(3))
  }
  static func canceled(_ before: Field, _ clear: Field) -> Int {
    let lines = max(0, min(4, clear["lines"].int))
    let power = [0, 0, 1, 2, 4][lines] + (clear["combo"].int >= 2 ? 1 : 0)
    return min(max(0, before["garbage_pending"].int), power)
  }
  static func tile(_ ctx: inout GraphicsContext, _ k: Double, _ x: Double, _ y: Double, _ c: Int, _ alpha: Double = 1) {
    guard colors.indices.contains(c), c > 0 else { return }
    let r = CGRect(x: x * k, y: y * k, width: k, height: k).insetBy(dx: 0.5, dy: 0.5)
    let fill = Color(rgb: colors[c])
    let path = Path(roundedRect: r, cornerRadius: k * 0.085)
    ctx.fill(
      path,
      with: .linearGradient(
        Gradient(colors: [fill.opacity(alpha), fill.opacity(0.56 * alpha)]), startPoint: r.origin,
        endPoint: CGPoint(x: r.maxX, y: r.maxY)))
    ctx.stroke(path, with: .color(fill.opacity(alpha)), lineWidth: k * 0.034)
    let a = CGPoint(x: r.minX + k * 0.06, y: r.minY + k * 0.06)
    ctx.ray(a, a.shifted(k * 0.74, 0), .white.opacity(0.52 * alpha), k * 0.05)
    ctx.ray(a, a.shifted(0, k * 0.7), .white.opacity(0.52 * alpha), k * 0.05)
    ctx.ray(
      a.shifted(k * 0.08, k * 0.72), a.shifted(k * 0.71, k * 0.72), .white.opacity(0.15 * alpha),
      k * 0.07)
  }

  static func paint(
    _ ctx: inout GraphicsContext, size: CGSize, grid: [[Int]], move: BlockDrop?,
    t: Double, garbage: Int, push: Double, current: String
  ) {
    let k = min(size.width / 10, size.height / 20)
    if let m = move, t < 0.8 {
      let slide = 1 - pow(1 - min(t / 0.34, 1), 3)
      let fall = pow(min(1, max(0, (t - 0.34) / 0.22)), 2)

      let spawnY = -Double(m.cells.map { $0[1] }.min() ?? 0)
      for (i, cell) in m.cells.enumerated() {
        let x = m.column + cell[0]
        let y = m.landing + cell[1]
        if t >= 0.56 {
          tile(&ctx, k, Double(x), Double(y), m.color)
          ctx.fill(
            Path(CGRect(x: Double(x) * k + 1, y: Double(y) * k + 1, width: k - 2, height: k - 2)),
            with: .color(.white.opacity(0.72 * (1 - ramp(t, 0.56, 0.68)))))
          continue
        }
        let shape = slide < 0.45 ? m.spawn[i] : cell
        let sx = m.color == 2 ? 4.0 : 3.0
        let dx = sx + (Double(m.column) - sx) * slide + Double(shape[0])
        let start = (m.color == 1 ? 0.0 : 1.0) * (1 - slide) + spawnY * slide
        let dy = start + (Double(m.landing) - start) * fall + Double(shape[1])
        let ghost = Path(
          CGRect(x: Double(x) * k + 2, y: Double(y) * k + 2, width: k - 4, height: k - 4))
        let hue = Color(rgb: colors[m.color])
        ctx.fill(ghost, with: .color(hue.opacity(0.12)))
        ctx.stroke(
          ghost, with: .color(hue.opacity(0.65)), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
        if fall > 0 {
          let top = (spawnY + Double(cell[1])) * k
          ctx.fill(
            Path(CGRect(x: dx * k + 2, y: top, width: k - 4, height: max(0, dy * k - top))),
            with: .linearGradient(
              Gradient(colors: [.clear, hue.opacity(0.4)]), startPoint: CGPoint(x: 0, y: top),
              endPoint: CGPoint(x: 0, y: dy * k)))
        }
        tile(&ctx, k, dx, dy, m.color)
      }
      for row in m.cleared where t >= 0.56 {
        let shrink = 1 - ramp(t, 0.65, 0.80)
        let bar = CGRect(
          x: 0, y: (Double(row) + 0.5 - shrink / 2) * k, width: k * 10, height: k * shrink)
        ctx.fill(
          Path(bar),
          with: .color((t < 0.632 ? Color.white : Color(rgb: 0xfacc15)).opacity(0.95 * shrink)))
      }
    } else {
      if garbage > 0 && t < 1 {
        let strip = Path(
          CGRect(
            x: 1, y: (20 - Double(garbage) * push) * k, width: k * 10 - 2,
            height: Double(garbage) * k))
        ctx.fill(strip, with: .color(.red.opacity((1 - push) * 0.32)))
        ctx.stroke(strip, with: .color(.red.opacity(0.8)), lineWidth: 2)
      }
      if t >= 1, let id = pieces.firstIndex(of: current), id > 0 {
        let cells = rotations[current][0].rows.map(\.numbers)
        let ox = id == 2 ? 4 : 3
        let oy = id == 1 ? 0 : 1
        if cells.allSatisfy({ c in
          c.count == 2 && grid.indices.contains(oy + c[1])
            && grid[oy + c[1]].indices.contains(ox + c[0]) && grid[oy + c[1]][ox + c[0]] == 0
        }) {
          for c in cells {
            let x = Double(ox + c[0])
            let y = Double(oy + c[1])
            ctx.halo(
              CGPoint(x: (x + 0.5) * k, y: (y + 0.5) * k), k * 1.1,
              Color(rgb: colors[id]).opacity(0.55))
            tile(&ctx, k, x, y, id)
          }
        }
      }
    }
  }
}

// Only the four moving cells and effects are redrawn at display cadence.
// The recorded stack is composited as a unit during a shake or garbage push.
struct BlockStack: View, Equatable {
  let grid: [[Int]]
  var body: some View {
    Canvas { ctx, size in
      let k = min(size.width / 10, size.height / 20)
      for (y, row) in grid.enumerated() {
        for (x, c) in row.enumerated() where c > 0 {
          BlockDrop.tile(&ctx, k, Double(x), Double(y), c)
        }
      }
    }
  }
}

struct BlockGrid: View, Equatable {
  let tint: Color
  var body: some View {
    Canvas { ctx, size in
      let k = min(size.width / 10, size.height / 20)
      for i in 0...10 {
        ctx.ray(
          CGPoint(x: Double(i) * k, y: 0), CGPoint(x: Double(i) * k, y: 20 * k), tint.opacity(0.12),
          0.6)
      }
      for i in 0...20 {
        ctx.ray(
          CGPoint(x: 0, y: Double(i) * k), CGPoint(x: 10 * k, y: Double(i) * k), tint.opacity(0.12),
          0.6)
      }
    }
  }
}
