import SwiftUI

struct BayRoute: Identifiable {
  let id: String
  let path: [Int]
  var actions: [String]

  static func groups(_ prompt: Field) -> [Self] {
    var groups = [Self]()
    for key in prompt["choices"].keys {
      let path = prompt["routes"][key]["path"].numbers
      if !path.isEmpty, let index = groups.firstIndex(where: { $0.path == path }) {
        groups[index].actions.append(key)
      } else {
        groups.append(Self(id: key, path: path, actions: [key]))
      }
    }
    return groups
  }
}

struct BayRoom: View {
  let room: Field
  let busy: Bool
  let play: (String) -> Void

  @State private var focus: Int?
  @State private var route: String?
  @State private var departure: Date?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var state: Field { room["state"] }
  private var prompt: Field { room["prompt"] }
  private var seats: [String] { state["seats"].strings }
  private var active: String { state["active"].text }
  private var board: [Field] { state["board"].rows }
  private var showChoices: Bool {
    prompt.exists && !room["paused"].flag && state["result"].text.isEmpty
  }
  private func name(_ seat: String) -> String {
    let name = room["seats"][seat]["name"].text
    return name.isEmpty ? seat : name
  }

  var body: some View {
    let faces = RoomFaces(room["seats"])
    let routes = showChoices ? BayRoute.groups(prompt) : []
    let selected = routes.first { $0.id == route }
    HStack {
      Text(tr("第 \(state["round"].int) / \(state["rounds"].int) 轮",
              "Round \(state["round"].int) / \(state["rounds"].int)"))
        .font(.subheadline.bold()).foregroundStyle(Color.sand)
      Spacer()
      if !active.isEmpty && state["result"].text.isEmpty {
        faces.face(active, size: 26)
        Text(name(active)).font(.subheadline.bold()).lineLimit(1)
      }
    }
    GeometryReader { geo in
      TimelineView(.animation(paused: departure == nil)) { clock in
        let time = departure.map { min(1, max(0, clock.date.timeIntervalSince($0) / 0.95)) } ?? 1
        let move = BayJourney(event: state["log"][0], previous: Field(), size: board.count, time: time)
        BayBoard(width: geo.size.width, state: state, seats: seats, move: move, directed: false,
                 focus: $focus, preview: selected?.path ?? []) { seat, pose in
          if room["seats"][seat]["human"].flag {
            faces.face(seat, size: geo.size.width * 0.07)
              .overlay(Circle().stroke(Color.seat(seat), lineWidth: 2))
          } else {
            Chibi(model: faces.portraits[seat] ?? room["seats"][seat]["model"].text, pose: pose)
          }
        }.buttonStyle(.plain).foregroundStyle(Color.oceanInk)
      }
    }
    .aspectRatio(1 / 0.88, contentMode: .fit)
    .clipShape(RoundedRectangle(cornerRadius: 15))
    .onChange(of: state["turn"].int) { old, next in
      route = nil
      focus = nil
      departure = !reduceMotion && next == old + 1 ? Date() : nil
    }
    .onChange(of: prompt["ticket"].text) { route = nil }
    .task(id: departure) {
      guard departure != nil else { return }
      do { try await Task.sleep(for: .seconds(1)) } catch { return }
      departure = nil
    }
    if let focus, board.indices.contains(focus) { details(focus) }
    if showChoices {
      choices(routes, selected: selected).disabled(busy)
    }
    ForEach(seats, id: \.self) { seat in
      let p = state["players"][seat]
      HStack(spacing: 9) {
        faces.face(seat, size: 32).overlay(Circle().stroke(Color.seat(seat), lineWidth: 2))
        VStack(alignment: .leading, spacing: 3) {
          Text(name(seat)).font(.subheadline.bold())
          Text(gameText(state["board"][p["pos"].int]["name"].text)).foregroundStyle(Color.dim)
        }.lineLimit(1)
        Spacer(minLength: 4)
        VStack(alignment: .trailing, spacing: 3) {
          Text(tr("现金 \(p["cash"].int) · 地产 \(p["plots"].int)", "Cash \(p["cash"].int) · Lots \(p["plots"].int)"))
          HStack(spacing: 8) {
            Label(String(p["tickets"].int), systemImage: "ticket")
            Label(String(p["shield"].int), systemImage: "shield")
            Text(tr("资产 \(p["score"].int)", "Net \(p["score"].int)"))
          }.foregroundStyle(Color.dim)
        }
      }.font(.caption.monospacedDigit()).foregroundStyle(seat == active ? Color.sand : .white)
        .opacity(p["alive"].flag ? 1 : 0.5)
    }
  }

  private func choices(_ routes: [BayRoute], selected: BayRoute?) -> some View {
    let die = prompt["routes"][routes.first?.id ?? ""]["die"].int
    return VStack(alignment: .leading, spacing: 8) {
      Label(gameText(prompt["title"].text), systemImage: "die.face.\(min(6, max(1, die))).fill")
        .font(.headline).foregroundStyle(Color.sand)
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 145))], spacing: 8) {
        ForEach(routes) { option in
          let on = option.id == selected?.id
          let label = prompt["choices"][option.id].text.components(separatedBy: " · ")[0]
          Button {
            route = option.id
            focus = nil
          } label: {
            HStack(spacing: 5) {
              Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(Color.ice)
              Text(gameText(label)).font(.subheadline.weight(.medium)).minimumScaleFactor(0.8)
              Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).frame(minHeight: 44)
            .background(on ? Color.ice.opacity(0.16) : .white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
          }.buttonStyle(.plain).accessibilityIdentifier("bay-route-" + option.id)
            .accessibilityAddTraits(on ? .isSelected : [])
        }
      }
      if let selected {
        HStack(spacing: 8) {
          ForEach(selected.actions, id: \.self) { key in
            let parts = prompt["choices"][key].text.components(separatedBy: " · ")
            let detail = parts.count > 1 ? parts.dropFirst().joined(separator: " · ") : parts[0]
            Button { play(key) } label: {
              Text(gameText(detail)).font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 34)
            }.buttonStyle(.borderedProminent).tint(Color.sand).foregroundStyle(.black)
              .accessibilityIdentifier("bay-confirm-" + key)
          }
        }
      }
    }
  }

  private func details(_ index: Int) -> some View {
    let lot = board[index]
    let owner = lot["owner"].text
    let bridge = state["bridges"][String(index)]
    return HStack {
      VStack(alignment: .leading, spacing: 4) {
        Text(gameText(lot["name"].text)).font(.subheadline.bold()).foregroundStyle(Color.sand)
        if lot["price"].int > 0 {
          Text(tr("地价 \(lot["price"].int) · 租金 \(lot["rent"].int)",
                  "Price \(lot["price"].int) · Rent \(lot["rent"].int)"))
          if !owner.isEmpty { Text(tr("业主 ", "Owner ") + name(owner)).foregroundStyle(Color.seat(owner)) }
        } else {
          Text(gameText(lot["detail"].text))
        }
        if bridge.exists && board.indices.contains(bridge.int) {
          Label(tr("过桥至 ", "Bridge to ") + gameText(board[bridge.int]["name"].text), systemImage: "arrow.right")
        }
      }.font(.caption)
      Spacer()
      Button { focus = nil } label: {
        Image(systemName: "xmark").frame(width: 44, height: 44)
      }.accessibilityLabel(tr("关闭", "Close"))
    }.padding(.leading, 12).padding(.vertical, 6).plate(12)
  }
}
