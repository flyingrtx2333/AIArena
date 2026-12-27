import SwiftUI

struct FleetAction: View {
  let events: [Field]
  let points: [CGPoint]
  let t: Double
  var body: some View {
    Canvas { ctx, _ in
      for e in events where e["at"].exists && points.indices.contains(e["at"].int) {
        let end = points[e["at"].int]
        let tint = Color.seat(e["c"].text)
        switch e["kind"].text {
        case "move":
          guard e["src"].exists, points.indices.contains(e["src"].int) else { continue }
          let start = points[e["src"].int]
          let u = ramp(t, 0.05, 0.48)
          let angle = atan2(end.y - start.y, end.x - start.x)
          let side = CGPoint(x: -sin(angle), y: cos(angle))
          for i in 0..<min(7, max(1, e["num"].int)) where u > 0 && u < 1 {
            let offset = (i % 2 == 0 ? -1.0 : 1) * Double((i + 1) / 2) * 6
            let v = pow(u, 1 + Double(i) * 0.12)
            let p = start.toward(end, v).shifted(side.x * offset, side.y * offset)
            ctx.ray(start.toward(p, 0.3), p, tint.opacity(0.6), 1.3)
            ctx.halo(p, 10, tint)
            ctx.ray(p, p.shifted(-cos(angle) * 4, -sin(angle) * 4), .white, 2)
          }
        case "battle":
          let u = ramp(t, 0.32, 0.85)
          guard u > 0 && u < 1 else { continue }
          let teams = e["participants"].strings
          for (i, seat) in teams.enumerated() {
            let a = Double(i) * 2 * .pi / Double(teams.count) + u * 0.52
            let start = end.shifted(45 * cos(a), 45 * sin(a))
            let n = min(7, max(1, e["forces"][seat].int))
            let lost = min(n, e["lost"][seat].int)
            for j in 0..<n {
              let d = 8 * Double(j) - 4 * Double(n - 1)
              let ship = start.shifted(-sin(a) * d, cos(a) * d)
              if j < lost && u > 0.55 {
                ctx.burst(ship, .orange, radius: 20, time: ramp(u, 0.55, 1))
              } else {
                ctx.ray(ship, ship.shifted(-6 * cos(a), -6 * sin(a)), Color.seat(seat), 3)
                let shot = (u * 3 + Double(j) * 0.17).truncatingRemainder(dividingBy: 1)
                ctx.ray(ship.toward(end, shot), ship.toward(end, min(1, shot + 0.23)), .white, 1.25)
              }
            }
          }
          ctx.burst(end, .orange, radius: 36, time: u)
        case "claim", "build", "anomaly":
          ctx.burst(
            end, tint, radius: 32, time: ramp(t, e["kind"].text == "claim" ? 0.67 : 0.14, 0.99))
        default: break
        }
      }
    }.allowsHitTesting(false)
  }
}
