import SwiftUI

struct Chibi: View {
  let model: String
  var pose = 0
  static let sprites = Field.load("sprites")
  static let cache = NSCache<NSString, UIImage>()
  static func image(_ model: String, _ pose: Int) -> UIImage? {
    let brand = Cast.brand(model) ?? "deepseek"
    guard sprites[brand].exists else { return Cast.portrait(brand, pose) }
    let key = "\(brand)-\(pose)" as NSString
    if let image = cache.object(forKey: key) { return image }
    let meta = sprites[brand]
    let r = meta["frames"][pose].numbers
    guard r.count == 4, let file = UIImage(named: meta["sheet"].text + ".webp")?.cgImage,
      let crop = file.cropping(to: CGRect(x: r[0], y: r[1], width: r[2], height: r[3]))
    else { return nil }
    let image = UIImage(cgImage: crop)
    cache.setObject(image, forKey: key)
    return image
  }
  var body: some View {
    if let image = Self.image(model, pose) {
      Image(uiImage: image).resizable().scaledToFit()
    } else {
      Portrait(model: model)
    }
  }
}

struct SplashPractice: View {
  let s: Spectator
  @State private var game = SplashEngine(seed: Int.random(in: 1...999999))
  @State private var auto = false
  let actor: String
  let choosing: Bool
  let choose: () -> Void
  @Environment(\.scenePhase) var phase
  var cast: [String] {
    var a = s.accentName
    if let i = a.firstIndex(of: actor) { a.swapAt(i, 0) } else { a[0] = actor }
    return a
  }
  func step(_ action: String) {
    game.step(action)
    if !game.result.isEmpty { auto = false }
  }
  var body: some View {
    GeometryReader { g in
      let scale = min(1, max(0.72, g.size.height / 670))
      ScrollView {
        VStack(spacing: 4) {
          HStack {
            GameIcon(game: .bubble)
            Text(Game.bubble.title).bold()
            Spacer()
            StageButton("theatermasks.fill", tr("选择角色", "Choose character"), choose)
              .accessibilityIdentifier("splash-actor")
            Button(gameText("重新开局")) {
              auto = false
              game = SplashEngine(seed: Int.random(in: 1...999999))
            }
            .font(.caption.bold()).padding(9).foregroundStyle(.black).background(
              Color.sand, in: RoundedRectangle(cornerRadius: 9))
          }.padding(.horizontal, 12)
          SplashArena(
            state: game.field, actors: cast, blasts: Set(game.bursts.values.flatMap { $0 }),
            practice: true
          )
          .frame(height: min(g.size.width * 0.87 + 115, g.size.height * 0.64))
          HStack(spacing: 40 * scale) {
            VStack(spacing: 1) {
              arrow("U", "up", scale)
              HStack(spacing: 2) {
                arrow("L", "left", scale)
                arrow("S", "pause", scale)
                arrow("R", "right", scale)
              }
              arrow("D", "down", scale)
            }
            Button {
              step("S!")
            } label: {
              Text(gameText("放泡")).font(.title3.bold()).frame(width: 74 * scale, height: 74 * scale)
                .background(Color(rgb: 0xffdf62), in: Circle()).foregroundStyle(.black).shadow(
                  color: .orange, radius: 0, y: 5)
            }.accessibilityIdentifier("splash-drop").disabled(!game.legal("A").contains("S!"))
          }.frame(maxWidth: .infinity).disabled(!game.result.isEmpty || !game.players["A"]!.alive)
          HStack {
            Text(tr("回合 \(game.turn) / \(game.max_turns)", "Turn \(game.turn) / \(game.max_turns)"))
              .mono().accessibilityIdentifier(
                "splash-round")
            Spacer()
            StageButton(auto ? "pause.fill" : "play.fill", gameText("自动推进")) { auto.toggle() }
              .foregroundStyle(Color.lagoon).disabled(!game.result.isEmpty)
            Button("\(Int(s.speed))×") { s.speed = s.speed == 1 ? 2 : 1 }.frame(
              width: 40, height: 40)
            Spacer()
            Text(
              game.turn < 40
                ? tr("\(40-game.turn) 回合后涨潮", "\(40-game.turn) turns to tide")
                : tr("潮汐 \(game.depth(game.turn)) 级", "Tide \(game.depth(game.turn))")
            ).font(
              .caption
            ).foregroundStyle(Color.ice)
          }.padding(.horizontal, 12)
        }
      }
    }.background(Color(rgb: 0x082133).ignoresSafeArea(edges: .bottom))
      .buttonStyle(.plain)
      .onChange(of: phase) { _, v in if v != .active { auto = false } }
      .task(id: auto && !choosing) {
        while auto && !choosing && !Task.isCancelled {
          do { try await Task.sleep(for: .seconds(1 / s.speed)) } catch { return }
          step("S")
        }
      }
  }
  func arrow(_ action: String, _ icon: String, _ scale: CGFloat) -> some View {
    Button {
      step(action)
    } label: {
      Image(systemName: icon == "pause" ? "circle.dotted" : "arrowtriangle." + icon + ".fill")
        .frame(width: 49 * scale, height: 40 * scale).background(
          Color(rgb: 0x235877).gradient, in: RoundedRectangle(cornerRadius: 10))
    }.accessibilityIdentifier("splash-" + action)
  }
}
struct SplashReplay: View {
  let s: Spectator
  var body: some View {
    let blasts = s.frame["events"].rows.flatMap { $0["cells"].numbers }
    SplashArena(state: s.state, actors: s.seats.map(s.model), blasts: Set(blasts), practice: false)
  }
}

struct SplashArena: View {
  let state: Field, actors: [String], blasts: Set<Int>, practice: Bool
  var seats: [String] { state["seats"].strings }
  func actor(_ i: Int) -> String { actors.indices.contains(i) ? actors[i] : "deepseek" }
  var body: some View {
    GeometryReader { g in
      let h = min(124, g.size.height * 0.242)
      VStack(spacing: 6) {
        HStack(spacing: 5) {
          ForEach(Array(seats.enumerated()), id: \.element) { i, seat in
            let p = state["players"][seat]
            VStack(spacing: 3) {
              Chibi(model: actor(i), pose: p["alive"].flag ? 0 : 5).frame(height: h * 0.44)
              Text((practice && i == 0 ? tr("你 · ", "You · ") : "") + Hub.label(actor(i))).font(
                .caption2.bold()
              )
              .lineLimit(1).minimumScaleFactor(0.5)
              Text(tr("\(seat) · \(p["score"].int) 分", "\(seat) · \(p["score"].int) pts")).mono(10)
                .foregroundStyle(Color.sand)
              HStack(spacing: 3) {
                Image(systemName: "flame.fill").foregroundStyle(.orange)
                Text("\(p["reach"].int)")
                Image(systemName: "circle.fill").foregroundStyle(.cyan)
                Text("\(p["capacity"].int)")
                Image(systemName: "shield.fill").foregroundStyle(
                  p["shield"].flag ? Color.purple : Color.dim)
              }.font(.system(size: 10, weight: .bold))
            }.padding(.horizontal, 3).frame(maxWidth: .infinity).frame(height: h)
              .background(Color.seat(seat).opacity(0.18), in: RoundedRectangle(cornerRadius: 10))
              .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.seat(seat).opacity(0.65)))
              .opacity(p["alive"].flag ? 1 : 0.45)
          }
        }.padding(.horizontal, 6)
        let unit = max(3, min((g.size.width - 24) / 13, (g.size.height - h - 32) / 11))
        ZStack {
          LinearGradient(
            colors: [Color(rgb: 0x046387), Color(rgb: 0x0ac7ce)], startPoint: .top,
            endPoint: .bottom)
          board(unit)
          if !state["result"].text.isEmpty {
            Text(state["result"].text).font(.title2.bold()).padding().plate()
          }
        }
      }
    }
  }
  func board(_ k: CGFloat) -> some View {
    let w = k * 13
    let h = k * 11
    func x(_ i: Int) -> CGFloat { (CGFloat(i % 13) + 0.5) * k }
    func y(_ i: Int) -> CGFloat { (CGFloat(i / 13) + 0.5) * k }
    return ZStack {
      Canvas { ctx, size in
        for (i, tile) in state["grid"].strings.enumerated() {
          let rect = CGRect(x: x(i) - k / 2, y: y(i) - k / 2, width: k, height: k)
          let color = tile == "~" ? 0x20b8c9 : i % 2 == 0 ? 0xffe9ac : 0xffde95
          ctx.fill(Path(rect), with: .color(Color(rgb: color)))
          let box = tile == "+"
          let rock = tile == "#"
          if rock || box {
            let r = rect.insetBy(dx: k * 0.05, dy: k * 0.06)
            let shape = Path(roundedRect: r, cornerRadius: rock ? k * 0.21 : k * 0.11)
            ctx.fill(
              shape.offsetBy(dx: 0, dy: 2), with: .color(Color(rgb: rock ? 0x226e63 : 0x903617)))
            ctx.fill(
              shape,
              with: .linearGradient(
                Gradient(colors: [
                  Color(rgb: rock ? 0x86ecbb : 0xffb853), Color(rgb: rock ? 0x349980 : 0xc7511b),
                ]), startPoint: r.origin, endPoint: CGPoint(x: r.maxX, y: r.maxY)))
            ctx.stroke(shape, with: .color(Color(rgb: rock ? 0x347f71 : 0xbc591f)), lineWidth: 1.5)
            ctx.draw(
              Text(rock ? "★" : "╳").font(.system(size: k * 0.65, weight: .black)).foregroundColor(
                .white.opacity(0.56)), at: CGPoint(x: x(i), y: y(i)))
          }
          if blasts.contains(i) {
            ctx.fill(Path(ellipseIn: rect), with: .color(.white.opacity(0.9)))
          }
          if let icon = [
            "reach": "flame.fill", "shield": "shield.fill", "capacity": "plus.circle.fill",
          ][state["items"][String(i)].text] {
            ctx.draw(Image(systemName: icon), in: rect.insetBy(dx: 4, dy: 4))
          }
        }
      }.overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.sand, lineWidth: 5))
      ForEach(Array(state["bombs"].rows.enumerated()), id: \.offset) { _, b in
        Text("\(b["fuse"].int)").mono().frame(width: k * 0.82, height: k * 0.82).background(
          .blue.gradient, in: Circle()
        )
        .overlay(Circle().stroke(.white)).position(x: x(b["pos"].int), y: y(b["pos"].int))
      }
      ForEach(Array(seats.enumerated()), id: \.element) { i, seat in
        let p = state["players"][seat]
        let pos = p["pos"].int
        if p["alive"].flag {
          Chibi(model: actor(i), pose: p["dropped"].flag ? 3 : state["turn"].int % 2)
            .frame(width: k * 1.04, height: k * 1.34).shadow(
              color: p["shield"].flag ? .purple : .white, radius: 3
            )
            .position(x: x(pos), y: y(pos) - k * 0.16).animation(
              .easeInOut(duration: 0.22), value: pos)
        }
      }
    }.frame(width: w, height: h).background(Color.sand)
      .shadow(color: .white.opacity(0.7), radius: 4)
  }
}
