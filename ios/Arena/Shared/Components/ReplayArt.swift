import SwiftUI

func ramp(_ t: Double, _ a: Double, _ b: Double) -> Double {
  let x = min(1, max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

extension CGPoint {
  func toward(_ end: CGPoint, _ t: Double) -> CGPoint {
    CGPoint(x: x + (end.x - x) * t, y: y + (end.y - y) * t)
  }
  func shifted(_ dx: Double, _ dy: Double) -> CGPoint { CGPoint(x: x + dx, y: y + dy) }
}

extension GraphicsContext {
  mutating func halo(_ p: CGPoint, _ radius: Double, _ color: Color) {
    guard radius > 0 else { return }
    let disc = Path(
      ellipseIn: CGRect(x: p.x - radius, y: p.y - radius, width: 2 * radius, height: 2 * radius))
    fill(
      disc,
      with: .radialGradient(
        Gradient(colors: [color, .clear]), center: p, startRadius: 0, endRadius: radius))
  }
  mutating func ray(_ a: CGPoint, _ b: CGPoint, _ color: Color, _ width: Double) {
    var path = Path()
    path.move(to: a)
    path.addLine(to: b)
    stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
  }
  mutating func burst(_ p: CGPoint, _ color: Color, radius: Double, time: Double, count: Int = 13) {
    guard time > 0 && time < 1 else { return }
    var layer = self
    layer.opacity *= 1 - time * time
    layer.halo(p, radius * (1 - time), color)
    let r = radius * (1 - pow(1 - time, 3)) * 0.72
    layer.stroke(
      Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)),
      with: .color(color), lineWidth: 2 * (1 - time))
    for i in 0..<count {
      let a = Double(i) * 2.4
      let d = (0.5 + Double(i * 19 % 29) / 38) * radius
      let dx = cos(a) * d
      let dy = sin(a) * d
      func at(_ u: Double) -> CGPoint { p.shifted(dx * u, dy * u + radius * 0.38 * u * u) }
      layer.ray(at(time * 0.79), at(time), i % 3 == 0 ? .white : color, 2.8 * (1 - time) + 0.5)
    }
  }
}

struct ReactionStrip: View {
  let model: String
  let title: String
  let line: String
  let tint: Color
  let pose: Int
  let progress: Double
  var performance: StagePortrait?
  var body: some View {
    HStack(spacing: 7) {
      Group {
        if let performance { performance } else { Portrait(model: model, pose: pose) }
      }.frame(width: 63, height: 95)
        .offset(y: 4 - 4 * sin(progress * .pi)).frame(height: 61, alignment: .top).clipped()
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.caption.bold()).foregroundStyle(tint).lineLimit(1)
        if !line.isEmpty {
          Text(line).font(.subheadline.bold()).foregroundStyle(.white).lineLimit(2)
            .minimumScaleFactor(0.78)
        }
      }
      Spacer(minLength: 4)
    }
    .frame(maxWidth: 390).padding(.trailing, 10)
    .background(
      .linearGradient(
        colors: [tint.opacity(0.42), Color.black.opacity(0.92)], startPoint: .leading,
        endPoint: .trailing), in: RoundedRectangle(cornerRadius: 13)
    )
    .background(Color.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 13))
    .overlay(RoundedRectangle(cornerRadius: 13).stroke(tint.opacity(0.72)))
    .allowsHitTesting(false)
  }
}
