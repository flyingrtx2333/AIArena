import SwiftUI

struct GeneralPortrait: View {
  static let heroes = ["赵云", "曹操", "孙尚香", "诸葛亮", "黄忠", "周瑜"]
  let name: String
  var body: some View {
    let i = Self.heroes.firstIndex(of: name) ?? 0
    GeometryReader { geo in
      let w = geo.size.width
      Artwork(name: "generals").frame(width: w * 3, height: w * 3)
        .offset(x: -CGFloat(i % 3) * w, y: -CGFloat(i / 3) * 1.5 * w)
    }.aspectRatio(2 / 3.0, contentMode: .fit).clipped().allowsHitTesting(false)
  }
}

// Private rooms and practice pass only the active user's hand. Public
// recordings may reveal all players, but never expose playable actions.
struct SignalTable: View {
  let state: Field
  let me: String
  let moves: Field
  let label: (String) -> String
  let choose: (String) -> Void
  @State private var focus = ""
  @State private var card = ""
  private var seat: String { me.isEmpty ? (focus.isEmpty ? state["active"].text : focus) : me }
  private var cards: [String] {
    var list = [String]()
    for key in moves.keys {
      let value = moves[key]["card"].text
      if !list.contains(value) { list.append(value) }
    }
    return list
  }
  private func portrait(_ s: String) -> some View {
    let p = state["players"][s]
    let marked = state["mark"].text == s
    let active = state["active"].text == s
    let role = p["role"].text
    return VStack(spacing: 2) {
      GeneralPortrait(name: p["name"].text).frame(maxHeight: 85).overlay(alignment: .bottom) {
        Text(gameText(p["name"].text)).font(.caption.bold()).lineLimit(2).minimumScaleFactor(0.68)
          .frame(maxWidth: .infinity).padding(.vertical, 3).background(.black.opacity(0.75))
      }
      Text(label(s)).font(.caption2).lineLimit(1).minimumScaleFactor(0.6)
      Text(role.isEmpty ? tr("未明", "Hidden") : gameText(role)).foregroundStyle(Color.sand).font(
        .caption.bold()
      ).lineLimit(1).minimumScaleFactor(0.7)
      HStack(spacing: 3) {
        ForEach(0..<min(6, max(0, p["max_hp"].int)), id: \.self) { i in
          Circle().fill(i < p["hp"].int ? Color.lagoon : Color.gray.opacity(0.5)).frame(
            width: 7, height: 7)
        }
      }.accessibilityLabel(tr("体力 \(p["hp"].int)", "HP \(p["hp"].int)"))
      HStack(spacing: 3) {
        Image(systemName: "rectangle.on.rectangle")
        Text(String(p["count"].int))
        Image(systemName: "bolt.fill").foregroundStyle(Color.sand)
        Text(String(p["spirit"].int))
      }.font(.caption2)
      if marked { Text(tr("战鼓 ×2", "Drum ×2")).font(.caption2).foregroundStyle(Color.sand) }
    }
    .frame(maxWidth: .infinity).padding(.vertical, 6)
    .background(
      active ? Color.sand.opacity(0.16) : Color.black.opacity(0.6),
      in: RoundedRectangle(cornerRadius: 10)
    )
    .overlay(
      RoundedRectangle(cornerRadius: 10).stroke(active ? Color.sand : Color.white.opacity(0.12))
    )
    .opacity(p["alive"].flag ? 1 : 0.5)
  }
  var body: some View {
    let player = state["players"][seat]
    let hand = player["hand"].strings
    let round = state["round"].int
    let visible = state["seats"].strings.filter { $0 != me }
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(tr("第 \(round) / 14 轮", "Round \(round) / 14")).bold()
        Spacer()
        let who = state["active"].text
        if !who.isEmpty {
          Text(
            gameText(state["players"][who]["name"].text) + " · "
              + gameText(
                ["defend": "是否出闪", "rescue": "是否出桃", "order": "出牌"][state["phase"].text] ?? ""))
        }
      }.font(.subheadline).foregroundStyle(Color.sand)
      HStack(alignment: .top, spacing: 4) {
        ForEach(visible, id: \.self) { key in
          if me.isEmpty {
            Button {
              focus = focus == key ? "" : key
            } label: {
              portrait(key)
            }.buttonStyle(.plain)
          } else {
            portrait(key)
          }
        }
      }
      if player.exists {
        HStack(spacing: 8) {
          if !me.isEmpty { portrait(me).frame(width: 72).accessibilityIdentifier("general-self") }
          VStack(alignment: .leading, spacing: 8) {
            Text(
              gameText(player["name"].text) + " · " + gameText(player["role"].text) + " · "
                + gameText(player["skill"].text)
            )
            .font(.subheadline.bold()).foregroundStyle(Color.sand).accessibilityIdentifier(
              "general-role")
            if !hand.isEmpty {
              HStack(spacing: 5) {
                ForEach(hand.indices, id: \.self) { i in
                  let name = hand[i]
                  Button {
                    card = name
                  } label: {
                    Text(gameText(name)).font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(
                      0.65
                    )
                    .foregroundStyle(["杀", "战鼓"].contains(name) ? Color(rgb: 0x892f23) : .oceanInk)
                    .frame(maxWidth: 64, minHeight: 52).background(
                      card == name ? Color.sand : Color(rgb: 0xf2e4c8),
                      in: RoundedRectangle(cornerRadius: 7))
                  }.buttonStyle(.plain).allowsHitTesting(cards.contains(name))
                    .accessibilityAddTraits(cards.contains(name) ? [] : .isStaticText)
                }
              }.accessibilityIdentifier("general-hand")
            }
            Text(
              tr("战意", "Spirit") + " \(player["spirit"].int)/2   " + tr("体力", "HP")
                + " \(player["hp"].int)/\(player["max_hp"].int)"
            ).font(.caption)
          }
        }
      }
      if !moves.keys.isEmpty {
        let selected = cards.contains(card) ? card : cards.first ?? ""
        if cards.count > 1 {
          Picker(tr("行动", "Action"), selection: Binding(get: { selected }, set: { card = $0 })) {
            ForEach(cards, id: \.self) { Text(gameText($0)).tag($0) }
          }.pickerStyle(.segmented)
        }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 120))], spacing: 8) {
          ForEach(moves.keys.filter { moves[$0]["card"].text == selected }, id: \.self) { key in
            let target = moves[key]["target"].text
            Button {
              choose(key)
            } label: {
              Text(
                gameText(selected)
                  + (target.isEmpty ? "" : " → " + gameText(state["players"][target]["name"].text))
              )
              .font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 42).foregroundStyle(
                Color.black
              )
              .background(Color.sand, in: RoundedRectangle(cornerRadius: 10))
            }.buttonStyle(.plain).accessibilityIdentifier("general-move-" + key)
          }
        }
      }
      if !state["result"].text.isEmpty { Text(gameText(state["result"].text)).bold() }
      ForEach(Array(state["log"].rows.prefix(6).enumerated()), id: \.offset) { _, entry in
        Text(gameText(entry["text"].text)).font(.caption).foregroundStyle(Color.dim)
      }
    }.padding(10).background {
      Image(uiImage: UIImage(named: "river.webp") ?? UIImage()).resizable().scaledToFill().opacity(
        0.28
      ).allowsHitTesting(false)
    }.clipShape(RoundedRectangle(cornerRadius: 16)).contentShape(Rectangle())
      .onChange(of: state["turn"].int) { _, _ in card = "" }
  }
}

struct SignalFires: View {
  let s: Spectator
  @State private var selecting = false
  @State private var role = ""
  var body: some View {
    ScrollView {
      if s.practice {
        Button(tr("换将开局", "Choose a new general")) { selecting = true }
          .buttonStyle(.bordered).padding(.top, 6).disabled(s.busy)
      }
      if !s.practice { GeneralDuel(s: s) }
      SignalTable(
        state: s.progress < 0.48 && s.round.before.exists ? s.round.before : s.state,
        me: s.practice ? "A" : "", moves: s.choices,
        label: {
          s.practice ? ($0 == "A" ? tr("我", "Me") : "AI") : s.match == nil ? $0 : s.name($0)
        },
        choose: s.playCard
      ).disabled(s.busy).padding(.horizontal, 8)
    }
    .overlay(alignment: .top) {
      if s.practice && s.busy && s.progress < 1 {
        GeneralDuel(s: s).padding(.top, 6).allowsHitTesting(false)
      }
    }
    .sheet(isPresented: $selecting) {
      NavigationStack {
        ScrollView {
          Picker(tr("身份", "Role"), selection: $role) {
            ForEach(["", "主公", "忠臣", "反贼", "内奸"], id: \.self) {
              Text($0.isEmpty ? tr("随机", "Random") : gameText($0)).tag($0)
            }
          }.pickerStyle(.segmented)
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 100))]) {
            ForEach(GeneralPortrait.heroes, id: \.self) { name in
              Button {
                selecting = false
                s.deal(name, role)
              } label: {
                VStack {
                  GeneralPortrait(name: name)
                  Text(gameText(name)).font(.headline).lineLimit(1).minimumScaleFactor(0.6)
                }.contentShape(Rectangle())
              }.accessibilityIdentifier("choose-general-" + name)
            }
          }
        }.padding().navigationTitle(tr("选择武将", "Choose a general"))
          .arenaSwipeBack { selecting = false }
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button(tr("取消", "Cancel")) { selecting = false }
            }
          }
      }
    }
  }
}
