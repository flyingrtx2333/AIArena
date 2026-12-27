import SwiftUI

// Rebuild only animation cells. The recorded board always wins at the end,
// including garbage pushed by other seats on the same turn.
struct BlockDrop {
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

  static func paint(
    _ ctx: inout GraphicsContext, size: CGSize, grid: [[Int]], move: BlockDrop?,
    colors: [Int], tint: Color, t: Double, garbage: Int
  ) {
    let k = min(size.width / 10, size.height / 20)
    let lock = sin(ramp(t, 0.54, 0.65) * .pi)
    let push = ramp(t, 0.8, 0.97)
    let shake = garbage > 0 ? sin(push * .pi * 4) * k * 0.18 : 0
    ctx.clip(to: Path(CGRect(origin: .zero, size: size)))
    ctx.translateBy(x: shake, y: lock * k * 0.15)
    func tile(_ x: Double, _ y: Double, _ c: Int, _ alpha: Double = 1) {
      guard colors.indices.contains(c), c > 0 else { return }
      let r = CGRect(x: x * k, y: y * k, width: k, height: k).insetBy(dx: 0.5, dy: 0.5)
      let fill = Color(rgb: colors[c])
      let path = Path(roundedRect: r, cornerRadius: k * 0.13)
      ctx.fill(
        path,
        with: .linearGradient(
          Gradient(colors: [fill.opacity(alpha), fill.opacity(0.56 * alpha)]), startPoint: r.origin,
          endPoint: CGPoint(x: r.maxX, y: r.maxY)))
      ctx.stroke(path, with: .color(.white.opacity(0.4 * alpha)), lineWidth: 0.7)
    }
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
    if let m = move, t < 0.81 {
      let slide = ramp(t, 0.12, 0.34)
      let fall = pow(ramp(t, 0.34, 0.56), 2)
      let collapse = ramp(t, 0.67, 0.81)
      func landed(_ x: Int, _ y: Int, _ color: Int) {
        let shift = Double(m.cleared.filter { $0 > y }.count) * collapse
        tile(Double(x), Double(y) + shift, color, m.cleared.contains(y) ? 1 - collapse : 1)
      }
      for (y, row) in m.grid.enumerated() {
        for (x, c) in row.enumerated() where c > 0 { landed(x, y, c) }
      }
      for (i, cell) in m.cells.enumerated() {
        let x = m.column + cell[0]
        let y = m.landing + cell[1]
        if t >= 0.56 {
          landed(x, y, m.color)
          continue
        }
        let sx = Double(m.spawn[i][0] + 3)
        let dx = sx + (Double(x) - sx) * slide
        let start = Double(m.spawn[i][1]) + (Double(cell[1] - m.spawn[i][1])) * slide
        let dy = start + (Double(y) - start) * fall
        tile(Double(x), Double(y), m.color, 0.24)
        if fall > 0 {
          ctx.ray(
            CGPoint(x: (dx + 0.5) * k, y: (dy - 3) * k), CGPoint(x: (dx + 0.5) * k, y: dy * k),
            tint.opacity(0.18), k * 0.77)
        }
        tile(dx, dy, m.color)
      }
      for row in m.cleared where t >= 0.56 {
        let flash = sin(ramp(t, 0.56, 0.77) * .pi)
        ctx.fill(
          Path(CGRect(x: 0, y: Double(row) * k, width: k * 10, height: k)),
          with: .color(.white.opacity(flash * 0.9)))
        ctx.burst(
          CGPoint(x: 5 * k, y: (Double(row) + 0.5) * k), tint, radius: k * 5,
          time: ramp(t, 0.61, 0.81))
      }
    } else {
      for (y, row) in grid.enumerated() {
        for (x, c) in row.enumerated() where c > 0 {
          tile(Double(x), Double(y) + (1 - push) * Double(garbage), c)
        }
      }
    }
  }
}
