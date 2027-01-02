import SwiftUI

struct MotoIgnition: View {
  let label: String
  static let dial = UIImage(named: "moto-dial.png")
  static let background = UIImage(named: "moto-pass.jpg")

  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var start = Date()

  // Same keyframes as ignition.css. The clock stops as soon as the race is ready.
  private func needle(_ t: Double) -> Double {
    if reduced { return -94 }
    let sweep = t < 1.5
    let u = sweep ? t / 1.5 : (t - 1.5).truncatingRemainder(dividingBy: 3.4) / 3.4
    let keys: [(Double, Double)] =
      sweep
      ? [(0, -120), (0.08, -120), (0.46, 120), (0.49, 120), (0.86, -106), (0.96, -89), (1, -94)]
      : [
        (0, -94), (0.07, -90), (0.14, -94), (0.25, -24), (0.42, -98), (0.5, -94), (0.65, -90),
        (0.8, -94), (0.92, -90), (1, -94),
      ]
    for (a, b) in zip(keys, keys.dropFirst()) where u <= b.0 {
      let f = (u - a.0) / (b.0 - a.0)
      return a.1 + (b.1 - a.1) * f * f * (3 - 2 * f)
    }
    return -94
  }

  var body: some View {
    GeometryReader { proxy in
      let size = min(450, proxy.size.width * 0.76, proxy.size.height * 0.54)
      VStack(spacing: 20) {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduced)) { frame in
          let angle = needle(max(0, frame.date.timeIntervalSince(start)))
          ZStack {
            if let dial = Self.dial { Image(uiImage: dial).resizable() }
            HStack(spacing: size * 0.008) {
              ForEach(0..<10, id: \.self) { i in
                Rectangle().fill(i < 5 ? Color.yellow : i < 8 ? .orange : .red)
                  .opacity(angle + 120 >= Double(i) * 24 ? 1 : 0.16)
              }
            }
            .frame(width: size * 0.34, height: size * 0.023)
            .offset(y: size * 0.325)
            ZStack {
              Capsule()
                .fill(
                  LinearGradient(
                    colors: [.red, .yellow, .red], startPoint: .leading, endPoint: .trailing)
                )
                .frame(width: size * 0.016, height: size * 0.55)
                .offset(y: -size * 0.165)
              Circle().fill(Color(white: 0.12))
                .overlay(Circle().stroke(.orange, lineWidth: 2))
                .frame(width: size * 0.12, height: size * 0.12)
            }
            .shadow(color: .red, radius: 4)
            .rotationEffect(.degrees(angle))
          }
        }
        .frame(width: size, height: size)
        .shadow(color: .black.opacity(0.86), radius: 20, y: 10)
        .accessibilityHidden(true)
        Text(label).font(.headline).foregroundStyle(.white)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .background {
      GeometryReader { geo in
        if let background = Self.background {
          Image(uiImage: background).resizable()
            .frame(width: max(geo.size.width, geo.size.height * 1.02), height: geo.size.height)
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
      }.ignoresSafeArea()
    }
  }
}
