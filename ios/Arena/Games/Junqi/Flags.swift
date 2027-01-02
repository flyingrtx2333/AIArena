import SwiftUI

enum FlagPlacementIssue: String, Identifiable {
  case flag, mine, bomb, invalidSlot
  var id: String { rawValue }
  var message: String {
    switch self {
    case .flag: tr("军旗只能放在大本营", "The flag must be in headquarters.")
    case .mine: tr("地雷只能放在后两排", "Mines must be in the back two rows.")
    case .bomb: tr("炸弹不能放在第一排", "Bombs cannot be in the front row.")
    case .invalidSlot: tr("请选择两枚己方棋子", "Choose two of your own pieces.")
    }
  }
}

extension View {
  func flagPlacementAlert(_ issue: Binding<FlagPlacementIssue?>) -> some View {
    alert(item: issue) { problem in
      Alert(title: Text(tr("无法交换棋子", "Cannot swap pieces")), message: Text(problem.message),
            dismissButton: .default(Text(tr("知道了", "Got it"))))
    }
  }
}

enum FlagMap {
  static let map = Field.load("junqi-map")
  static let points = map["points"].rows.map { CGPoint(x: $0[0].double, y: $0[1].double) }
  static let slots = map["slots"].numbers
  static let camps = Set(map["camps"].numbers)
  static let bases = Set(map["bases"].numbers)
  static let names = ["A": "南军", "B": "西军", "C": "北军", "D": "东军"].mapValues(gameText)
  private static func issue(_ rank: String, at slot: Int) -> FlagPlacementIssue? {
    if rank == "旗" && !bases.contains(slot) { return .flag }
    if rank == "地雷" && slot < 20 { return .mine }
    if rank == "炸弹" && slot < 5 { return .bomb }
    return nil
  }
  static func valid(_ rank: String, _ slot: Int) -> Bool {
    slots.contains(slot) && issue(rank, at: slot) == nil
  }
  // Slots are relative to the player's own side in both practice and rooms.
  static func swap(_ ranks: inout [String], from: Int, to: Int) -> FlagPlacementIssue? {
    guard ranks.count == slots.count, let a = slots.firstIndex(of: from),
      let b = slots.firstIndex(of: to) else { return .invalidSlot }
    if let problem = issue(ranks[a], at: to) ?? issue(ranks[b], at: from) { return problem }
    ranks.swapAt(a, b)
    return nil
  }
  static func layout(_ pieces: [String]) -> [String] {
    var result = pieces
    for _ in 0..<150 {
      let i = Int.random(in: 0..<25)
      let j = Int.random(in: 0..<25)
      if valid(result[j], slots[i]) && valid(result[i], slots[j]) { result.swapAt(i, j) }
    }
    return result
  }
}

struct FlagsView: View {
  let s: Spectator
  let perspective: () -> Void
  let speed: ReplaySpeedButton
  var onClose: () -> Void = {}
  var onHistory: () -> Void = {}
  var onBookmark: (() -> Void)?
  var bookmarked = false
  var soundEnabled = true
  var soundFailed = false
  var onToggleSound: () -> Void = {}
  var cameraOn = true
  var onToggleCamera: (() -> Void)?
  var onPractice: (() -> Void)?
  var matchNumber: Int?
  var isDemo = false
  var shareURL: URL?
  @Environment(\.verticalSizeClass) private var vertical
  @State private var pieces: [String] = []
  @State private var selection: Int?
  @State private var note: FlagNote?
  @State private var hint = ""
  @State private var placementIssue: FlagPlacementIssue?
  @State private var tab = 0
  @State private var focused = ""
  @State private var force = false
  @State private var enlarged = false
  @State private var showingRules = false
  @State private var confirmRestart = false
  @State private var trace = Field()
  @AppStorage("junqi-formation") private var saved = ""

  private var stage: FlagDirector { s.flagsStage }
  private var tour: Bool { [.mines, .force, .deploy].contains(stage.phase) }
  private var showForce: Bool { stage.phase == .force || (stage.phase != .mines && force) }
  private var isPlan: Bool { !s.practice && (tab == 1 || [.mines, .force].contains(stage.phase)) }
  private var state: Field { isPlan ? stage.opening : stage.state }
  private var board: [String] {
    let players = state["players"]
    var b = state["board"].strings.map { FlagVision.piece($0, players, stage.viewer) }
    if s.setup && b.count == 129 {
      for (slot, r) in zip(FlagMap.slots, pieces) { b[slot] = "A" + r }
    }
    return b
  }
  private var destinations: [Int] {
    guard let selection else { return [] }
    return s.legal[String(selection)].keys.compactMap(Int.init)
  }
  private var plans: [String: FlagPlan] {
    guard isPlan else { return [:] }
    let current = board
    let topic = showForce
    var plans: [String: FlagPlan] = [:]
    for seat in s.seats { plans[seat] = FlagPlan(current, seat: seat, force: topic) }
    return plans
  }
  private func clear() {
    selection = nil
    hint = ""
    focused = ""
    trace = Field()
  }
  private func pick(_ i: Int) {
    guard !s.busy, board.indices.contains(i) else { return }
    trace = Field()
    if isPlan {
      let seat = String(board[i].prefix(1))
      focused = plans[seat] != nil && focused != seat ? seat : ""
      s.playing = false
    } else if !s.practice {
      s.playing = false
      selection = selection == i || board[i].isEmpty ? nil : i
      hint =
        selection == nil
        ? "" : FlagVision.name(board[i]) + (FlagMap.camps.contains(i) ? tr(" · 行营内，受保护", " · Protected in camp") : "")
    } else if s.setup {
      guard let index = FlagMap.slots.firstIndex(of: i), pieces.count == 25 else { return }
      if let selected = selection {
        if let issue = FlagMap.swap(&pieces, from: selected, to: i) {
          placementIssue = issue
          return
        }
        selection = nil
        hint = ""
        if selected != i { s.effect("place") }
      } else {
        selection = i
        s.effect("pick")
        hint = FlagText.selection(pieces[index])
      }
    } else if let source = selection, destinations.contains(i) {
      clear()
      s.move(source, i)
    } else if let piece = FlagNote(state, at: i) {
      note = piece
    } else {
      selection = s.legal[String(i)].exists && i != selection ? i : nil
      hint = selection == nil ? "" : FlagVision.rank(board[i])
        + tr(" · \(destinations.count) 个可选落点", " · Legal moves: \(destinations.count)")
      if selection != nil { s.effect("pick") }
    }
  }
  private func configure() {
    clear()
    if s.setup { pieces = FlagMap.slots.map { String(s.state["board"][$0].text.dropFirst()) } }
  }
  private func watch(_ seat: String) {
    if s.practice { return }
    clear()
    s.switchArmy(seat == stage.viewer ? "" : seat)
  }
  private func leavePlan() {
    clear()
    tab = 0
    if tour {
      stage.skipTour()
      s.playing = true
    }
  }
  private func pickRuleRank(_ rank: String) {
    guard s.setup, pieces.count == 25 else { return }
    let matches = pieces.indices.filter { pieces[$0] == rank }.map { FlagMap.slots[$0] }
    guard !matches.isEmpty else { return }
    if let current = selection, let pos = matches.firstIndex(of: current) {
      let next = matches[(pos + 1) % matches.count]
      selection = next
      if let idx = FlagMap.slots.firstIndex(of: next) {
        hint = FlagText.selection(pieces[idx])
      }
    } else {
      let next = matches[0]
      selection = next
      if let idx = FlagMap.slots.firstIndex(of: next) {
        hint = FlagText.selection(pieces[idx])
      }
    }
    s.effect("pick")
  }
  private var selectedRank: String? {
    guard s.setup, let cell = selection, let idx = FlagMap.slots.firstIndex(of: cell),
      pieces.indices.contains(idx)
    else { return nil }
    return pieces[idx]
  }
  var body: some View {
    VStack(spacing: 0) {
      FlagHeaderBar(
        title: "四国军棋",
        backLabel: tr("返回大厅", "Close"),
        backID: "stage-close",
        onBack: onClose
      ) {
        if let matchNumber {
          Text("#\(matchNumber)")
            .font(.system(size: 12, weight: .bold, design: .monospaced))
            .foregroundStyle(Color(rgb: 0xc4d5f2))
        }
        if s.practice {
          FlagEngineLabel(engines: FlagEngines(s.state), room: false)
            .font(.caption.bold()).foregroundStyle(Color.sand)
        }
        if isDemo && !s.practice {
          Text(tr("演示", "Demo")).font(.caption.bold()).foregroundStyle(Color.sand)
        }
        if let onToggleCamera {
          Button(action: onToggleCamera) {
            FlagHeaderPill {
              Image(systemName: cameraOn ? "video.fill" : "video.slash")
                .foregroundStyle(cameraOn ? Color.sand : Color.dim)
            }
          }
          .buttonStyle(.plain)
          .accessibilityLabel(cameraOn ? tr("切换全景", "Wide view") : tr("开启自动运镜", "Auto camera"))
          .accessibilityIdentifier("stage-camera")
        }
        Button(action: onToggleSound) {
          FlagHeaderPill {
            Image(
              systemName: soundFailed
                ? "speaker.badge.exclamationmark"
                : soundEnabled ? "speaker.wave.2.fill" : "speaker.slash"
            )
            .foregroundStyle(soundFailed ? Color.orange : soundEnabled ? Color.ice : Color.dim)
          }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("音效", "Sound"))
        .accessibilityIdentifier("stage-sound")
        .accessibilityValue(
          soundFailed
            ? tr("声音不可用，轻点重试", "Audio unavailable, tap to retry")
            : soundEnabled ? tr("开", "On") : tr("关", "Off"))
        if let onBookmark {
          Button(action: onBookmark) {
            FlagHeaderPill {
              Image(systemName: bookmarked ? "bookmark.fill" : "bookmark")
                .foregroundStyle(bookmarked ? Color.sand : .white)
            }
          }
          .buttonStyle(.plain)
          .accessibilityLabel(tr("收藏", "Bookmark"))
          .accessibilityIdentifier("stage-bookmark")
        }
        if !s.practice {
          Button(action: onHistory) {
            FlagHeaderPill { Image(systemName: "clock.arrow.circlepath") }
          }
          .buttonStyle(.plain)
          .accessibilityLabel(tr("历史对局", "Match history"))
          .accessibilityIdentifier("stage-history")
        }
        Menu {
          if let onPractice {
            Button(tr("亲自上场", "Play"), systemImage: "gamecontroller", action: onPractice)
          }
          Button(tr("规则", "Rules"), systemImage: "book.closed") { showingRules = true }
          if let shareURL {
            ShareLink(item: shareURL) { Label(tr("分享", "Share"), systemImage: "square.and.arrow.up") }
          }
        } label: {
          FlagHeaderPill { Image(systemName: "ellipsis") }
        }
        .accessibilityLabel(tr("更多操作", "More actions"))
      }

      GeometryReader { g in
        let wide = vertical == .compact
        let d =
          wide
          ? min(g.size.height, g.size.width * 0.56)
          : min(g.size.width - 8, 500, max(240, g.size.height - (s.practice ? 245 : 190)))
        if wide {
          HStack(spacing: 0) {
            field(d)
            VStack(spacing: 0) {
              details
              if !s.practice { Scrubber(s: s, tint: .sand, speed: speed) }
            }
          }
        } else {
          VStack(spacing: 0) {
            field(d).padding(.top, 2)
            details
          }
        }
      }
    }
    .background(FlagBackdrop())
    .flagPlacementAlert($placementIssue)
    .alert(tr("重新布阵？", "Start over?"), isPresented: $confirmRestart) {
      Button(tr("继续游玩", "Keep playing"), role: .cancel) {}
      Button(tr("重新布阵", "Start over"), role: .destructive) { restart() }
    } message: {
      Text(tr("当前对局进度将丢失。", "You’ll lose your progress in this game."))
    }
    .sheet(isPresented: $showingRules) { FlagRulesSheet() }
    .sheet(item: $note) { piece in
      FlagNoteEditor(note: piece, state: state) { ranks in
        s.mark(piece.id, ranks: ranks)
      }
    }
    .onAppear { configure() }
    .onChange(of: stage.viewer) { _, _ in clear() }
    .onChange(of: s.setup) { _, _ in configure() }
    .onChange(of: s.position) { _, _ in
      clear()
      if tab == 1 { tab = 0 }
    }
    .onChange(of: s.playing) { _, on in
      if on {
        clear()
        if tab == 1 { tab = 0 }
      }
    }
  }

  private var reaction: FlagReaction? {
    guard !s.practice, !isPlan, !enlarged, s.directed, stage.landed, !stage.complete,
      let move = stage.move else { return nil }
    let chat = stage.viewer.isEmpty ? s.frame["chat"].rows.first {
      $0["turn"].int == s.position && !$0["quip"].text.isEmpty && s.seats.contains($0["seat"].text)
    } : nil
    guard chat != nil || move.combat else { return nil }
    let seat = chat?["seat"].text ?? move.seat
    return FlagReaction(seat: seat, line: gameText(chat?["quip"].text ?? ""),
      mood: move.reaction(for: seat) ?? .speaking)
  }

  private func field(_ d: CGFloat) -> some View {
    let size = enlarged ? d * 1.75 : d
    let current = board
    let destinations = destinations
    let plans = plans
    let active = focused.isEmpty ? Array(plans.values) : plans[focused].map { [$0] } ?? []
    let marks = Set(active.flatMap(\.marks))
    let k = FlagArt.scale(size) * 100
    return ScrollView([.horizontal, .vertical], showsIndicators: false) {
      ZStack {
        FlagSurface().allowsHitTesting(false)
        FlagPieces(
          stage: stage, board: current, selection: selection, targets: destinations, marks: marks,
          isPlan: isPlan, force: showForce,
          traced: FlagRoute(trace["path"].numbers), traceSeat: trace["seat"].text,
          notes: s.practice ? state["marks"] : Field()
        )
        .allowsHitTesting(false)
        ForEach(current.indices, id: \.self) { i in
          let p = FlagMap.points[i]
          let target = destinations.contains(i)
          let source = !s.busy && s.legal[String(i)].exists
          Button {
            pick(i)
          } label: {
            Color.clear.frame(width: k, height: k).contentShape(Rectangle())
          }
          .position(x: size / 2 + p.x * k, y: size * 0.493 + p.y * k)
          .accessibilityLabel(cellLabel(i, current[i], target)
            + (s.practice ? FlagNote.label(state["marks"][String(i)]["ranks"].strings) : ""))
          .accessibilityIdentifier(
            target ? "destination-\(i)" : source ? "source-\(i)" : "station-\(i)")
        }
        if isPlan {
          VStack(spacing: size * 0.007) {
            layer(false, size)
            layer(true, size)
          }
          .padding(size * 0.0115)
          .frame(width: size * 0.21, height: size * 0.188)
          .background(
            LinearGradient(
              colors: [Color(rgb: 0x233c72), Color(rgb: 0x101d43)], startPoint: .topLeading,
              endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: size * 0.0225)
          )
          .overlay(
            RoundedRectangle(cornerRadius: size * 0.0225).stroke(Color(rgb: 0xe4ecff), lineWidth: 1)
          )
          .shadow(color: .black.opacity(0.30), radius: 4, y: 2)
          .offset(y: -size * 0.007)
        } else {
          FlagEffects(stage: stage)
        }
      }.frame(width: size, height: size)
        .modifier(FlagLens(stage: stage, enabled: !isPlan && !enlarged && !s.practice && s.directed))
        .overlay {
          ForEach(s.seats, id: \.self) { seat in
            FlagCommander(
              s: s, seat: seat, size: size,
              plan: isPlan ? (plans[seat]?.title.components(separatedBy: " · ").last ?? gameText("暗棋")) : nil
            ) { watch(seat) }
            .allowsHitTesting(!s.practice)
          }
        }
    }
    .scrollDisabled(!enlarged).frame(width: d, height: d).defaultScrollAnchor(.center)
  }

  private func layer(_ officers: Bool, _ size: CGFloat) -> some View {
    let selected = officers == showForce
    let colors =
      officers
      ? [Color(rgb: 0xaff9fb), Color(rgb: 0x58d5f4)] : [Color(rgb: 0xffe7a9), Color(rgb: 0xf4bc50)]
    return Button {
      force = officers
      tab = 1
      stage.pauseAtOpening()
      s.playing = false
      focused = ""
    } label: {
      HStack(spacing: size * 0.01) {
        Image(systemName: officers ? "chevron.down.2" : "light.beacon.max")
        Text(officers ? gameText("主力") : gameText("雷区"))
      }.font(.system(size: size * 0.029, weight: .heavy))
        .foregroundStyle(
          selected ? Color(rgb: officers ? 0x0d335d : 0x4c2a05) : Color(rgb: 0xc0d0f2)
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .background {
          if selected {
            RoundedRectangle(cornerRadius: size * 0.0124).fill(
              LinearGradient(colors: colors, startPoint: .top, endPoint: .bottom))
          }
        }
    }
    .accessibilityLabel(officers ? gameText("看主力") : gameText("看雷区"))
    .accessibilityAddTraits(selected ? .isSelected : [])
  }

  private func cellLabel(_ i: Int, _ unit: String, _ target: Bool) -> String {
    let whereAt = FlagMap.camps.contains(i) ? gameText("行营") : FlagMap.bases.contains(i) ? gameText("大本营") : ""
    let name = [FlagVision.name(unit), whereAt].filter { !$0.isEmpty }.joined(separator: " · ")
    let text = name.isEmpty ? tr("空位", "Empty") : name
    return text + (target ? unit.isEmpty ? tr(" · 可到达", " · Reachable") : tr(" · 可进攻", " · Attack") : "")
  }
  private var details: some View {
    if s.practice {
      return AnyView(practiceDetails)
    }
    return AnyView(
      VStack(spacing: 5) {
        HStack(spacing: 5) {
          let response = reaction
          if let response {
            StagePortrait(model: s.model(response.seat), index: s.seats.firstIndex(of: response.seat) ?? 0,
              cue: StageCue(mood: response.mood, line: response.line, turn: s.position),
              playing: s.playing, speed: s.speed)
              .frame(width: 44, height: 60)
              .background(RadialGradient(colors: [Color.seat(response.seat).opacity(0.64), .clear],
                center: .center, startRadius: 2, endRadius: 32))
              .frame(width: 46, height: 42, alignment: .top).clipped()
              .accessibilityHidden(true)
          }
          VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 18, weight: .heavy)).lineLimit(1).minimumScaleFactor(0.72)
              .accessibilityIdentifier("flags-action")
            if let response, !response.line.isEmpty {
              (Text(s.name(response.seat) + "  ").foregroundColor(Color.seat(response.seat))
                + Text(response.line))
                .font(.system(size: 12, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.8)
                .accessibilityIdentifier("flags-quip")
            } else {
              Text(subtitle).font(.system(size: 12, weight: .medium)).lineLimit(1).minimumScaleFactor(0.75)
                .foregroundStyle(Color(rgb: 0xd4eaff)).accessibilityIdentifier("flags-detail")
            }
          }
          Spacer(minLength: 0)
          if tour || isPlan {
            Button(tour ? gameText("跳过  ›") : gameText("返回  ›")) { leavePlan() }
              .font(.subheadline.bold()).frame(minWidth: 48, minHeight: 42).foregroundStyle(
                Color.sand
              )
              .accessibilityIdentifier("flags-skip")
          } else {
            StageButton("arrow.counterclockwise", gameText("重播这一步")) {
              clear()
              s.replayMove()
            }
            .accessibilityIdentifier("flags-replay").disabled(stage.move == nil || s.busy)
          }
          Button(action: perspective) {
            Image(systemName: stage.viewer.isEmpty ? "eye" : "eye.slash.fill").frame(
              width: 34, height: 42)
          }.accessibilityLabel(
            stage.viewer.isEmpty
              ? gameText("全局明棋") : (FlagMap.names[stage.viewer] ?? "") + tr("视角", " view")
          )
          .accessibilityIdentifier("flags-view")
          StageButton(enlarged ? "minus.magnifyingglass" : "plus.magnifyingglass", gameText("缩放棋盘")) {
            enlarged.toggle()
          }
          .accessibilityIdentifier("flags-zoom")
        }.padding(.horizontal, 13)
        ScrollView { reports }
      }.padding(.vertical, 6).background(Color(rgb: 0x101f52).opacity(0.53))
    )
  }
  private var practiceDetails: some View {
    let activeSeat = s.setup ? "A" : (state["active"].text.isEmpty ? "A" : state["active"].text)
    let progressText = s.setup
      ? tr("南军布阵 · 25 枚待命", "South deployment · 25 pieces")
      : stage.reviewing
        ? tr("本轮回看", "Review")
        : tr(
          "第 \(stage.state["turn"].int) / \(state["max_turns"].int) 步",
          "Move \(stage.state["turn"].int) / \(state["max_turns"].int)")
    return VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .top, spacing: 6) {
        if s.setup {
          FlagSpotlight(
            seat: activeSeat,
            badge: gameText("南军") + " · " + tr("我", "Me"),
            headline: title,
            progress: progressText,
            detail: subtitle,
            portraitModel: s.model(activeSeat),
            headlineID: "flags-action",
            detailID: "flags-detail",
            compact: true,
            isMyTurn: false
          )
        } else {
          VStack(alignment: .leading, spacing: 3) {
            HStack {
              Text(title).font(.headline.bold()).lineLimit(1).minimumScaleFactor(0.72)
                .accessibilityIdentifier("flags-action")
              Spacer(minLength: 0)
              Text(progressText).font(.caption.monospacedDigit()).foregroundStyle(Color.sand)
            }
            Text(subtitle).font(.caption).foregroundStyle(Color(rgb: 0xd4eaff))
              .lineLimit(2).accessibilityIdentifier("flags-detail")
          }
        }
        StageButton(enlarged ? "minus.magnifyingglass" : "plus.magnifyingglass", gameText("缩放棋盘")) {
          enlarged.toggle()
        }
        .accessibilityIdentifier("flags-zoom")
      }
      commands
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 6)
  }
  private var title: String {
    if isPlan {
      return gameText(showForce ? "主力分布" : "雷区与军旗")
    }
    if s.setup { return gameText("南军布阵") }
    if stage.phase == .deploy { return gameText("四军布阵") }
    if !state["result"].text.isEmpty { return FlagText.result(state["result"].text) }
    if trace.exists {
      return tr("第 \(trace["turn"].int) 步 · ", "Move \(trace["turn"].int) · ")
        + FlagText.outcome(trace["outcome"].text)
    }
    if let move = stage.move {
      return move.caption
    }
    if s.practice && state["active"].text == "A" { return gameText("轮到你行军") }
    return FlagText.turn(state["active"].text, opening: true)
  }
  private var subtitle: String {
    if !hint.isEmpty { return hint }
    if s.setup { return gameText("点选两枚棋子交换位置") }
    if isPlan { return gameText(showForce ? "开局阵型   ·   司令、军长、师长" : "开局阵型   ·   每军 3 枚地雷") }
    if let a = trace["path"].numbers.first, let b = trace["path"].numbers.last {
      return (FlagMap.names[trace["seat"].text] ?? "") + " · " + FlagVision.location(a) + " → "
        + FlagVision.location(b)
    }
    let next = FlagText.turn(state["active"].text)
    if let move = stage.move {
      if !stage.landed {
        return tr("行军中   ·   ", "Moving · ") + FlagVision.location(move.route.start) + " → "
          + FlagVision.location(move.route.end)
      }
      if !state["result"].text.isEmpty { return move.caption + " · " + move.verdict }
      let status = s.practice && state["active"].text == "A" ? gameText("轮到你行军") : next
      return [move.verdict, move.highlight, status].filter { !$0.isEmpty }.joined(
        separator: "   ·   ")
    }
    if s.practice { return gameText("点选棋子，查看行军路线") }
    let view = stage.viewer.isEmpty ? gameText("全局明棋") : (FlagMap.names[stage.viewer] ?? "") + tr("视角", " view")
    return tr("开局阵型   ·   ", "Opening · ") + view
  }
  private func restart() {
    clear()
    s.restart()
  }
  @ViewBuilder var commands: some View {
    if s.setup {
      HStack(spacing: 10) {
        HStack(spacing: 0) {
          Button {
            pieces = FlagMap.layout(pieces)
            selection = nil
            hint = ""
          } label: {
            tool("shuffle", "换阵")
          }.disabled(pieces.count != 25)
          Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.24)).frame(width: 1, height: 22)
          Button {
            saved = pieces.joined(separator: ",")
            hint = gameText("已保存阵型")
          } label: {
            tool("square.and.arrow.down", "保存")
          }
          Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.24)).frame(width: 1, height: 22)
          Button {
            pieces = saved.components(separatedBy: ",")
            selection = nil
            hint = gameText("已载入阵型")
          } label: {
            tool("folder", "载入")
          }.disabled(saved.components(separatedBy: ",").count != 25)
        }
        .foregroundStyle(Color(rgb: 0xedf5ff))
        .frame(maxWidth: .infinity)

        FlagGoldButton(
          title: gameText("确认出征"),
          icon: "flag.fill",
          minHeight: 46,
          fontSize: 16,
          disabled: pieces.count != 25
        ) {
          selection = nil
          s.deploy(pieces)
        }
        .accessibilityIdentifier("flags-start")
        .frame(maxWidth: 158)
      }
      .disabled(s.busy)

      ScrollView {
        FlagFormationRules(selectedRank: selectedRank, onPickRank: pickRuleRank)
      }
    } else {
      HStack {
        Text(gameText("行军记录"))
          .font(.system(size: 14, weight: .bold))
          .foregroundStyle(.white)
        Spacer()
        HStack(spacing: 10) {
          Label(gameText("可行军"), systemImage: "smallcircle.filled.circle.fill")
            .foregroundStyle(Color.lagoon)
          Label(gameText("可进攻"), systemImage: "scope")
            .foregroundStyle(.orange)
        }
        .font(.caption2)
      }
      .padding(.top, 2)
      Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.22)).frame(height: 1)
      ScrollView { records }
      HStack(spacing: 0) {
        Button {
          if s.activeFlagPractice { confirmRestart = true } else { restart() }
        } label: {
          Label(gameText("重新布阵"), systemImage: "arrow.counterclockwise")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Color(rgb: 0xedf5ff))
            .frame(maxWidth: .infinity, minHeight: 40)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("flags-again")

        Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.24)).frame(width: 1, height: 14)

        if s.busy {
          ProgressView().frame(maxWidth: .infinity, minHeight: 40)
        } else {
          Button {
            clear()
            s.reviewRound()
          } label: {
            Text(gameText("复看本轮"))
              .font(.system(size: 13, weight: .semibold))
              .foregroundStyle(Color(rgb: 0xedf5ff))
              .frame(maxWidth: .infinity, minHeight: 40)
          }
          .buttonStyle(.plain)
          .disabled(stage.round.isEmpty)
          .accessibilityIdentifier("flags-round")
        }

        Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.24)).frame(width: 1, height: 14)

        Button {
          s.speed = s.speed == 1 ? 2 : 1
        } label: {
          Text("\(Int(s.speed))×")
            .mono(15)
            .foregroundStyle(Color.sand)
            .frame(minWidth: 56, minHeight: 40)
        }
        .buttonStyle(.plain)
      }
      .overlay(alignment: .top) {
        Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.22)).frame(height: 1)
      }
    }
  }
  func tool(_ icon: String, _ name: String) -> some View {
    VStack(spacing: 3) {
      Image(systemName: icon).font(.system(size: 16, weight: .semibold))
      Text(gameText(name)).font(.system(size: 12, weight: .medium))
    }
    .frame(maxWidth: .infinity, minHeight: 46)
    .contentShape(Rectangle())
  }

  private var reports: some View {
    let picked = isPlan ? 1 : tab
    return VStack(spacing: 0) {
      HStack(spacing: 16) {
        ForEach(0..<3, id: \.self) { i in
          Button {
            clear()
            if i == 1 {
              force = stage.phase == .force
              s.playing = false
              stage.pauseAtOpening()
            } else if tour {
              stage.skipTour()
              s.playing = true
            }
            tab = i
          } label: {
            Text([tr("战况", "Reports"), tr("布阵解读", "Formation"), gameText("行军记录")][i]).font(
              .system(size: 14, weight: .bold)
            ).frame(
              height: 34
            )
            .foregroundStyle(picked == i ? Color.sand : .white)
            .overlay(alignment: .bottom) {
              if picked == i { Rectangle().fill(Color.sand).frame(height: 2.5) }
            }
          }.disabled(i == 1 && !stage.opening["turn"].exists)
        }
        Spacer(minLength: 0)
        Text(
          stage.viewer.isEmpty
            ? gameText("全局明棋") : (FlagMap.names[stage.viewer] ?? "") + tr("视角", " view")
        )
        .font(.caption2).foregroundStyle(Color(rgb: 0xc9dcff))
      }.lineLimit(1).minimumScaleFactor(0.78).padding(.horizontal, 14)
      Divider()
      if picked == 2 {
        records
      } else {
        if stage.viewer.isEmpty && !s.practice && !isPlan {
          let rows = s.frame["chat"].rows.filter {
            $0["turn"].int == state["turn"].int && !$0["quip"].text.isEmpty
          }
          ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
            let seat = row["seat"].text
            HStack {
              ParticipantFace(model: s.model(seat), size: 28)
              Text(s.name(seat)).foregroundStyle(Color.seat(seat))
              ArenaOriginalText(gameText(row["quip"].text))
              Spacer()
            }.font(.caption.bold()).padding(.horizontal, 10)
          }
        }
        let insights = plans
        let speaker = state["log"][0]["seat"].text
        let featured =
          !isPlan && s.seats.contains(speaker) && (stage.viewer.isEmpty || stage.viewer == speaker)
          && !state["players"][speaker]["report"]["text"].text.isEmpty
        let seats = featured ? s.seats.filter { $0 != speaker } : s.seats
        if featured {
          report(speaker, nil)
          Divider()
        }
        Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
          ForEach(0..<((seats.count + 1) / 2), id: \.self) { row in
            GridRow(alignment: .top) {
              ForEach(Array(seats.dropFirst(row * 2).prefix(2)), id: \.self) { seat in
                report(seat, insights[seat])
              }
            }
            Divider()
          }
        }
      }
    }
  }

  private func report(_ seat: String, _ plan: FlagPlan?) -> some View {
    let p = state["players"][seat]
    let model = s.model(seat)
    let canRead = stage.viewer.isEmpty || stage.viewer == seat
    let text = p["report"]["text"].text
    let tint = Color(rgb: ArmyPaint(seat).tint)
    return VStack(alignment: .leading, spacing: 5) {
      HStack(spacing: 5) {
        Portrait(model: model).frame(width: 29, height: 40).offset(y: 6).frame(
          width: 26, height: 26
        )
        .background(tint.opacity(0.23)).clipShape(Circle()).overlay(Circle().stroke(tint))
        Text(Hub.shortName(model)).font(.system(size: 12, weight: .bold)).lineLimit(2)
          .minimumScaleFactor(0.82)
        Spacer(minLength: 0)
        Text(FlagMap.names[seat] ?? "").font(.system(size: 11, weight: .bold)).foregroundStyle(tint)
      }
      if isPlan {
        if let plan {
          Text(plan.title).bold().foregroundStyle(showForce ? Color(rgb: 0x7eedff) : Color.sand)
          Text(plan.detail)
        } else {
          Text(gameText("暗棋视角")).foregroundStyle(.secondary)
        }
      } else if canRead && !text.isEmpty {
        if let policy = FlagText.policyLabel(p["report"]["effort"].text) {
          Text(policy).font(.caption2.bold()).foregroundStyle(Color.sand)
        }
        ArenaOriginalText(tr(text, text)).lineSpacing(2)
      } else {
        Text(
          tr(
            "余子 \(p["count"].int)   ·   战果 \(p["score"].int)",
            "Left \(p["count"].int)   ·   Score \(p["score"].int)")
        ).foregroundStyle(
          Color(rgb: 0xc8dbff))
      }
    }
    .font(.system(size: 12)).padding(.horizontal, 12).padding(.vertical, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(
      (focused == seat || (!isPlan && stage.landed && stage.move?.seat == seat))
        ? tint.opacity(0.13) : .clear
    )
    .overlay(alignment: .leading) { if isPlan && (seat == "B" || seat == "D") { Divider() } }
    .contentShape(Rectangle())
    .onTapGesture {
      if plan != nil {
        s.playing = false
        focused = focused == seat ? "" : seat
      }
    }
  }

  private var records: some View {
    VStack(spacing: 0) {
      if state["log"].rows.isEmpty {
        Text(gameText("暂无行军记录")).font(.caption).foregroundStyle(.secondary).padding()
      }
      ForEach(Array(state["log"].rows.enumerated()), id: \.offset) { _, e in
        let seat = e["seat"].text
        let to = e["path"].numbers.last ?? 124
        let target = FlagMap.names[e["enemy"].text] ?? FlagVision.location(to)
        let turn = e["turn"].int
        Button {
          clear()
          if s.practice { trace = e } else { s.seek(turn) }
        } label: {
          HStack(spacing: 9) {
            Text(String(format: "%02d", turn)).mono(13)
            Text(FlagMap.names[seat] ?? "").foregroundStyle(Color(rgb: ArmyPaint(seat).tint)).bold()
            Image(systemName: "arrow.right")
            Text(target)
            Text(FlagText.outcome(e["outcome"].text)).foregroundStyle(e["enemy"].text.isEmpty ? .white : Color.sand)
            Spacer(minLength: 1)
            if let out = e["out"].keys.first {
              Text(FlagText.loss(out, "出局"))
            } else if let side = e["reveal"].strings.first {
              Text(FlagText.loss(side, "亮旗"))
            }
            Image(systemName: "chevron.right").font(.caption2)
          }.lineLimit(1).minimumScaleFactor(0.72).padding(.horizontal, 15).frame(height: 39).contentShape(Rectangle())
        }.accessibilityIdentifier("flags-log-\(turn)").disabled(s.busy)
        Divider()
      }
    }.font(.system(size: 13))
  }
}

// Keep the four commanders outside the camera transform. The arms of the
// cross extend 2.5 station spacings from the centre. Even a shot near an
// edge must leave a clear square for each commander's face and name.
struct FlagFraming {
  let anchor: UnitPoint
  let zoom: CGFloat
  init(target: CGPoint, progress: Double) {
    let step = FlagArt.scale(1) * 100
    anchor = UnitPoint(x: 0.5 + target.x * step, y: 0.493 + target.y * step)
    let spare = 0.493 - 0.32 - 2.5 * step
    let reach = (max(abs(target.x), abs(target.y)) + 2.5) * step
    zoom = 1 + min(0.24, spare / reach) * progress
  }
}

// Keep camera ticks out of the board layout and its 129 accessible buttons.
private struct FlagLens: ViewModifier {
  let stage: FlagDirector
  let enabled: Bool

  func body(content: Content) -> some View {
    let move = enabled ? stage.move : nil
    let shot: FlagFraming
    if let move, move.combat {
      let progress = ramp(stage.elapsed, move.lead, move.hit + 0.12)
        * (1 - ramp(stage.elapsed, move.hit + 0.47, move.resultTime))
      shot = FlagFraming(target: FlagMap.points[move.route.end], progress: progress)
    } else {
      shot = FlagFraming(target: .zero, progress: 0)
    }
    return content.scaleEffect(shot.zoom, anchor: shot.anchor)
  }
}

private struct FlagReaction {
  let seat: String
  let line: String
  let mood: DuelPortrait.Mood
}

extension FlagMove {
  func reaction(for player: String) -> DuelPortrait.Mood? {
    let attacking = player == seat
    guard combat, attacking || player == event["enemy"].text else { return nil }
    let outcome = event["outcome"].text
    let hurt = outcome == "同归于尽" || (attacking ? outcome == "失利" : outcome != "失利")
    return hurt ? .hit : attacking ? .attack : .block
  }
}
