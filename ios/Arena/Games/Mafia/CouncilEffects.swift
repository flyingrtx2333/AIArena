import SwiftUI

extension CouncilShot {
  private static let atlas: [UIImage] = {
    guard let art = UIImage(named: "council-sigils.webp")?.cgImage else { return [] }
    let d = art.width / 3
    return (0..<6).compactMap { i in
      guard let tile = art.cropping(to: CGRect(x: (i % 3) * d, y: (i / 3) * d, width: d, height: d))
      else { return nil }
      return UIImage(cgImage: tile)
    }
  }()
  func disc(_ pt: CGPoint, _ r: Double) -> Path {
    Path(ellipseIn: CGRect(x: pt.x - r, y: pt.y - r, width: r * 2, height: r * 2))
  }
  func glow(
    _ c: inout GraphicsContext, _ pt: CGPoint, _ r: Double, _ color: Color, _ opacity: Double
  ) {
    c.fill(
      disc(pt, r),
      with: .radialGradient(
        Gradient(colors: [color.opacity(opacity), color.opacity(opacity * 0.35), .clear]),
        center: pt, startRadius: 0, endRadius: r))
  }
  func stroke(
    _ c: inout GraphicsContext, _ a: CGPoint, _ b: CGPoint, _ color: Color, _ width: Double,
    _ opacity: Double
  ) {
    var path = Path()
    path.move(to: a)
    path.addLine(to: b)
    c.stroke(
      path, with: .color(color.opacity(opacity)),
      style: StrokeStyle(lineWidth: width, lineCap: .round))
  }
  func label(
    _ c: inout GraphicsContext, _ s: String, _ point: CGPoint, _ size: Double, _ color: Color,
    verbatim: Bool = false
  ) {
    let text = Text(verbatim: verbatim ? s : gameText(s)).font(.system(size: size, weight: .bold))
    let width = c.resolve(text).measure(in: CGSize(width: 4000, height: 160)).width
    let scale = min(1, 398 / max(1, width))
    var fitted = c
    fitted.translateBy(x: point.x, y: point.y)
    fitted.scaleBy(x: scale, y: scale)
    fitted.draw(text.foregroundColor(.black.opacity(0.78)), at: CGPoint(x: 0, y: 3))
    fitted.draw(text.foregroundColor(color), at: CGPoint.zero)
  }
  func pill(_ c: inout GraphicsContext, _ s: String, _ at: CGPoint, _ size: Double, _ color: Color)
  {
    let text = c.resolve(
      Text(gameText(s)).font(.system(size: size, weight: .bold)).foregroundColor(color))
    let bounds = text.measure(in: CGSize(width: 760, height: 120))
    let rect = CGRect(
      x: at.x - bounds.width / 2 - 10, y: at.y - bounds.height / 2 - 4, width: bounds.width + 20,
      height: bounds.height + 8)
    let shape = Path(roundedRect: rect, cornerRadius: 13)
    c.fill(shape, with: .color(.black.opacity(0.86)))
    c.stroke(shape, with: .color(color.opacity(0.38)), lineWidth: 2)
    c.draw(text, at: at)
  }
  func emblem(_ c: inout GraphicsContext, _ n: Int, _ at: CGPoint, _ w: Double) {
    guard Self.atlas.indices.contains(n) else { return }
    c.draw(
      Image(uiImage: Self.atlas[n]),
      in: CGRect(x: at.x - w / 2, y: at.y - w / 2, width: w, height: w))
  }
  func seal(_ c: inout GraphicsContext, _ at: CGPoint, _ r: Double, alpha: Double) {
    c.stroke(disc(at, r), with: .color(tint.opacity(alpha * 0.74)), lineWidth: 2)
    c.stroke(
      disc(at, r * 0.94), with: .color(ink.opacity(alpha)),
      style: StrokeStyle(lineWidth: 6, dash: [1, 12], dashPhase: p * 180))
    for j in 0..<4 {
      let a = p * 1.6 + Double.pi * Double(j) * 0.5
      let b = at.moved(cos(a) * r, sin(a) * r)
      star(&c, b, 13, tint, alpha)
    }
  }
  func star(_ c: inout GraphicsContext, _ at: CGPoint, _ r: Double, _ color: Color, _ alpha: Double)
  {
    var path = Path()
    for i in 0..<8 {
      let a = .pi * Double(i) / 4
      let radius = i % 2 == 0 ? r : r * 0.24
      let q = at.moved(cos(a) * radius, sin(a) * radius)
      if i == 0 { path.move(to: q) } else { path.addLine(to: q) }
    }
    path.closeSubpath()
    c.fill(path, with: .color(color.opacity(alpha)))
  }
  func arrow(_ c: inout GraphicsContext, _ at: CGPoint, _ angle: Double, _ color: Color) {
    var ctx = c
    ctx.translateBy(x: at.x, y: at.y)
    ctx.rotate(by: .radians(angle))
    var path = Path()
    path.addLines([.zero, CGPoint(x: -33, y: -16), CGPoint(x: -24, y: 0), CGPoint(x: -33, y: 16)])
    path.closeSubpath()
    ctx.fill(path, with: .color(color))
  }
  func embers(_ c: inout GraphicsContext) {
    guard !reduced else { return }
    var sparks = c
    sparks.blendMode = .plusLighter
    for i in 0..<42 {
      let a = Double(i) * 2.39
      let y = Double((i * 127) % 1043) + 20 - 105 * p
      let pt = CGPoint(x: Double(i * 197 % 1000) + 19 * sin(a + p * 3), y: y)
      let power = (0.5 + 0.5 * cos(a + p * 6)) * (0.42 + 0.42 * focus)
      sparks.fill(disc(pt, Double(i % 3) + 1.2), with: .color(tint.opacity(power)))
    }
  }
  // The route ends at the edge of the target, leaving their face readable.
  func beam(
    _ c: inout GraphicsContext, _ start: CGPoint, _ end: CGPoint, _ travel: Double, _ bend: Double,
    thin: Bool = false, dashed: Bool = false
  ) {
    guard travel > 0 else { return }
    let dx = end.x - start.x
    let dy = end.y - start.y
    let len = hypot(dx, dy)
    guard len > 50 else { return }
    let norm = CGPoint(x: -dy / len, y: dx / len)
    let inset = min(0.29, 0.41 * size / len)
    func point(_ f: Double, _ shift: Double = 0) -> CGPoint {
      let u = inset + f * (1 - 2 * inset)
      let v = 4 * bend * u * (1 - u) + shift
      return start.towards(end, u).moved(norm.x * v, norm.y * v)
    }
    let t = min(1, travel)
    var ray = Path()
    ray.move(to: point(0))
    for i in 1...30 { ray.addLine(to: point(t * Double(i) / 30)) }
    let width: Double = thin ? 2.7 : 5
    let pattern: [CGFloat] = dashed ? [11, 12] : []
    c.stroke(
      ray, with: .color(ink.opacity(thin ? 0.18 : 0.29)),
      style: StrokeStyle(lineWidth: width * 3.6, lineCap: .round, dash: pattern))
    c.stroke(
      ray, with: .color(tint.opacity(thin ? 0.65 : 1)),
      style: StrokeStyle(lineWidth: width, lineCap: .round, dash: pattern))
    let tip = point(t)
    let tail = point(t - 0.025)
    arrow(&c, tip, atan2(tip.y - tail.y, tip.x - tail.x), tint)
    if thin || reduced { return }
    var particles = c
    particles.blendMode = .plusLighter
    let a = 1 - Self.smooth(1.06, 1.5, travel)
    glow(&particles, tip, 72, ink, 0.82 * a)
    star(&particles, tip, 27, .white, a)
    for i in 1...23 {
      let age = Double(i) / 24
      let f = travel - age * 0.62
      if f < 0 || f > 1 { continue }
      let pos = point(f, sin(Double(i) * 45.2 + f * 17) * age * 44)
      star(&particles, pos, 9 - 6 * age, tint, 1 - age * 0.68)
    }
  }
  func ritual(_ ctx: inout GraphicsContext) {
    let kind = beat.kind
    let hit = beat.hit
    if kind == .tally {
      for v in scene.votes {
        guard let from = positions[v.from], let to = positions[v.to], v.from != beat.source else {
          continue
        }
        beam(&ctx, from, to, 1, 30, thin: true)
      }
    }
    if let from = origin, let to = target, beat.source != beat.target {
      let travel = reduced ? 1.0 : max(0, (p - 0.05) / (hit - 0.05))
      if kind == .speech || kind == .proposal || kind.ballot || kind == .hunter || kind == .badge {
        let value = kind == .hunter ? Self.smooth(hit - 0.13, hit, p) : travel
        let bend: Double =
          kind == .hunter
          ? 0 : kind.ballot ? (from.x < to.x ? -134 : 134) : kind == .speech ? 115 : 54
        beam(&ctx, from, to, value, bend, dashed: kind == .speech || kind == .proposal)
      } else {
        beam(&ctx, from, to, travel, from.x < 500 ? 28 : -28)
      }
    } else if let from = origin, kind == .heal && beat.target == beat.source {
      beam(&ctx, from, center, reduced ? 1 : Self.smooth(0, hit, p), 42)
    }
    if let index = kind.emblem {
      let at = center.moved(0, -100)
      let radius = 94 * (0.72 + 0.28 * Self.smooth(0, 0.19, p))
      glow(&ctx, at, radius * 1.85, ink, 0.47)
      var ring = ctx
      ring.translateBy(x: at.x, y: at.y)
      ring.scaleBy(x: 2.38, y: 0.91)
      seal(&ring, .zero, radius, alpha: 0.7)
      emblem(&ctx, index, at, radius * 1.64)
      label(&ctx, beat.title, center.moved(0, 22), 40, .white)
      if scene.landed {
        let subject = scene.name(beat.source)
        let target = scene.targetNames
        let value =
          kind.ballot && !target.isEmpty
          ? subject + " → " + target
          : [target, scene.result].filter { !$0.isEmpty }.joined(separator: " · ")
        label(&ctx, value, center.moved(0, 70), value.count > 13 ? 23 : 28, tint, verbatim: true)
      }
    }
    if scene.landed && kind != .speech && kind != .proposal && !(kind == .dawn && hitTime > 0.28) {
      for key in beat.targets {
        if let at = positions[key] { impact(&ctx, at) }
      }
    }
  }
  private func impact(_ ctx: inout GraphicsContext, _ at: CGPoint) {
    let t = min(1, max(0, hitTime / (beat.kind.ballot ? 0.84 : 1.18)))
    var c = ctx
    c.translateBy(x: at.x, y: at.y)
    c.scaleBy(x: size / 164, y: size / 164)
    let e = Self.smooth(0, 0.83, t)
    let r = 68 + e * 62
    let alpha = 1 - Self.smooth(0.64, 1, t)
    c.stroke(disc(.zero, 82), with: .color(tint.opacity(0.77)), lineWidth: 3.4)
    if t >= 1 || reduced { return }
    c.blendMode = .plusLighter
    c.opacity *= alpha * (beat.kind == .seer || beat.kind.ballot ? 0.64 : 1)
    glow(&c, .zero, 156, ink, beat.kind == .seer || beat.kind.ballot ? 0.24 : 0.56)
    c.stroke(disc(.zero, r), with: .color(tint.opacity(0.9)), lineWidth: 3)
    for i in 0..<18 {
      let a = Double(i) * 2.4
      let len = (r + Double(i % 4) * 13) * min(1, t * 6)
      star(&c, CGPoint(x: cos(a) * len, y: sin(a) * len), Double(i % 6) + 4, tint, 0.96)
    }
    switch beat.kind {
    case .wolf:
      for i in 0..<3 {
        let k = Double(i) - 1
        let end = Self.smooth(Double(i) * 0.06, 0.26 + Double(i) * 0.06, t)
        func claw(_ f: Double) -> CGPoint {
          CGPoint(x: 67 - 145 * f + k * 33 - 21 * sin(f * .pi), y: -102 + f * 200 + k * 20)
        }
        for j in 0..<22 {
          let f = end * Double(j) / 22
          let a = claw(f)
          let b = claw(end * Double(j + 1) / 22)
          stroke(&c, a, b, ink, sin(f * .pi) * 17 + 1, 0.87)
          stroke(&c, a, b, .white, sin(f * .pi) * 5 + 0.2, 0.95)
        }
        glow(&c, claw(end), 29, ink, 1)
      }
    case .hunter, .seer:
      for i in 0..<4 {
        let a = Double(i) * .pi / 2 + t * 0.74
        stroke(
          &c, CGPoint(x: cos(a) * 61, y: sin(a) * 61), CGPoint(x: cos(a) * 111, y: sin(a) * 111),
          tint, 5, 1)
      }
      if beat.kind == .seer {
        let y = 154 * e - 77
        stroke(&c, CGPoint(x: -95, y: y), CGPoint(x: 95, y: y), tint, 4, 0.56)
        glow(&c, CGPoint(x: 0, y: y), 52, ink, 0.24)
      } else {
        star(&c, .zero, 140 * (1 - e), .white, 1)
      }
    case .heal, .poison:
      for i in 0..<3 {
        let f = (t + Double(i) / 3).truncatingRemainder(dividingBy: 1)
        let oval = Path(ellipseIn: CGRect(x: -88, y: 74 - 180 * f, width: 176, height: 34))
        c.stroke(oval, with: .color(tint.opacity(sin(.pi * f))), lineWidth: 4)
      }
      for i in 0..<11 {
        let f = (t + Double(i) / 11).truncatingRemainder(dividingBy: 1)
        let q = CGPoint(x: sin(Double(i) * 7 + f * 4) * 81, y: 96 - 192 * f)
        if beat.kind == .heal {
          stroke(&c, q.moved(-7, 0), q.moved(7, 0), tint, 5, 1)
          stroke(&c, q.moved(0, -7), q.moved(0, 7), tint, 5, 1)
        } else {
          c.stroke(disc(q, 8), with: .color(tint), lineWidth: 2.5)
        }
      }
    default: break
    }
  }
}

// Seat names and roles don't change while the camera moves. Rasterize each
// combination once instead of laying out up to 24 strings on every frame.
extension CouncilShot {
  private static let plates: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 120
    return cache
  }()
  func nameplate(
    _ c: inout GraphicsContext, _ name: String, _ at: CGPoint, _ size: Double, _ color: Color,
    pill: Bool
  ) {
    let width = size >= 45 ? 436.0 : scene.people.count > 8 ? 160.0 : 207.0
    let key = "\(name)|\(size)|\(color)|\(pill)" as NSString
    let image: UIImage
    if let old = Self.plates.object(forKey: key) {
      image = old
    } else {
      let style: [NSAttributedString.Key: Any] = [
        .font: UIFont.boldSystemFont(ofSize: size), .foregroundColor: UIColor(color),
      ]
      let text = name as NSString
      let bounds = text.size(withAttributes: style)
      let canvas = CGSize(width: ceil(bounds.width) + 24, height: ceil(bounds.height) + 12)
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1.75
      image = UIGraphicsImageRenderer(size: canvas, format: format).image { renderer in
        if pill {
          let path = UIBezierPath(
            roundedRect: CGRect(origin: .zero, size: canvas).insetBy(dx: 2, dy: 2), cornerRadius: 13
          )
          UIColor.black.withAlphaComponent(0.86).setFill()
          path.fill()
          UIColor(color).withAlphaComponent(0.44).setStroke()
          path.lineWidth = 2
          path.stroke()
        } else {
          renderer.cgContext.setShadow(
            offset: CGSize(width: 0, height: 2), blur: 3, color: UIColor.black.cgColor)
        }
        text.draw(at: CGPoint(x: 12, y: 6), withAttributes: style)
      }
      Self.plates.setObject(image, forKey: key)
    }
    let w = min(width, image.size.width)
    let h = image.size.height * w / image.size.width
    c.draw(Image(uiImage: image), in: CGRect(x: at.x - w / 2, y: at.y - h / 2, width: w, height: h))
  }
}
