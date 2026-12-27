import SwiftUI

struct AscensionView: View {
  let s: Spectator
  @State private var selected = ""
  @State private var site = ""
  @State private var zoom = false
  private static let scene = Field.load("scenery")
  private let locations = ["天门", "藏剑峰", "碧灵潭", "丹霞谷", "云中坊"]
  private let effects = [
    "天门": "化神后可引雷渡劫，争夺仙府传承。", "藏剑峰": "夺取惊鸿剑、太虚经、剑意残卷或寒铁。", "碧灵潭": "夺取青莲灯、千年灵芝、玉髓或朱果。",
    "丹霞谷": "采集灵草与灵石，炼丹可将余丹送往云中坊。", "云中坊": "三枚灵石购丹，服用增加十一点修为。",
  ]
  var state: Field { s.state }
  var players: Field { state["players"] }
  var order: [String] { s.seats.sorted { players[$0]["score"].int > players[$1]["score"].int } }
  var body: some View {
    GeometryReader { geo in
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          world(min(geo.size.width, max(300, geo.size.height * 1.16))).frame(maxWidth: .infinity)
          if let text = effects[site] {
            Text(gameText(site) + "  ·  " + gameText(text)).font(.caption).padding(.horizontal, 12)
          }
          HStack {
            Text(tr("第 \(max(1,state["turn"].int)) 轮", "Round \(max(1,state["turn"].int))"))
              .foregroundStyle(Color.sand)
            Text(state["weather"].text)
            Spacer()
            if s.route.demo {
              Button(tr("天门之战", "Summit duel")) { s.watchSummit() }
                .font(.caption.bold()).padding(.horizontal, 8).frame(minHeight: 36).background(
                  .black.opacity(0.38), in: Capsule()
                ).foregroundStyle(Color.sand).accessibilityIdentifier("summit-duel")
            }
            if state["forecast"].exists && !s.route.demo {
              Text(
                tr(
                  "第 \(state["forecast"]["turn"].int) 轮 · ",
                  "Round \(state["forecast"]["turn"].int) · ")
                  + gameText(state["forecast"]["name"].text))
            }
          }.font(.caption.bold()).padding(.horizontal, 12)
          Divider()
          HStack {
            Label(gameText("境界榜"), systemImage: "diamond.inset.filled").foregroundStyle(Color.sand)
              .font(
                .headline)
            Spacer()
            Text(gameText("修为 72 入化神")).font(.caption)
          }.padding(.horizontal, 12)
          LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 4) {
            ForEach(order, id: \.self) { seat in
              let p = players[seat]
              let i = s.seats.firstIndex(of: seat) ?? 0
              Button {
                selected = selected == seat ? "" : seat
                s.playing = false
              } label: {
                HStack(spacing: 6) {
                  face(i).frame(width: 58, height: 68).clipped()
                  VStack(alignment: .leading, spacing: 4) {
                    Text(s.name(seat)).font(.subheadline.bold())
                    Text(gameText(p["realm"].text) + "  \(p["score"].int)/72").foregroundStyle(
                      Color.sand)
                    Text(
                      gameText(p["location"].text) + " · "
                        + (p["ally"].text.isEmpty ? gameText("未结盟") : gameText("已结盟"))
                    )
                    .foregroundStyle(Color.dim)
                  }.font(.caption2).lineLimit(1).minimumScaleFactor(0.7)
                  Spacer(minLength: 0)
                }.background(
                  selected == seat ? Color.sand.opacity(0.24) : Color.white.opacity(0.07))
              }
            }
          }.padding(.horizontal, 8)
          if !selected.isEmpty {
            let p = players[selected]
            Text(
              p["name"].text
                + tr(
                  "   灵石 \(p["stones"].int)    灵草 \(p["herbs"].int)    灵丹 \(p["stock"].int)    ",
                  "   Stones \(p["stones"].int)    Herbs \(p["herbs"].int)    Pills \(p["stock"].int)    "
                )
                + p["gear"].strings.map(gameText).joined(separator: tr("、", ", "))
            ).font(.caption).padding(.horizontal, 12)
          }
          Label(gameText("山河纪事"), systemImage: "scroll").font(.headline).foregroundStyle(Color.sand)
            .padding(
              .horizontal, 12)
          if state["news"].rows.isEmpty {
            Text(gameText("四位 AI 从炼气期出发，争夺唯一仙位。")).font(.subheadline).padding(.horizontal, 12)
          }
          ForEach(Array(state["news"].rows.reversed().enumerated()), id: \.offset) { _, event in
            HStack {
              Text("\(event["turn"].int)").mono().foregroundStyle(Color.sand)
              Text(event["text"].text).font(.subheadline)
            }.padding(.horizontal, 12)
          }
        }.padding(.bottom, 12)
      }
    }.fontDesign(.serif)
  }
  func face(_ index: Int) -> some View {
    GeometryReader { g in
      let k = max(g.size.width, g.size.height)
      Image(uiImage: UIImage(named: "cast-1.webp") ?? UIImage()).resizable().frame(
        width: k * 3, height: k * 2
      )
      .offset(x: -CGFloat(index % 3) * k, y: -CGFloat(index / 3) * k)
    }.clipped()
  }
  @ViewBuilder func hero(_ seat: String) -> some View {
    let model = s.model(seat)
    let brand = Cast.brand(model) ?? ""
    if ["deepseek", "claude", "gemini", "openai"].contains(brand) {
      Artwork(name: "hero-" + brand)
    } else {
      Portrait(model: model)
    }
  }
  func flight(_ seat: String, anchor: Field, background: String, w: CGFloat, h: CGFloat) -> CGSize {
    let origin = Self.scene[background][s.round.before["players"][seat]["location"].text]
    guard origin.exists, !s.reducedMotion else { return .zero }
    let u = ramp(s.progress, 0.02, 0.33)
    let x = (origin[0].double - anchor[0].double) * w
    let y = (origin[1].double - anchor[1].double) * h
    return CGSize(
      width: x * (1 - u), height: y * (1 - u) - (x != 0 || y != 0 ? 24 : 3) * sin(.pi * u))
  }
  private func margin(_ visitors: [String]) -> Double { max(0.1, Double(visitors.count) * 0.062) }
  func world(_ w: CGFloat) -> some View {
    let h = w * 0.8
    let background = zoom ? "peaks-above" : "peaks"
    return ZStack {
      Image(uiImage: UIImage(named: background + ".webp") ?? UIImage()).resizable().frame(
        width: w, height: h)
      LinearGradient(
        colors: [.black.opacity(0.25), .clear, .clear, .black.opacity(0.32)], startPoint: .top,
        endPoint: .bottom)
      ForEach(locations, id: \.self) { loc in
        let anchor = Self.scene[background][loc]
        let visitors = s.seats.filter { players[$0]["location"].text == loc }
        VStack(spacing: 0) {
          HStack(spacing: 1) {
            ForEach(visitors, id: \.self) { seat in
              Button {
                selected = seat
                s.playing = false
              } label: {
                VStack(spacing: -2) {
                  hero(seat)
                    .frame(width: w * 0.118, height: h * 0.215)
                    .offset(flight(seat, anchor: anchor, background: background, w: w, h: h))
                  Text(s.name(seat)).font(.system(size: 10, weight: .heavy))
                    .lineLimit(1).minimumScaleFactor(0.6).frame(width: w * 0.116).padding(
                      .vertical, 2
                    ).background(
                      .black.opacity(0.65))
                }
              }
            }
          }.frame(height: h * 0.27, alignment: .bottom)
          Button {
            site = site == loc ? "" : loc
            s.playing = false
          } label: {
            Text(
              "✦ " + gameText(loc)
                + (site == loc && state["sites"][loc].exists ? "  +\(state["sites"][loc].int)" : "")
            )
            .font(.caption.bold()).foregroundStyle(Color.sand).padding(4).background(
              .black.opacity(0.76), in: RoundedRectangle(cornerRadius: 5))
          }
        }.position(
          x: min(w * (1 - margin(visitors)), max(w * margin(visitors), w * anchor[0].double)),
          y: max(h * 0.19, h * (anchor[1].double - 0.05)))
      }
      RealmEffects(s: s, anchors: Self.scene[background])
      if s.directed && s.round.film && !s.round.complete {
        SummitFilm(s: s).background(.black).allowsHitTesting(false)
      } else if s.directed,
        let e = s.round.events.first(where: {
          ["betray", "interrupt", "ascend", "fight", "thunder", "realm", "loot"].contains(
            $0["type"].text)
        }), s.progress > 0.54 && s.progress < 1
      {
        let seat = e["seat"].text
        ReactionStrip(
          model: s.model(seat), title: s.name(seat) + " · " + players[seat]["realm"].text,
          line: e["text"].text, tint: .sand, pose: 2, progress: s.progress
        )
        .padding(9).frame(maxHeight: .infinity, alignment: .bottom).opacity(
          ramp(s.progress, 0.54, 0.65))
      }
    }.frame(width: w, height: h).clipped()
      .overlay(alignment: .bottomTrailing) {
        Button(zoom ? gameText("全景") : gameText("俯瞰")) { withAnimation { zoom.toggle() } }.font(
          .caption.bold()
        )
        .padding(9).background(.black.opacity(0.6)).padding(5)
      }
      .overlay(alignment: .topLeading) {
        Text(state["result"].text.isEmpty ? gameText("天 道 争 锋   ❖  仙 途") : state["result"].text)
          .font(
            .headline
          ).foregroundStyle(Color.sand).shadow(color: .black, radius: 3).padding(12)
      }
  }
}
