import SwiftUI

// The plate and the pieces behind the moving token don't redraw each tick.
struct FlagEffects: View {
  let stage: FlagDirector
  var orientation = FlagOrientation()
  @Environment(\.accessibilityReduceMotion) private var reduce
  var body: some View {
    let t = stage.elapsed
    let move = stage.move
    let phase = stage.phase
    let visible = !stage.complete
    let state = stage.state
    Canvas { c, size in
      guard visible else { return }
      let grid = FlagGrid(size)
      grid.transform(&c)
      if phase == .march || phase == .deploy {
        banner(
          &c, gameText(phase == .deploy ? "排兵布阵" : "开战"),
          phase == .deploy ? gameText("四军列阵") : FlagText.turn(state["active"].text, opening: true),
          progress: t / (phase == .march ? 1.18 : 1.34))
      }
      guard let m = move else { return }
      if t < m.hit {
        if !reduce { flight(&c, m, t, grid) }
        return
      }
      let dt = t - m.hit
      if !reduce {
        if dt < 1.24 && !m.withdrawn.isEmpty {
          let center = grid.project(orientation.point(m.route.end))
          for (i, unit) in m.withdrawn {
            let p = grid.project(orientation.point(i))
            let delay = min(0.53, hypot(p.x - center.x, p.y - center.y) / 2850)
            let progress = min(1, max(0, (dt - delay) / 0.56))
            var tile = c
            tile.opacity = 1 - progress * progress
            tile.translateBy(x: p.x, y: p.y - 67 * progress)
            tile.scaleBy(x: 1 - progress * 0.48, y: 1 - progress)
            let vertical = grid.isWing(orientation.point(i))
            tile.scaleBy(x: vertical ? grid.wing : grid.file, y: grid.row * (vertical ? 0.54 : 1))
            tile.draw(
              FlagArt.chip(unit, camp: FlagMap.camps.contains(i), base: FlagMap.bases.contains(i), vertical: vertical),
              at: .zero)
          }
        }
        if dt < 1.16 { impact(&c, m, dt, grid) }
        if m.takesFlag && dt < 1.28 {
          var flag = c
          let p = grid.project(orientation.point(m.route.end))
          let direction: CGFloat = p.x > 640 ? -1 : 1
          flag.opacity = min(1, min(dt * 4, (1.28 - dt) * 4))
          flag.translateBy(x: p.x + direction * 45, y: p.y + 30)
          flag.scaleBy(x: direction, y: min(1, dt * 3.5))
          let cloth = Path { v in
            v.move(to: CGPoint(x: 0, y: -143))
            v.addCurve(
              to: CGPoint(x: 100, y: -139), control1: CGPoint(x: 33, y: -162),
              control2: CGPoint(x: 70, y: -112 + sin(dt * 13) * 17))
            v.addLine(to: CGPoint(x: 99, y: -67))
            v.addCurve(
              to: CGPoint(x: 0, y: -71), control1: CGPoint(x: 71, y: -46 + sin(dt * 13) * 17),
              control2: CGPoint(x: 31, y: -87))
            v.closeSubpath()
          }
          flag.fill(cloth, with: .color(Color(rgb: ArmyPaint(m.seat).base)))
          flag.stroke(cloth, with: .color(.white), lineWidth: 4)
          flag.fill(FlagArt.star(CGPoint(x: 39, y: -105), 25), with: .color(.yellow))
          let pole = FlagArt.box(CGPoint(x: 0, y: -76), 8, 155, 4)
          flag.stroke(pole, with: .color(.black), lineWidth: 4)
          flag.fill(pole, with: .color(.sand))
        }
        if dt > 0.36 {
          for army in m.reveals {
            if let i = state["board"].strings.firstIndex(of: army + "旗") {
              let r = (dt - 0.36).truncatingRemainder(dividingBy: 0.65) / 0.65
              let p = grid.project(orientation.point(i))
              c.stroke(
                FlagArt.circle(p, 48 + r * 77), with: .color(Color.sand.opacity(1 - r)),
                lineWidth: 12)
              c.stroke(FlagArt.box(p, 98, 90, 14), with: .color(.yellow), lineWidth: 7)
            }
          }
        }
      }
      let badgeTime = min(m.hold, 1.26)
      if m.combat && dt < badgeTime {
        let label = m.takesFlag ? FlagText.outcome("夺旗") : m.impact.label
        let p = grid.project(orientation.point(m.route.end))
        let center = CGPoint(x: min(673, max(-673, p.x)), y: p.y < -570 ? p.y + 171 : p.y - 171)
        badge(&c, label, center, dt, m.impact, badgeTime)
      }
      if t >= m.resultTime {
        let result = state["result"].text
        if !result.isEmpty {
          banner(&c, FlagText.result(result), m.highlight, progress: (t - m.resultTime) / 2.45)
        } else if !m.highlight.isEmpty {
          banner(
            &c, m.highlight, FlagText.turn(state["active"].text),
            progress: (t - m.resultTime) / 0.9)
        }
      }
    }.allowsHitTesting(false).accessibilityHidden(true)
  }

  private func banner(
    _ c: inout GraphicsContext, _ title: String, _ detail: String, progress u: Double
  ) {
    var layer = c
    layer.opacity = min(1, min(u * 8, (1 - u) * 5))
    if !reduce { layer.scaleBy(x: 0.52 + 0.48 * min(1, u * 6), y: 1) }
    let box = FlagArt.box(.zero, 1450, 282, 20)
    layer.fill(
      box,
      with: .linearGradient(
        Gradient(colors: [
          .clear, Color(rgb: 0x0b1e55), Color(rgb: 0x122f6e), Color(rgb: 0x0b1e55), .clear,
        ]), startPoint: CGPoint(x: -725, y: 0), endPoint: CGPoint(x: 725, y: 0)))
    for y: CGFloat in [-136, 136] {
      layer.fill(FlagArt.box(CGPoint(x: 0, y: y), 1190, 6, 3), with: .color(.sand))
      for x: CGFloat in [-591, 591] {
        layer.fill(FlagArt.star(CGPoint(x: x, y: y), 29, 4), with: .color(.sand))
      }
    }
    layer.draw(
      Text(title).font(.system(size: title.count > 24 ? 52 : title.count > 8 ? 75 : 103, weight: .black)).foregroundColor(
        .sand), at: CGPoint(x: 0, y: detail.isEmpty ? 0 : -34))
    layer.draw(
      Text(detail).font(.system(size: detail.count > 40 ? 36 : 53, weight: .bold)).foregroundColor(.white),
      at: CGPoint(x: 0, y: 66))
  }

  private func badge(
    _ c: inout GraphicsContext, _ title: String, _ p: CGPoint, _ t: Double, _ kind: FlagImpact, _ lifetime: Double
  ) {
    var l = c
    l.opacity = min(1, min(t * 17, (lifetime - t) * 4.5))
    let z = reduce ? 1 : 1 + 0.32 * pow(max(0, 1 - t * 4), 2)
    l.translateBy(x: p.x, y: p.y - (reduce ? 0 : t * 30))
    l.scaleBy(x: z, y: z)
    let col =
      switch kind {
      case .blast, .mine: 0xb02a12
      case .defuse: 0x006b59
      case .rebuff: 0x243c80
      default: 0x172555
      }
    let path = FlagArt.box(.zero, CGFloat(title.count) * (ArenaLanguage.isEnglish ? 46 : 71) + 70, 108, 24)
    l.fill(path.offsetBy(dx: 0, dy: 9), with: .color(.black.opacity(0.4)))
    l.fill(path, with: .color(Color(rgb: col)))
    l.stroke(path, with: .color(.sand), lineWidth: 5)
    l.draw(Text(title).font(.system(size: 70, weight: .black)).foregroundColor(.white), at: .zero)
  }

  private func flight(_ c: inout GraphicsContext, _ m: FlagMove, _ t: Double, _ grid: FlagGrid) {
    let u = max(0, (t - m.lead) / m.travel)
    let k = u * u * (3 - 2 * u)
    let point = grid.routePoint(m.route.point(k), orientation)
    let lift = sin(.pi * t / m.hit)
    let p = CGPoint(x: point.x, y: point.y - 21 * lift)
    let ink = Color(rgb: ArmyPaint(m.seat).base)
    let dest = grid.project(orientation.point(m.route.end))
    let aim = FlagArt.circle(dest, 66 + 8 * cos(t * 14))
    c.stroke(aim, with: .color(.white), lineWidth: 12)
    c.stroke(
      aim, with: .color(m.combat ? .red : ink),
      style: StrokeStyle(lineWidth: 8, dash: [28, 13], dashPhase: t * 160))
    for i in (1...14).reversed() {
      let f = Double(i) / 15
      let q = grid.routePoint(m.route.point(max(0, k - f * min(0.65, 2.6 / m.route.length))), orientation)
      let tail = FlagArt.circle(q, 32 * (1 - f))
      c.fill(tail, with: .color(ink.opacity(0.67 * (1 - f))))
    }
    let shadow = FlagArt.box(CGPoint(x: p.x, y: point.y + 11), 98, 76, 14)
    c.fill(shadow, with: .color(.black.opacity(0.23)))
    var l = c
    l.translateBy(x: p.x, y: p.y)
    l.scaleBy(x: grid.file * (1.12 + lift * 0.21), y: grid.row * (1.12 + lift * 0.21))
    l.stroke(FlagArt.box(.zero, 97, 82, 15), with: .color(Color(rgb: 0xffbf29)), lineWidth: 11)
    l.draw(FlagArt.chip(m.attacker), at: .zero)
  }

  private func impact(_ c: inout GraphicsContext, _ m: FlagMove, _ t: Double, _ grid: FlagGrid) {
    let kind = m.impact
    let p = grid.project(orientation.point(m.route.end))
    let fire = kind == .blast || kind == .mine
    let safe = kind == .defuse || kind == .shelter
    let tint = Color(
      rgb: fire
        ? 0xff6b16
        : safe ? 0x00bd97 : kind == .rebuff ? 0x2a8cfb : m.combat ? 0xffaa21 : ArmyPaint(m.seat).ink
    )
    let scale: Double = fire ? 266 : m.combat ? 168 : 103
    let u = min(1, t / min(m.hold, fire ? 1.02 : m.combat ? 0.81 : 0.53))
    let reach = 1 - pow(1 - u, 3)
    var l = c
    l.translateBy(x: p.x, y: p.y)
    if m.combat && t < 0.69 {
      let losses =
        m.event["outcome"].text == "同归于尽" || (m.takesFlag && kind == .blast)
        ? [m.defender, m.attacker] : [m.event["outcome"].text == "失利" ? m.attacker : m.defender]
      for (i, unit) in losses.enumerated() {
        fragments(&l, unit, i, t / 0.69, fire)
      }
    }
    guard u < 1 else { return }
    let r = 44 + scale * reach
    l.opacity = 1 - u * u
    l.stroke(
      FlagArt.circle(.zero, r), with: .color(tint.opacity(0.83)), lineWidth: 17 * (1 - u) + 1)
    l.stroke(FlagArt.circle(.zero, r - 6), with: .color(.white), lineWidth: 8 * (1 - u) + 1)
    if fire {
      explosion(&l, reach, u, kind == .mine ? 0.78 : 1)
    } else if kind == .capture || kind == .clash {
      for sign: Double in kind == .capture ? [1] : [1, -1] {
        var slash = l
        slash.rotate(by: .degrees(-42 * sign))
        slash.scaleBy(x: min(1, u * 8), y: pow(1 - u, 2))
        let edge = Path { v in
          v.move(to: CGPoint(x: -183, y: 8))
          v.addQuadCurve(to: CGPoint(x: 183, y: -16), control: CGPoint(x: 7, y: -52))
          v.addQuadCurve(to: CGPoint(x: -183, y: 8), control: CGPoint(x: 7, y: 34))
        }
        slash.stroke(edge, with: .color(Color(rgb: 0xef6b00)), lineWidth: 14)
        slash.fill(edge, with: .color(.white))
      }
    } else if kind == .rebuff || safe {
      var guardLayer = l
      let z = min(1, 0.4 + 6 * u)
      guardLayer.scaleBy(x: z, y: z)
      let shield = Path { s in
        s.move(to: CGPoint(x: -61, y: -50))
        s.addLine(to: CGPoint(x: 0, y: -77))
        s.addLine(to: CGPoint(x: 61, y: -50))
        s.addQuadCurve(to: CGPoint(x: 0, y: 79), control: CGPoint(x: 70, y: 45))
        s.addQuadCurve(to: CGPoint(x: -61, y: -50), control: CGPoint(x: -70, y: 45))
      }
      guardLayer.fill(shield, with: .color(tint.opacity(0.87)))
      guardLayer.stroke(shield, with: .color(.white), lineWidth: 8)
      if safe {
        guardLayer.stroke(
          Path {
            $0.addLines([CGPoint(x: -32, y: -7), CGPoint(x: -8, y: 19), CGPoint(x: 34, y: -25)])
          }, with: .color(.white),
          style: StrokeStyle(lineWidth: 13, lineCap: .round, lineJoin: .round))
      } else {
        guardLayer.fill(FlagArt.star(.zero, 38), with: .color(.white))
      }
    }
    if m.combat {
      for i in 0..<(fire ? 34 : 14) {
        let a = Double(i) * 2.39996
        let d = 42 + scale * reach * (0.63 + Double(i * 43 % 19) / 24)
        let q = CGPoint(x: d * cos(a), y: d * sin(a) + 64 * u * u)
        let length = (1 - u) * (i % 3 == 0 ? 75.0 : 28)
        let tail = CGPoint(x: q.x - length * cos(a), y: q.y - length * sin(a))
        let path = Path {
          $0.move(to: tail)
          $0.addLine(to: q)
        }
        l.stroke(
          path, with: .color(tint), style: StrokeStyle(lineWidth: 12 * (1 - u) + 2, lineCap: .round)
        )
        l.stroke(path, with: .color(.white), lineWidth: 5 * (1 - u))
        if i % 4 == 0 { l.fill(FlagArt.star(q, 20 * (1 - u), 4), with: .color(.white)) }
      }
    }
  }

  private func explosion(_ c: inout GraphicsContext, _ reach: Double, _ u: Double, _ scale: Double)
  {
    var l = c
    l.scaleBy(x: scale, y: scale)
    for i in 0..<12 {
      let a = Double(i) * 2.39996
      let d = (126 + Double(i % 4) * 24) * reach
      let p = CGPoint(x: d * cos(a), y: d * sin(a) - 104 * u * u)
      let smoke = FlagArt.circle(p, (36 + Double(i % 4) * 15) * sin(.pi * sqrt(u)))
      l.fill(smoke, with: .color(Color(rgb: 0x402948).opacity(0.58)))
    }
    var flare = l
    flare.opacity = pow(1 - u, 1.7)
    flare.rotate(by: .degrees(u * 42))
    let r = 65 + reach * 238
    flare.fill(FlagArt.star(.zero, r, 13, 0.39), with: .color(Color(rgb: 0xff6516)))
    for i in 0..<9 {
      let a = Double(i) * .pi * 2 / 9
      let d = (81 + Double(i % 3) * 22) * reach
      let p = CGPoint(x: d * cos(a), y: d * sin(a) - u * 45)
      let radius = (49 + Double(i % 3) * 19) * sin(.pi * pow(u, 0.44)) + 8
      flare.fill(
        FlagArt.circle(p, radius),
        with: .radialGradient(
          Gradient(colors: [.white, .yellow, .orange, Color(rgb: 0xe83b10)]), center: p,
          startRadius: 0, endRadius: radius))
    }
    flare.fill(FlagArt.star(.zero, r * 0.76, 10, 0.4), with: .color(Color(rgb: 0xffdf4b)))
    flare.fill(FlagArt.star(.zero, r * 0.61, 9, 0.4), with: .color(.white))
  }

  private func fragments(
    _ c: inout GraphicsContext, _ unit: String, _ index: Int, _ u: Double, _ fire: Bool
  ) {
    let chip = FlagArt.chip(unit)
    for i in 0..<6 {
      let x = Double(i % 3 - 1) * 40
      let y = i < 3 ? -30.0 : 30.0
      let a = atan2(y, x) + Double(index) * 0.55
      let d = (fire ? 236.0 : 134.0) * (1 - pow(1 - u, 2))
      var bit = c
      bit.opacity = 1 - u * u
      bit.translateBy(x: x + d * cos(a), y: y + d * sin(a) + u * u * 154 - 99 * u)
      bit.rotate(by: .degrees((i % 2 == 0 ? 1 : -1) * u * 287))
      bit.scaleBy(x: 1 - u * 0.71, y: 1 - u * 0.71)
      bit.clip(to: Path(CGRect(x: -20, y: -30, width: 40, height: 60)))
      bit.draw(chip, at: CGPoint(x: -x, y: -y))
    }
  }
}
