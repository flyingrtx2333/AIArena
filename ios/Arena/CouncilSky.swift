import SwiftUI

/// Runs on the replay clock so that pause, speed and replay affect the whole sky together.
struct CouncilSky: View {
  let shot: CouncilShot
  private var dawn: Bool { shot.beat.kind == .dawn }
  private var progress: Double { shot.reduced ? (shot.scene.landed && dawn ? 1 : 0.42) : shot.p }
  private var strength: Double {
    let fade = dawn ? (0.40, 0.54) : (0.68, 0.94)
    return 1 - CouncilShot.smooth(fade.0, fade.1, progress)
  }
  var body: some View {
    if strength > 0 {
      let color = dawn ? Color(rgb: 0xffdc90) : Color(rgb: 0xc7e5ff)
      ZStack {
        LinearGradient(
          colors: dawn
            ? [
              Color(rgb: 0x171a40), Color(rgb: 0x974756), Color(rgb: 0xffab50),
              Color(rgb: 0x251632),
            ]
            : [Color(rgb: 0x020619), Color(rgb: 0x152c5b), Color(rgb: 0x090c25)],
          startPoint: .top, endPoint: .bottom
        ).opacity(0.94)
        Canvas { context, size in
          let side = min(size.width, size.height)
          context.translateBy(x: size.width / 2, y: size.height / 2)
          context.scaleBy(x: side / 1000, y: side / 1000)
          let t = CouncilShot.smooth(0, dawn ? 0.45 : 0.7, progress)
          let center = CGPoint(x: 0, y: -126 + (dawn ? 108 : 72) * (1 - t))
          if !dawn {
            for i in 0..<64 {
              let point = CGPoint(
                x: Double(i * 197 % 984) - 492, y: Double(i * 83 % 892) - 466 - t * 50)
              let a = 0.45 + 0.36 * sin(Double(i) + 14 * progress)
              shot.star(&context, point, CGFloat(2 + i % 6), color, a)
            }
          }
          shot.glow(&context, center, 370, dawn ? .orange : .cyan, 0.38)
          for i in 0..<72 {
            let a = Double(i) * .pi / 36 + progress * 0.46
            let length = (i % 6 == 0 ? 204.0 : 151.0) + sin(Double(i) + t * 9) * 10
            shot.stroke(
              &context, center.moved(cos(a) * 119, sin(a) * 119),
              center.moved(cos(a) * length, sin(a) * length), color, i % 6 == 0 ? 3 : 1.4, 0.42)
          }
          context.stroke(shot.disc(center, 110), with: .color(color.opacity(0.4)), lineWidth: 2)
          var orb = context
          orb.fill(
            shot.disc(center, 86),
            with: .linearGradient(
              Gradient(colors: [.white, color]), startPoint: center.moved(0, -82),
              endPoint: center.moved(0, 82)))
          if !dawn {
            orb.clip(to: shot.disc(center, 86))
            orb.fill(
              shot.disc(center.moved(77 - t * 49, -26), 81),
              with: .color(Color(rgb: 0x152c53)))
          }
          // Two dark lids close over the hall at night and draw back at sunrise.
          let aperture = dawn ? t : 1 - t
          for sign in [-1.0, 1.0] {
            var lid = Path()
            lid.move(to: CGPoint(x: -1000, y: sign * 110))
            lid.addQuadCurve(
              to: CGPoint(x: 1000, y: sign * 110),
              control: CGPoint(x: 0, y: sign * (534 + 440 * aperture)))
            lid.addLine(to: CGPoint(x: 1000, y: sign * 1400))
            lid.addLine(to: CGPoint(x: -1000, y: sign * 1400))
            lid.closeSubpath()
            context.fill(lid, with: .color(Color(rgb: 0x040714).opacity(0.8)))
            context.stroke(lid, with: .color(color.opacity(0.5)), lineWidth: 2)
          }
        }
        VStack(spacing: 8) {
          Text(shot.beat.callout).font(.system(.title, design: .serif, weight: .bold))
            .tracking(3).foregroundStyle(.white).accessibilityIdentifier("council-callout")
          Text(
            dawn
              ? tr("第 \(shot.beat.day) 天", "Day \(shot.beat.day)")
              : tr("第 \(shot.beat.day) 夜", "Night \(shot.beat.day)")
          )
          .font(.subheadline.bold()).foregroundStyle(color)
        }.shadow(color: .black.opacity(0.8), radius: 5, y: 2).frame(
          maxHeight: .infinity, alignment: .top
        )
        .visualEffect { view, proxy in
          view.offset(y: proxy.size.height * 0.59)
        }
      }.opacity(strength)
    }
  }
}
