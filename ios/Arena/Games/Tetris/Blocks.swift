import SwiftUI

// Spectator only. The recorded board is authoritative after each transition.
struct BlocksView: View {
  static func title(_ n: Int) -> String {
    tr([2: "双人对决", 3: "三人混战", 4: "四人混战"][n] ?? "\(n) 人对决", "\(n) players")
  }
  let s: Spectator
  @Binding var focus: String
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
  private var seats: [String] { focus.isEmpty ? s.seats : [focus] }
  private var phase: BlockTurn.Phase { s.reducedMotion ? .settled : s.round.blocks?.phase ?? .settled }
  private var result: Bool {
    !s.state["result"].text.isEmpty
      && (s.round.blocks?.hasGarbage == true ? phase.arrived : phase != .falling)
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
      let bar: CGFloat = 44
      let slot = max(12, (g.size.height - bar) / CGFloat(rows))
      let wings = wide && seats.count == 2 && g.size.width >= 620
      let portraits = seats.count <= 2 && !wings && slot > 315
      let reserve: CGFloat = wings ? 38 : portraits ? min(226, slot * 0.32) + 82 : 85
      let width = focus.isEmpty
        ? max(12, min(stride - 15, (slot - reserve) / 2))
        : max(12, min(stride * 0.68, (slot - 10) / 2))
      VStack(spacing: 0) {
        header.frame(height: bar)
        ZStack {
          ForEach(Array(seats.enumerated()), id: \.element) { i, seat in
            let col = i % cols
            let row = i / cols
            let count = min(cols, seats.count - row * cols)
            let x = g.size.width / 2 + (CGFloat(col) - CGFloat(count - 1) / 2) * stride
            if let track = s.round.blocks?.lanes[seat] {
              lane(seat, track, slot: slot, width: width, stride: stride, wings: wings, portraits: portraits)
                .frame(width: stride, height: slot)
                .position(x: x, y: (CGFloat(row) + 0.5) * slot)
            }
          }
          if focus.isEmpty && !s.reducedMotion, let attacks = s.round.blocks?.attacks,
            !attacks.isEmpty, phase != .falling && phase != .settled
          {
            BlockMotion(s: s) { time in
              attack(attacks, time: time, cols: cols, slot: slot, stride: stride,
                width: width, portraits: portraits, wings: wings)
            }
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
      if focus.isEmpty {
        Text(Self.title(s.seats.count))
      } else {
        Button { focus = "" } label: {
          Label(tr("全局", "All boards"), systemImage: "square.grid.2x2")
            .foregroundStyle(Color.ice).frame(minHeight: 30).contentShape(Rectangle())
        }.accessibilityIdentifier("blocks-overview")
      }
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
                    cornerRadius: 1), with: .color(Color(rgb: BlockDrop.colors[id])))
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
          Image(systemName: "questionmark.circle").arenaTarget()
        }.accessibilityLabel(tr("对战规则", "Rules")).accessibilityIdentifier("blocks-rules")
        Button {
          present(.actions)
        } label: {
          Image(systemName: "sidebar.right").arenaTarget()
        }.accessibilityLabel(tr("AI 思考", "AI decisions")).accessibilityIdentifier("blocks-actions")
      }.font(.body).foregroundStyle(Color.dim)
    }.font(.footnote.weight(.medium)).lineLimit(1).minimumScaleFactor(0.85).padding(.horizontal, 12).background(Color.ink)
  }

  private func player(_ seat: String, _ index: Int, _ mood: DuelPortrait.Mood, _ line: String)
    -> some View
  {
    // The previous taunt remains on screen until lock. Don't speak it again
    // while the next piece is still falling.
    var cue = StageCue(mood: mood, line: mood == .thinking ? "" : line, turn: s.position,
      budget: result || s.live ? 2.8 : 0.63, flipped: index % 2 == 1)
    if phase != .falling, seats.count == 2, line.isEmpty, mood != .loss,
      let other = seats.first(where: { $0 != seat }),
      let heard = s.round.blocks?.lanes[other]?.player(at: phase)["taunt"].text, !heard.isEmpty
    {
      cue.exchange = .init(sight: CGPoint(x: 0.84, y: -0.05), heard: heard, addressed: true)
    }
    return StagePortrait(model: s.model(seat), index: index, cue: cue,
      playing: s.playing || result, speed: s.speed)
  }

  @ViewBuilder private func actor(
    _ seat: String, _ i: Int, _ mood: DuelPortrait.Mood, _ line: String, _ h: CGFloat
  ) -> some View {
    let talk = !line.isEmpty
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
      player(seat, i, mood, line)
        .frame(maxWidth: .infinity)
        .background {
          GeometryReader { bounds in
            RadialGradient(
              colors: [tint(seat).opacity(0.16), .clear], center: .center, startRadius: 0,
              endRadius: min(bounds.size.width, bounds.size.height) * 0.5)
          }
        }
        .mask(
          LinearGradient(
            colors: [.white, .white, .clear], startPoint: UnitPoint(x: 0.5, y: 0.76),
            endPoint: .bottom)
        )
        .modifier(BlockLift(s: s, enabled: s.directed && mood == .clear))
    }.frame(height: max(20, h))
  }

  private func lane(
    _ seat: String, _ track: BlockTurn.Lane, slot: CGFloat, width: CGFloat, stride: CGFloat, wings: Bool, portraits: Bool
  ) -> some View {
    let visible = track.player(at: phase)
    let clear = track.clear
    let garbage = track.garbage
    let cancel = track.canceled
    let won = result && s.state["winner"].text == seat
    let dead = !visible["alive"].flag && (result || s.state["result"].text.isEmpty)
    let side = s.seats.firstIndex(of: seat) ?? 0
    let mood: DuelPortrait.Mood = {
      if won { return .win }
      if dead || (result && !s.state["winner"].text.isEmpty) { return .loss }
      if phase == .falling { return .thinking }
      if garbage > 0 && phase.arrived { return .hit }
      if clear["garbage"].int > 0 { return .attack }
      if cancel > 0 { return .block }
      if clear.exists { return .clear }
      if visible["garbage_pending"].int > 0 { return .danger }
      return .idle
    }()
    let line = visible["taunt"].text
    let wing = max(0, stride - width - 14)
    let focused = !focus.isEmpty
    let rail = max(1, min(256, wing))
    let field = board(seat, visible, track, dead, width)
      .contentShape(Rectangle()).onTapGesture { focus = focus == seat ? "" : seat }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(focus.isEmpty ? tr("放大棋盘", "Enlarge board") + " " + seat : tr("全局", "All boards"))
      .accessibilityIdentifier("blocks-board-" + seat)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction { focus = focus == seat ? "" : seat }
    return HStack(spacing: focused ? 12 : 0) {
      if focused && !side.isMultiple(of: 2) { field }
      if wings && side == 0 { actor(seat, side, mood, line, slot - 6).frame(width: wing) }
      VStack(spacing: 0) {
        if focused {
          actor(seat, side, mood, line, max(30, min(slot - 158, rail * 1.42 + 36)))
        } else if portraits {
          actor(seat, side, mood, line, slot - 2 * width - 102)
        }
        Button {
          present(.history(seat))
        } label: {
          HStack(spacing: 5) {
            if !focused && !portraits && !wings {
              player(seat, side, mood, line).frame(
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
        Text("\(visible["score"].int)").font(
          .system(size: portraits ? 22 : 17, weight: .bold).monospacedDigit()
        )
        .contentTransition(.numericText(value: Double(visible["score"].int)))
        .animation(s.playing && !s.reducedMotion ? .easeOut(duration: 0.14 / s.speed) : nil,
          value: visible["score"].int)
        .accessibilityIdentifier("blocks-score-" + seat)
        .foregroundStyle(won ? Color.sand : .white).frame(height: portraits ? 35 : 23)
        if focus.isEmpty { field }
        let stacked = focused && slot > 300
        let stats = stacked ? AnyLayout(VStackLayout(spacing: 7)) : AnyLayout(HStackLayout(spacing: 3))
        stats {
          stat(tr("消行", "Lines"), visible["lines"].int)
          if !stacked { Spacer(minLength: 1) }
          stat(tr("攻击", "Sent"), visible["garbage_sent"].int)
          if !stacked { Spacer(minLength: 1) }
          stat(tr("连击", "Combo"), visible["combo"].int, true)
        }.frame(height: stacked ? 74 : portraits ? 31 : 24).lineLimit(1).minimumScaleFactor(0.55)
      }.frame(width: focused ? rail : wings ? width + 12 : stride - 14)
      if focused && side.isMultiple(of: 2) { field }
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
    _ seat: String, _ p: Field, _ track: BlockTurn.Lane, _ dead: Bool, _ width: CGFloat
  ) -> some View {
    let clear = track.clear
    let garbage = track.garbage
    let cancel = track.canceled
    let pending = result ? 0 : max(0, min(20, p["garbage_pending"].int))
    let accent = dead ? Color.gray : (garbage > 0 && phase == .incoming ? .red : tint(seat))
    let piece = p["alive"].flag && !result ? s.state["queue"][s.position].text : ""
    return BlockMotion(s: s) { t in
      let push = 1 - pow(1 - min(1, max(0, (t - 0.8) / 0.2)), 3)
      let shake = garbage > 0 ? sin(push * .pi * 5) * (1 - push) * 4.5 : 0
      let lock = sin(ramp(t, 0.56, 0.72) * .pi)
      let prior = t < 0.8 ? track.move?.grid : nil
      ZStack {
        BlockGrid(tint: accent).equatable()
        BlockStack(grid: prior ?? track.grid).equatable()
          .offset(y: prior == nil ? (1 - push) * Double(garbage) * width / 10 : 0)
        Canvas { ctx, size in
          BlockDrop.paint(
            &ctx, size: size, grid: track.grid, move: track.move, t: t,
            garbage: garbage, push: push, current: piece)
        }
      }
      .offset(x: shake, y: lock * width * 0.015)
    }.frame(width: width, height: width * 2).clipped()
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
        } else if clear.exists || garbage > 0 || pending > 0 {
          BlockMotion(s: s) { t in
            if t >= 0.56 && t < 0.88 && clear.exists {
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
      }
  }
  private func callout(_ title: String, _ color: Color) -> some View {
    Text(title).font(.caption.bold()).foregroundStyle(color).padding(6)
      .background(.black.opacity(0.86), in: Capsule()).overlay(Capsule().stroke(color.opacity(0.7)))
  }
  private func attack(
    _ attacks: [Field], time: Double, cols: Int, slot: CGFloat, stride: CGFloat, width: CGFloat, portraits: Bool, wings: Bool
  ) -> some View {
    let phase = min(1, max(0, (time - 0.56) / 0.36))
    let t = 1 - pow(1 - phase, 3)
    return Canvas { ctx, size in
      guard phase > 0 && time < 0.95 else { return }
      func point(_ i: Int) -> CGPoint {
        let col = i % cols
        let row = i / cols
        let count = min(cols, seats.count - row * cols)
        let dx = wings ? width + 14 : stride
        return CGPoint(
          x: size.width / 2 + (CGFloat(col) - CGFloat(count - 1) / 2) * dx,
          y: CGFloat(row) * slot + (portraits ? slot - 31 - width : slot / 2 + 14))
      }
      for e in attacks {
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

// Keep high-frequency observation inside the animated layers. The scores,
// portraits and controls depend only on the turn and discrete phase changes.
private struct BlockMotion<Content: View>: View {
  let s: Spectator
  @ViewBuilder let content: (Double) -> Content

  var body: some View { content(s.progress) }
}

private struct BlockLift: ViewModifier {
  let s: Spectator
  let enabled: Bool
  func body(content: Content) -> some View {
    content.offset(y: enabled ? -6 * sin(ramp(s.progress, 0.56, 1) * .pi) : 0)
  }
}
