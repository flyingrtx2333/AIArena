import SwiftUI

// Spectator renderer only. The server provides the wells, scores and upcoming queue.
struct BlocksView: View {
  static func title(_ n: Int) -> String {
    tr([2: "双人对决", 3: "三人对决", 4: "四人对决"][n] ?? "\(n) 人对决", "\(n) players")
  }
  let s: Spectator
  @State private var focus = ""
  let colors = [
    0x000000, 0x42dbf1, 0xf2ce47, 0x9e70f5, 0x50db87, 0xef5267, 0x527deb, 0xff983a, 0x89858d,
  ]
  var body: some View {
    GeometryReader { g in
      VStack(spacing: 5) {
        HStack {
          Text(Self.title(s.seats.count))
          Spacer()
          ForEach(0..<3, id: \.self) { i in
            next(s.state["queue"][s.position + i].text)
          }
          Spacer()
          Button {
            focus = focus.isEmpty ? (s.seats.first ?? "") : ""
          } label: {
            Image(systemName: "rectangle.split.2x1").frame(width: 40, height: 36)
          }
        }.font(.caption).padding(.horizontal, 14)
        let twoRows = s.seats.count > 2 && focus.isEmpty
        let height = max(100, (g.size.height - 52) / (twoRows ? 2 : 1))
        LazyVGrid(
          columns: Array(
            repeating: GridItem(.flexible(), spacing: 8), count: focus.isEmpty ? 2 : 1), spacing: 7
        ) {
          ForEach(s.seats.filter { focus.isEmpty || focus == $0 }, id: \.self) { seat in
            well(seat, height: height, compact: twoRows)
              .contentShape(Rectangle()).onTapGesture { focus = focus == seat ? "" : seat }
          }
        }.padding(.horizontal, 9)
          .overlay { if focus.isEmpty && !s.reducedMotion { attack } }
          .overlay(alignment: .center) {
            if s.position == s.last && s.progress >= 0.9 && !s.state["result"].text.isEmpty {
              Label(s.state["result"].text, systemImage: "trophy.fill").font(.headline.bold())
                .padding(12).background(.black.opacity(0.88), in: Capsule()).foregroundStyle(
                  Color.sand
                )
                .allowsHitTesting(false)
            }
          }
      }
    }
  }
  private var attack: some View {
    let seats = s.seats
    let t = ramp(s.progress, 0.65, 0.95)
    return Canvas { ctx, size in
      func point(_ i: Int) -> CGPoint {
        let y = seats.count > 2 ? (i < 2 ? 0.3 : 0.8) : 0.55
        return CGPoint(x: size.width * (i % 2 == 0 ? 0.25 : 0.75), y: size.height * y)
      }
      for event in s.round.events
      where event["type"].text == "clear" && event["garbage"].int > 0 && t > 0 && t < 1 {
        guard let from = seats.firstIndex(of: event["seat"].text),
          let to = seats.firstIndex(of: event["target"].text)
        else { continue }
        let start = point(from)
        let end = point(to)
        let tint = Color.seat(seats[from])
        let p = start.toward(end, t).shifted(0, -40 * sin(t * .pi))
        ctx.ray(start.toward(p, t * 0.7), p, tint.opacity(0.65), 4)
        ctx.halo(p, 30, tint)
        ctx.draw(
          Text("+\(event["garbage"].int)").font(.headline.bold()).foregroundColor(.white), at: p)
        ctx.burst(end, tint, radius: 60, time: ramp(t, 0.7, 1))
      }
    }.allowsHitTesting(false)
  }
  func next(_ key: String) -> some View {
    let pattern = [
      "I": [0, 1, 2, 3], "L": [2, 4, 5, 6], "J": [0, 4, 5, 6], "T": [1, 4, 5, 6],
      "S": [1, 2, 4, 5], "Z": [0, 1, 5, 6], "O": [0, 1, 4, 5],
    ]
    let c = ["", "I", "O", "T", "S", "Z", "J", "L"].firstIndex(of: key) ?? 0
    return Canvas { ctx, _ in
      for i in pattern[key] ?? [] {
        ctx.fill(
          Path(
            roundedRect: CGRect(x: (i % 4) * 6, y: (i / 4) * 6, width: 5, height: 5),
            cornerRadius: 1), with: .color(Color(rgb: colors[c])))
      }
    }.frame(width: 25, height: 13)
  }
  func well(_ seat: String, height h: CGFloat, compact: Bool) -> some View {
    let p = s.state["players"][seat]
    let grid = p["board"].rows.map(\.numbers)
    let tint = Color.seat(seat)
    let lines = p["last_action"]["lines"].int
    let t = s.progress
    let before = s.round.before["players"][seat]
    let events = s.round.events.filter { $0["seat"].text == seat }
    let drop = events.first(where: { $0["type"].text == "place" }).flatMap {
      BlockDrop(before["board"].rows.map(\.numbers), $0)
    }
    let garbage = min(
      20, max(0, events.first(where: { $0["type"].text == "garbage_in" })?["count"].int ?? 0))
    let result = t > 0.58 || !before.exists
    let visible = result ? p : before
    let score = visible["score"].int
    let cheer = result && lines > 0
    let knocked = result && !p["alive"].flag
    return VStack(spacing: 4) {
      if !compact {
        Portrait(model: s.model(seat), pose: knocked ? 5 : cheer ? 2 : t < 0.34 ? 1 : 0)
          .frame(height: h * 0.185).shadow(color: tint.opacity(0.48), radius: 11)
          .scaleEffect(s.directed && cheer ? 1 + 0.23 * sin(ramp(t, 0.58, 1) * .pi) : 1)
          .offset(y: s.reducedMotion ? 0 : -4 * sin(t * .pi))
      }
      HStack(spacing: 4) {
        if compact { ParticipantFace(model: s.model(seat), size: 19) }
        Text(Hub.label(s.model(seat))).font(.system(size: compact ? 12 : 15, weight: .bold))
      }
      .lineLimit(1).minimumScaleFactor(0.5)
      Text("\(score)").mono(compact ? 16 : 22)
      Canvas { ctx, size in
        BlockDrop.paint(
          &ctx, size: size, grid: grid, move: drop, colors: colors, tint: tint, t: t,
          garbage: garbage)
      }.aspectRatio(0.5, contentMode: .fit).background(tint.opacity(0.1))
        .overlay(Rectangle().stroke(tint.opacity(0.55)))
        .overlay {
          if knocked || cheer || (garbage > 0 && t > 0.8) {
            Text(
              knocked
                ? gameText("出局")
                : !cheer
                  ? "↑ +\(garbage)"
                  : gameText(["", "单消", "双消", "三消", "四消"][min(max(lines, 0), 4)])
                    + (cheer && p["combo"].int > 1 ? " ×\(p["combo"].int)" : "")
            ).font(
              .caption.bold()
            )
            .padding(6).background(.black.opacity(0.8), in: Capsule()).foregroundStyle(tint)
            .offset(y: -h * 0.12 * ramp(t, 0.58, 1))
          }
        }
      Text(
        tr(
          "消行 \(visible["lines"].int)     攻击 \(visible["garbage_sent"].int)     连击 \(visible["combo"].int)",
          "Lines \(visible["lines"].int)     Sent \(visible["garbage_sent"].int)     Combo \(visible["combo"].int)"
        )
      ).font(
        .caption2
      ).foregroundStyle(Color.dim)
      if !compact {
        Text(visible["taunt"].text.isEmpty ? visible["plan"].text : visible["taunt"].text).font(
          .caption
        )
        .foregroundStyle(tint).lineLimit(1).minimumScaleFactor(0.7)
        .padding(.horizontal, 6).padding(.vertical, 2)
        .background(tint.opacity(visible["taunt"].text.isEmpty ? 0 : 0.12), in: Capsule())
      }
    }.frame(height: h)
  }
}
