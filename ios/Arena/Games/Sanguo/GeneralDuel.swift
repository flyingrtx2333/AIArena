import SwiftUI

struct GeneralDuel: View {
  let s: Spectator
  var body: some View {
    let t = s.progress
    let event = s.round.events.first ?? Field()
    let seat = event["seat"].text
    let card = event["card"].text
    let other =
      event["target"].text.isEmpty ? s.round.before["attack"]["seat"].text : event["target"].text
    let restorative = ["桃", "闪"].contains(card)
    let tint = restorative ? Color.lagoon : .orange
    if !seat.isEmpty && !card.isEmpty {
      GeometryReader { g in
        let width = g.size.width
        let h = g.size.height
        let hit = ramp(t, 0.18, 0.49)
        let impact = ramp(t, 0.45, 0.92)
        let a = CGPoint(x: width * 0.21, y: h * 0.48)
        let b = CGPoint(x: width * 0.79, y: h * 0.48)
        ZStack {
          Image(uiImage: UIImage(named: "river.webp") ?? UIImage()).resizable().scaledToFill()
            .frame(width: width, height: h).opacity(0.45).clipped()
            .background(Color(rgb: 0x101720))
          general(seat, height: h, active: true)
            .scaleEffect(s.directed ? 1 + 0.19 * sin(hit * .pi) : 1)
            .position(a.shifted(s.directed ? 26 * sin(hit * .pi) : 0, 0))
          if !other.isEmpty && other != seat {
            general(other, height: h, active: false)
              .position(b.shifted(8 * sin(impact * .pi * 4) * (1 - impact), 0))
          }
          Canvas { ctx, _ in
            let dest = other.isEmpty ? a : b
            if !other.isEmpty {
              let p = a.toward(b, hit)
              ctx.ray(a.toward(p, 0.4), p, tint.opacity(1 - impact), 3)
              ctx.halo(p, 24 * (1 - impact), .white)
            }
            ctx.burst(dest, tint, radius: h * 0.62, time: impact)
          }
          Text(gameText(card)).font(.system(size: 24, weight: .black, design: .serif))
            .foregroundStyle(restorative ? .oceanInk : Color(rgb: 0x842618))
            .frame(width: 57, height: 76).background(
              Color(rgb: 0xffe5af).gradient, in: RoundedRectangle(cornerRadius: 6)
            )
            .overlay(RoundedRectangle(cornerRadius: 4).inset(by: 4).stroke(.brown)).shadow(
              radius: 5
            )
            .rotation3DEffect(.degrees((1 - ramp(t, 0, 0.24)) * 91), axis: (x: 0, y: 1, z: 0))
            .scaleEffect(1 + 0.19 * sin(impact * .pi))
            .offset(y: -10)
          VStack {
            Spacer()
            Text(
              t >= 0.48
                ? gameText(event["text"].text) : gameText(s.state["players"][seat]["name"].text)
            )
            .font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.68)
            .padding(6).frame(maxWidth: .infinity).background(.black.opacity(0.8))
          }
        }.clipShape(RoundedRectangle(cornerRadius: 12))
      }.frame(height: 158).padding(.horizontal, 12).accessibilityIdentifier("signal-duel")
    }
  }
  func general(_ seat: String, height: CGFloat, active: Bool) -> some View {
    let p = s.state["players"][seat]
    let old = s.round.before["players"][seat]
    let delta = old.exists ? p["hp"].int - old["hp"].int : 0
    return GeneralPortrait(name: p["name"].text).frame(height: height * 0.96)
      .scaleEffect(x: active ? 1 : -1, y: 1)
      .overlay {
        if delta != 0 && s.progress > 0.48 {
          Text(String(format: "%+d", delta)).font(.largeTitle.bold()).foregroundStyle(
            delta < 0 ? Color.orange : Color.lagoon
          )
          .shadow(color: .black, radius: 4).offset(y: -30 * ramp(s.progress, 0.48, 1))
        }
      }
  }
}
