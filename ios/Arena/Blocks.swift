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
      }
    }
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
    return VStack(spacing: 4) {
      if !compact {
        Portrait(model: s.model(seat), pose: !p["alive"].flag ? 5 : lines > 0 ? 2 : 0)
          .frame(height: h * 0.185).shadow(color: tint.opacity(0.48), radius: 11)
      }
      Text(Hub.label(s.model(seat))).font(.system(size: compact ? 12 : 15, weight: .bold))
        .lineLimit(1).minimumScaleFactor(0.5)
      Text("\(p["score"].int)").mono(compact ? 16 : 22)
      Canvas { ctx, size in
        let k = size.width / 10
        for (y, row) in grid.enumerated() {
          for (x, c) in row.enumerated() {
            let rect = CGRect(x: CGFloat(x) * k, y: CGFloat(y) * k, width: k, height: k)
            ctx.stroke(Path(rect), with: .color(tint.opacity(0.15)), lineWidth: 0.5)
            if c > 0 && colors.indices.contains(c) {
              let fill = Color(rgb: colors[c])
              let tile = Path(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 1.4)
              ctx.fill(
                tile,
                with: .linearGradient(
                  Gradient(colors: [fill, fill.opacity(0.62)]), startPoint: rect.origin,
                  endPoint: CGPoint(x: rect.minX, y: rect.maxY)))
              ctx.stroke(tile, with: .color(.white.opacity(0.26)), lineWidth: 0.65)
            }
          }
        }
      }.aspectRatio(0.5, contentMode: .fit).background(tint.opacity(0.1))
        .overlay(Rectangle().stroke(tint.opacity(0.55)))
        .overlay {
          if !p["alive"].flag || lines > 0 {
            Text(
              !p["alive"].flag
                ? gameText("出局") : gameText(["", "单消", "双消", "三消", "四消"][min(max(lines, 0), 4)])
            ).font(
              .caption.bold()
            )
            .padding(6).background(.black.opacity(0.8), in: Capsule()).foregroundStyle(tint)
          }
        }
      Text(
        tr(
          "消行 \(p["lines"].int)     攻击 \(p["garbage_sent"].int)     连击 \(p["combo"].int)",
          "Lines \(p["lines"].int)     Sent \(p["garbage_sent"].int)     Combo \(p["combo"].int)")
      ).font(
        .caption2
      ).foregroundStyle(Color.dim)
      if !compact {
        Text(p["taunt"].text.isEmpty ? p["plan"].text : p["taunt"].text).font(.caption)
          .foregroundStyle(tint).lineLimit(1)
      }
    }.frame(height: h)
  }
}
