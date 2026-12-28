import SwiftUI

// Spectator only. The recorded board is authoritative after each transition.
struct BlocksView: View {
  static func title(_ n: Int) -> String {
    tr([2: "双人对决", 3: "三人混战", 4: "四人混战"][n] ?? "\(n) 人对决", "\(n) players")
  }
  let s: Spectator
  @State private var focus = ""
  private enum Panel: Identifiable {
    case rules, actions
    case history(String)
    var id: String {
      switch self {
      case .rules: "rules"
      case .actions: "actions"
      case .history(let seat): seat
      }
    }
  }
  @State private var panel: Panel?
  @State private var resume = false
  let colors = [0, 0x22d3ee, 0xfacc15, 0xc084fc, 0x4ade80, 0xfb7185, 0x60a5fa, 0xfb923c, 0x64748b]
  private var seats: [String] { focus.isEmpty ? s.seats : [focus] }
  private var result: Bool {
    !s.state["result"].text.isEmpty
      && s.progress >= (s.round.events.contains { $0["type"].text == "garbage_in" } ? 0.8 : 0.56)
  }
  private func tint(_ seat: String) -> Color {
    Color(rgb: ["A": 0x4bd4ff, "B": 0xff8068, "C": 0xb094ff, "D": 0x4ee4b1][seat] ?? 0x4bd4ff)
  }
  private var outcome: String {
    let winner = s.state["winner"].text
    let raw = s.state["result"].text
    guard !winner.isEmpty, raw.hasPrefix(winner) else { return gameText(raw) }
    let name = DuelCast.title(s.model(winner), seat: winner, players: s.seats.map(s.model))
    return tr(
      name + raw.dropFirst(winner.count).trimmingCharacters(in: .whitespaces), name + " wins")
  }
  var body: some View {
    GeometryReader { g in
      let wide = g.size.width > g.size.height * 1.2
      let rows = seats.count > 2 && !wide ? 2 : 1
      let cols = max(1, (seats.count + rows - 1) / rows)
      let stride = max(15, (g.size.width - 14) / CGFloat(cols))
      let bar: CGFloat = wide ? 29 : 37
      let slot = max(12, (g.size.height - bar) / CGFloat(rows))
      let wings = wide && seats.count == 2 && g.size.width >= 620
      let portraits = seats.count <= 2 && !wings && slot > 315
      let reserve: CGFloat = wings ? 38 : portraits ? min(226, slot * 0.32) + 82 : 85
      let width = max(12, min(stride - 15, (slot - reserve) / 2))
      VStack(spacing: 0) {
        header.frame(height: bar)
        ZStack {
          ForEach(Array(seats.enumerated()), id: \.element) { i, seat in
            let col = i % cols
            let row = i / cols
            let count = min(cols, seats.count - row * cols)
            let x = g.size.width / 2 + (CGFloat(col) - CGFloat(count - 1) / 2) * stride
            lane(seat, slot: slot, width: width, stride: stride, wings: wings, portraits: portraits)
              .frame(width: stride, height: slot)
              .position(x: x, y: (CGFloat(row) + 0.5) * slot)
          }
          if focus.isEmpty && !s.reducedMotion {
            attack(
              cols: cols, slot: slot, stride: stride, width: width, portraits: portraits,
              wings: wings)
          }
        }
      }
    }
    .background(Color(rgb: 0x060609))
    .sheet(
      item: $panel,
      onDismiss: {
        guard panel == nil else { return }
        if resume && !s.suspended && !s.error { s.playing = true }
        resume = false
      }
    ) { pane in
      switch pane {
      case .rules: BlockRules().presentationDetents([.medium, .large])
      case .actions:
        BlockActions(s: s) { seat in panel = .history(seat) }
          .presentationDetents(s.seats.count > 2 ? [.large] : [.medium, .large])
      case .history(let seat):
        if let m = s.match {
          DuelLog(
            game: .tetris, match: m.id, model: s.model(seat), seat: seat, turn: s.position,
            plan: s.state["players"][seat]["plan"].text
          ) { turn in
            resume = false
            s.seek(turn)
          }
        }
      }
    }
  }
  private func present(_ pane: Panel) {
    resume = s.playing
    s.playing = false
    panel = pane
  }
  private var header: some View {
    HStack(spacing: 8) {
      Text(Self.title(s.seats.count))
      Spacer(minLength: 2)
      if result {
        Label(outcome, systemImage: "trophy").foregroundStyle(Color.sand)
          .accessibilityIdentifier("blocks-result")
      } else if s.state["result"].text.isEmpty {
        let q = BlockDrop.upcoming(s.state)
        if q.isEmpty {
          Text(tr("最后一块", "Last piece")).foregroundStyle(Color.dim).accessibilityIdentifier(
            "blocks-last")
        } else {
          ForEach(Array(q.enumerated()), id: \.offset) { _, key in
            Canvas { ctx, _ in
              let id = BlockDrop.pieces.firstIndex(of: key) ?? 0
              for c in BlockDrop.rotations[key][0].rows.map(\.numbers) where c.count == 2 {
                ctx.fill(
                  Path(
                    roundedRect: CGRect(x: c[0] * 6, y: c[1] * 6, width: 5, height: 5),
                    cornerRadius: 1), with: .color(Color(rgb: colors[id])))
              }
            }.frame(width: 23, height: 13)
          }
        }
      }
      Spacer(minLength: 2)
      HStack(spacing: 0) {
        Button {
          present(.rules)
        } label: {
          Image(systemName: "questionmark.circle").frame(width: 32, height: 30)
        }.accessibilityLabel(tr("对战规则", "Rules")).accessibilityIdentifier("blocks-rules")
        Button {
          present(.actions)
        } label: {
          Image(systemName: "sidebar.right").frame(width: 32, height: 30)
        }.accessibilityLabel(tr("AI 思考", "AI decisions")).accessibilityIdentifier("blocks-actions")
      }.font(.system(size: 15))
    }.font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.65).padding(.horizontal, 12)
  }

  @ViewBuilder private func actor(
    _ seat: String, _ i: Int, _ mood: DuelPortrait.Mood, _ line: String, _ h: CGFloat
  ) -> some View {
    let talk = !line.isEmpty
    let lift: CGFloat = s.directed && mood == .clear ? -6 * sin(ramp(s.progress, 0.56, 1) * .pi) : 0
    VStack(spacing: 0) {
      ZStack(alignment: .bottom) {
        if talk {
          Text(line).font(.system(size: 12, weight: .semibold)).foregroundStyle(
            Color(rgb: 0x11172c)
          )
          .lineLimit(2).minimumScaleFactor(0.78).multilineTextAlignment(.center)
          .padding(.horizontal, 9).padding(.vertical, 5)
          .background(Color(rgb: 0xf6f8ff), in: RoundedRectangle(cornerRadius: 10))
          .background(alignment: .bottom) {
            Rectangle().fill(Color(rgb: 0xf6f8ff)).frame(width: 10, height: 10).rotationEffect(
              .degrees(45)
            ).offset(y: 4)
          }
        }
      }.frame(height: min(36, h * 0.26)).padding(.bottom, 5)
      DuelPortrait(
        model: s.model(seat), index: i, mood: mood, talking: talk,
        active: s.playing || s.round.complete
      )
      .background(
        RadialGradient(
          colors: [tint(seat).opacity(0.16), .clear], center: .center, startRadius: 0,
          endRadius: h * 0.49)
      )
      .mask(
        LinearGradient(
          colors: [.white, .white, .clear], startPoint: UnitPoint(x: 0.5, y: 0.76),
          endPoint: .bottom)
      )
      .offset(y: lift)
    }.frame(height: max(20, h))
  }

  private func lane(
    _ seat: String, slot: CGFloat, width: CGFloat, stride: CGFloat, wings: Bool, portraits: Bool
  ) -> some View {
    let t = s.progress
    let p = s.state["players"][seat]
    let before = s.round.before["players"][seat]
    let events = s.round.events.filter { $0["seat"].text == seat }
    let clear = events.first { $0["type"].text == "clear" } ?? Field()
    let garbage = min(
      20, max(0, events.first { $0["type"].text == "garbage_in" }?["count"].int ?? 0))
    let cancel = BlockDrop.canceled(before, clear)
    let settled = t >= 0.56 || !before.exists
    let visible = settled ? p : before
    let won = result && s.state["winner"].text == seat
    let dead = !visible["alive"].flag && (result || s.state["result"].text.isEmpty)
    let side = s.seats.firstIndex(of: seat) ?? 0
    let mood: DuelPortrait.Mood = {
      if won { return .win }
      if dead || (result && !s.state["winner"].text.isEmpty) { return .loss }
      if !settled { return .thinking }
      if garbage > 0 && t >= 0.8 { return .hit }
      if clear["garbage"].int > 0 { return .attack }
      if cancel > 0 { return .block }
      if clear.exists { return .clear }
      if p["garbage_pending"].int > 0 { return .danger }
      return .idle
    }()
    let line = visible["taunt"].text
    let wing = max(0, stride - width - 14)
    return HStack(spacing: 0) {
      if wings && side == 0 { actor(seat, side, mood, line, slot - 6).frame(width: wing) }
      VStack(spacing: 0) {
        if portraits { actor(seat, side, mood, line, slot - 2 * width - 102) }
        Button {
          present(.history(seat))
        } label: {
          HStack(spacing: 5) {
            if s.seats.count > 2 {
              DuelPortrait(model: s.model(seat), index: side, mood: mood).frame(
                width: 28, height: 38
              ).frame(height: 28, alignment: .top).clipped()
            } else {
              DuelLogo(model: s.model(seat)).frame(
                width: portraits ? 26 : 18, height: portraits ? 26 : 18)
            }
            Text(Hub.shortName(s.model(seat))).font(
              .system(size: portraits ? 16 : 13, weight: .semibold))
          }.lineLimit(1).minimumScaleFactor(0.56).frame(maxWidth: .infinity).frame(
            height: portraits ? 36 : 29)
        }.accessibilityIdentifier("blocks-log-" + seat).accessibilityHint(tr("思考记录", "History"))
        Text("\(p["score"].int)").font(
          .system(size: portraits ? 22 : 17, weight: .bold).monospacedDigit()
        )
        .foregroundStyle(won ? Color.sand : .white).frame(height: portraits ? 35 : 23)
        board(seat, p, before, events, clear, garbage, cancel, dead, width)
          .contentShape(Rectangle()).onTapGesture { focus = focus == seat ? "" : seat }
        HStack(spacing: 3) {
          stat(tr("消行", "Lines"), p["lines"].int)
          Spacer(minLength: 1)
          stat(tr("攻击", "Sent"), p["garbage_sent"].int)
          Spacer(minLength: 1)
          stat(tr("连击", "Combo"), p["combo"].int, true)
        }.frame(height: portraits ? 31 : 24).lineLimit(1).minimumScaleFactor(0.55)
      }.frame(width: wings ? width + 12 : stride - 14)
      if wings && side == 1 { actor(seat, side, mood, line, slot - 6).frame(width: wing) }
    }
  }

  func stat(_ title: String, _ value: Int, _ combo: Bool = false) -> some View {
    HStack(spacing: 3) {
      Text(title).foregroundStyle(Color.dim).font(.system(size: 11))
      Text("\(value)").font(.system(size: 13, weight: .bold)).foregroundStyle(
        combo && value >= 2 ? Color(rgb: 0xff8068) : .white)
    }
  }

  private func board(
    _ seat: String, _ p: Field, _ prior: Field, _ events: [Field], _ clear: Field, _ garbage: Int,
    _ cancel: Int, _ dead: Bool, _ width: CGFloat
  ) -> some View {
    let grid = p["board"].rows.map(\.numbers)
    let t = s.progress
    let pending = !s.state["result"].text.isEmpty ? 0 : max(0, min(20, p["garbage_pending"].int))
    let accent = dead ? Color.gray : (garbage > 0 && t >= 0.8 && t < 1 ? .red : tint(seat))
    let piece = p["alive"].flag && !result ? s.state["queue"][s.position].text : ""
    let move = events.first { $0["type"].text == "place" }.flatMap {
      BlockDrop(prior["board"].rows.map(\.numbers), $0)
    }
    return Canvas { ctx, size in
      BlockDrop.paint(
        &ctx, size: size, grid: grid, move: move, colors: colors, tint: accent, t: t,
        garbage: garbage, current: piece)
    }.frame(width: width, height: width * 2)
      .background(
        LinearGradient(
          colors: [accent.opacity(0.09), accent.opacity(0.025)], startPoint: .top, endPoint: .bottom
        )
      )
      .overlay(Rectangle().stroke(accent.opacity(0.4), lineWidth: 0.75))
      .overlay {
        Canvas { ctx, size in
          for i in [0.0, 1.0] {
            for j in [0.0, 1.0] {
              let a = CGPoint(x: size.width * i, y: size.height * j)
              ctx.halo(a, 15, accent.opacity(0.5))
              ctx.ray(a, a.shifted(i == 0 ? 9 : -9, 0), accent, 1.4)
              ctx.ray(a, a.shifted(0, j == 0 ? 9 : -9), accent, 1.4)
            }
          }
        }.allowsHitTesting(false)
      }
      .overlay(alignment: .bottomLeading) {
        if pending > 0 {
          Rectangle().fill(.red).frame(width: 3, height: CGFloat(pending) * width / 10).offset(
            x: -6)
        }
      }
      .overlay {
        if dead {
          ZStack {
            Color.black.opacity(0.74)
            VStack {
              Text("K.O.").font(.title.bold()).foregroundStyle(.red)
              Text(tr("第 \(p["ko_turn"].int) 回合", "Turn \(p["ko_turn"].int)")).font(.caption)
            }
          }
        } else if t >= 0.56 && t < 0.88 && clear.exists {
          VStack(spacing: 3) {
            let n = clear["lines"].int
            let combo = clear["combo"].int
            let title = ["", "单消", "双消!", "三连消!!", "四连消！"][min(4, max(0, n))]
            callout(
              tr(title, "\(n) lines") + (combo >= 2 ? " ×\(combo)" + tr("连", "") : ""),
              n == 4 ? .yellow : .cyan)
            if cancel > 0 { callout(tr("抵消 \(cancel) 行", "Blocked \(cancel)"), .green) }
          }.offset(y: -width * 0.24 - 22 * ramp(t, 0.56, 0.88))
        } else if garbage > 0 && t >= 0.78 && t < 1 {
          callout(tr("干扰 +\(garbage) 行", "Incoming +\(garbage)"), .red).offset(
            y: width * 0.44 - 16 * ramp(t, 0.78, 1))
        } else if pending > 0 && t >= 1 {
          callout(tr("待压 +\(pending)", "Pending +\(pending)"), .orange)
        }
      }
  }
  private func callout(_ title: String, _ color: Color) -> some View {
    Text(title).font(.caption.bold()).foregroundStyle(color).padding(6)
      .background(.black.opacity(0.86), in: Capsule()).overlay(Capsule().stroke(color.opacity(0.7)))
  }
  private func attack(
    cols: Int, slot: CGFloat, stride: CGFloat, width: CGFloat, portraits: Bool, wings: Bool
  ) -> some View {
    let phase = min(1, max(0, (s.progress - 0.56) / 0.36))
    let t = 1 - pow(1 - phase, 3)
    return Canvas { ctx, size in
      guard phase > 0 && s.progress < 0.95 else { return }
      func point(_ i: Int) -> CGPoint {
        let col = i % cols
        let row = i / cols
        let count = min(cols, seats.count - row * cols)
        let dx = wings ? width + 14 : stride
        return CGPoint(
          x: size.width / 2 + (CGFloat(col) - CGFloat(count - 1) / 2) * dx,
          y: CGFloat(row) * slot + (portraits ? slot - 31 - width : slot / 2 + 14))
      }
      for e in s.round.events where e["type"].text == "clear" && e["garbage"].int > 0 {
        guard let a = seats.firstIndex(of: e["seat"].text),
          let b = seats.firstIndex(of: e["target"].text)
        else { continue }
        let from = point(a)
        let to = point(b).shifted(-width * 0.5 + 8, width - 18)
        let mid = CGPoint(x: (from.x + to.x) / 2, y: min(from.y, to.y) - min(96, width * 0.6))
        let p = from.toward(mid, t).toward(mid.toward(to, t), t)
        var arc = Path()
        arc.move(to: from)
        arc.addQuadCurve(to: to, control: mid)
        ctx.stroke(arc, with: .color(.orange.opacity(max(0.15, (1 - phase) * 0.78))), lineWidth: 3)
        ctx.halo(p, 19, .yellow)
        ctx.fill(
          Path(ellipseIn: CGRect(x: p.x - 6, y: p.y - 6, width: 12, height: 12)),
          with: .color(Color.sand))
        // Leave room for the clear/combo popup above the source board during launch.
        let distance = abs(p.x - from.x)
        let lead = min(1, max(0, (abs(to.x - from.x) - 70) / 20)) * max(0, 78 - distance)
        let x = p.x + (to.x < from.x ? -lead : lead)
        let badge = CGRect(
          x: min(size.width - 58, max(2, x - 28)), y: p.y - 24, width: 56, height: 20)
        let background = Path(roundedRect: badge, cornerRadius: 10)
        ctx.fill(background, with: .color(Color(rgb: 0x0f172a).opacity(0.94)))
        ctx.stroke(background, with: .color(Color(rgb: 0xfbbf24)), lineWidth: 1.2)
        ctx.draw(
          Text(tr("攻击", "Attack") + " +\(e["garbage"].int)").font(.caption.bold()).foregroundColor(
            .yellow), at: CGPoint(x: badge.midX, y: badge.midY))
      }
    }.allowsHitTesting(false)
  }
}
