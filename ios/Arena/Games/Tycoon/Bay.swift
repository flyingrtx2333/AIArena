import SwiftUI

struct BayView: View {
  let s: Spectator
  @State private var rolled = false
  @State private var focus: Int?
  private var displayed: Field {
    s.progress < 0.68 && s.round.before.exists ? s.round.before : s.state
  }
  var board: [Field] { displayed["board"].rows }
  var players: Field { displayed["players"] }
  var die: Int { s.choices["A"]["die"].int }
  var body: some View {
    GeometryReader { g in
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          island(min(g.size.width, g.size.height * (s.practice ? 0.72 : 0.95)))
            .frame(maxWidth: .infinity)
          HStack {
            Text(
              tr(
                "第 \(displayed["round"].int) / \(s.state["rounds"].int) 轮",
                "Round \(displayed["round"].int) / \(s.state["rounds"].int)")
            ).bold()
            Divider().frame(height: 24)
            Text(gameText(s.state["board"][players["A"]["pos"].int]["name"].text)).fontWeight(
              .semibold)
            Spacer()
            if !displayed["result"].text.isEmpty {
              Text(s.state["result"].text).bold()
            } else if s.busy {
              ProgressView().tint(.oceanInk)
            } else if s.practice {
              Button {
                rolled.toggle()
              } label: {
                Label(
                  rolled ? tr("\(die) 点", "\(die)") : "掷骰子",
                  systemImage: "die.face.\(min(6,max(1,die))).fill"
                )
                .bold().padding(.horizontal, 15).frame(height: 42).background(
                  Color.sand.gradient, in: RoundedRectangle(cornerRadius: 12))
              }.accessibilityIdentifier("bay-roll")
            }
          }.font(.subheadline).padding(.horizontal, 12)
          if let i = focus, board.indices.contains(i) {
            let lot = board[i]
            HStack {
              Text(gameText(lot["name"].text)).bold()
              Text(
                lot["price"].int > 0
                  ? tr(
                    "地价 \(lot["price"].int)  ·  租金 \(lot["rent"].int)   ",
                    "Price \(lot["price"].int)  ·  Rent \(lot["rent"].int)   ") + lot["owner"].text
                  : gameText(lot["detail"].text))
              Spacer()
              StageButton("xmark", gameText("关闭")) { focus = nil }
            }.padding(.horizontal, 12).font(.caption)
          }
          if rolled && s.practice {
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
              ForEach(s.choices.keys, id: \.self) { key in
                let c = s.choices[key]
                Button {
                  focus = nil
                  rolled = false
                  s.choose(key)
                } label: {
                  VStack(alignment: .leading, spacing: 4) {
                    Text(
                      (c["cross"].flag ? gameText("过桥") : gameText("直行"))
                        + (c["boost"].int > 0 ? " +1" : "") + " · "
                        + gameText(s.state["board"][c["pos"].int]["name"].text))
                    Text(
                      gameText(c["action"].text)
                        + "  \(c["cost"].int>0 ? "-"+String(c["cost"].int):"")"
                    )
                    .bold()
                  }.font(.caption).padding(9).frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                      c["cost"].int > 0 ? Color.sand.opacity(0.59) : Color.oceanInk.opacity(0.07),
                      in: RoundedRectangle(cornerRadius: 9))
                }.accessibilityIdentifier("bay-choice-" + key)
              }
            }.padding(.horizontal, 12)
          }
          Divider()
          Label(gameText("资产榜"), systemImage: "trophy").bold().padding(.horizontal, 12)
          LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
            ForEach(s.seats, id: \.self) { seat in
              let p = players[seat]
              HStack(spacing: 6) {
                Chibi(model: s.model(seat)).frame(width: 38, height: 44)
                VStack(alignment: .leading, spacing: 4) {
                  HStack {
                    Text(s.name(seat)).lineLimit(1)
                    Spacer()
                    Text("\(p["score"].int)").bold()
                  }
                  Text(
                    tr(
                      "现金 \(p["cash"].int)   地产 \(p["plots"].int)",
                      "Cash \(p["cash"].int)   Lots \(p["plots"].int)")
                  ).foregroundStyle(
                    Color.oceanInk.opacity(0.75))
                }.font(.caption.bold()).minimumScaleFactor(0.7)
              }.padding(7).background(
                seat == s.state["active"].text ? Color.sand.opacity(0.5) : .white,
                in: RoundedRectangle(cornerRadius: 12)
              )
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(.brown.opacity(0.23)))
            }
          }.padding(.horizontal, 10)
          Label(gameText("航线"), systemImage: "map").bold().padding(.horizontal, 12)
          ForEach(Array(displayed["log"].rows.enumerated()), id: \.offset) { _, e in
            Text(
              "\(s.name(e["seat"].text))   \(e["steps"].int) \(tr("步","steps"))   \(gameText(s.state["board"][e["pos"].int]["name"].text))   \(gameText(e["action"].text))  \(e["delta"].int)"
            )
            .font(.caption).padding(.horizontal, 12)
          }
        }.padding(.bottom, 12)
      }
    }.foregroundStyle(Color.oceanInk)
  }
  func island(_ w: CGFloat) -> some View {
    let move = BayJourney(
      event: s.round.events.first ?? Field(), previous: s.round.before, size: board.count,
      time: s.progress)
    return BayBoard(width: w, state: displayed, seats: s.seats, move: move, directed: s.directed,
                    focus: $focus) { seat, pose in
      Chibi(model: s.model(seat), pose: pose)
    }.overlay { BaySettlement(s: s, journey: move).allowsHitTesting(false) }
  }
}

enum BayMap {
  static let points = Field.load("scenery")["harbor"].rows.map {
    CGPoint(x: $0[0].double, y: $0[1].double)
  }
}

struct BayBoard<Marker: View>: View {
  let width: CGFloat
  let state: Field
  let seats: [String]
  let move: BayJourney
  let directed: Bool
  @Binding var focus: Int?
  var preview: [Int] = []
  @ViewBuilder let marker: (String, Int) -> Marker
  @State private var zoom = false
  @State private var night = false
  @State private var pan = CGSize.zero
  @GestureState private var drag = CGSize.zero

  var body: some View {
    let board = state["board"].rows
    let players = state["players"]
    let w = width, h = w * 0.88, k = w / 9.65, v = h / 9.5
    func position(_ i: Int) -> CGPoint {
      let p = BayMap.points.indices.contains(i) ? BayMap.points[i] : .zero
      return CGPoint(x: w * p.x, y: h * p.y)
    }
    let center = move.position(position)
    let push =
      directed && !zoom && !move.path.isEmpty ? 0.45 * sin(ramp(move.t, 0.1, 1) * .pi) : 0
    return ZStack {
      Image(uiImage: UIImage(named: "harbor.webp") ?? UIImage()).resizable().scaledToFill().frame(
        width: w, height: h
      ).clipped()
      if night {
        Color.indigo.opacity(0.44).allowsHitTesting(false)
        Canvas { ctx, _ in
          for i in board.indices where i % 2 == 0 {
            ctx.halo(position(i), k * 0.65, Color.yellow.opacity(0.6))
          }
        }.allowsHitTesting(false)
      }
      if preview.count > 1 {
        Canvas { ctx, _ in
          for (start, end) in zip(preview, preview.dropFirst()) {
            ctx.ray(position(start), position(end), .white, 6)
            ctx.ray(position(start), position(end), .orange, 3)
          }
        }.allowsHitTesting(false)
      } else if !move.path.isEmpty && move.t < 1 {
        Canvas { ctx, _ in
          for i in 1..<move.path.count {
            let a = position(move.path[i - 1])
            let b = position(move.path[i])
            ctx.ray(a, b, .white.opacity(0.86), 5)
            ctx.ray(a, b, Double(i) <= move.progress ? .orange : .oceanInk, 2)
          }
          ctx.burst(position(move.event["pos"].int), .yellow, radius: k * 1.8, time: move.arrival)
        }.allowsHitTesting(false)
      }
      ForEach(board.indices, id: \.self) { i in
        let lot = board[i]
        let owner = lot["owner"].text
        let tone: Color = owner.isEmpty ? .clear : Color.seat(owner).opacity(0.55)
        let onRoute = preview.contains(i)
        let dim = k * (i < 9 ? 0.85 : i < 28 ? 0.93 : 0.81)
        Button {
          focus = i
        } label: {
          Text(gameText(lot["name"].text)).font(
            .system(size: dim * (i < 28 ? 0.268 : 0.241), weight: .heavy)
          )
          .lineLimit(1).minimumScaleFactor(0.47)
          .frame(width: dim, height: v * (i < 28 ? 0.63 : 0.45))
          .background(tone, in: RoundedRectangle(cornerRadius: 4))
          .background(onRoute ? Color(rgb: 0xffefbd) : .clear, in: RoundedRectangle(cornerRadius: 4))
          .overlay(
            RoundedRectangle(cornerRadius: 4).stroke(
              focus == i || onRoute ? Color.orange : .clear, lineWidth: preview.last == i ? 3 : 1.5)
          )
          .overlay(alignment: .top) {
            if !owner.isEmpty {
              Image(systemName: "house.fill").font(.caption2).foregroundStyle(Color.seat(owner))
                .offset(y: -11)
            }
          }
          .contentShape(Rectangle())
        }.accessibilityIdentifier("bay-tile-\(i)").position(position(i))
      }
      ForEach(seats, id: \.self) { seat in
        let p = players[seat]
        let pt = seat == move.seat && !move.path.isEmpty ? center : position(p["pos"].int)
        let group = seats.filter { players[$0]["pos"].int == p["pos"].int }
        let shift = CGFloat(group.firstIndex(of: seat) ?? 0) - CGFloat(group.count - 1) / 2
        let pose = !p["alive"].flag
            ? 5
            : seat == move.seat && move.t > 0.68 && move.t < 1
              ? (move.event["fee"].int > 0 ? 4 : 2) : 0
        marker(seat, pose)
          .frame(width: k * 0.72, height: v * 1.12).shadow(color: .white, radius: 3)
          .position(x: min(w - k * 0.4, max(k * 0.4, pt.x + shift * k * 0.53)), y: pt.y - v * 0.77)
          .allowsHitTesting(false)
      }
    }.frame(width: w, height: h)
      .scaleEffect(1 + push, anchor: UnitPoint(x: center.x / max(w, 1), y: center.y / max(h, 1)))
      .scaleEffect(zoom ? 1.85 : 1)
      .offset(
        x: zoom ? min(w * 0.42, max(-w * 0.42, pan.width + drag.width)) : 0,
        y: zoom ? min(h * 0.42, max(-h * 0.42, pan.height + drag.height)) : 0
      )
      .clipped().gesture(
        DragGesture().updating($drag) { v, d, _ in d = v.translation }.onEnded { v in
          pan.width = min(w * 0.42, max(-w * 0.42, pan.width + v.translation.width))
          pan.height = min(h * 0.42, max(-h * 0.42, pan.height + v.translation.height))
        }, including: zoom ? .all : .subviews
      )
      .overlay(alignment: .topLeading) {
        Button {
          night.toggle()
        } label: {
          Image(systemName: night ? "sun.max.fill" : "moon.stars.fill").frame(width: 34, height: 34)
            .background(.white, in: Circle())
        }.accessibilityLabel(tr("切换昼夜", "Toggle lighting")).padding(8)
      }
      .overlay(alignment: .topTrailing) {
        Button {
          withAnimation {
            zoom.toggle()
            pan = .zero
          }
        } label: {
          Label(zoom ? gameText("全景") : gameText("放大"), systemImage: zoom ? "minus" : "plus").font(
            .caption.bold()
          )
          .padding(9).background(.white, in: Capsule())
        }.padding(10)
      }
  }
}
