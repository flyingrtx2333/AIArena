import SwiftUI

/// The sun, moon, birds and forest use the replay clock so seeking, speed and pause stay in sync.
struct CouncilSky: View {
  let shot: CouncilShot
  private var dawn: Bool { shot.beat.kind == .dawn }
  private var progress: Double { shot.reduced ? (shot.scene.landed && dawn ? 1 : 0.36) : shot.p }
  private var strength: Double {
    let fade = dawn ? (0.4, 0.54) : (0.68, 0.94)
    return 1 - CouncilShot.smooth(fade.0, fade.1, progress)
  }
  var body: some View {
    if strength > 0 {
      let color = Color(rgb: dawn ? 0xffe1a4 : 0xc7deff)
      ZStack {
        LinearGradient(
          colors: (dawn
            ? [0x354b73, 0xd59876, 0xffdd98, 0x6a4253, 0x110e22]
            : [0x050c25, 0x293f72, 0x5877aa, 0x1f2e4a, 0x080b1d]).map(Color.init(rgb:)),
          startPoint: .top, endPoint: .bottom)
        Canvas { ctx, size in
          ctx.scaleBy(x: size.width / 1000, y: size.height / 1050)
          let t = CouncilShot.smooth(0, dawn ? 0.4 : 0.66, progress)
          let center = CGPoint(x: 495 - 42 * t, y: (dawn ? 370 : 280) + 108 * (1 - t))
          for i in 0..<84 {
            let point = CGPoint(x: (i * 197) % 1000, y: (i * 83 + i * i * 41) % 431)
            let a = (0.52 + 0.41 * sin(Double(i) + 14 * progress)) * (dawn ? 0.42 : 1)
            shot.star(&ctx, point, CGFloat(2 + i % 6), .white, a)
          }
          shot.glow(
            &ctx, center, dawn ? 507 : 246, dawn ? Color(rgb: 0xffec9f) : color, dawn ? 0.98 : 0.48)
          for i in 0..<72 {
            let a = Double(i) * Double.pi / 36 + progress * 0.46
            let length = Double(i % 6 == 0 ? 144 : 131)
            shot.stroke(
              &ctx, center.moved(cos(a) * 123, sin(a) * 123),
              center.moved(cos(a) * length, sin(a) * length), color, i % 6 == 0 ? 2.6 : 1.5, 0.72)
          }
          ctx.stroke(shot.disc(center, 118), with: .color(color.opacity(0.67)), lineWidth: 2)
          let orb = shot.disc(center, dawn ? 89 : 98)
          ctx.fill(orb, with: .color(Color(rgb: dawn ? 0xfffbdb : 0xe2eaff)))
          if !dawn {
            var moon = ctx
            moon.clip(to: orb)
            for i in 0..<49 {
              let pt = center.moved(
                Double(i * 41 % 153) - 76, Double((i * 79 + i * i * 33) % 161) - 80)
              moon.fill(
                shot.disc(pt, Double(5 + i * 13 % 17)),
                with: .color(Color(rgb: 0x6a87bc).opacity(0.11)))
            }
          }
          var clouds = ctx
          clouds.addFilter(.blur(radius: 4))
          for i in 0..<6 {
            let x = Double(i * 257 % 845) + t * 115
            let y = Double(174 + i * 79 % 290)
            clouds.fill(
              Path(ellipseIn: CGRect(x: x, y: y, width: Double(280 + 45 * i), height: 25)),
              with: .color(.white.opacity(0.21)))
          }
          landscape(&ctx, t)
          for i in 0..<9 {
            let x = Double(695 + i * 41 % 233) - t * 184
            let y = Double(249 + i * 29 % 143) - t * 47
            let wing = sin(progress * 23 + Double(i) * 0.65) * 6 - 5
            var bird = Path()
            bird.move(to: CGPoint(x: x - 15, y: y + wing))
            for offset in [-1.0, 1.0] {
              bird.addQuadCurve(
                to: CGPoint(x: offset < 0 ? x : x + 15, y: offset < 0 ? y : y + wing),
                control: CGPoint(x: x + offset * 6, y: y - 8))
            }
            ctx.stroke(bird, with: .color(Color(rgb: 0x121629)), lineWidth: 2.3)
          }
        }
        VStack(spacing: 8) {
          Text(
            dawn
              ? tr("第 \(shot.beat.day) 天", "Day \(shot.beat.day)")
              : tr("第 \(shot.beat.day) 夜", "Night \(shot.beat.day)")
          )
          .font(.system(.subheadline, design: .serif, weight: .semibold)).tracking(3)
          .foregroundStyle(color)
          Text(dawn ? tr("破晓", "Dawn") : tr("夜幕降临", "Nightfall"))
            .font(.system(size: 31, weight: .bold, design: .serif)).tracking(4).foregroundStyle(
              .white)
          Text(shot.beat.callout).font(.subheadline.bold()).tracking(2).foregroundStyle(color)
            .accessibilityIdentifier("council-callout")
        }.shadow(color: .black.opacity(0.8), radius: 5, y: 2)
          .frame(maxHeight: .infinity, alignment: .top)
          .visualEffect { view, proxy in view.offset(y: proxy.size.height * 0.55) }
      }.opacity(strength)
    }
  }
  private func landscape(_ ctx: inout GraphicsContext, _ t: Double) {
    let palette =
      dawn ? [0x86565c, 0x43293f, 0x281b32, 0x100e22] : [0x223358, 0x172241, 0x101833, 0x070c20]
    for layer in 0..<4 {
      let color = Color(rgb: palette[layer])
      var ridge = Path()
      ridge.move(to: CGPoint(x: 0, y: 1050))
      for i in 0...160 {
        let x = Double(i) * 6.25
        let base = Double(583 + layer * 64) - abs(x - 500) * 0.44
        let y = base + sin(x / 53) * 19 + Double(i * 93 % 29) + t * Double(layer * 8)
        ridge.addLine(to: CGPoint(x: x, y: y))
        if layer > 0 {
          let height = Double(i * 43 % 91 + layer * 14)
          let width = height * 0.18
          ridge.addLine(to: CGPoint(x: x - width, y: y + 35))
          ridge.addLine(to: CGPoint(x: x, y: y - height))
          ridge.addLine(to: CGPoint(x: x + width, y: y + 35))
        }
      }
      ridge.addLine(to: CGPoint(x: 1000, y: 1050))
      ctx.fill(ridge, with: .color(color))
      if layer == 1 {
        for i in 0..<6 {
          let x = Double(153 + i * 22)
          let y = Double([504, 462, 497, 449, 424, 493][i])
          var tower = Path(CGRect(x: x, y: y, width: 27, height: 660 - y))
          tower.addLines([
            CGPoint(x: x - 6, y: y), CGPoint(x: x + 13, y: y - 50), CGPoint(x: x + 33, y: y),
          ])
          ctx.fill(tower, with: .color(color))
          for k in 0..<4 where (i + k) % 3 != 0 {
            ctx.fill(
              Path(CGRect(x: x + 11, y: y + 12 + Double(k * 22), width: 4, height: 9)),
              with: .color(Color.sand))
          }
        }
      }
    }
    ctx.fill(
      Path(CGRect(x: 0, y: 645, width: 1000, height: 405)),
      with: .linearGradient(
        Gradient(colors: [.clear, Color(rgb: 0x070a1a)]), startPoint: CGPoint(x: 500, y: 645),
        endPoint: CGPoint(x: 500, y: 955)))
  }
}
