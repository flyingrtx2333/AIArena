import SwiftUI

// A cutaway may only use decisions that have already landed in this perspective.
struct CouncilDecision {
  let day: Int
  let phase, headline, result, reason, fact: String
  let night, speaking: Bool
  let opponent: CouncilScene.Member?
  let mood: DuelPortrait.Mood
  init(_ scene: CouncilScene, _ member: CouncilScene.Member, index: Int?, automatic: Bool = false) {
    if automatic && scene.beat.kind == .tally {
      let cue = scene.beat
      day = cue.day
      phase = cue.title == "竞选结果" ? "警长竞选" : "放逐投票"
      night = false
      speaking = false
      opponent = nil
      result = ""
      headline = gameText(cue.outcome == "放逐出局" ? "被放逐" : cue.outcome)
      mood = member.alive ? .idle : .loss
      reason =
        scene.lines.last { r in
          r["type"].text == "speech" && r["seat"].text == member.id && r["day"].int == cue.day
        }?["text"].text ?? ""
      let voters = scene.votes.filter { $0.to == member.id }.map {
        scene.name($0.from) + ($0.weight > 1 ? " ×1.5" : "")
      }
      fact = scene.tally(member.id) + "   " + voters.joined(separator: CouncilText.separator)
      return
    }
    guard let index, scene.lines.indices.contains(index) else {
      day = scene.beat.day
      phase = "席位"
      headline = member.name
      result = member.cause
      reason = gameText("暂无记录")
      fact = ""
      night = !scene.isDay
      speaking = false
      mood = member.alive ? .idle : .loss
      opponent = nil
      return
    }
    let row = scene.lines[index]
    let earlier = scene.lines.prefix(index)
    let kind = row["type"].text
    let text = row["text"].text
    let reply = row["reply_to"].text
    let target = reply.isEmpty ? row["target"].text : reply
    let name = scene.name(target)
    day = max(1, row["day"].int)
    night = ["seer", "wolf_chat", "witch", "whisper"].contains(kind)
    speaking = ["speech", "farewell", "whisper"].contains(kind)
    opponent = kind == "speech" && target != member.id ? scene.person(target) : nil
    phase =
      [
        "seer": "预言家查验", "speech": row["campaign"].flag ? "竞选发言" : "白天发言",
        "farewell": "出局遗言", "witch": "女巫用药", "hunter": "猎人开枪",
      ][kind] ?? CouncilNode.names[kind] ?? "行动"
    switch kind {
    case "speech": headline = target.isEmpty ? "" : (reply.isEmpty ? tr("质疑 ", "Challenges ") : tr("回应 ", "Replies to ")) + name
    case "farewell": headline = gameText("遗言")
    case "seer": headline = tr("查验 ", "Checked ") + name
    case "vote", "election_vote": headline = target.isEmpty ? gameText("弃票") : tr("投给 ", "Voted for ") + name
    case "wolf_chat":
      headline = target.isEmpty ? gameText("空刀") : (CouncilNode.finalKnife(row) ? tr("袭击 ", "Attacks ") : tr("提议 ", "Proposes ")) + name
    case "whisper": headline = gameText("密议")
    case "witch":
      headline = target.isEmpty ? gameText("未使用药水") : (CouncilNode.usedPoison(row) ? tr("下毒 ", "Poisoned ") : tr("救助 ", "Saved ")) + name
    case "hunter": headline = target.isEmpty ? gameText("未开枪") : tr("开枪 ", "Shot ") + name
    default: headline = scene.entry(row, includeNote: false)
    }
    result = kind == "seer" ? CouncilText.inspection(row) : ""
    mood = kind == "farewell" ? .loss : speaking ? .speaking : kind == "wolf_chat" ? .attack : .idle
    reason = speaking ? text : CouncilText.note(text)
    if let vote = earlier.last(where: {
      $0["type"].text == "vote" && $0["seat"].text == target && !$0["target"].text.isEmpty
    }) {
      fact = CouncilText.round(max(1, vote["day"].int), night: false)
        + tr("投票   ", " vote   ") + "\(name) → \(scene.name(vote["target"].text))"
    } else if let check = earlier.last(where: {
      $0["type"].text == "seer" && $0["seat"].text == member.id
    }) {
      fact = CouncilText.round(max(1, check["day"].int), night: true) + "   " + scene.entry(check, includeNote: false)
    } else {
      fact = ""
    }
  }
}

// Once the table returns, taps belong to the seats even while the previous
// close-up is still fading out.
struct CouncilFocusTransition: Transition {
  var scale: CGFloat = 1

  func body(content: Content, phase: TransitionPhase) -> some View {
    content
      .opacity(phase.isIdentity ? 1 : 0)
      .scaleEffect(phase.isIdentity ? 1 : scale)
      .allowsHitTesting(phase.isIdentity)
  }
}

struct CouncilFocus: View {
  let scene: CouncilScene
  let member: CouncilScene.Member
  let manual: Bool
  let playing: Bool
  var speed = 1.0
  var thinkingSince: Date?
  let close: () -> Void
  let switchSeat: (Int) -> Void
  let details: () -> Void
  @State private var offset = 0

  var body: some View {
    let rows = scene.lines.indices.filter {
      scene.lines[$0]["seat"].text == member.id
        && CouncilNode.names[scene.lines[$0]["type"].text] != nil
    }
    let item = CouncilDecision(scene, member, index: rows.dropLast(offset).last, automatic: !manual)
    let tint =
      !manual && scene.beat.kind == .tally
      ? Color(rgb: 0xffaa8c) : item.night ? Color(rgb: 0x95d4ff) : Color.sand
    GeometryReader { g in
      let h = g.size.height
      let w = g.size.width
      let pair = !manual && item.opponent != nil && h >= w * 0.78
      let radius = min(w, h) * (pair ? 0.18 : 0.26)
      let x = w * (pair ? 0.23 : member.human ? 0.22 : 0.205)
      let y = h * (pair ? 0.24 : 0.42)
      ZStack(alignment: .topLeading) {
        Color(rgb: 0x080b17)
        Image(uiImage: UIImage(named: "hall.webp") ?? UIImage()).resizable().scaledToFill()
          .frame(width: w, height: h).blur(radius: 11).opacity(0.22)
        EllipticalGradient(
          colors: [tint.opacity(0.48), tint.opacity(0.17), .clear],
          center: UnitPoint(x: x / w, y: 0.49), startRadiusFraction: 0, endRadiusFraction: 0.37)
        if pair {
          RadialGradient(
            colors: [.red.opacity(0.19), .clear], center: UnitPoint(x: 0.84, y: 0.53),
            startRadius: 0, endRadius: w * 0.53)
        }
        dial(tint).frame(width: radius * 2, height: radius * 2).position(x: x, y: y)
        if pair, let other = item.opponent {
          actor(member, item, main: true, paired: true).frame(width: w * 0.39, height: h * 0.42)
            .position(x: x, y: h * 0.26)
          actor(other, item, main: false, paired: true).frame(width: w * 0.42, height: h * 0.48)
            .position(x: w * 0.79, y: h * 0.295)
          identity(tint).frame(width: w * 0.54, height: h * 0.46, alignment: .bottomLeading)
            .padding(.leading, w * 0.052)
          Text(other.name).font(.system(size: 16, weight: .semibold, design: .serif))
            .padding(.trailing, 7).overlay(alignment: .trailing) {
              Rectangle().fill(Color.red.opacity(0.75)).frame(width: 3)
            }
            .frame(width: w * 0.94, height: h * 0.46, alignment: .bottomTrailing)
          copy(item, tint, compact: h < 345, pair: true, limit: h * 0.46)
            .frame(width: w * 0.88, alignment: .leading).offset(x: w * 0.06, y: h * 0.49)
        } else {
          actor(member, item, main: true, paired: false)
            .frame(width: w * (member.human ? 0.39 : 0.51), height: h * 0.73)
            .position(x: x, y: member.human ? y : h * 0.505)
          identity(tint).frame(width: w * 0.39, height: h * 0.93, alignment: .bottomLeading)
            .padding(.leading, w * 0.036)
          copy(item, tint, compact: h < 345, pair: false, limit: max(85, h - (manual ? 118 : 80)))
            .frame(width: w * 0.51, height: h - (manual ? 22 : 0), alignment: .leading)
            .offset(x: w * 0.46)
        }
        HStack(spacing: 4) {
          if manual && rows.count > 1 {
            control("chevron.left", tr("上次决策", "Previous decision"), "council-previous") { offset += 1 }.disabled(
              offset >= rows.count - 1)
            Text(tr("决策 ", "Decision ") + "\(rows.count-offset) / \(rows.count)").font(.caption.monospacedDigit())
              .foregroundStyle(tint)
            control("chevron.right", tr("下次决策", "Next decision"), "council-next") { offset -= 1 }.disabled(offset == 0)
          }
          Spacer()
          control("xmark", tr("返回圆桌", "Back to table"), "council-focus-close", close)
        }.padding(.horizontal, 10).padding(.top, 6)
        if manual {
          HStack(spacing: 6) {
            control("chevron.left", tr("上一席", "Previous seat"), "council-prev-seat") { switchSeat(-1) }
            control("chevron.right", tr("下一席", "Next seat"), "council-next-seat") { switchSeat(1) }
            Button(gameText("席位详情"), action: details).font(.caption.bold()).buttonStyle(.bordered)
              .accessibilityIdentifier("council-details")
          }.frame(width: w * 0.53, height: h * 0.945, alignment: .bottomLeading).offset(x: w * 0.46)
        }
      }.frame(width: w, height: h).clipped().foregroundStyle(Color(rgb: 0xfff4df))
    }
  }

  private func control(
    _ icon: String, _ label: String, _ id: String, _ action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      Image(systemName: icon).font(.system(size: 13, weight: .semibold)).frame(
        width: 29, height: 29
      )
      .background(.black.opacity(0.4), in: Circle()).overlay(Circle().stroke(.white.opacity(0.24)))
      .arenaTarget()
    }.accessibilityLabel(gameText(label)).accessibilityIdentifier(id)
  }
  private func actor(_ p: CouncilScene.Member, _ item: CouncilDecision, main: Bool, paired: Bool)
    -> some View
  {
    let thinking = scene.thinkingSeat == p.id
    let cue = StageCue(mood: thinking ? .thinking : main ? item.mood : .idle,
      line: main && item.speaking && !thinking ? item.reason : "", turn: scene.beat.cutoff,
      budget: max(0.5, scene.beat.duration - scene.beat.cueTime - 0.25), flipped: !main,
      exchange: paired ? scene.exchange(for: p, closeUp: true) : nil)
    return p.portrait(index: scene.people.firstIndex { $0.id == p.id } ?? 0,
      cue: cue, playing: playing, speed: speed)
      .mask(
        LinearGradient(
          colors: [.white, .white, .white, .white, p.human ? .white : .clear],
          startPoint: .top, endPoint: .bottom)
      )
      .shadow(color: .black.opacity(0.6), radius: 9, y: 5)
  }
  private func identity(_ tint: Color) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      if scene.thinkingSeat == member.id, let thinkingSince {
        ThinkingPulseBadge(startedAt: thinkingSince.timeIntervalSince1970, compact: true, cool: true)
          .accessibilityIdentifier("focus-thinking-" + member.id)
      }
      HStack(spacing: 5) {
        Text(member.name).font(.system(size: 19, weight: .semibold, design: .serif))
        if !member.role.isEmpty {
          Text(gameText(member.role)).font(.system(size: 12, weight: .bold)).foregroundStyle(tint)
            .padding(3).background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 4))
            .overlay(RoundedRectangle(cornerRadius: 4).stroke(tint.opacity(0.45)))
        }
      }.lineLimit(1).minimumScaleFactor(0.63)
      if !member.human && !member.reserved,
        Hub.shortName(member.model).caseInsensitiveCompare(member.name) != .orderedSame {
        Text(Hub.shortName(member.model)).font(.system(size: 11, design: .monospaced))
          .lineLimit(2).minimumScaleFactor(0.78).foregroundStyle(.white.opacity(0.8))
      }
    }.shadow(color: .black, radius: 2).padding(.leading, 8)
      .overlay(alignment: .leading) { Rectangle().fill(tint).frame(width: 3) }
  }
  private func copy(
    _ item: CouncilDecision, _ tint: Color, compact: Bool, pair: Bool, limit: CGFloat
  ) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: compact ? 5 : 9) {
        HStack(spacing: 4) {
          Image(systemName: item.night ? "moon.stars" : "sun.max")
          Text(CouncilText.round(item.day, night: item.night) + "  ─  " + gameText(item.phase))
            .accessibilityLabel(manual ? gameText(item.phase) : scene.heading).accessibilityIdentifier(
              "council-phase")
        }.font(.system(size: 12, weight: .semibold)).foregroundStyle(tint).lineLimit(1)
          .minimumScaleFactor(0.74)
        if !item.headline.isEmpty {
          HStack(spacing: 6) {
            Text(item.headline).font(
              .system(size: compact ? 18 : 21, weight: .semibold, design: .serif)
            )
            .accessibilityLabel(manual ? item.headline : scene.path).accessibilityIdentifier(
              "council-action")
            if !item.result.isEmpty {
              let color = item.result == "好人" ? Color.mint : Color(rgb: 0xff9187)
              Text(gameText(item.result)).font(.caption.bold()).foregroundStyle(color).padding(3)
                .overlay(RoundedRectangle(cornerRadius: 4).stroke(color))
            }
          }.lineLimit(1).minimumScaleFactor(0.61)
        }
        Divider().overlay(.white.opacity(0.13))
        if !item.reason.isEmpty {
          if !pair && !item.speaking && item.phase != "席位" {
            Text(!manual && scene.beat.kind == .tally ? tr("本轮发言", "This round") : tr("决策理由", "Reason"))
              .foregroundStyle(tint).font(.caption.bold())
          }
          Text(item.reason).font(.system(size: compact ? 14 : 16, design: .default)).lineSpacing(4)
            .accessibilityLabel(
              manual || scene.beat.kind == .tally || scene.narration.isEmpty
                ? item.reason : scene.narration
            )
            .accessibilityIdentifier("council-narration")
        }
        if !item.fact.isEmpty {
          Text(item.fact).font(.caption).foregroundStyle(Color(rgb: 0xd6d6e3)).padding(.leading, 8)
            .overlay(alignment: .leading) { Rectangle().fill(tint).frame(width: 2) }
            .accessibilityIdentifier("council-fact")
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
    }.scrollBounceBehavior(.basedOnSize).frame(maxHeight: limit).fixedSize(
      horizontal: false, vertical: true)
      .id(offset)
  }
  private func dial(_ tint: Color) -> some View {
    Canvas { ctx, size in
      let r = size.width / 2
      ctx.translateBy(x: r, y: r)
      for d in [r, r - 5] {
        ctx.stroke(
          Path(ellipseIn: CGRect(x: -d, y: -d, width: 2 * d, height: 2 * d)),
          with: .color(tint.opacity(0.36)), lineWidth: 1)
      }
      for i in 0..<96 {
        let major = i % 8 == 0
        ctx.fill(
          Path(CGRect(x: 0, y: 6 - r, width: major ? 1.6 : 0.7, height: major ? 7 : 3)),
          with: .color(tint.opacity(0.48)))
        ctx.rotate(by: .degrees(3.75))
      }
    }.mask(LinearGradient(colors: [.white, .clear], startPoint: .top, endPoint: .bottom))
  }
}
