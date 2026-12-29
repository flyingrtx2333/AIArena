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
  @State private var snapshot = Field()
  let actor: String
  let choosing: Bool
  let choose: () -> Void
  @Environment(\.scenePhase) var phase
  @Environment(\.dismiss) private var dismiss
  var cast: [String] {
    var a = s.accentName
    if let i = a.firstIndex(of: actor) { a.swapAt(i, 0) } else { a[0] = actor }
    return a
  }
  func step(_ action: String) {
    let before = snapshot.exists ? snapshot : game.field
    let events = game.step(action)
    snapshot = game.field
    let frame = Field(["turn": game.turn, "events": events, "result": game.result])
    s.round.load(.bubble, previous: before, frame: frame, film: false, animate: true)
    if !game.result.isEmpty { auto = false }
  }
  var body: some View {
    GeometryReader { g in
      let scale = min(1, max(0.72, g.size.height / 670))
      ScrollView {
        VStack(spacing: 4) {
          HStack(spacing: 4) {
            StageButton("chevron.left", tr("返回大厅", "Close")) { dismiss() }
              .accessibilityIdentifier("stage-close")
            GameIcon(game: .bubble)
            Text(Game.bubble.title).bold().lineLimit(1).minimumScaleFactor(0.65)
            Spacer(minLength: 0)
            ShareLink(item: s.game.url(practice: true)) {
              Image(systemName: "square.and.arrow.up").frame(width: 34, height: 40)
            }.accessibilityIdentifier("stage-share")
            StageButton(s.library.sound ? "speaker.wave.2" : "speaker.slash", tr("音效", "Sound")) {
              s.mute()
            }
            StageButton("theatermasks.fill", tr("选择角色", "Choose character"), choose)
              .accessibilityIdentifier("splash-actor")
            Button(gameText("重新开局")) {
              auto = false
              game = SplashEngine(seed: Int.random(in: 1...999999))
              snapshot = game.field
              s.round.load(.bubble, previous: Field(), frame: snapshot, film: false, animate: false)
              s.audio.pause()
            }
            .font(.caption.bold()).padding(9).foregroundStyle(.black).background(
              Color.sand, in: RoundedRectangle(cornerRadius: 9))
          }.padding(.horizontal, 8).frame(height: 44)
          SplashArena(
            state: snapshot.exists ? snapshot : game.field, actors: cast, blasts: [],
            practice: true, before: s.round.before, events: s.round.events,
            progress: s.progress, directed: s.directed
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
      .task(id: game.turn) { try? await s.finishPracticeRound() }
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
    SplashArena(
      state: s.state, actors: s.seats.map(s.model), blasts: Set(blasts), practice: false,
      before: s.round.before, events: s.round.events, progress: s.progress, directed: s.directed)
  }
}

struct SplashArena: View {
  let state: Field, actors: [String], blasts: Set<Int>, practice: Bool
  var before = Field()
  var events = [Field]()
  var progress = 1.0
  var directed = false
  func reaction(_ seat: String) -> Int {
    let hits = events.filter { $0["seat"].text == seat }.map { $0["type"].text }
    if progress >= 0.62 && !state["players"][seat]["alive"].flag { return 5 }
    if progress >= 0.55 && hits.contains("guard") { return 4 }
    if progress >= 0.57
      && (hits.contains("pickup")
        || events.contains(where: { $0["owner"].text == seat && $0["type"].text == "ko" }))
    {
      return 2
    }
    return hits.contains("plant") ? 3 : 0
  }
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
              Chibi(model: actor(i), pose: reaction(seat)).frame(height: h * 0.44)
                .scaleEffect(directed && reaction(seat) > 1 ? 1 + 0.24 * sin(progress * .pi) : 1)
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
            .scaleEffect(
              directed
                && events.contains(where: { ["pickup", "guard", "ko"].contains($0["type"].text) })
                ? 1 + 0.34 * sin(ramp(progress, 0.34, 1) * .pi) : 1, anchor: camera)
          if !state["result"].text.isEmpty && progress > 0.83 {
            Text(state["result"].text).font(.title2.bold()).padding().plate()
          }
        }
      }
    }
  }
  private var camera: UnitPoint {
    guard
      let e = events.first(where: { $0["type"].text == "ko" })
        ?? events.first(where: { ["guard", "pickup"].contains($0["type"].text) })
    else { return .center }
    let i = e["pos"].int
    return UnitPoint(x: (Double(i % 13) + 0.5) / 13, y: (Double(i / 13) + 0.5) / 11)
  }
  func board(_ k: CGFloat) -> some View {
    let w = k * 13
    let h = k * 11
    func x(_ i: Int) -> CGFloat { (CGFloat(i % 13) + 0.5) * k }
    func y(_ i: Int) -> CGFloat { (CGFloat(i / 13) + 0.5) * k }
    return ZStack {
      Canvas { ctx, size in
        let grid = progress < 0.54 && before.exists ? before["grid"].strings : state["grid"].strings
        for (i, tile) in grid.enumerated() {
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
          if events.isEmpty && progress >= 1 && blasts.contains(i) {
            ctx.fill(Path(ellipseIn: rect), with: .color(.white.opacity(0.9)))
          }
          if let icon = [
            "reach": "flame.fill", "shield": "shield.fill", "capacity": "plus.circle.fill",
          ][(progress < 0.54 && before.exists ? before : state)["items"][String(i)].text] {
            ctx.draw(Image(systemName: icon), in: rect.insetBy(dx: 4, dy: 4))
          }
        }
      }.overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.sand, lineWidth: 5))
      ForEach(Array(state["bombs"].rows.enumerated()), id: \.offset) { _, b in
        Text("\(b["fuse"].int)").mono().frame(width: k * 0.82, height: k * 0.82).background(
          .blue.gradient, in: Circle()
        )
        .overlay(Circle().stroke(.white))
        .scaleEffect(1 + 0.12 * sin(progress * .pi * 4))
        .position(x: x(b["pos"].int), y: y(b["pos"].int))
      }
      ForEach(Array(seats.enumerated()), id: \.element) { i, seat in
        let p = state["players"][seat]
        let pos = p["pos"].int
        let old = before["players"][seat]
        let src = old.exists ? old["pos"].int : pos
        let u = ramp(progress, p["dropped"].flag ? 0.25 : 0, 0.63)
        let pt = CGPoint(x: x(src), y: y(src)).toward(CGPoint(x: x(pos), y: y(pos)), u)
        if p["alive"].flag || (old["alive"].flag && progress < 0.88) {
          Chibi(
            model: actor(i),
            pose: practice ? (p["dropped"].flag ? 3 : state["turn"].int % 2) : reaction(seat)
          )
          .frame(width: k * 1.04, height: k * 1.34).shadow(
            color: p["shield"].flag ? .purple : .white, radius: 3
          )
          .opacity(p["alive"].flag ? 1 : 1 - ramp(progress, 0.68, 0.88))
          .position(x: pt.x, y: pt.y - k * 0.16 - (src == pos ? 0 : k * 0.26 * sin(u * .pi)))
        }
      }
      Canvas { ctx, size in
        for e in events {
          let i = e["pos"].int
          let p = CGPoint(x: x(i), y: y(i))
          let tint = Color.seat(e["seat"].text)
          switch e["type"].text {
          case "burst":
            let u = ramp(progress, 0.46, 0.9)
            for cell in e["cells"].numbers {
              let to = CGPoint(x: x(cell), y: y(cell))
              let z = ramp(u, 0, 0.45)
              let pt = p.toward(to, z)
              ctx.ray(p, pt, .cyan.opacity(sin(u * .pi) * 0.8), k * 0.76)
              ctx.halo(pt, k * 0.59, .white.opacity(sin(u * .pi)))
            }
            ctx.burst(p, tint, radius: k * 1.75, time: u)
          case "guard", "pickup", "break", "ko", "plant":
            let drop = e["type"].text == "plant"
            let hue: Color =
              e["type"].text == "break" ? .orange : e["type"].text == "guard" ? .purple : tint
            ctx.burst(
              p, hue, radius: drop ? k : k * 1.5,
              time: drop ? ramp(progress, 0, 0.36) : ramp(progress, 0.54, 1))
          case "tide":
            let u = ramp(progress, 0.18, 0.8)
            let depth = Double(min(5, max(1, e["depth"].int)))
            ctx.stroke(
              Path(CGRect(origin: .zero, size: size).insetBy(dx: depth * k * u, dy: depth * k * u)),
              with: .color(.white.opacity(0.7 * sin(u * .pi))), lineWidth: k * 0.54)
          default: break
          }
        }
      }.allowsHitTesting(false)
    }.frame(width: w, height: h).background(Color.sand)
      .shadow(color: .white.opacity(0.7), radius: 4)
  }
}
