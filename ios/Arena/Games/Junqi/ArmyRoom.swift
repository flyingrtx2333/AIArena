import SwiftUI
import UIKit

// Boards always consume the server's seat projection. Never fetch a spectator
// frame to populate a player table.
struct ArmyLayout {
  let offset: Int
  var ranks: [String]
  init?(board: [String], seat: String) {
    guard let side = ["A", "B", "C", "D"].firstIndex(of: seat), board.count == 129 else {
      return nil
    }
    let base = side * 30
    let pieces = FlagMap.slots.map { board[base + $0] }
    guard pieces.count == 25,
      pieces.allSatisfy({ $0.hasPrefix(seat) && !$0.hasSuffix("?") && $0.count > 1 })
    else { return nil }
    offset = base
    ranks = pieces.map { String($0.dropFirst()) }
  }
  var command: String { ranks.map { $0 == "地雷" ? "雷" : String($0.prefix(1)) }.joined() }
  func owns(_ cell: Int) -> Bool { FlagMap.slots.contains(cell - offset) }
  mutating func swap(_ a: Int, _ b: Int) -> FlagPlacementIssue? {
    FlagMap.swap(&ranks, from: a - offset, to: b - offset)
  }
}

struct ArmyRoom: View {
  let account: PlayerAccount
  @State private var formation: FormationMode?
  let room: Field
  let busy: Bool
  let error: String
  let disconnected: Bool
  let onAction: (String, [String: Any]) -> Void
  let onAct: (String, String) -> Void
  let onLeaveView: () -> Void
  let onCloseRoom: () -> Void
  let onRefresh: () -> Void
  var onChat: (([String: Any]) async throws -> Void)? = nil

  @Environment(\.verticalSizeClass) private var vertical
  @State private var draft: ArmyLayout?
  @State private var selected: Int?
  @State private var note: FlagNote?
  @State private var referencedPiece: String?
  @State private var placementIssue: FlagPlacementIssue?
  @State private var zoom = false
  @State private var copied = false
  @State private var showBusy = false
  @State private var showingRules = false
  @State private var renaming = false
  @State private var nickname = ""
  @State private var pickingSeat: String?
  @State private var confirmingSurrender = false
  @State private var confirmingReset = false
  @State private var stage = FlagDirector()
  @State private var audio = ReplayAudio()
  @Environment(\.scenePhase) private var scene
  @Environment(\.accessibilityReduceMotion) private var reduce
  @FocusState private var composing: Bool
  var siteOwner = false
  var sound = true
  var toggleSound: () -> Void = {}

  private var orientation: FlagOrientation { FlagOrientation(seat) }
  private var moving: Bool {
    !waiting && (!stage.landed || stage.reviewingRoom || state["turn"].int < room["state"]["turn"].int)
  }
  private var playing: Bool { !waiting && !deploying }
  private var canSurrender: Bool { !room["surrender"].text.isEmpty }

  private var isAIThinking: Bool {
    let active = state["active"].text
    return !moving && !waiting && !deploying && state["phase"].text != "deploy"
      && state["result"].text.isEmpty && !room["paused"].flag
      && !active.isEmpty && !seats[active]["human"].flag
  }
  private func deployStatus(for side: String) -> String? {
    let dep = room["deployment"]
    guard dep.exists, !waiting else { return nil }
    if seats[side]["human"].flag && side != seat { return nil }
    if dep["ready"].strings.contains(side) { return tr("已就绪", "Ready") }
    if dep["failed"].strings.contains(side) { return tr("待重试", "Retry") }
    if dep["retrying"].strings.contains(side) { return tr("重试中", "Retrying") }
    if room["paused"].flag { return tr("已暂停", "Paused") }
    if dep["started"][side].exists || side == seat { return tr("布阵中", "Setup") }
    return tr("待布阵", "Waiting")
  }
  private func reaction(for side: String) -> DuelPortrait.Mood? {
    guard stage.landed, !stage.complete, let move = stage.move, move.combat else { return nil }
    let outcome = move.event["outcome"].text
    if side == move.seat { return outcome == "攻克" ? .attack : .hit }
    if side == move.event["enemy"].text { return outcome == "失利" ? .block : .hit }
    return nil
  }

  private func latestQuip(for side: String) -> String? {
    guard !waiting, !deploying else { return nil }
    let turn = state["turn"].int
    let match = state["chat"].rows.last {
      $0["turn"].int == turn && $0["seat"].text == side
    }
    guard let row = match else { return nil }
    let q = row["quip"].text
    if !q.isEmpty { return seats[side]["human"].flag ? q : gameText(q) }
    return ArmyHistory.emojiMap[row["expression"].text]
  }
  private var seat: String { room["me"].text }
  private var host: Bool { room["owner"].flag }
  private var waiting: Bool { room["phase"].text == "lobby" }
  private var state: Field { stage.state.exists ? stage.state : room["state"] }
  private var prompt: Field { room["prompt"] }
  private var deploying: Bool { !waiting && prompt["choices"]["deploy"].exists }
  private var seats: Field { room["seats"] }
  private var sides: [String] { ["A", "B", "C", "D"] }

  private var board: [String] {
    let cells = state["board"].strings
    if waiting || cells.count != 129 {
      var cells = Array(repeating: "", count: 129)
      for (j, side) in sides.enumerated() {
        for slot in FlagMap.slots {
          cells[30 * j + slot] = side + "?"
        }
      }
      return cells
    }
    let players = state["players"], viewer = seat
    var result = cells.map { FlagVision.piece($0, players, viewer) }
    if let draft, deploying, result.count == 129 {
      for (cell, rank) in zip(FlagMap.slots, draft.ranks) {
        result[draft.offset + cell] = seat + rank
      }
    }
    return result
  }

  private func relation(for side: String) -> String {
    guard let meIdx = sides.firstIndex(of: seat), let sIdx = sides.firstIndex(of: side) else {
      return ""
    }
    switch (sIdx - meIdx + 4) % 4 {
    case 0: return tr("我", "Me")
    case 2: return tr("盟友", "Ally")
    default: return tr("对手", "Enemy")
    }
  }

  private func select(_ cell: Int) {
    guard !moving, !busy, !room["paused"].flag else { return }
    composing = false
    if var layout = draft, deploying {
      guard layout.owns(cell) else { return }
      if let first = selected {
        if first == cell {
          selected = nil
        } else if let issue = layout.swap(first, cell) {
          placementIssue = issue
        } else {
          draft = layout
          if sound { stage.play("place", on: audio, orientation: orientation) }
          selected = nil
        }
      } else {
        pickUp(cell)
      }
    } else if !waiting, let first = selected, prompt["legal"][String(first)][String(cell)].exists,
      prompt["choices"]["\(first)-\(cell)"].exists
    {
      selected = nil
      onAct("\(first)-\(cell)", "")
    } else if playing, let piece = FlagNote(state, at: cell) {
      note = piece
    } else if !waiting {
      if selected != cell && prompt["legal"][String(cell)].exists { pickUp(cell) }
      else { selected = nil }
    }
  }

  private func pickUp(_ cell: Int) {
    selected = cell
    if sound { stage.play("pick", on: audio, orientation: orientation, cell: cell) }
  }

  private func pickRuleRank(_ rank: String) {
    guard let draft, deploying, !busy, !room["paused"].flag else { return }
    let matches = draft.ranks.indices.filter { draft.ranks[$0] == rank }
      .map { draft.offset + FlagMap.slots[$0] }
    guard !matches.isEmpty else { return }
    if let current = selected, let pos = matches.firstIndex(of: current) {
      pickUp(matches[(pos + 1) % matches.count])
    } else {
      pickUp(matches[0])
    }
  }

  private var selectedRank: String? {
    guard let draft, deploying, let cell = selected,
      let idx = FlagMap.slots.firstIndex(of: cell - draft.offset)
    else { return nil }
    return draft.ranks[idx]
  }

  private func copyCode() {
    let code = room["code"].text
    guard !code.isEmpty else { return }
    UIPasteboard.general.string = code
    copied = true
    Task {
      try? await Task.sleep(for: .seconds(1.8))
      copied = false
    }
  }

  var body: some View {
    let faces = RoomFaces(seats)
    GeometryReader { screen in
      let compactChat = playing && composing && (vertical == .compact || screen.size.height < 440)
      let short = screen.size.height < 190 || compactChat
      VStack(spacing: 0) {
        if !short { header }
        if room["usageCredit"]["reward"].double > 0 || room["usageCredit"]["low"].flag {
          LiveRoomCredits(meter: room["usageCredit"]) { onAction("claimCredits", [:]) }
        }
        GeometryReader { geo in
          let wide = vertical == .compact
          let layout = wide ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
          let chatHeight: CGFloat = compactChat ? min(176, max(132, geo.size.height - 145))
            : composing ? 222 : min(222, max(190, geo.size.height * 0.29))
          let panelHeight: CGFloat = waiting && room["credit"].exists
            ? min(430, geo.size.height * 0.62) : playing ? chatHeight : waiting ? 246 : 198
          let grid = FlagGrid(
            width: wide ? geo.size.width * 0.51 : min(geo.size.width - 6, 550),
            height: wide ? geo.size.height : geo.size.height - panelHeight,
            portrait: !wide && !waiting && !composing)
          layout {
            if grid.size.width >= 145 {
              boardView(grid, faces: faces)
                .simultaneousGesture(TapGesture().onEnded { composing = false })
            }
            if playing {
              playPanel(faces: faces, short: short)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.ink.opacity(0.70))
            } else {
              ScrollView {
                if waiting {
                  lobbyPanel(faces: faces)
                } else if let draft {
                  deployPanel(draft: draft)
                }
              }
              .contentMargins(.horizontal, 14, for: .scrollContent)
              .contentMargins(.vertical, 8, for: .scrollContent)
              .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if waiting { waitingControls }
    }
    .background(FlagBackdrop())
    .arenaSwipeBack {
      if composing { composing = false }
      else if zoom { zoom = false }
      else { onLeaveView() }
    }
    .task(id: busy) {
      showBusy = false
      guard busy else { return }
      do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
      if !Task.isCancelled { showBusy = true }
    }
    .overlay {
      if busy && showBusy {
        ProgressView()
          .tint(.white)
          .padding(14)
          .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 12))
      }
    }
    .safeAreaInset(edge: .bottom) {
      if !error.isEmpty {
        Button(action: onRefresh) {
          HStack(spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill")
            Text(gameText(error) + (disconnected ? tr(" · 重试", " · Retry") : ""))
              .lineLimit(2)
          }
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.orange)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .background(Color(rgb: 0x101d48).opacity(0.95), in: RoundedRectangle(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).stroke(.orange.opacity(0.45)))
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
      }
    }
    .sheet(isPresented: $showingRules) { FlagRulesSheet() }
    .sheet(item: $formation) { mode in
      if let draft {
        FlagFormationSheet(mode: mode, account: account, pieces: draft.ranks) { ranks in
          guard deploying, self.draft?.offset == draft.offset else { return }
          self.draft?.ranks = ranks
          selected = nil
        }
      }
    }
    .sheet(item: $note) { piece in
      FlagNoteEditor(
        note: piece, state: room["state"],
        reference: room["canChat"].flag ? { referencedPiece = piece.id } : nil
      ) { ranks in
        onAction("mark", ["piece": piece.id, "markGame": room["markGame"].text, "ranks": ranks])
      }
    }
    .sheet(
      item: Binding<ArmySeatPick?>(
        get: { pickingSeat.map(ArmySeatPick.init) },
        set: { pickingSeat = $0?.id }
      )
    ) { target in
      let sKey = target.id
      let label = gameText(seats[sKey]["position"].text.isEmpty ? (FlagMap.names[sKey] ?? sKey) : seats[sKey]["position"].text)
      RoomModelPickerSheet(
        title: tr("选择 \(label) 选手", "Choose \(label) model"),
        seat: sKey,
        seatLabel: label,
        currentModel: room["models"][sKey].text,
        options: roomModelOptions(room),
        offers: room["offers"], pro: room["credit"]["pro"].flag,
        canSwap: waiting && !room["paused"].flag,
        canApplyAll: waiting && !room["paused"].flag && room["models"].keys.count > 1,
        onMix: room["canMixModels"].flag ? {
          onAction("mix_models", ["seat": sKey])
        } : nil,
        onPick: { modelKey, applyAll in
          onAction("model", ["seat": sKey, "model": modelKey, "all": applyAll])
        },
        onSwap: {
          onAction("swap", ["seat": sKey])
        },
        onInviteCode: waiting && !room["code"].text.isEmpty
          ? { onAction("reserve", ["seat": sKey, "byCode": true]) }
          : nil
      )
    }
    .confirmationDialog(
      room["surrender"].text == "team"
        ? tr("确定投降？本局将直接判负。", "Surrender this match?")
        : tr("确定本军投降？撤下全部棋子，队友继续作战。", "Surrender your army? Your ally continues."),
      isPresented: $confirmingSurrender,
      titleVisibility: .visible
    ) {
      Button(tr("确认投降", "Surrender"), role: .destructive) {
        onAction("junqi_surrender", ["ticket": prompt["ticket"].text, "match": room["match"].text])
      }
    }
    .confirmationDialog(
      ArenaCredits.ending(room, fallback: tr("结束当前对局并返回选人？", "End this match and return to the lobby?")),
      isPresented: $confirmingReset, titleVisibility: .visible
    ) {
      Button(tr("返回选人", "Back to lobby"), role: .destructive) {
        onAction("reset", ["closeVersion": room["closeVersion"].text])
      }
    }
    .flagPlacementAlert($placementIssue)
    .alert(tr("修改昵称", "Change nickname"), isPresented: $renaming) {
      TextField(tr("你的昵称", "Your nickname"), text: $nickname)
      Button(tr("保存", "Save")) {
        let trimmed = String(nickname.trimmingCharacters(in: .whitespacesAndNewlines).prefix(12))
        if !trimmed.isEmpty {
          onAction("rename", ["name": trimmed])
        }
      }
      Button(tr("取消", "Cancel"), role: .cancel) {}
    }
    .onChange(of: prompt["ticket"].text, initial: true) { _, _ in
      formation = nil
      if room["paused"].flag && room["state"]["phase"].text == "deploy" { return }
      selected = nil
      draft = deploying ? draft ?? ArmyLayout(board: room["state"]["board"].strings, seat: seat) : nil
    }
    .onChange(of: room["stamp"].text, initial: true) { _, _ in
      let frame = room["state"]
      stage.receive(frame, seat: seat, animate: true)
    }
    .task(id: "\(stage.complete)-\(sound)-\(reduce)-\(scene == .active)") {
      guard scene == .active else { return }
      await GameFrameClock.run(while: { !stage.complete }, reduced: { reduce }) { seconds in
        let cues = stage.advance(min(0.08, seconds) * (reduce ? 2 : 1.35),
                                 pickedBy: stage.reviewingRoom ? nil : seat)
        if sound && scene == .active {
          for cue in cues { stage.play(cue, on: audio, orientation: orientation) }
        }
      }
    }
    .onChange(of: sound) { _, enabled in if !enabled { audio.stop() } }
    .onChange(of: scene) { _, next in
      if next != .active { audio.stop() }
    }
    .onDisappear { audio.stop() }
    .preferredColorScheme(.dark)
  }

  private var header: some View {
    let meter = room["usageCredit"]
    let inline = meter.exists && !meter["low"].flag && meter["reward"].double <= 0
    return FlagHeaderBar(backLabel: tr("房间大厅", "Rooms hall"),
                         meter: inline ? meter : Field(), onBack: onLeaveView) {
      RoomPeopleButton()
      Button(action: toggleSound) {
        FlagHeaderPill { Image(systemName: sound ? "speaker.wave.2.fill" : "speaker.slash") }
      }
      .accessibilityLabel(tr("音效", "Sound"))
      .accessibilityValue(sound ? tr("开", "On") : tr("关", "Off"))
      Button { zoom.toggle() } label: {
        FlagHeaderPill { Image(systemName: zoom ? "minus.magnifyingglass" : "plus.magnifyingglass") }
      }
      .accessibilityLabel(tr("缩放棋盘", "Zoom board"))
      .accessibilityIdentifier("room-zoom")
      Menu {
        Button(tr("规则", "Rules"), systemImage: "book.closed") { showingRules = true }
        if host && !waiting {
          Button(tr("返回选人", "Back to lobby"), systemImage: "arrow.uturn.backward") {
            confirmingReset = true
          }
        }
        if canSurrender {
          Button(tr("投降", "Surrender"), systemImage: "flag", role: .destructive) {
            confirmingSurrender = true
          }
        }
        if host {
          Button(tr("解散房间", "Close room"), systemImage: "xmark.circle", role: .destructive) {
            onCloseRoom()
          }
        }
      } label: {
        FlagHeaderPill { Image(systemName: "ellipsis") }
      }
      .accessibilityLabel(tr("房间操作", "Room actions"))
    }
    .buttonStyle(.plain)
  }

  private func boardView(_ viewport: FlagGrid, faces: RoomFaces) -> some View {
    let current = board
    let locked = moving
    let shown = state
    let marks = shown["marks"]
    let direction = orientation
    let setup = deploying ? draft : nil
    let mayMark = shown["markHints"].exists && !room["paused"].flag
    let legal = locked ? Field() : prompt["legal"]
    let targets = selected.map { legal[String($0)].keys.compactMap(Int.init) } ?? []
    let grid = viewport.enlarged(zoom ? 1.8 : 1)
    let activeSeat = waiting || !shown["result"].text.isEmpty ? "" :
      locked ? stage.move?.seat ?? "" : shown["active"].text
    let winners = Set(state["winner"].text.split(separator: ",").map(String.init))

    return ScrollView([.horizontal, .vertical], showsIndicators: false) {
      ZStack {
        FlagSurface().allowsHitTesting(false)
        if current.count == 129 {
          FlagPieces(
            stage: stage,
            board: current,
            selection: selected,
            targets: targets,
            marks: [],
            isPlan: false,
            force: false,
            traced: waiting || !stage.landed ? nil : FlagRoute(shown["log"][0]["path"].numbers),
            traceSeat: waiting ? "" : state["log"][0]["seat"].text, orientation: orientation,
            notes: marks
          )
          .allowsHitTesting(false)
        }
        ForEach(zoom ? [] : sides, id: \.self) { side in
          let sideActive = !waiting && activeSeat == side
          let sideThinking = sideActive && isAIThinking
          let sideMyTurn = !moving && sideActive && prompt.exists && state["phase"].text != "deploy"
          FlagRoomCommander(
            seat: side,
            seatInfo: seats[side],
            playerState: state["players"][side],
            portrait: faces.portraits[side] ?? seats[side]["avatar"].text,
            size: grid.size.width, height: grid.size.height,
            isActive: sideActive,
            isWaiting: waiting,
            relation: relation(for: side),
            won: winners.contains(side),
            isThinking: sideThinking,
            isMyTurn: sideMyTurn,
            deployLabel: deployStatus(for: side),
            quip: latestQuip(for: side), playing: !room["paused"].flag,
            reaction: reaction(for: side), orientation: orientation
          )
        }
        if !waiting { FlagEffects(stage: stage, orientation: orientation) }
        if !waiting && current.count == 129 {
          ForEach(current.indices, id: \.self) { i in
            let cell = grid.cell(i, direction)
            let target = targets.contains(i)
            let source = legal[String(i)].exists
            let editable = current[i].hasSuffix("?") && mayMark
            Button {
              select(i)
            } label: {
              Color.clear.frame(width: cell.width, height: cell.height).contentShape(Rectangle())
            }
            .position(x: cell.midX, y: cell.midY)
            .accessibilityLabel(
              "\(i + 1) " + FlagVision.name(current[i])
                + FlagNote.label(marks[String(i)]["ranks"].strings)
                + (target ? tr(" 可行军", " Destination") : "")
            )
            .accessibilityIdentifier(
              target ? "room-destination-\(i)" : source ? "room-source-\(i)" : "room-cell-\(i)"
            )
            .disabled(busy || locked || (!editable && !target && !source && setup?.owns(i) != true))
          }
        }
      }
      .frame(width: grid.size.width, height: grid.size.height)
    }
    .scrollDisabled(!zoom)
    .frame(width: viewport.size.width, height: viewport.size.height)
    .defaultScrollAnchor(.bottom)
    .id(zoom)
  }

  private var waitingControls: some View {
    let keys = sides.filter { seats[$0].exists }
    let humanWaiting = keys.contains { seats[$0]["human"].flag && !seats[$0]["ready"].flag }
    let pendingNonCode = keys.contains { seats[$0]["reserved"].flag && !seats[$0]["byCode"].flag }
    let openByCode = keys.filter { seats[$0]["reserved"].flag && seats[$0]["byCode"].flag }.count
    let options = roomModelOptions(room)
    let hasInvalidModel = host && keys.contains { key in
      guard !seats[key]["human"].flag && !seats[key]["reserved"].flag else { return false }
      let model = room["models"][key].text
      return model.isEmpty || !options[model].exists
    }
    let canFill = openByCode > 0 && room["canFill"].flag && keys.allSatisfy {
      !seats[$0]["human"].flag || seats[$0]["ready"].flag || seats[$0]["byCode"].flag
    }

    return VStack(spacing: 6) {
      if host {
        RoomCreditLine(credit: room["credit"]) { onAction("claimCredits", [:]) }
        let label = hasInvalidModel
          ? (room["canManageModels"].flag ? tr("请更换已停用模型", "Replace disabled model")
             : tr("请选择 AI 形象或邀请真人", "Choose AI characters or invite players"))
          : canFill
            ? tr("AI 补齐并开始", "Fill with AI & Start")
            : pendingNonCode
              ? tr("等待好友加入", "Waiting for friends")
              : humanWaiting
                ? tr("等待好友准备", "Waiting for ready")
                : tr("开始布阵", "Start deployment")
        RoomStartButton(room: room,
          title: hasInvalidModel ? label : ArenaCredits.start(label, room),
          icon: "flag.fill",
          minHeight: 48,
          fontSize: 16,
          disabled: !room["credit"]["error"].text.isEmpty || hasInvalidModel || (humanWaiting && !canFill) || pendingNonCode
        ) {
          onAction("start", canFill ? ["fill": true] : [:])
        }
      } else {
        let ready = seats[seat]["ready"].flag
        FlagGoldButton(
          title: ready ? tr("取消准备", "Unready") : tr("准备", "Ready"),
          minHeight: 48,
          fontSize: 16
        ) {
          onAction("ready", ["ready": !ready])
        }
      }
    }.arenaDock()
  }

  private func lobbyPanel(faces: RoomFaces) -> some View {
    let keys = sides.filter { seats[$0].exists }
    let openByCode = keys.filter { seats[$0]["reserved"].flag && seats[$0]["byCode"].flag }.count
    let freeSlots = keys.filter { !seats[$0]["human"].flag || (seats[$0]["reserved"].flag && seats[$0]["byCode"].flag) }.count
    let options = roomModelOptions(room)

    return VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .firstTextBaseline) {
        Text(tr("真人 VS AI", "Human VS AI"))
          .font(.system(size: 18, weight: .bold))
        if !room["code"].text.isEmpty {
          Text(room["code"].text)
            .font(.system(size: 13, weight: .bold, design: .monospaced))
            .foregroundStyle(Color(rgb: 0xc4d5f2))
        }
        Spacer()
        if host {
          Button(tr("解散房间", "Close room")) { onCloseRoom() }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Color(rgb: 0xefa19d))
        } else {
          Button(tr("离开房间", "Leave room")) { onAction("leave", [:]) }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Color(rgb: 0xc4d5f2))
        }
      }

      if keys.contains(where: { !seats[$0]["human"].flag && !seats[$0]["reserved"].flag }) {
        Label {
          FlagEngineLabel(engines: FlagEngines(room), room: true)
        } icon: {
          Image(systemName: "checkerboard.rectangle")
        }
        .font(.footnote.weight(.medium))
        .foregroundStyle(Color(rgb: 0xc4d5f2))
      }

      if host && freeSlots > 0 {
        HStack {
          HStack(spacing: 8) {
            Text(tr("房号邀请", "Room code invites"))
              .font(.system(size: 13))
              .foregroundStyle(Color(rgb: 0xc4d5f2))
            Menu {
              ForEach(0...freeSlots, id: \.self) { count in
                Button(tr("\(count) 人", "\(count) seats")) {
                  onAction("openSeats", ["count": count])
                }
              }
            } label: {
              HStack(spacing: 4) {
                Text(tr("\(openByCode) 人", "\(openByCode) seats"))
                Image(systemName: "chevron.up.chevron.down").font(.caption2)
              }
              .font(.system(size: 13, weight: .semibold))
              .foregroundStyle(.white)
              .padding(.horizontal, 10)
              .padding(.vertical, 5)
              .background(Color(rgb: 0xbcdeff).opacity(0.1), in: RoundedRectangle(cornerRadius: 7))
              .overlay(RoundedRectangle(cornerRadius: 7).stroke(Color(rgb: 0xaacdff).opacity(0.24)))
            }
          }
          Spacer()
          if openByCode > 0 {
            Button(action: copyCode) {
              Text(copied ? tr("已复制", "Copied") : tr("复制房号", "Copy code"))
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(copied ? Color.lagoon : Color.ice)
            }
          }
        }
      }

      VStack(spacing: 0) {
        ForEach(keys, id: \.self) { key in
          let p = seats[key]
          let tint = Color(rgb: ArmyPaint(key).tint)
          let subtitle: String = {
            if p["reserved"].flag {
              return p["byCode"].flag ? tr("等待房号加入", "Waiting for code") : tr("等待好友加入", "Waiting for invite")
            }
            if p["human"].flag {
              if p["host"].flag { return tr("房主", "Host") }
              return p["ready"].flag ? tr("已准备", "Ready") : tr("未准备", "Not ready")
            }
            let offer = room["offers"][room["models"][key].text]
            if offer.exists { return ArenaCredits.offerLabel(offer) }
            return p["detail"].text.isEmpty ? "AI" : gameText(p["detail"].text)
          }()

          let isAI = !p["human"].flag && !p["reserved"].flag
          let canPick = host && isAI && room["options"].exists
          let model = room["models"][key].text
          let invalid = host && isAI && !model.isEmpty && model != "local" && !options[model].exists

          HStack(spacing: 10) {
            VStack(spacing: 2) {
              Text(gameText(p["position"].text.isEmpty ? (FlagMap.names[key] ?? key) : p["position"].text))
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(tint)
              Text(relation(for: key))
                .font(.system(size: 11))
                .foregroundStyle(Color(rgb: 0xc4d5f2))
            }
            .frame(width: 38)

            RoomSeatLabel(editable: canPick, pick: { pickingSeat = key }) {
              HStack(spacing: 10) {
                faces.face(key, size: 38)

                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 4) {
                    Text(p["reserved"].flag ? tr("真人", "Player") : p["avatar"].text == "unassigned" ? tr("待选形象", "Choose character") : Cast.roomName(p))
                      .font(.system(size: 14, weight: .semibold))
                      .foregroundStyle(.white)
                      .lineLimit(1)
                    if canPick {
                      Image(systemName: "chevron.down")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(invalid ? Color.sand : Color(rgb: 0xc4d5f2))
                    }
                  }
                  if invalid || !subtitle.isEmpty {
                    Text(invalid ? tr("模型已停用，请更换", "Disabled model") : subtitle)
                      .font(.system(size: 12))
                      .foregroundStyle(
                        invalid
                          ? Color.sand
                          : p["ready"].flag && !p["host"].flag
                            ? Color(rgb: 0x63ebbf)
                            : Color(rgb: 0xc4d5f2)
                      )
                      .lineLimit(1)
                  }
                }
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(Rectangle())
            }
            .accessibilityIdentifier("room-seat-" + key)

            if host {
              if p["host"].flag {
                roomSeatButton(tr("改昵称", "Rename")) {
                  nickname = p["name"].text
                  renaming = true
                }
              } else if !p["human"].flag {
                roomSeatButton(tr("房号邀请", "Invite")) {
                  onAction("reserve", ["seat": key, "byCode": true])
                }
              } else if p["reserved"].flag {
                VStack(spacing: 3) {
                  if p["byCode"].flag {
                    roomSeatButton(copied ? tr("已复制", "Copied") : tr("复制房号", "Copy"), action: copyCode)
                  }
                  Button(tr("换回 AI", "Set AI")) {
                    onAction("cancel_invite", ["seat": key])
                  }
                  .font(.system(size: 11, weight: .medium))
                  .foregroundStyle(Color(rgb: 0xc4d5f2))
                }
              } else {
                roomSeatButton(tr("移出", "Remove")) {
                  onAction("remove", ["seat": key])
                }
              }
            }
          }
          .padding(.vertical, room["credit"].exists ? 7 : 10)
          .overlay(alignment: .top) {
            Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.22)).frame(height: 1)
          }
        }
      }
    }
  }

  private func roomSeatButton(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title).font(.footnote.weight(.semibold))
        .padding(.horizontal, 12).frame(minHeight: 34)
        .background(Color.raised, in: Capsule()).arenaTarget()
    }
    .buttonStyle(.plain)
  }

  private func deployPanel(draft: ArmyLayout) -> some View {
    let hintText: String = {
      if let i = selected, board.indices.contains(i) {
        return FlagText.selection(FlagVision.rank(board[i]))
      }
      return tr("点选两枚棋子交换位置", "Tap two pieces to swap")
    }()

    return VStack(alignment: .leading, spacing: 10) {
      FlagDeploymentTitle(title: tr("秘密布阵", "Deployment"), hint: hintText)

      HStack(spacing: 10) {
        HStack(spacing: 0) {
          Menu {
            Button(FormationMode.save.title) { formation = .save }
            Button(FormationMode.load.title) { formation = .load }
            Divider()
            ForEach(prompt["formations"].keys, id: \.self) { name in
              Button(FlagText.formation(name)) {
                let set = prompt["formations"][name].strings
                if set.count == 25 {
                  self.draft?.ranks = set
                  selected = nil
                }
              }
            }
            Button(tr("随机换阵", "Shuffle")) {
              self.draft?.ranks = FlagMap.layout(draft.ranks)
              selected = nil
            }
          } label: {
            VStack(spacing: 4) {
              Image(systemName: "square.grid.2x2")
                .font(.system(size: 16, weight: .semibold))
              Text(gameText("换阵"))
                .font(.system(size: 12, weight: .medium))
            }
            .foregroundStyle(Color(rgb: 0xedf5ff))
            .frame(maxWidth: .infinity, minHeight: 46)
          }

          Rectangle().fill(Color(rgb: 0xaacdff).opacity(0.24)).frame(width: 1, height: 22)

          Button {
            self.draft?.ranks = FlagMap.layout(draft.ranks)
            selected = nil
          } label: {
            VStack(spacing: 4) {
              Image(systemName: "shuffle")
                .font(.system(size: 16, weight: .semibold))
              Text(tr("随机", "Shuffle"))
                .font(.system(size: 12, weight: .medium))
            }
            .foregroundStyle(Color(rgb: 0xedf5ff))
            .frame(maxWidth: .infinity, minHeight: 46)
          }
          .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity)

        FlagGoldButton(
          title: tr("确认布阵", "Deploy"),
          icon: "flag.fill",
          minHeight: 48,
          fontSize: 16
        ) {
          onAct("deploy", draft.command)
        }
        .accessibilityIdentifier("room-deploy")
        .frame(maxWidth: 158)
      }

      FlagFormationRules(selectedRank: selectedRank, onPickRank: pickRuleRank)
        .padding(.top, 2)
    }
  }

  private func playPanel(faces: RoomFaces, short: Bool) -> some View {
    let active = moving ? stage.move?.seat ?? state["active"].text : state["active"].text
    let army = gameText(FlagMap.names[active] ?? active)
    let headline: String = {
      if room["paused"].flag {
        return FlagText.pause(room["pause_reason"].text)
      }
      if !state["result"].text.isEmpty { return FlagText.result(state["result"].text) }
      if moving {
        if stage.landed, let move = stage.move { return army + " · " + move.verdict }
        return tr("\(army)行军中", "\(army) moving")
      }
      if state["phase"].text == "deploy" { return tr("等待布阵", "Waiting for deployment") }
      if let i = selected, board.indices.contains(i) {
        return FlagVision.name(board[i]) + tr(" · 选择落点", " · Choose destination")
      }
      if prompt.exists { return tr("轮到你行军", "Your move") }
      return tr("\(army)行军", "\(army) to move")
    }()
    return VStack(spacing: 0) {
      if !short {
        HStack(spacing: 7) {
          let finished = room["phase"].text == "finished" && !moving
          if finished {
            Image(systemName: "trophy.fill").foregroundStyle(Color.sand)
          } else if !active.isEmpty { faces.face(active, size: 28) }
          Text(headline)
            .font(.system(size: 16, weight: .bold))
            .foregroundStyle(finished || (!moving && prompt.exists) ? Color.sand : .white)
            .lineLimit(room["paused"].flag ? 2 : 1).minimumScaleFactor(0.75)
            .accessibilityIdentifier("room-army-action")
          Spacer(minLength: 0)
          if stage.reviewingRoom {
            Button(tr("回到当前", "Live")) { stage.returnToRoom() }
              .font(.footnote.bold()).foregroundStyle(Color.ice)
              .frame(minHeight: 40)
              .accessibilityIdentifier("room-army-live")
          } else if stage.canReviewRoom && !moving && prompt.exists && !busy && selected == nil {
            Button {
              composing = false
              stage.reviewRoomMoves()
            } label: {
              Label(tr("回看上轮", "Replay"), systemImage: "gobackward")
                .font(.footnote.bold()).foregroundStyle(Color.ice)
                .lineLimit(1).frame(minHeight: 40)
            }
            .accessibilityIdentifier("room-army-review")
          }
          if room["paused"].flag && host {
            Button(tr("恢复", "Resume")) { onAction("resume", [:]) }
              .font(.subheadline.bold()).foregroundStyle(Color.lagoon)
          } else {
            Text(tr("第 \(state["turn"].int) / \(state["max_turns"].int) 步",
                    "Move \(state["turn"].int) / \(state["max_turns"].int)"))
              .font(.system(size: 12, weight: .medium).monospacedDigit())
              .foregroundStyle(Color(rgb: 0xc4d5f2))
              .contentTransition(.numericText())
              .accessibilityIdentifier("room-army-progress")
          }
          if finished {
            RoomRematchButton(room: room, busy: busy, siteOwner: siteOwner, send: onAction)
          }
        }
        .frame(minHeight: room["phase"].text == "finished" ? 48 : 42)
        if stage.historyGap {
          Text(tr("行军记录不完整，已同步到当前棋局", "Some moves are missing. Showing the current board."))
            .font(.footnote).foregroundStyle(Color.sand)
        }
      }
      ArmyHistory(
        state: state, seats: seats, seat: seat, faces: faces, short: short,
        canChat: room["canChat"].flag, markGame: room["markGame"].text,
        composing: $composing, onChat: onChat, piece: $referencedPiece)
    }
  }
}

private struct ArmySeatPick: Identifiable {
  let id: String
}
