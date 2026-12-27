import SwiftUI

struct BayJourney {
  let event: Field
  let path: [Int]
  let t: Double
  var seat: String { event["seat"].text }
  var progress: Double { ramp(t, 0.22, 0.68) * Double(max(0, path.count - 1)) }
  var arrival: Double { ramp(t, 0.64, 0.98) }

  init(event: Field, previous: Field, size: Int, time: Double) {
    self.event = event
    t = time
    let src = previous["players"][event["seat"].text]["pos"]
    let cells = event["path"].numbers
    if cells.count >= 2, cells.count <= 16, cells.last == event["pos"].int,
      cells.allSatisfy({ (0..<size).contains($0) })
    {
      path = cells
    } else if src.exists && size == 28 && (1...12).contains(event["steps"].int) {
      // Historic single-ring games only published the die and landing cell.
      let trail = (0...event["steps"].int).map { (src.int + $0) % 28 }
      path = trail.last == event["pos"].int ? trail : []
    } else {
      path = []
    }
  }

  func position(_ point: (Int) -> CGPoint) -> CGPoint {
    guard path.count >= 2 else { return point(event["pos"].int) }
    let i = min(path.count - 2, Int(progress))
    let phase = progress - Double(i)
    return point(path[i]).toward(point(path[i + 1]), phase).shifted(0, -9 * sin(phase * .pi))
  }
}

struct BaySettlement: View {
  let s: Spectator
  let journey: BayJourney
  var body: some View {
    let e = journey.event
    let t = journey.t
    if !s.practice && e.exists && t < 1 {
      if t < 0.31 {
        let n = t < 0.16 ? 1 + Int(t * 54) % 6 : min(6, max(1, e["die"].int))
        VStack(spacing: 4) {
          Image(systemName: "die.face.\(n).fill").font(.system(size: 54)).foregroundStyle(.white)
            .rotation3DEffect(.degrees(720 * ramp(t, 0, 0.17)), axis: (x: 1, y: 0.6, z: 0.2))
          Text(s.name(journey.seat) + (e["boost"].int > 0 ? "  +1" : "")).font(.caption.bold())
            .foregroundStyle(.white)
        }.padding(10).background(
          Color.oceanInk.opacity(0.9), in: RoundedRectangle(cornerRadius: 16)
        )
        .scaleEffect(0.85 + 0.15 * sin(t * 10)).accessibilityIdentifier("bay-die")
      } else if t >= 0.64 {
        let name = s.state["board"][e["pos"].int]["name"].text
        VStack(spacing: 0) {
          Spacer()
          ReactionStrip(
            model: s.model(journey.seat), title: s.name(journey.seat) + " · " + gameText(name),
            line: gameText(e["text"].text), tint: e["fee"].int > 0 ? .orange : .sand,
            pose: e["fee"].int > 0 ? 4 : 2, progress: journey.arrival)
        }.padding(10).opacity(ramp(t, 0.64, 0.73))
          .offset(y: 24 * (1 - ramp(t, 0.64, 0.73)))
      }
    }
  }
}
