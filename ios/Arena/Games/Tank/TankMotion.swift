import SpriteKit

struct HullPose {
  var angle: Double
  var wheel: Double
  static func track(_ board: Frame.Board, previous: [String: HullPose] = [:]) -> [[String:
    HullPose]]
  {
    var result = [[String: HullPose]]()
    var last = [String: [Double]]()
    for sample in board.motion ?? [] {
      var row = [String: HullPose]()
      for (seat, p) in sample.positions {
        var pose =
          result.last?[seat]
          ?? HullPose(
            angle: previous[seat]?.angle ?? ((board.tanks[seat]?.angle ?? 0) * .pi / 180),
            wheel: previous[seat]?.wheel ?? 0)
        if let q = last[seat] {
          let dx = p[0] - q[0]
          let dy = p[1] - q[1]
          let length = hypot(dx, dy)
          if length > 0.001 {
            let reverse = dx * cos(pose.angle) + dy * sin(pose.angle) < -0.000001
            let diff = atan2(dy, dx) + (reverse ? Double.pi : 0) - pose.angle
            pose.angle += max(-0.62, min(0.62, atan2(sin(diff), cos(diff))))
            pose.wheel += (reverse ? length : -length) / 0.065
          }
        }
        row[seat] = pose
      }
      last = sample.positions
      result.append(row)
    }
    return result
  }
}

struct TankClock {
  var fraction = 0.0
  var age: Double?
  var stop: Double?
  var duration = 0.68
  var done: Bool { fraction >= 1 && (age ?? 2) >= 1.53 }
  var zoom: Double {
    guard let stop, stop - fraction < 0.26 else { return 1 }
    return 1 + 1.1 * (1 - ramp(age ?? 0, 1.15, 1.53))
  }
  mutating func advance(_ dt: Double, rate: Double) {
    guard dt > 0 else { return }
    if let age {
      self.age = age + dt
      if age < 0.68 { return }
    }
    let delta = (stop ?? 3) - fraction
    let slow = delta > -0.04 && delta < 0.22 ? 0.22 : delta >= 0.22 && delta < 0.34 ? 0.55 : 1
    fraction = min(1, fraction + dt * slow * rate / duration)
    if let stop, age == nil, fraction >= stop {
      fraction = stop
      age = 0
    }
  }
}

enum TankArt {
  static func paint(_ seat: String) -> UIColor {
    switch seat {
    case "A": return UIColor(red: 0.071, green: 0.357, blue: 1, alpha: 1)
    case "B": return UIColor(red: 0.996, green: 0.145, blue: 0.231, alpha: 1)
    case "C": return UIColor(red: 0.522, green: 0.235, blue: 0.996, alpha: 1)
    case "E": return UIColor(red: 0.961, green: 0.620, blue: 0.043, alpha: 1)
    case "F": return UIColor(red: 0.024, green: 0.714, blue: 0.831, alpha: 1)
    case "G": return UIColor(red: 0.902, green: 0.259, blue: 0.682, alpha: 1)
    case "H": return UIColor(red: 0.392, green: 0.455, blue: 0.545, alpha: 1)
    default: return UIColor(red: 0, green: 0.682, blue: 0.478, alpha: 1)
    }
  }
  static func map(_ lines: [[Double]], size: CGSize) -> SKTexture {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let image = UIGraphicsImageRenderer(size: size, format: format)
      .image { renderer in
        UIImage(named: "tank-table.webp")?.draw(in: CGRect(origin: .zero, size: size))
        let c = renderer.cgContext
        c.translateBy(x: 50, y: 50)
        c.setLineCap(.round)
        for wall in lines.dropFirst(4) where wall.count == 4 {
          let a = CGPoint(x: wall[0] * 100, y: wall[1] * 100)
          let b = CGPoint(x: wall[2] * 100, y: wall[3] * 100)
          func line(_ offset: CGFloat, _ width: CGFloat, _ color: UIColor) {
            c.setStrokeColor(color.cgColor)
            c.setLineWidth(width)
            c.move(to: a.shifted(0, offset))
            c.addLine(to: b.shifted(0, offset))
            c.strokePath()
          }
          c.saveGState()
          c.setShadow(
            offset: CGSize(width: 0, height: 7), blur: 10,
            color: UIColor.black.withAlphaComponent(0.44).cgColor)
          line(1.6, 14.7, UIColor(red: 0.08, green: 0.1, blue: 0.17, alpha: 1))
          c.restoreGState()
          line(0, 12.8, UIColor(red: 0.23, green: 0.24, blue: 0.32, alpha: 1))
          line(-2, 5, UIColor(white: 0.65, alpha: 0.45))
        }
      }
    return SKTexture(image: image)
  }
  // Overview and 2× camera use the same sprites, with the brand kept upright.
  static func enamel(_ paint: UIColor, diameter: CGFloat) -> SKSpriteNode {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 4
    let size = CGSize(width: diameter, height: diameter)
    let image = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let c = renderer.cgContext
      let rect = CGRect(origin: .zero, size: size)
      UIColor(red: 0.05, green: 0.08, blue: 0.18, alpha: 1).setFill()
      c.fillEllipse(in: rect)
      let face = rect.insetBy(dx: 2, dy: 2)
      paint.setFill()
      c.fillEllipse(in: face)
      c.addEllipse(in: face)
      c.clip()
      let colors = [
        UIColor.white.withAlphaComponent(0.52).cgColor, UIColor.white.withAlphaComponent(0).cgColor,
        UIColor.black.withAlphaComponent(0.06).cgColor, UIColor.black.withAlphaComponent(0.47).cgColor,
      ]
      if let sheen = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray,
        locations: [0, 0.38, 0.76, 1]) {
        c.drawRadialGradient(sheen, startCenter: CGPoint(x: diameter * 0.36, y: diameter * 0.14),
          startRadius: 0, endCenter: CGPoint(x: diameter * 0.5, y: diameter * 0.5),
          endRadius: diameter * 0.5, options: .drawsAfterEndLocation)
      }
      c.setLineWidth(1.5)
      c.setLineCap(.round)
      c.setStrokeColor(UIColor.white.withAlphaComponent(0.82).cgColor)
      c.addArc(center: CGPoint(x: diameter / 2, y: diameter / 2), radius: diameter / 2 - 4,
        startAngle: -.pi * 0.67, endAngle: -.pi * 0.48, clockwise: false)
      c.strokePath()
    }
    return SKSpriteNode(texture: SKTexture(image: image), size: size)
  }
}

final class BattleTank: SKNode {
  let hull = SKNode()
  let cannon = SKNode()
  private var tracks = [SKSpriteNode]()
  private var lastWheel: Double?
  init(seat: String, model: String, paintKey: String, callSign: Bool = false) {
    super.init()
    zPosition = 4
    let paint = TankArt.paint(paintKey)
    func box(
      _ parent: SKNode, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat,
      _ fill: UIColor
    ) {
      let shape = SKShapeNode(rectOf: CGSize(width: width, height: height), cornerRadius: 3)
      shape.position = CGPoint(x: x, y: y)
      shape.lineWidth = 0
      shape.fillColor = fill
      parent.addChild(shape)
    }
    addChild(hull)
    addChild(cannon)
    cannon.zPosition = 1
    let dark = UIColor(red: 0.06, green: 0.08, blue: 0.16, alpha: 1)
    box(hull, 0, 0, 55, 40, dark)
    box(hull, 0, 0, 53, 36, paint)
    box(hull, 0, 12, 51, 6, .white.withAlphaComponent(0.31))
    box(hull, 0, -12, 51, 6, .black.withAlphaComponent(0.25))
    for y in [-10.0, 10.0] {
      box(hull, 23, y, 4, 4, UIColor(red: 1, green: 0.99, blue: 0.79, alpha: 1))
    }
    for y in [-19.0, 19.0] {
      box(hull, 0, y, 60, 13, dark)
      for _ in 0..<8 {
        let tread = SKSpriteNode(
          color: UIColor(white: 0.42, alpha: 1), size: CGSize(width: 3.6, height: 8))
        tread.position.y = y
        hull.addChild(tread)
        tracks.append(tread)
      }
    }
    box(cannon, 31, 0, 39, 15, dark)
    box(cannon, 30, 0, 35, 10, paint)
    box(cannon, 30, 2.2, 33, 2.6, .white.withAlphaComponent(0.56))
    box(cannon, 44, 0, 11, 16, dark)
    box(cannon, 44, 0, 6, 14, paint)
    box(cannon, 44, 3.8, 5, 2, .white.withAlphaComponent(0.7))
    let turret = TankArt.enamel(paint, diameter: 44)
    turret.zPosition = 2
    addChild(turret)
    if let brand = Cast.brand(model), let logo = UIImage(named: "mark-" + brand + ".png") {
      let mark = SKSpriteNode(texture: SKTexture(image: logo))
      mark.size = CGSize(width: 27, height: 27)
      mark.colorBlendFactor = 1
      mark.color = .white
      turret.addChild(mark)
      if callSign {
        let tag = SKLabelNode(fontNamed: "AvenirNext-Heavy")
        tag.name = "call-" + seat
        tag.attributedText = NSAttributedString(string: seat, attributes: [
          .font: UIFont.systemFont(ofSize: 36, weight: .black),
          .foregroundColor: UIColor(red: 0.06, green: 0.08, blue: 0.16, alpha: 1),
          .strokeColor: UIColor.white, .strokeWidth: -6,
        ])
        tag.verticalAlignmentMode = .center
        tag.position = CGPoint(x: 34, y: 35)
        tag.zPosition = 3
        addChild(tag)
      }
    } else {
      let label = SKLabelNode(text: seat)
      label.fontSize = 25
      label.verticalAlignmentMode = .center
      turret.addChild(label)
    }
  }
  func orient(_ pose: HullPose, aim: Double, recoil: Double) {
    hull.zRotation = -pose.angle
    cannon.zRotation = -aim
    cannon.position = CGPoint(x: -cos(aim) * recoil * 8, y: sin(aim) * recoil * 8)
    guard lastWheel != pose.wheel else { return }
    lastWheel = pose.wheel
    for (i, tread) in tracks.enumerated() {
      tread.position.x =
        -25
        + ((Double(i % 8) + pose.wheel.truncatingRemainder(dividingBy: 1) + 8).truncatingRemainder(
          dividingBy: 8)) * 6.5
    }
  }
  required init?(coder: NSCoder) { fatalError() }
}

// Each shell used to rebuild two vector paths per display refresh. Rasterize the
// head and taper once, then update the dashed path only on a new simulation sample.
final class TrackedShot: SKNode {
  static let trailLength = 13
  private static let taper: SKTexture = {
    let image = UIGraphicsImageRenderer(size: CGSize(width: 128, height: 32)).image { renderer in
      let c = renderer.cgContext
      c.move(to: .zero)
      c.addLine(to: CGPoint(x: 128, y: 16))
      c.addLine(to: CGPoint(x: 0, y: 32))
      c.closePath()
      c.setFillColor(UIColor.white.cgColor)
      c.fillPath()
    }
    return SKTexture(image: image)
  }()
  private static let colors = ["A", "B", "C", "D", "E", "F", "G", "H", "*"]
  private static let heads = colors.map { seat in
    let color = seat == "*" ? UIColor.orange : TankArt.paint(seat)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 4
    let image = UIGraphicsImageRenderer(size: CGSize(width: 36, height: 36), format: format)
      .image { renderer in
        let c = renderer.cgContext
        let circle = CGRect(x: 7, y: 7, width: 22, height: 22)
        c.setFillColor(UIColor.black.withAlphaComponent(0.30).cgColor)
        c.fillEllipse(in: circle.offsetBy(dx: 1, dy: 5))
        c.setShadow(offset: .zero, blur: 2, color: color.cgColor)
        c.setFillColor(color.cgColor)
        c.fillEllipse(in: circle)
        c.setFillColor(UIColor.white.cgColor)
        c.fillEllipse(in: CGRect(x: 12, y: 11, width: 6, height: 6))
      }
    return SKTexture(image: image)
  }
  private let head = SKSpriteNode()
  private let streak = SKSpriteNode(texture: TrackedShot.taper)
  private lazy var guide = SKShapeNode()
  private let paint: UIColor
  private let seatIndex: Int
  private var tail: CGPoint?
  var sampleIndex: Int?
  private(set) var long = false
  private(set) var gold = false

  init(seat: String) {
    paint = TankArt.paint(seat)
    seatIndex = Self.colors.firstIndex(of: seat) ?? 3
    super.init()
    zPosition = 3
    streak.anchorPoint = CGPoint(x: 0, y: 0.5)
    streak.colorBlendFactor = 1
    streak.alpha = 0.63
    streak.size = CGSize(width: 1, height: 12)
    addChild(streak)
    head.size = CGSize(width: 36, height: 36)
    addChild(head)
  }

  func updateTrail(index: Int, long: Bool, gold: Bool, reduced: Bool, point: (Int) -> CGPoint?) {
    let color = gold ? UIColor.orange : paint
    if sampleIndex == nil || self.gold != gold {
      head.texture = Self.heads[gold ? Self.heads.count - 1 : seatIndex]
      streak.color = color
    }
    if long && !self.long {
      guide.lineCap = .round
      insertChild(guide, at: 0)
    } else if !long && self.long {
      guide.removeFromParent()
    }
    if long && (!self.long || self.gold != gold) {
      guide.lineWidth = gold ? 6.5 : 3
      guide.strokeColor = color.withAlphaComponent(gold ? 0.96 : 0.46)
    }
    self.gold = gold
    self.long = long
    sampleIndex = index
    if streak.isHidden != reduced { streak.isHidden = reduced }
    tail = nil
    guard !reduced, let start = point(index) else { return }
    tail = start
    let path = long ? CGMutablePath() : nil
    path?.move(to: start)
    for step in stride(from: index - 1, through: max(0, index - (long ? Self.trailLength : 4)), by: -1) {
      guard let p = point(step) else { break }
      if step >= index - 4 { tail = p }
      path?.addLine(to: p)
    }
    if let path { guide.path = path.copy(dashingWithPhase: 0, lengths: [14, 12]) }
  }

  func move(to p: CGPoint) {
    head.position = p
    guard let tail else { return }
    let dx = tail.x - p.x, dy = tail.y - p.y
    streak.position = p
    streak.zRotation = atan2(dy, dx)
    streak.xScale = hypot(dx, dy)
  }
  required init?(coder: NSCoder) { fatalError() }
}
