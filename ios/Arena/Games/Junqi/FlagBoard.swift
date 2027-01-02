import SwiftUI

struct ArmyPaint {
  let tint, ink, top, base, edge: Int
  init(_ side: String) {
    (tint, ink, top, base, edge) =
      switch side {
      case "B": (0xff988a, 0xc12539, 0xff8b77, 0xe64651, 0xa31d3b)
      case "C": (0x61ecce, 0x086c5b, 0x45cdb0, 0x099782, 0x056664)
      case "D": (0xc3a1ff, 0x7131b4, 0xb78afc, 0x8554d1, 0x552da1)
      default: (0x71b8ff, 0x184baf, 0x4a9aff, 0x2854d3, 0x1e3da1)
      }
  }
}

// Rotate into the player's view first. In portrait, share the width between
// five wide files and two six-file wings. The join spans half of each file.
struct FlagGrid {
  let size: CGSize
  let row, file, wing: CGFloat

  init(_ size: CGSize) {
    self.size = size
    row = size.height / max(1, size.width)
    file = row > 1.08 ? min(1.5, row + 0.16) : 1
    wing = (17 - 5 * file) / 12
  }

  init(width: CGFloat, height: CGFloat, portrait: Bool) {
    let w = max(0, min(width, height))
    self.init(CGSize(width: w, height: portrait ? min(w * 1.40, max(0, height)) : w))
  }

  func enlarged(_ factor: CGFloat) -> FlagGrid {
    FlagGrid(CGSize(width: size.width * factor, height: size.height * factor))
  }

  // Coordinates are in the original 100 units per station. Interpolate the
  // join linearly so the moving piece follows the quadratic corner rail.
  func project(_ point: CGPoint) -> CGPoint {
    let x = abs(point.x)
    let dx = min(x, 200) * file + min(100, max(0, x - 200)) * (file + wing) / 2
      + max(0, x - 300) * wing
    return CGPoint(x: point.x < 0 ? -dx : dx, y: point.y * row)
  }

  func routePoint(_ p: CGPoint, _ orientation: FlagOrientation) -> CGPoint {
    project(orientation.project(CGPoint(x: p.x * 100, y: p.y * 100)))
  }

  func cell(_ i: Int, _ orientation: FlagOrientation = .init()) -> CGRect {
    let raw = orientation.point(i)
    let p = project(raw)
    let k = FlagArt.scale(size.width)
    let width = (abs(raw.x) > 200 ? wing : file) * 100 * k
    let height = row * 100 * k
    return CGRect(x: size.width / 2 + p.x * k - width / 2,
                  y: size.height * 0.493 + p.y * k - height / 2, width: width, height: height)
  }

  func isWing(_ raw: CGPoint) -> Bool { file > 1 && abs(raw.x) > 200 }

  func corner(left: Bool, top: Bool) -> CGPoint {
    let inset = 0.17 - (file - 1) * 0.07
    return CGPoint(x: size.width * (left ? inset : 1 - inset),
                   y: size.height * (top ? 0.164 : 0.825))
  }

  func transform(_ c: inout GraphicsContext) {
    let scale = FlagArt.scale(size.width)
    c.translateBy(x: size.width / 2, y: size.height * 0.493)
    c.scaleBy(x: scale, y: scale)
  }

  func project(_ path: Path) -> Path {
    guard file != 1 || row != 1 else { return path }
    return Path { result in
      path.forEach { element in
        switch element {
        case .move(let p): result.move(to: project(p))
        case .line(let p): result.addLine(to: project(p))
        case .quadCurve(let p, let control): result.addQuadCurve(to: project(p), control: project(control))
        case .curve(let p, let a, let b):
          result.addCurve(to: project(p), control1: project(a), control2: project(b))
        case .closeSubpath: result.closeSubpath()
        }
      }
    }
  }
}

enum FlagArt {
  static func scale(_ size: CGFloat) -> CGFloat { size * 0.937 / 1700 }
  static func point(_ i: Int) -> CGPoint {
    let p = FlagMap.points[i]
    return CGPoint(x: p.x * 100, y: p.y * 100)
  }
  static func star(_ p: CGPoint, _ r: CGFloat, _ n: Int = 5, _ inner: CGFloat = 0.48) -> Path {
    Path { path in
      for j in 0..<(n * 2) {
        let a = CGFloat(j) * .pi / CGFloat(n) - .pi / 2
        let l = j % 2 == 0 ? r : r * inner
        let q = CGPoint(x: p.x + cos(a) * l, y: p.y + sin(a) * l)
        if j == 0 { path.move(to: q) } else { path.addLine(to: q) }
      }
      path.closeSubpath()
    }
  }
  static func circle(_ p: CGPoint, _ r: CGFloat) -> Path {
    Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
  }
  static func box(_ p: CGPoint, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> Path {
    Path(roundedRect: CGRect(x: p.x - w / 2, y: p.y - h / 2, width: w, height: h), cornerRadius: r)
  }
  static func gradient(_ colors: [Int], _ a: CGPoint, _ b: CGPoint) -> GraphicsContext.Shading {
    .linearGradient(Gradient(colors: colors.map { Color(rgb: $0) }), startPoint: a, endPoint: b)
  }
  static func edges(_ edges: [[Int]]) -> Path {
    Path { path in
      for pair in edges {
        let i = pair[0]
        let j = pair[1]
        path.move(to: point(i))
        if let p = FlagRoute.control(i, j) {
          path.addQuadCurve(to: point(j), control: CGPoint(x: p.x * 100, y: p.y * 100))
        } else {
          path.addLine(to: point(j))
        }
      }
    }
  }
  static let roads = edges(FlagMap.map["roads"].rows.map(\.numbers))
  static let railway = edges(
    (FlagMap.map["rails"].rows + FlagMap.map["curves"].rows).map(\.numbers))
  static let outline = Path { path in
    path.move(to: CGPoint(x: -225, y: -871))
    for i in 0...3 {
      let turn = CGAffineTransform(rotationAngle: CGFloat(i) * .pi / 2)
      func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y).applying(turn) }
      path.addLine(to: p(225, -871))
      path.addQuadCurve(to: p(269, -827), control: p(269, -871))
      path.addLine(to: p(269, -371))
      path.addQuadCurve(to: p(371, -269), control: p(269, -269))
      path.addLine(to: p(827, -269))
      path.addQuadCurve(to: p(871, -225), control: p(871, -269))
    }
    path.closeSubpath()
  }

  static func surface(_ c: inout GraphicsContext, grid: FlagGrid) {
    let outline = grid.project(Self.outline)
    let roads = grid.project(Self.roads)
    let railway = grid.project(Self.railway)
    let a = CGPoint(x: -871, y: -871 * grid.row)
    let b = CGPoint(x: 450, y: 871 * grid.row)
    c.fill(outline.offsetBy(dx: 0, dy: 17), with: .color(Color(rgb: 0x4a5e97)))
    for (y, w, col) in [(17, 43, 0x425d9d), (10, 45, 0x7895db)] {
      c.stroke(
        outline.offsetBy(dx: 0, dy: CGFloat(y)), with: .color(Color(rgb: col)),
        lineWidth: CGFloat(w))
    }
    c.stroke(outline, with: gradient([0xabc4f8, 0x7490d5, 0x4764ad], a, b), lineWidth: 45)
    c.stroke(outline, with: .color(.white), lineWidth: 34)
    c.stroke(outline, with: .color(Color(rgb: 0xc1d4f6)), lineWidth: 19)
    c.fill(outline, with: gradient([0xf9fcff, 0xf1f6ff, 0xccdeff], a, b))
    c.stroke(outline, with: .color(Color(rgb: 0x97b2e1)), lineWidth: 4)
    c.stroke(roads, with: .color(Color(rgb: 0x7f9cc4).opacity(0.86)), lineWidth: 4.2)
    c.stroke(
      railway, with: .color(Color(rgb: 0x8099c0)), style: StrokeStyle(lineWidth: 25, dash: [5, 12]))
    c.stroke(railway, with: .color(Color(rgb: 0x495f91)), lineWidth: 17)
    c.stroke(
      railway, with: .color(Color(rgb: 0xf3faff)), style: StrokeStyle(lineWidth: 9, dash: [11, 6]))
    for i in FlagMap.points.indices {
      station(c, i, grid)
    }
  }

  private static func station(_ context: GraphicsContext, _ i: Int, _ grid: FlagGrid) {
    var c = context
    let origin = grid.project(point(i))
    c.translateBy(x: origin.x, y: origin.y)
    let scale = grid.isWing(point(i)) ? grid.wing : min(grid.file, grid.row)
    c.scaleBy(x: scale, y: scale)
    let p = CGPoint.zero
    func disk(_ r: CGFloat, _ fill: Int, _ line: Int, _ width: CGFloat) {
      let path = circle(p, r)
      c.fill(path, with: .color(Color(rgb: fill)))
      c.stroke(path, with: .color(Color(rgb: line)), lineWidth: width)
    }
    if i >= 120 {
      let center = i == 124
      disk(center ? 42 : 26, 0xe4eeff, 0x506992, 4)
      disk(center ? 34 : 20, 0x526fac, 0xbdcef7, 2)
      c.fill(
        star(p, center ? 31 : 16, center ? 8 : 5, center ? 0.32 : 0.45),
        with: .color(center ? .sand : .white))
      if center { c.fill(circle(p, 7), with: .color(Color(rgb: 0x2563eb))) }
    } else if FlagMap.camps.contains(i) {
      disk(41, 0xf5feff, 0x28617a, 4)
      disk(34, 0xd5f0f6, 0x8cbfcf, 2)
      c.draw(
        Text(tr("营", "CP")).font(.system(size: 44, weight: .heavy)).foregroundColor(
          Color(rgb: 0x154965)),
        at: p)
    } else if FlagMap.bases.contains(i) {
      let house = Path { h in
        h.addLines([
          CGPoint(x: -40, y: 30), CGPoint(x: -40, y: -15), CGPoint(x: 0, y: -36),
          CGPoint(x: 40, y: -15), CGPoint(x: 40, y: 30),
        ])
        h.closeSubpath()
      }
      c.fill(house, with: .color(Color(rgb: 0xe7f4ff)))
      c.stroke(house, with: .color(Color(rgb: 0x7190ba)), lineWidth: 4)
      c.draw(
        Text(gameText("本")).font(.system(size: 38, weight: .heavy)).foregroundColor(
          Color(rgb: 0x48628e)),
        at: p)
    } else {
      disk(13, 0xe9f3ff, 0x6080b0, 3)
      c.fill(circle(p, 6), with: .color(Color(rgb: 0x7a91c0)))
    }
  }
  // Draw enamel at a fixed resolution so the same tiles can be used for
  // the static position, flight, impact fragments and the zoomed board.
  private static let tiles = NSCache<NSString, UIImage>()
  enum Finish { case standard, muted, mines, force }
  static func chip(
    _ unit: String, camp: Bool = false, base: Bool = false, finish: Finish = .standard,
    vertical: Bool = false
  )
    -> Image
  {
    let key = "\(ArenaLanguage.code)-\(unit)-\(camp)-\(base)-\(finish)-\(vertical)" as NSString
    if let cached = tiles.object(forKey: key) { return Image(uiImage: cached) }
    let style = UIGraphicsImageRendererFormat()
    style.scale = 1.5
    let image = UIGraphicsImageRenderer(size: CGSize(width: 120, height: vertical ? 192 : 120), format: style).image
    { renderer in
      let c = renderer.cgContext
      func color(_ v: Int) -> UIColor {
        UIColor(
          red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255,
          blue: CGFloat(v & 255) / 255, alpha: 1)
      }
      let paint = ArmyPaint(String(unit.prefix(1)))
      let dark = unit.hasSuffix("?") || unit.hasSuffix("旗")
      let marked = finish == .mines || finish == .force
      let muted = finish == .muted
      let accent = finish == .force ? 0x0777a3 : 0xa65609
      let ink: UIColor =
        if muted { color(0x919fbc) } else if dark { .white } else if marked {
          color(finish == .force ? 0x00375c : 0x542c06)
        } else { color(paint.ink) }
      let rect = CGRect(x: 13, y: camp ? 50 : 19, width: 94,
                        height: vertical ? (camp ? 122 : 148) : (camp ? 54 : 76))
      let tile = UIBezierPath(roundedRect: rect, cornerRadius: 13)
      func label(_ text: String, _ size: CGFloat, _ p: CGPoint, _ ink: UIColor) {
        let attrs: [NSAttributedString.Key: Any] = [
          .font: UIFont.systemFont(ofSize: size, weight: .black), .foregroundColor: ink,
        ]
        let bounds = (text as NSString).size(withAttributes: attrs)
        (text as NSString).draw(
          at: CGPoint(x: p.x - bounds.width / 2, y: p.y - bounds.height / 2), withAttributes: attrs)
      }
      if camp {
        color(0x215b74).setFill()
        UIBezierPath(roundedRect: CGRect(x: 20, y: 8, width: 80, height: 78), cornerRadius: 21)
          .fill()
        label(tr("营", "CP"), 33, CGPoint(x: 60, y: 29), .white)
      }
      c.saveGState()
      c.translateBy(x: 0, y: 7)
      c.setShadow(
        offset: CGSize(width: 0, height: 4), blur: 6,
        color: color(0x1c2d77).withAlphaComponent(0.42).cgColor)
      color(muted ? 0xadbfdd : camp ? 0x215b74 : dark ? paint.edge : marked ? accent : 0x4f70a6)
        .setFill()
      tile.fill()
      c.restoreGState()
      c.saveGState()
      c.translateBy(x: 0, y: 5)
      color(muted ? 0xadbfdd : dark ? paint.edge : marked ? accent : 0x85a7da).setFill()
      tile.fill()
      c.restoreGState()
      let shades: [Int]
      if muted {
        shades = [0xf3f6ff, 0xe4edfe]
      } else if dark {
        shades = [paint.top, paint.base]
      } else if marked {
        shades = finish == .force ? [0xc8fbff, 0x7eedff] : [0xffedae, 0xffce77]
      } else {
        shades = camp ? [0xf1ffff, 0xbce8ee] : [0xffffff, 0xe5eeff]
      }
      c.saveGState()
      tile.addClip()
      if let grad = CGGradient(
        colorsSpace: CGColorSpaceCreateDeviceRGB(),
        colors: shades.map { color($0).cgColor } as CFArray, locations: nil)
      {
        c.drawLinearGradient(
          grad, start: CGPoint(x: 40, y: rect.minY), end: CGPoint(x: 80, y: rect.maxY),
          options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
      }
      c.restoreGState()
      color(muted ? 0xa5b6d4 : camp ? 0x215b74 : dark ? paint.edge : marked ? accent : paint.base)
        .setStroke()
      tile.lineWidth = marked ? 4 : 2.4
      tile.stroke()
      if !camp && dark {
        ink.withAlphaComponent(0.58).setStroke()
        let inset = UIBezierPath(roundedRect: rect.insetBy(dx: 5, dy: 5), cornerRadius: 8)
        inset.lineWidth = 1.6
        inset.stroke()
      }
      if base {
        let tab = UIBezierPath(
          roundedRect: CGRect(x: 39, y: 12, width: 42, height: 9), cornerRadius: 4)
        color(0xf5c66e).setFill()
        tab.fill()
        color(0x63361d).setStroke()
        tab.lineWidth = 1.6
        tab.stroke()
      }
      if unit.hasSuffix("?") {
        c.setFillColor(ink.withAlphaComponent(0.83).cgColor)
        c.addPath(star(CGPoint(x: 60, y: rect.midY), vertical ? 32 : camp ? 18 : 23).cgPath)
        c.fillPath()
      } else {
        let rank = FlagText.tile(String(unit.dropFirst()))
        if vertical && !ArenaLanguage.isEnglish {
          let h: CGFloat = camp ? 54 : 64
          for (line, letter) in rank.enumerated() {
            label(String(letter), h, CGPoint(x: 60, y: rect.midY + (CGFloat(line) - 0.5) * h), ink)
          }
        } else {
          label(rank, vertical && rank.count == 1 ? 67 : camp ? 39 : 43,
                CGPoint(x: 60, y: rect.midY - 1), ink)
        }
      }
    }
    tiles.setObject(image, forKey: key)
    return Image(uiImage: image)
  }
}

struct FlagSurface: View {
  var body: some View {
    Canvas { c, size in
      let grid = FlagGrid(size)
      grid.transform(&c)
      FlagArt.surface(&c, grid: grid)
    }.drawingGroup().shadow(color: Color(rgb: 0x051035).opacity(0.52), radius: 4, y: 5)
  }
}

struct FlagPieces: View {
  let stage: FlagDirector
  let board: [String]
  let selection: Int?
  let targets: [Int]
  let marks: Set<Int>
  let isPlan: Bool
  let force: Bool
  let traced: FlagRoute?
  let traceSeat: String
  var orientation = FlagOrientation()
  var notes = Field()
  @Environment(\.accessibilityReduceMotion) private var reduce
  var body: some View {
    let flipping = stage.phase == .march && !reduce && !isPlan
    let time = flipping ? stage.elapsed : 1
    let landed = stage.landed || isPlan
    let route = isPlan ? nil : traced ?? stage.move?.route
    let seat = traced == nil ? stage.move?.seat ?? "" : traceSeat
    Canvas { c, size in
      let grid = FlagGrid(size)
      grid.transform(&c)
      if let route, selection == nil, marks.isEmpty {
        let path = Path { $0.addLines(route.points.map { grid.routePoint($0, orientation) }) }
        let col = Color(rgb: ArmyPaint(seat).ink)
        c.stroke(path, with: .color(.white.opacity(0.9)), lineWidth: 22)
        c.stroke(
          path, with: .color(col),
          style: StrokeStyle(lineWidth: 14, lineCap: .round, lineJoin: .round))
        c.fill(FlagArt.circle(grid.project(orientation.point(route.start)), 19), with: .color(col))
      }
      for i in board.indices {
        let raw = orientation.point(i)
        let p = grid.project(raw)
        let vertical = grid.isWing(raw)
        let width = vertical ? grid.wing : grid.file
        var cell = c
        cell.translateBy(x: p.x, y: p.y)
        cell.scaleBy(x: width, y: grid.row)
        let unit = board[i]
        let camp = FlagMap.camps.contains(i)
        if !unit.isEmpty && (landed || i != route?.start || reduce) {
          var local = cell
          if flipping {
            let u = min(1, max(0, (time / 1.18 - Double(5 - (i % 30) / 5) * 0.055) / 0.27))
            local.opacity = min(u * 3, 1)
            local.scaleBy(x: 1, y: sin(u * .pi / 2))
          }
          if selection == i {
            local.translateBy(x: 0, y: -7)
            local.scaleBy(x: 1.08, y: 1.08)
          }
          let finish: FlagArt.Finish =
            !isPlan ? .standard : !marks.contains(i) ? .muted : force ? .force : .mines
          let chip = FlagArt.chip(unit, camp: camp, base: FlagMap.bases.contains(i), finish: finish,
                                  vertical: vertical)
          if vertical { local.scaleBy(x: 1, y: 0.54) }
          local.draw(chip, at: .zero)
          if unit.hasSuffix("?"), notes.exists {
            let ranks = notes[String(i)]["ranks"].strings
            if !ranks.isEmpty {
              let mark = FlagNote.symbol(ranks)
              let stacked = vertical && !ArenaLanguage.isEnglish
              let badge = FlagArt.box(.zero, 92, stacked ? 148 : 58, 10)
              local.fill(badge, with: .color(Color(rgb: 0x12233f)))
              local.stroke(badge, with: .color(.sand), lineWidth: 4)
              let lines = stacked ? mark.map(String.init) : [mark]
              let fontSize = stacked ? min(62, 135 / CGFloat(lines.count)) : min(43, 86 / CGFloat(max(1, mark.count)))
              for (index, line) in lines.enumerated() {
                let y = (CGFloat(index) - CGFloat(lines.count - 1) / 2) * fontSize
                local.draw(Text(line).font(.system(size: fontSize, weight: .black)).foregroundColor(.sand),
                           at: CGPoint(x: 0, y: y))
              }
            }
          }
        }
        if selection == i {
          let border = FlagArt.box(CGPoint(x: 0, y: -6), 107, 99, 16)
          cell.stroke(border, with: .color(Color(rgb: 0x86441e)), lineWidth: 12)
          cell.stroke(border, with: .color(Color(rgb: 0xffcf4e)), lineWidth: 7)
        } else if targets.contains(i) {
          if unit.isEmpty {
            if vertical { cell.scaleBy(x: 1, y: width / grid.row) }
            let dot = FlagArt.circle(.zero, camp ? 44 : 30)
            cell.stroke(dot, with: .color(Color(rgb: 0x075343)), lineWidth: 13)
            if !camp { cell.fill(dot, with: .color(Color(rgb: 0x13916d))) }
            cell.stroke(dot, with: .color(camp ? .green : .sand), lineWidth: 6)
            if !camp { cell.fill(FlagArt.circle(.zero, 9), with: .color(.white)) }
          } else {
            let border = FlagArt.box(.zero, 100, 94, 16)
            cell.stroke(border, with: .color(Color(rgb: 0xd4351c)), lineWidth: 13)
            cell.stroke(border, with: .color(.sand), lineWidth: 5)
            let dot = FlagArt.circle(CGPoint(x: 36, y: -36), 17)
            cell.fill(dot, with: .color(Color(rgb: 0xc83218)))
            cell.stroke(dot, with: .color(.white), lineWidth: 4)
          }
        } else if i == route?.end && selection == nil && marks.isEmpty && landed {
          cell.stroke(
            FlagArt.box(.zero, 100, camp ? 100 : 88, 14), with: .color(Color(rgb: 0xae3219)),
            style: StrokeStyle(lineWidth: 5, dash: [12, 9]))
        }
      }
    }
  }
}
