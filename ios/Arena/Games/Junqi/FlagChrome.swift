import SwiftUI

struct FlagBackdrop: View {
  var body: some View {
    ZStack {
      LinearGradient(
        colors: [Color(rgb: 0x152764), Color(rgb: 0x182c69), Color(rgb: 0x272366)],
        startPoint: .topLeading, endPoint: .bottomTrailing
      )
      RadialGradient(
        colors: [Color(rgb: 0x4669b1).opacity(0.95), Color(rgb: 0x28458b).opacity(0.75), .clear],
        center: UnitPoint(x: 0.36, y: 0.42), startRadius: 8, endRadius: 360
      )
      RadialGradient(
        colors: [Color(rgb: 0x259fea).opacity(0.24), .clear],
        center: UnitPoint(x: 0.07, y: 0.98), startRadius: 4, endRadius: 260
      )
      Canvas { c, size in
        for i in 0..<60 {
          let p = CGPoint(
            x: size.width * Double((43 * i + 5) % 101) / 101,
            y: size.height * Double((i * 73 + 9) % 103) / 103)
          c.fill(
            FlagArt.star(p, i % 7 == 0 ? 4.8 : 1.7, 4, 0.32),
            with: .color(.white.opacity(0.34)))
        }
      }
      .allowsHitTesting(false)
    }
    .ignoresSafeArea()
  }
}

struct FlagSealBadge: View {
  var text = "四暗"
  var body: some View {
    Text(gameText(text))
      .font(.system(size: 11, weight: .bold))
      .foregroundStyle(Color(rgb: 0xbdeaff))
      .padding(.horizontal, 7)
      .padding(.vertical, 3)
      .background(Color(rgb: 0x4a94fa).opacity(0.22), in: RoundedRectangle(cornerRadius: 7))
      .overlay(RoundedRectangle(cornerRadius: 7).stroke(Color(rgb: 0x7fbcff).opacity(0.34), lineWidth: 1))
  }
}

struct FlagHeaderPill<Content: View>: View {
  @ViewBuilder let content: () -> Content
  var body: some View {
    content()
      .font(.system(size: 13, weight: .semibold))
      .foregroundStyle(.white)
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
      .frame(minWidth: 36, minHeight: 36)
      .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
      .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white.opacity(0.22), lineWidth: 1))
  }
}

struct FlagHeaderBar<Trailing: View>: View {
  var title = "四国军棋"
  var backLabel = tr("返回", "Back")
  var backID: String?
  let onBack: () -> Void
  @ViewBuilder let trailing: () -> Trailing

  var body: some View {
    HStack(spacing: 6) {
      Button(action: onBack) {
        Image(systemName: "chevron.left")
          .font(.system(size: 15, weight: .semibold))
          .foregroundStyle(.white)
          .frame(width: 34, height: 34)
          .background(.white.opacity(0.09), in: Circle())
          .overlay(Circle().stroke(.white.opacity(0.24), lineWidth: 1))
      }
      .buttonStyle(.plain)
      .accessibilityLabel(backLabel)
      .modifier(OptionalID(id: backID))

      ViewThatFits(in: .horizontal) {
        HStack(spacing: 6) {
          Text(gameText(title)).fixedSize()
          FlagSealBadge()
        }
        Text(gameText(title)).lineLimit(1).minimumScaleFactor(0.72)
      }
      .font(.system(size: 18, weight: .heavy))
      .foregroundStyle(.white)

      Spacer(minLength: 4)

      HStack(spacing: 5) {
        trailing()
      }
      .fixedSize(horizontal: true, vertical: false)
    }
    .padding(.horizontal, 10)
    .frame(height: 46)
  }
}

struct ThinkingPulseBadge: View {
  let startedAt: TimeInterval
  var compact = false
  var cool = false
  @Environment(\.accessibilityReduceMotion) private var reduce

  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.45)) { context in
      let ink = Color(rgb: cool ? 0x092737 : 0x3b2608)
      let now = context.date.timeIntervalSince1970
      let elapsed = max(0, Int(now - startedAt))
      let step = Int(now / 0.45) % 3
      HStack(spacing: compact ? 3 : 5) {
        HStack(spacing: 2) {
          ForEach(0..<3, id: \.self) { i in
            Circle()
              .fill(ink)
              .frame(width: compact ? 3 : 4, height: compact ? 3 : 4)
              .opacity(reduce || step == i ? 1.0 : 0.32)
              .scaleEffect(!reduce && step == i ? 1.25 : 0.85)
          }
        }
        Text(tr("思考中 · \(elapsed)s", "Thinking · \(elapsed)s"))
          .font(.system(size: compact ? 9 : 11, weight: .heavy).monospacedDigit())
          .foregroundStyle(ink)
          .lineLimit(1)
          .fixedSize(horizontal: true, vertical: false)
      }
      .padding(.horizontal, compact ? 6 : 8)
      .padding(.vertical, compact ? 2 : 3)
      .background(
        LinearGradient(
          colors: cool ? [Color(rgb: 0xc3faff), Color(rgb: 0x7ce9ff)]
            : [Color(rgb: 0xffe8a8), Color(rgb: 0xffd06e)],
          startPoint: .top, endPoint: .bottom
        ),
        in: Capsule()
      )
      .overlay(Capsule().stroke(.white.opacity(0.65), lineWidth: 0.8))
      .shadow(color: (cool ? Color.ice : .sand).opacity(0.48), radius: 5)
    }
  }
}

struct MyTurnPulseBadge: View {
  var compact = false
  @State private var pulse = false
  @Environment(\.accessibilityReduceMotion) private var reduce

  var body: some View {
    Text(tr("你的回合", "Your turn"))
      .font(.system(size: compact ? 9 : 11, weight: .heavy))
      .foregroundStyle(Color(rgb: 0x052b30))
      .lineLimit(1)
      .fixedSize(horizontal: true, vertical: false)
      .padding(.horizontal, compact ? 6 : 8)
      .padding(.vertical, compact ? 2 : 3)
      .background(Color.lagoon, in: Capsule())
      .overlay(Capsule().stroke(.white.opacity(0.75), lineWidth: 0.8))
      .shadow(color: Color.lagoon.opacity(pulse ? 0.8 : 0.3), radius: pulse ? 7 : 3)
      .onChange(of: reduce, initial: true) { _, reduced in
        if reduced { pulse = false; return }
        withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
          pulse = true
        }
      }
  }
}

private struct OptionalID: ViewModifier {
  let id: String?
  func body(content: Content) -> some View {
    if let id { content.accessibilityIdentifier(id) } else { content }
  }
}

struct FlagGoldButton: View {
  let title: String
  var icon: String?
  var minHeight: CGFloat = 48
  var fontSize: CGFloat = 16
  var disabled = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 7) {
        if let icon {
          Image(systemName: icon)
            .font(.system(size: fontSize - 1, weight: .bold))
        }
        Text(title)
          .font(.system(size: fontSize, weight: .heavy))
          .tracking(0.5)
      }
      .foregroundStyle(Color(rgb: 0x432d22))
      .frame(maxWidth: .infinity, minHeight: minHeight)
      .padding(.horizontal, 12)
      .background {
        RoundedRectangle(cornerRadius: 9)
          .fill(
            LinearGradient(
              colors: [Color(rgb: 0xffe399), Color(rgb: 0xfff0b5), Color(rgb: 0xffce66)],
              startPoint: .topLeading, endPoint: .bottomTrailing
            )
          )
          .overlay(
            RoundedRectangle(cornerRadius: 9)
              .stroke(Color(rgb: 0xfff2bd), lineWidth: 1)
          )
          .shadow(color: Color(rgb: 0xcd903e), radius: 0, x: 0, y: 3)
          .shadow(color: Color(rgb: 0x091338).opacity(0.35), radius: 8, x: 0, y: 5)
      }
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .opacity(disabled ? 0.5 : 1)
  }
}

struct FlagSpotlight: View {
  let seat: String
  let badge: String
  let headline: String
  let progress: String
  var detail = ""
  var portraitModel: String?
  var headlineID: String?
  var detailID: String?
  var compact = false
  var isMyTurn = false
  var thinkingStarted: TimeInterval?

  var body: some View {
    let tint = Color(rgb: ArmyPaint(seat).tint)
    VStack(alignment: .leading, spacing: 0) {
      ZStack(alignment: .bottomTrailing) {
        RadialGradient(
          colors: [tint.opacity(0.52), tint.opacity(0.18), .clear],
          center: UnitPoint(x: 0.8, y: 0.65),
          startRadius: 6,
          endRadius: compact ? 88 : 112
        )
        .allowsHitTesting(false)

        if let model = portraitModel, !model.isEmpty {
          Group {
            if let url = PlayerFace.photoURL(model) {
              AsyncImage(url: url) { phase in
                if let image = phase.image {
                  image.resizable().scaledToFill()
                } else {
                  Image(systemName: "person.fill").foregroundStyle(Color.dim)
                }
              }
              .frame(width: compact ? 70 : 82, height: compact ? 70 : 82)
              .clipShape(Circle())
              .overlay(Circle().stroke(tint.opacity(0.8), lineWidth: 2))
              .padding(.trailing, 8)
              .padding(.bottom, 8)
            } else {
              StagePortrait(model: model, index: 0,
                cue: StageCue(mood: isMyTurn ? .thinking : .idle, flipped: seat == "A" || seat == "B"))
                .frame(width: compact ? 84 : 104, height: compact ? 92 : 114)
                .offset(x: 4, y: 6)
                .mask(
                  LinearGradient(
                    stops: [
                      .init(color: .black, location: 0.0),
                      .init(color: .black, location: 0.78),
                      .init(color: .clear, location: 1.0),
                    ],
                    startPoint: .top, endPoint: .bottom
                  )
                )
            }
          }
          .allowsHitTesting(false)
        }

        VStack(alignment: .leading, spacing: compact ? 4 : 6) {
          HStack(spacing: 8) {
            if !badge.isEmpty {
              Text(badge)
                .font(.system(size: compact ? 13 : 14, weight: .bold))
                .foregroundStyle(tint.opacity(0.95))
                .lineLimit(1)
            }
            if let started = thinkingStarted {
              ThinkingPulseBadge(startedAt: started, compact: false)
            } else if isMyTurn {
              MyTurnPulseBadge(compact: false)
            }
          }
          Text(headline)
            .font(.system(size: compact ? 22 : 25, weight: .heavy))
            .foregroundStyle(isMyTurn ? Color.sand : .white)
            .lineLimit(1)
            .minimumScaleFactor(0.72)
            .modifier(OptionalID(id: headlineID))
          if !progress.isEmpty {
            Text(progress)
              .font(.system(size: 12, weight: .medium).monospacedDigit())
              .foregroundStyle(Color(rgb: 0xc4d5f2))
              .lineLimit(1)
              .minimumScaleFactor(0.76)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.trailing, portraitModel == nil ? 0 : (compact ? 74 : 90))
        .padding(.vertical, compact ? 10 : 12)
        .shadow(color: Color(rgb: 0x05102f).opacity(0.55), radius: 5, y: 2)
      }
      .frame(minHeight: compact ? 84 : 98)
      .clipped()
      .overlay(alignment: .bottom) {
        Rectangle()
          .fill(
            LinearGradient(
              colors: [
                Color(rgb: 0xaecfff).opacity(0.32),
                tint,
                Color(rgb: 0xedfcff),
                .clear,
              ],
              startPoint: .leading, endPoint: .trailing
            )
          )
          .frame(height: 1)
      }

      if !detail.isEmpty {
        Text(detail)
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(Color(rgb: 0xe2ebff))
          .lineLimit(2)
          .minimumScaleFactor(0.8)
          .padding(.top, 8)
          .padding(.bottom, 4)
          .modifier(OptionalID(id: detailID))
      }
    }
  }
}

struct FlagFormationRules: View {
  let selectedRank: String?
  let onPickRank: (String) -> Void

  private let rules: [(rank: String, icon: String, title: String, note: String)] = [
    ("旗", "flag.fill", "军旗", "仅限大本营"),
    ("地雷", "light.beacon.max", "地雷", "仅限后两排"),
    ("炸弹", "flame.fill", "炸弹", tr("不可放在首排", "Behind the front row")),
  ]

  var body: some View {
    VStack(spacing: 0) {
      ForEach(rules, id: \.rank) { item in
        let active = selectedRank == item.rank
        Button {
          onPickRank(item.rank)
        } label: {
          HStack(spacing: 10) {
            Image(systemName: item.icon)
              .font(.system(size: 16, weight: .semibold))
              .foregroundStyle(active ? Color.sand : Color(rgb: 0xabd6ff))
              .frame(width: 22)
            Text(gameText(item.title))
              .font(.system(size: 14, weight: .semibold))
              .foregroundStyle(active ? Color.sand : .white)
            Spacer(minLength: 8)
            Text(gameText(item.note))
              .font(.system(size: 13, weight: .medium))
              .foregroundStyle(active ? Color.sand : Color(rgb: 0xc4d5f2))
            Image(systemName: "scope")
              .font(.system(size: 13, weight: .medium))
              .foregroundStyle(active ? Color.sand : Color(rgb: 0xc4d5f2).opacity(0.65))
          }
          .padding(.horizontal, 4)
          .frame(minHeight: 40)
          .background {
            if active {
              LinearGradient(
                colors: [.clear, Color(rgb: 0xbcdeff).opacity(0.14), .clear],
                startPoint: .leading, endPoint: .trailing
              )
            }
          }
          .overlay(alignment: .bottom) {
            Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.22)).frame(height: 1)
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(gameText(item.title) + " · " + gameText(item.note))
      }
    }
  }
}

struct FlagRulesSheet: View {
  @Environment(\.dismiss) private var dismiss

  private let sections: [(title: String, body: String)] = [
    (
      tr("结盟与胜负", "Teams and victory"),
      tr("南北、东西各为一队，按南、西、北、东顺序行动。只看得到己方军衔。夺旗或使对手无棋可走即淘汰该军，敌方两军出局即胜。连续 70 步未交战或达到步数上限和棋。",
        "South and North play against West and East. Turns go South, West, North, East. Only your ranks are visible. Capture a flag or leave an army with no legal moves to eliminate it. Eliminate both enemies to win. A game ends in a draw after 70 moves without combat or at the move limit.")
    ),
    (
      tr("布阵", "Deployment"),
      tr("军旗在两个大本营中任选一个，地雷放在后两排，炸弹不能放在第一排。行营开局留空。地雷、军旗及进入大本营的棋子不能移动。",
        "Put the flag (F) in either headquarters (HQ). Place mines (M) in the back two rows and bombs (X) behind the front row. Camps (CP) start empty. Flags, mines and pieces inside HQ cannot move.")
    ),
    (
      tr("行军", "Movement"),
      tr("细线是公路，每次一步。双轨是铁路，可沿直线或四角弯轨连续行进，工兵可在铁路交叉处转弯。不可越子，不能吃盟军。行营内的棋子受保护。",
        "Move one space on a thin road or follow a double railway in a straight line or around a corner. Engineers can also turn at rail junctions. You cannot jump over pieces or attack allies. Pieces in camp are safe from attack.")
    ),
    (
      tr("交战", "Ranks and combat"),
      tr("司令 ＞ 军长 ＞ 师长 ＞ 旅长 ＞ 团长 ＞ 营长 ＞ 连长 ＞ 排长 ＞ 工兵。同级相遇同归于尽。工兵能排雷，其他军官遇雷阵亡。炸弹与目标同灭，可炸旗。司令阵亡后，该军军旗向全场公开。",
        "Commander (C) > General (G) > Division (D) > Brigade (B) > Regiment (R) > Battalion (Bn) > Company (Co) > Platoon (P) > Engineer (E). Equal ranks remove each other. Only engineers can defuse mines. Bombs destroy both pieces and can take a flag. Losing a commander reveals that army’s flag.")
    ),
  ]

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          ForEach(sections, id: \.title) { section in
            VStack(alignment: .leading, spacing: 6) {
              Text(section.title)
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Color.sand)
              Text(section.body)
                .font(.system(size: 14))
                .foregroundStyle(Color(rgb: 0xe2ebff))
                .lineSpacing(4)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(rgb: 0x162655).opacity(0.75), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color(rgb: 0xaacdff).opacity(0.22)))
          }
        }
        .padding(16)
      }
      .background(FlagBackdrop())
      .arenaSwipeBack { dismiss() }
      .navigationTitle(tr("四暗军棋规则", "Four Flags rules"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(tr("关闭", "Close")) { dismiss() }
            .foregroundStyle(Color.sand)
        }
      }
      .toolbarBackground(Color(rgb: 0x101d48), for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
    }
    .preferredColorScheme(.dark)
  }
}

struct FlagRoomCommander: View {
  let seat: String
  let seatInfo: Field
  let playerState: Field
  let portrait: String
  let size: CGFloat
  let isActive: Bool
  let isWaiting: Bool
  let relation: String
  var won = false
  var isThinking = false
  var isMyTurn = false
  var deployLabel: String?
  var quip: String?
  var playing = true
  var reaction: DuelPortrait.Mood?
  var orientation = FlagOrientation()
  @Environment(\.accessibilityReduceMotion) private var reduce
  @State private var glow = false

  var body: some View {
    let paint = ArmyPaint(seat)
    let tint = Color(rgb: paint.tint)
    let alive = isWaiting || !playerState.exists || playerState["alive"].flag
    let position = orientation.side(seat)
    let left = position == "B" || position == "C"
    let top = position == "C" || position == "D"
    let reserved = seatInfo["reserved"].flag
    let name = Cast.roomName(seatInfo)
    let displayName = reserved ? tr("空位", "Open") : (name.isEmpty ? (FlagMap.names[seat] ?? seat) : name)
    let army = FlagMap.names[seat] ?? seat
    let badge: String = {
      if won { return tr("胜", "Win") }
      if !alive { return tr("出局", "Out") }
      if let deployLabel, !deployLabel.isEmpty { return deployLabel }
      if isWaiting {
        if seatInfo["host"].flag { return tr("房主", "Host") }
        if reserved { return tr("待加入", "Open") }
        if seatInfo["human"].flag { return seatInfo["ready"].flag ? tr("已准备", "Ready") : tr("未准备", "Not ready") }
        return "AI"
      }
      if playerState["revealed"].flag { return tr("亮旗", "Flag") }
      if playerState["flags"].int > 0 { return "×\(playerState["flags"].int)" }
      return ""
    }()
    let info: String = {
      if isWaiting { return relation }
      if deployLabel != nil { return relation }
      let count = playerState["count"].int
      let score = playerState["score"].int
      return tr("余子 \(count)  战果 \(score)", "\(count) left  \(score) pts")
    }()
    let d = size
    // With the keyboard up a two-line bubble can cover the entire face.
    // The chat and the portrait's speaking animation still receive the line.
    let compact = d < 300
    let bubble = compact ? nil : quip
    let art = portrait.isEmpty ? "deepseek" : portrait

    VStack(spacing: 0) {
      Group {
        if let url = PlayerFace.photoURL(art) {
          AsyncImage(url: url) { phase in
            if let image = phase.image {
              image.resizable().scaledToFill()
            } else {
              Image(systemName: "person.fill").foregroundStyle(Color.dim)
            }
          }
          .frame(width: d * 0.16, height: d * 0.16)
          .clipShape(Circle())
          .overlay(Circle().stroke(tint, lineWidth: 1.5))
          .padding(.bottom, d * 0.015)
        } else if reserved {
          Image(systemName: "person.badge.plus")
            .font(.system(size: d * 0.06, weight: .semibold))
            .foregroundStyle(Color(rgb: 0xc4d5f2).opacity(0.7))
            .frame(width: d * 0.14, height: d * 0.14)
            .background(tint.opacity(0.16), in: Circle())
            .overlay(Circle().stroke(tint.opacity(0.45), style: StrokeStyle(lineWidth: 1.2, dash: [4, 3])))
            .padding(.bottom, d * 0.02)
        } else if seatInfo["human"].flag && art == "yi" {
          PlayerFace(avatar: art, size: d * 0.16)
            .padding(.bottom, d * 0.015)
        } else {
          let mood: DuelPortrait.Mood = won ? .win : !alive ? .loss
            : reaction ?? (isActive ? .thinking : .idle)
          StagePortrait(model: art, index: ["A", "B", "C", "D"].firstIndex(of: seat) ?? 0,
            cue: StageCue(mood: mood, line: quip ?? "", flipped: !left),
            playing: playing && !isWaiting)
            .frame(width: d * 0.185, height: d * 0.2)
        }
      }
      .opacity(alive ? 1 : 0.42)
      .background(
        RadialGradient(
          colors: [
            tint.opacity(isThinking ? (glow ? 0.98 : 0.55) : isActive ? 0.85 : 0.36),
            .clear,
          ],
          center: .center,
          startRadius: 1,
          endRadius: d * (isThinking && glow ? 0.16 : 0.13)
        )
        .frame(width: d * 0.30, height: d * 0.27)
      )
      .scaleEffect(isThinking && glow ? 1.04 : 1.0, anchor: .bottom)
      .overlay(alignment: compact && badge.isEmpty ? .bottom : .top) {
        if isThinking, bubble == nil {
          Text(tr("军长行棋中", "General moving"))
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(Color(rgb: 0x3b2608))
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(Color.sand, in: Capsule())
            .fixedSize()
            .scaleEffect(compact ? min(1, d / 300) : 1, anchor: .bottom)
            .offset(y: compact ? 0 : -d * 0.018)
        } else if isMyTurn && bubble == nil {
          MyTurnPulseBadge(compact: true)
            .offset(y: compact ? 0 : -d * 0.018)
        }
      }
      .overlay(alignment: .bottom) {
        if !badge.isEmpty {
          Text(badge)
            .font(.system(size: max(8, d * 0.022), weight: .black))
            .foregroundStyle(alive && !reserved ? .black : .white)
            .padding(.horizontal, 5)
            .padding(.vertical, 1)
            .background(
              alive && !reserved ? Color.sand : Color.black.opacity(0.75),
              in: Capsule()
            )
        }
      }

      Text(displayName)
        .font(.system(size: max(9, d * 0.025), weight: .bold))
        .foregroundStyle(isActive ? Color(rgb: 0x1f3462) : .white)
        .lineLimit(1)
        .minimumScaleFactor(0.68)
        .padding(.horizontal, d * 0.012)
        .frame(minWidth: d * 0.155, maxWidth: d * 0.26, minHeight: d * 0.042)
        .background(isActive ? Color.sand : Color(rgb: 0x162a63), in: Capsule())
        .overlay(Capsule().stroke(isActive ? .white : tint, lineWidth: isActive ? 1.5 : 1))

      Text(info)
        .font(.system(size: max(8, d * 0.021), weight: .medium))
        .foregroundStyle(Color(rgb: 0xd9e8ff))
        .lineLimit(1)
        .minimumScaleFactor(0.72)
        .padding(.top, 2)
    }
    .frame(width: d * 0.285)
    .overlay(alignment: position == "B" || position == "A" ? .leading : .trailing) {
      Text(FlagText.pennant(army))
        .font(.system(size: max(8, d * 0.023), weight: .heavy))
        .multilineTextAlignment(.center)
        .foregroundStyle(.white)
        .fixedSize()
        .padding(.bottom, d * 0.01)
        .frame(minWidth: max(12, d * 0.04), minHeight: max(26, d * 0.092))
        .background(
          LinearGradient(
            colors: [Color(rgb: paint.base), Color(rgb: paint.edge)],
            startPoint: .top, endPoint: .bottom
          )
        )
        .overlay(alignment: .top) { Rectangle().fill(tint).frame(height: 1.5) }
        .clipShape(FlagCommander.Pennant())
        .offset(y: -d * 0.052)
    }
    .overlay(alignment: .top) {
      if let quip = bubble, !quip.isEmpty {
        Text(quip)
          .font(.system(size: max(9, d * 0.025), weight: .bold))
          .foregroundStyle(Color(rgb: 0x162244))
          .lineLimit(2)
          .padding(.horizontal, 7)
          .padding(.vertical, 3)
          .background(Color.white.opacity(0.95), in: RoundedRectangle(cornerRadius: 8))
          .shadow(color: .black.opacity(0.35), radius: 4, y: 2)
          .id(quip)
          .transition(reduce ? .opacity : .scale(scale: 0.85).combined(with: .opacity))
          .offset(y: -d * 0.012)
      }
    }
    .animation(reduce || compact ? nil : .easeOut(duration: 0.22), value: bubble)
    .position(x: d * (left ? 0.17 : 0.83), y: d * (top ? 0.164 : 0.825))
    .onChange(of: isThinking && !reduce, initial: true) { _, thinking in
      if thinking {
        withAnimation(.easeInOut(duration: 0.85).repeatForever(autoreverses: true)) {
          glow = true
        }
      } else {
        glow = false
      }
    }
    .allowsHitTesting(false)
  }
}
