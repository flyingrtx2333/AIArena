import SwiftUI
import UIKit

// The room API measures Python string length and accepts single-line messages.
// Keep the original editor contents intact, including marked text and emoji.
struct CouncilSpeech {
  let line: String
  let limit: Int

  init(_ text: String, limit: Int) {
    self.limit = limit
    line = text.replacingOccurrences(of: "\r\n", with: " ")
      .components(separatedBy: CharacterSet.newlines.union(.init(charactersIn: "\t")))
      .joined(separator: " ")
  }

  var count: Int { line.unicodeScalars.count }
  var excess: Int { max(0, count - limit) }
  func canSend(required: Bool) -> Bool {
    excess == 0 && (!required || !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }
}

struct CouncilRoom: View {
  let room: Field
  let busy: Bool
  let error: String
  let disconnected: Bool
  let onAction: (String, [String: Any]) -> Void
  let onAct: (String, String) -> Void
  let onLeaveView: () -> Void
  let onCloseRoom: () -> Void
  let onRefresh: () -> Void

  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.verticalSizeClass) private var vertical
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @AppStorage("council.automaticCamera") private var automaticCamera = true
  @Environment(\.scenePhase) private var appPhase
  let soundOn: Bool
  let toggleSound: () -> Void
  @State private var nightDraft = ""
  @State private var confirmingReset = false
  @FocusState private var editing: Bool

  @State private var director = CouncilDirector()
  @State private var audio = CouncilAudio()
  @State private var tab = 0
  @State private var speech = ""
  @State private var copied = false
  @State private var pickingSeat: String?
  @State private var inspectingSeat: String?
  @State private var pinnedSeat: String?
  @State private var dismissedShot: Int?
  @State private var renaming = false
  @State private var nickname = ""
  @State private var confirmingExplode = false
  @State private var lastLogCount = 0
  @State private var lastPhaseKey = ""
  @State private var thinkingStartedAt: Date = .now

  private var seats: Field { room["seats"] }
  private var seatKeys: [String] { seats.keys }
  private var state: Field { room["state"] }
  private var prompt: Field { room["prompt"] }
  private var me: String { room["me"].text }
  private var host: Bool { room["owner"].flag }
  private var waiting: Bool { room["phase"].text == "lobby" }

  private static let specialNames: [String: String] = [
    "seer": "预言家",
    "witch": "女巫",
    "hunter": "猎人",
    "fool": "白痴",
  ]

  private static let roleHints: [String: String] = [
    "wolf": "与狼队密议，淘汰全部神职或村民",
    "seer": "每晚查验一人的阵营",
    "witch": "每晚最多使用一种药",
    "villager": "从发言和票型中找出狼人",
    "hunter": "被刀或放逐时可开枪，中毒除外",
    "fool": "首次被放逐可免死，失去投票权",
  ]

  private func seatLabel(_ key: String) -> String {
    let pos = seats[key]["position"].text
    return pos.isEmpty ? key : gameText(pos)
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

  private func lineupSummary() -> (counts: String, specials: String) {
    let lineup = room["lineup"]
    let wolves = lineup["wolves"].int
    let villagers = lineup["villagers"].int
    let specials = lineup["specials"].strings
    let counts = "\(wolves) " + tr("狼", "W") + " · \(villagers) " + tr("民", "V") + " · \(specials.count) " + tr("神", "S")
    let specialText = specials.map { gameText(Self.specialNames[$0] ?? $0) }.joined(separator: " · ")
    return (counts, specialText)
  }

  private func nightStageLabel(_ stage: String) -> String {
    switch stage {
    case "whisper": return tr("狼队正在密议…", "Wolves conferring…")
    case "wolf": return tr("等待狼人行动", "Waiting for wolves")
    case "seer": return tr("预言家正在查验…", "Seer checking…")
    case "witch": return tr("女巫正在斟酌…", "Witch deciding…")
    case "powers": return tr("神职正在行动…", "Roles acting…")
    case "settling": return tr("结算中…", "Resolving…")
    default: return tr("夜晚降临…", "Night falling…")
    }
  }

  private func aiSeatInvalid(_ key: String) -> Bool {
    let p = seats[key]
    guard !p["human"].flag && !p["reserved"].flag else { return false }
    let model = room["models"][key].text
    return model.isEmpty || !roomModelOptions(room)[model].exists
  }

  private func syncDirector() {
    let phaseKey = "\(room["phase"].text)-\(room["match"].text)-\(state["phase"].text)-\(state["day"].int)"
    if waiting {
      if lastPhaseKey != phaseKey {
        lastPhaseKey = phaseKey
        lastLogCount = 0
        let lineup = lineupSummary()
        director.playLive(
          [
            CouncilBeat(
              .phase,
              tr("真人 VS AI", "Human VS AI"),
              day: 1,
              night: true,
              text: lineup.counts
            )
          ],
          still: true
        )
      }
      return
    }

    let log = state["log"].rows
    let finished = !state["result"].text.isEmpty

    // Rejoining mid-game: jump directly to latest beat without replaying history.
    if lastLogCount == 0 && !log.isEmpty && lastPhaseKey.isEmpty {
      lastLogCount = log.count
      lastPhaseKey = phaseKey
      let day = max(1, state["day"].int)
      let beat: CouncilBeat = finished
        ? CouncilBeat(
          .finish, "终局", day: day, text: state["reason"].text,
          outcome: state["result"].text, cutoff: log.count
        )
        : log.reversed().compactMap {
          CouncilBeat.live(from: $0, day: day, seats: seatKeys, cutoff: log.count)
        }.first
          ?? CouncilBeat(
            .phase,
            state["label"].text.isEmpty ? "对局中" : state["label"].text,
            day: day,
            night: state["phase"].text == "night",
            cutoff: log.count
          )
      director.playLive([beat], still: true)
      return
    }

    // Match finished transition
    if finished && !lastPhaseKey.hasSuffix("-finished") {
      lastPhaseKey = phaseKey + "-finished"
      lastLogCount = log.count
      director.playLive(
        [
          CouncilBeat(
            .finish, "终局", day: max(1, state["day"].int),
            text: state["reason"].text, outcome: state["result"].text, cutoff: log.count
          )
        ],
        still: false
      )
      return
    }

    // New log entries arrived: animate up to the latest 4 beats.
    if log.count > lastLogCount {
      let newRows = log[lastLogCount...].suffix(4)
      let day = max(1, state["day"].int)
      let beats = newRows.enumerated().compactMap { offset, row in
        CouncilBeat.live(from: row, day: day, seats: seatKeys, cutoff: newRows.startIndex + offset + 1)
      }
      lastLogCount = log.count
      lastPhaseKey = phaseKey
      if !beats.isEmpty {
        dismissedShot = nil
        director.playLive(beats, still: false)
      }
      return
    }

    // Phase changed without new log lines (e.g. entering night 1)
    if phaseKey != lastPhaseKey {
      lastPhaseKey = phaseKey
      let day = max(1, state["day"].int)
      let isNight = state["phase"].text == "night"
      let title = state["label"].text.isEmpty
        ? (isNight ? "黑夜行动" : "白天发言")
        : state["label"].text
      let kind: CouncilBeat.Kind =
        log.isEmpty && isNight ? .opening : isNight ? .dusk : .phase
      director.playLive(
        [CouncilBeat(kind, title, day: day, night: isNight, text: title, cutoff: log.count)],
        still: log.isEmpty && !isNight
      )
    }
  }

  private func closeFocus() {
    dismissedShot = director.shotID
    pinnedSeat = nil
  }

  private func focusedMember(_ scene: CouncilScene) -> CouncilScene.Member? {
    if let pinnedSeat { return scene.person(pinnedSeat) }
    // The preceding public statement can share the screen with our composer.
    // Other prompts keep the table available for selecting a seat.
    let speech = scene.hasPublicSpeech
    guard !waiting, !editing, scene.thinkingSeat == nil, automaticCamera, !reduceMotion, director.landed,
      director.beat.kind != .speech || speech,
      !prompt.exists || (speech && state["phase"].text == "day_speech"),
      !director.stillFrame, !director.complete, dismissedShot != director.shotID,
      director.reactionReady,
      ![.phase, .dawn, .dusk, .finish, .opening].contains(director.beat.kind)
    else { return nil }
    if director.beat.kind == .tally {
      guard director.beat.targets.count == 1, scene.total(director.beat.target) > 0 else {
        return nil
      }
      return scene.person(director.beat.target)
    }
    return scene.person(director.beat.source)
  }

  private func seatStrip(_ scene: CouncilScene, width: CGFloat) -> some View {
    let diameter = max(12, min(42, (width - 20) / CGFloat(max(1, scene.people.count)) - 5))
    return HStack(spacing: 5) {
      ForEach(scene.people) { person in
        person.face(size: diameter)
          .overlay(Circle().stroke(person.id == me ? Color.sand : Color.clear, lineWidth: 2))
          .opacity(person.alive ? 1 : 0.38)
          .accessibilityLabel(person.name)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("council-compact-seats")
  }

  private func speechStrip(_ scene: CouncilScene, member: CouncilScene.Member, line: String, height: CGFloat) -> some View {
    HStack(spacing: 10) {
      member.portrait(index: scene.people.firstIndex { $0.id == member.id } ?? 0,
        cue: StageCue(mood: .idle), playing: !reduceMotion && appPhase == .active, speed: 1)
        .frame(width: min(88, height * 0.79), height: min(110, height)).clipped()
      VStack(alignment: .leading, spacing: 4) {
        Text(member.name).font(.subheadline.bold()).foregroundStyle(Color.sand).lineLimit(1)
        Text(gameText(line)).font(.subheadline).foregroundStyle(.white.opacity(0.9))
          .lineLimit(height >= 100 ? 3 : 2)
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(LinearGradient(colors: [Color(rgb: 0x1d243c), Color(rgb: 0x0b0d17)],
      startPoint: .leading, endPoint: .trailing))
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("council-previous-speaker")
  }

  var body: some View {
    let faces = RoomFaces(seats)
    let scene = CouncilScene(room: room, director: director, faces: faces)
    let actor = focusedMember(scene)

    VStack(spacing: 0) {
      if !editing || vertical != .compact { headerBar }

      GeometryReader { geo in
        let wide = vertical == .compact
        let stageWidth = wide ? geo.size.width * 0.52 : geo.size.width
        let stageHeight = wide
          ? geo.size.height
          : min(geo.size.width * 0.88, max(255, geo.size.height * (waiting ? 0.36 : 0.44)))

        // Keep the last public speaker in view without pushing the composer below the keyboard.
        let prior = editing && state["phase"].text == "day_speech" ? scene.lines.last {
          $0["type"].text == "speech" && !$0["secret"].flag && !$0["text"].text.isEmpty
            && $0["day"].int == state["day"].int
        } : nil
        let available = max(0, wide ? geo.size.height : geo.size.height - 180)
        let speaker = available >= 72 ? prior.flatMap { scene.person($0["seat"].text) } : nil
        let compactWidth = geo.size.width * (wide ? 0.39 : 1)
        let compactHeight: CGFloat = available < 54 ? 0
          : speaker == nil ? 54 : min(wide ? 140 : 110, available)
        let layout = wide
          ? AnyLayout(HStackLayout(spacing: 0))
          : AnyLayout(VStackLayout(spacing: 0))

        layout {
          // Keep the inspector in the same layout slot while acquiring keyboard focus.
          ZStack {
            if !editing {
              stageView(scene: scene, actor: actor, width: stageWidth, height: stageHeight)
            } else if let speaker, let prior {
              speechStrip(scene, member: speaker, line: prior["text"].text, height: compactHeight)
            } else if compactHeight > 0 {
              seatStrip(scene, width: compactWidth)
            }
          }
          .frame(width: editing ? (compactHeight > 0 ? compactWidth : 0) : stageWidth,
            height: editing ? compactHeight : stageHeight)
          .contentShape(Rectangle())
          ScrollViewReader { proxy in
            ScrollView {
              inspector(scene: scene, faces: faces)
                .padding(.horizontal, 12)
                .padding(.top, waiting ? 8 : 0)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: prompt["ticket"].text) { _, ticket in
              if !ticket.isEmpty { proxy.scrollTo("council-prompt", anchor: .top) }
            }
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(Color(rgb: 0x0b0d17).opacity(0.92))
        }
      }
    }
    .background(Color(rgb: 0x080a14).ignoresSafeArea())
    .safeAreaInset(edge: .bottom) {
      if !error.isEmpty {
        Button(action: onRefresh) {
          HStack(spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill")
            Text(error + (disconnected ? tr(" · 重试", " · Retry") : ""))
              .lineLimit(2)
          }
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.orange)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .background(Color(rgb: 0x161926).opacity(0.95), in: RoundedRectangle(cornerRadius: 12))
          .overlay(RoundedRectangle(cornerRadius: 12).stroke(.orange.opacity(0.45)))
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
      }
    }
    .arenaSwipeBack {
      if editing { editing = false }
      else if actor != nil { closeFocus() }
      else { onLeaveView() }
    }
    .arenaDialog(presented: inspectingSeat != nil) {
      if let target = inspectingSeat {
        CouncilDetail(scene: scene, seat: target) { inspectingSeat = nil }
      }
    }
    .sheet(
      item: Binding<SeatPickID?>(
        get: { pickingSeat.map(SeatPickID.init) },
        set: { pickingSeat = $0?.id }
      )
    ) { target in
      let key = target.id
      let canEditLobby = waiting && !room["paused"].flag
      RoomModelPickerSheet(
        title: waiting
          ? tr("选择 \(seatLabel(key)) 选手", "Choose \(seatLabel(key)) model")
          : tr("更换本局模型 · \(seatLabel(key))", "Replace model · \(seatLabel(key))"),
        seat: key,
        seatLabel: seatLabel(key),
        currentModel: room["models"][key].text,
        options: roomModelOptions(room),
        offers: room["offers"], pro: room["credit"]["pro"].flag,
        canSwap: canEditLobby,
        canApplyAll: canEditLobby && room["models"].keys.count > 1,
        onPick: { modelKey, applyAll in
          onAction("model", ["seat": key, "model": modelKey, "all": applyAll])
        },
        onSwap: {
          onAction("swap", ["seat": key])
        },
        onInviteCode: canEditLobby && !room["code"].text.isEmpty
          ? { onAction("reserve", ["seat": key, "byCode": true]) }
          : nil
      )
    }
    .confirmationDialog(
      ArenaCredits.ending(room, fallback: tr("结束当前对局并返回选人？", "End this match and return to the lobby?")),
      isPresented: $confirmingReset, titleVisibility: .visible
    ) {
      Button(tr("返回选人", "Back to lobby"), role: .destructive) {
        onAction("reset", ["closeVersion": room["closeVersion"].text])
      }
    }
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
    .confirmationDialog(
      tr("确定自爆？自爆后立即结束白天并进入黑夜。", "Self-destruct now and end the day?"),
      isPresented: $confirmingExplode,
      titleVisibility: .visible
    ) {
      Button(tr("确认自爆", "Self-destruct"), role: .destructive) {
        onAction("explode", ["ticket": room["explodeTicket"].text, "match": room["match"].text])
      }
    }
    .onChange(of: prompt["ticket"].text) { _, _ in
      editing = false
      speech = ""
    }
    .onChange(of: state["day"].int) { _, _ in nightDraft = "" }
    .onChange(of: state["phase"].text) { _, _ in editing = false }
    .toolbar {
      ToolbarItemGroup(placement: .keyboard) {
        Spacer()
        Button(tr("完成", "Done")) { editing = false }
      }
    }
    .onChange(of: scene.thinkingSeat, initial: true) { _, seat in
      if seat != nil { thinkingStartedAt = .now }
    }
    .onChange(of: "\(room["phase"].text)-\(room["match"].text)-\(state["log"].rows.count)-\(state["phase"].text)-\(state["result"].text)", initial: true) { _, _ in
      syncDirector()
    }
    .task(id: "\(director.shotID)-\(soundOn)-\(waiting)-\(room["paused"].flag)-\(appPhase == .active)") {
      guard !waiting, !room["paused"].flag, appPhase == .active else {
        audio.pause()
        return
      }
      if soundOn { audio.update(director, speed: 1) } else { audio.stop() }
      guard !director.stillFrame else { return }
      let shot = director.shotID
      await GameFrameClock.run(
        while: { !director.complete && shot == director.shotID }, reduced: { reduceMotion }
      ) { elapsed in
        if let cue = director.advance(seconds: min(0.09, elapsed)), soundOn {
          audio.impact(cue, on: director.beat)
        }
      }
    }
    .onDisappear { audio.stop() }
    .preferredColorScheme(.dark)
  }

  private var headerBar: some View {
    HStack(spacing: 6) {
      Button(action: onLeaveView) {
        Image(systemName: "chevron.left")
          .font(.system(size: 15, weight: .semibold))
          .foregroundStyle(.white)
          .frame(width: 34, height: 34)
          .background(.white.opacity(0.09), in: Circle())
          .overlay(Circle().stroke(.white.opacity(0.24), lineWidth: 1))
      }
      .buttonStyle(.plain)
      .accessibilityLabel(tr("房间大厅", "Rooms hall"))

      if busy {
        ProgressView().controlSize(.small).tint(Color.sand)
          .accessibilityLabel(tr("同步中", "Syncing"))
      } else {
        Image(systemName: "moon.stars.fill").font(.system(size: 15)).foregroundStyle(Color.sand)
      }

      Text(tr("狼人杀", "Werewolf"))
        .font(.system(size: 17, weight: .heavy))
        .foregroundStyle(.white)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)

      Spacer(minLength: 4)

      HStack(spacing: 5) {
        Button {
          automaticCamera.toggle()
        } label: {
          Image(systemName: automaticCamera ? "video.fill" : "video.slash")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(automaticCamera ? Color.sand : Color.dim)
            .frame(width: 32, height: 30)
            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.2)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(automaticCamera ? gameText("切换全景") : gameText("开启自动运镜"))

        Button {
          toggleSound()
        } label: {
          Image(systemName: soundOn ? "speaker.wave.2.fill" : "speaker.slash")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(soundOn ? Color.ice : Color.dim)
            .frame(width: 32, height: 30)
            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.2)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("音效", "Sound"))

        if host && !waiting {
          Button {
            confirmingReset = true
          } label: {
            Text(tr("选人", "Lobby"))
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(.white)
              .lineLimit(1)
              .fixedSize(horizontal: true, vertical: false)
              .padding(.horizontal, 8)
              .frame(minHeight: 30)
              .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
              .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.2)))
          }
          .buttonStyle(.plain)
        }

        if host {
          Button(tr("解散", "Close")) { onCloseRoom() }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Color(rgb: 0xefa19d))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, 8)
            .frame(minHeight: 30)
            .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(rgb: 0xefa19d).opacity(0.32)))
            .buttonStyle(.plain)
        } else {
          Button(tr("离开", "Leave")) { onAction("leave", [:]) }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Color(rgb: 0xc4d5f2))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, 8)
            .frame(minHeight: 30)
            .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white.opacity(0.2)))
            .buttonStyle(.plain)
        }
      }
      .fixedSize(horizontal: true, vertical: false)
    }
    .padding(.horizontal, 10)
    .frame(height: 46)
    .background(Color(rgb: 0x0b0e19))
  }

  private func stageView(scene: CouncilScene, actor: CouncilScene.Member?, width: CGFloat, height: CGFloat) -> some View {
    // The director can finish while the player reads, drafts or inspects a seat.
    // Only suspend the rig with the room. StagePortrait handles Reduce Motion and backgrounding.
    let animate = !waiting && !room["paused"].flag
    return ZStack {
      if actor == nil {
        CouncilStage(
          scene: scene,
          director: director,
          // CouncilFocus owns the room cutaway, including the spoken text.
          auto: false, reduce: reduceMotion, playing: animate, thinkingSince: thinkingStartedAt
        ) { seat in
          let p = seats[seat]
          let isAI = !p["human"].flag && !p["reserved"].flag
          if waiting && host && isAI {
            pickingSeat = seat
          } else if !waiting && host && (room["paused"].flag || room["recovering"].flag)
            && room["options"].exists && isAI
          {
            pickingSeat = seat
          } else if !waiting {
            pinnedSeat = seat
          }
        }
        .transition(.asymmetric(insertion: .identity, removal: .opacity))
      }

      if let actor {
        CouncilFocus(
          scene: scene,
          member: actor,
          manual: pinnedSeat != nil,
          playing: animate, thinkingSince: thinkingStartedAt,
          close: closeFocus,
          switchSeat: { delta in
            guard let i = scene.people.firstIndex(where: { $0.id == actor.id }) else { return }
            let n = scene.people.count
            pinnedSeat = scene.people[(i + n + delta) % n].id
          },
          details: { inspectingSeat = actor.id }
        )
        .id(actor.id)
        .transition(CouncilFocusTransition(scale: 0.96))
      }

      if !waiting && actor == nil && !room["nightStage"].text.isEmpty
        && !room["paused"].flag && !canDraft {
        Text(nightStageLabel(room["nightStage"].text))
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(Color(rgb: 0xbcd8ff))
          .padding(.horizontal, 12)
          .padding(.vertical, 5)
          .background(Color(rgb: 0x0c1020).opacity(0.82), in: Capsule())
          .overlay(Capsule().stroke(Color(rgb: 0x80ddff).opacity(0.35)))
          .padding(.bottom, 8)
          .frame(maxHeight: .infinity, alignment: .bottom)
          .allowsHitTesting(false)
      }
    }
    .animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: actor?.id)
    .frame(width: width, height: height)
    .clipped()
  }

  @ViewBuilder private func inspector(scene: CouncilScene, faces: RoomFaces) -> some View {
    if waiting {
      lobbyPanel(faces: faces)
    } else {
      playPanel(scene: scene, faces: faces)
    }
  }

  private func lobbyPanel(faces: RoomFaces) -> some View {
    let keys = seatKeys
    let sizes = room["sizes"].numbers.sorted()
    let openByCode = keys.filter { seats[$0]["reserved"].flag && seats[$0]["byCode"].flag }.count
    let freeSlots = keys.filter { !seats[$0]["human"].flag || (seats[$0]["reserved"].flag && seats[$0]["byCode"].flag) }.count
    let humanWaiting = keys.contains { seats[$0]["human"].flag && !seats[$0]["ready"].flag }
    let pendingNonCode = keys.contains { seats[$0]["reserved"].flag && !seats[$0]["byCode"].flag }
    let hasInvalidModel = host && keys.contains(where: aiSeatInvalid)
    let canFill = openByCode > 0 && room["canFill"].flag && keys.allSatisfy {
      !seats[$0]["human"].flag || seats[$0]["ready"].flag || seats[$0]["byCode"].flag
    }
    let lineup = lineupSummary()

    return VStack(alignment: .leading, spacing: 11) {
      HStack(alignment: .firstTextBaseline) {
        Text(tr("真人 VS AI", "Human VS AI"))
          .font(.system(size: 17, weight: .bold))
        if !room["code"].text.isEmpty {
          Button(action: copyCode) {
            HStack(spacing: 4) {
              Text(room["code"].text)
                .font(.system(size: 13, weight: .bold, design: .monospaced))
              Image(systemName: copied ? "checkmark" : "doc.on.doc")
                .font(.system(size: 10, weight: .bold))
            }
            .foregroundStyle(copied ? Color.lagoon : Color(rgb: 0xc4d5f2))
          }
          .buttonStyle(.plain)
        }
        Spacer()
      }

      if sizes.count > 1 && host {
        HStack(spacing: 4) {
          ForEach(sizes, id: \.self) { n in
            let selected = n == keys.count
            Button {
              onAction("size", ["size": n])
            } label: {
              Text("\(n)" + tr(" 人", " seats"))
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(selected ? Color(rgb: 0x80ddff) : Color(rgb: 0xbac3d9))
                .frame(maxWidth: .infinity, minHeight: 33)
                .background(selected ? .white.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 8))
            }
            .buttonStyle(.plain)
          }
        }
        .padding(3)
        .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
      }

      if room["lineup"].exists {
        HStack(spacing: 8) {
          Text(lineup.counts)
            .font(.system(size: 12, weight: .bold))
            .foregroundStyle(Color.sand)
          Spacer(minLength: 4)
          if !lineup.specials.isEmpty {
            Text(lineup.specials)
              .font(.system(size: 11))
              .foregroundStyle(Color(rgb: 0xc4d5f2))
              .lineLimit(1)
          }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Color(rgb: 0x151929).opacity(0.85), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white.opacity(0.12)))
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
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(.white)
              .padding(.horizontal, 9)
              .padding(.vertical, 5)
              .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 7))
              .overlay(RoundedRectangle(cornerRadius: 7).stroke(.white.opacity(0.18)))
            }
          }
          Spacer()
          if openByCode > 0 {
            Button(action: copyCode) {
              Text(copied ? tr("已复制", "Copied") : tr("复制房号", "Copy code"))
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(copied ? Color.lagoon : Color.ice)
            }
          }
        }
      }

      VStack(spacing: 0) {
        ForEach(keys, id: \.self) { key in
          let p = seats[key]
          let isAI = !p["human"].flag && !p["reserved"].flag
          let invalid = host && aiSeatInvalid(key)
          let subtitle: String = {
            if p["reserved"].flag {
              return p["byCode"].flag ? tr("等待房号加入", "Waiting for code") : tr("等待好友加入", "Waiting for invite")
            }
            if p["human"].flag {
              if p["host"].flag { return tr("房主", "Host") }
              return p["ready"].flag ? tr("已准备", "Ready") : tr("未准备", "Not ready")
            }
            let offer = room["offers"][room["models"][key].text]
            if offer.exists { return (offer["pro"].flag ? "Pro · " : "") + ArenaCredits.offerLabel(offer) }
            return p["detail"].text.isEmpty ? (invalid ? tr("请先选择模型", "Select a model") : "AI") : p["detail"].text
          }()

          HStack(spacing: 9) {
            Text(seatLabel(key))
              .font(.system(size: 12, weight: .bold))
              .foregroundStyle(key == me ? Color.ice : Color.sand.opacity(0.85))
              .frame(width: 36, alignment: .leading)

            Button {
              if host && isAI { pickingSeat = key }
            } label: {
              HStack(spacing: 9) {
                faces.face(key, size: 34)
                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 4) {
                    Text(p["reserved"].flag ? tr("真人", "Player") : p["name"].text)
                      .font(.system(size: 13, weight: .semibold))
                      .foregroundStyle(.white)
                      .lineLimit(1)
                    if key == me {
                      Text(tr("我", "Me"))
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Color.ice)
                    }
                    if host && isAI {
                      Image(systemName: "chevron.down")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(invalid ? Color.sand : Color(rgb: 0xbac3d9))
                    }
                  }
                  Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(
                      invalid
                        ? Color.sand
                        : p["ready"].flag && !p["host"].flag
                          ? Color(rgb: 0x63ebbf)
                          : Color(rgb: 0xbac3d9)
                    )
                    .lineLimit(1)
                }
              }
              .frame(maxWidth: .infinity, alignment: .leading)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!(host && isAI))
            .accessibilityIdentifier("room-seat-" + key)

            if host {
              if p["host"].flag {
                seatActionButton(tr("改昵称", "Rename")) {
                  nickname = p["name"].text
                  renaming = true
                }
              } else if isAI {
                seatActionButton(
                  invalid ? tr("选择模型", "Model") : tr("邀请", "Invite"),
                  highlight: invalid
                ) {
                  if invalid {
                    pickingSeat = key
                  } else {
                    onAction("reserve", ["seat": key, "byCode": true])
                  }
                }
              } else if p["reserved"].flag {
                VStack(spacing: 2) {
                  if p["byCode"].flag {
                    seatActionButton(copied ? tr("已复制", "Copied") : tr("复制", "Copy"), action: copyCode)
                  }
                  Button(tr("换回 AI", "Set AI")) {
                    onAction("cancel_invite", ["seat": key])
                  }
                  .font(.system(size: 11, weight: .medium))
                  .foregroundStyle(Color(rgb: 0xc4d5f2))
                }
              } else {
                seatActionButton(tr("移出", "Remove")) {
                  onAction("remove", ["seat": key])
                }
              }
            }
          }
          .padding(.vertical, 8)
          .overlay(alignment: .top) {
            Rectangle().fill(.white.opacity(0.12)).frame(height: 1)
          }
        }
      }

      VStack(alignment: .leading, spacing: 3) {
        Toggle(
          tr("自由插话", "Free interruptions"),
          isOn: Binding(
            get: { room["free_interruption"].flag },
            set: { onAction("free_interruption", ["enabled": $0]) }
          )
        )
        .disabled(!host)
        .font(.system(size: 14, weight: .semibold))
        Text(
          tr(
            "关闭时按顺序发言，AI 仍会旁听并更新判断",
            "When off, turns stay ordered and AI still listens and updates its assessment."
          )
        )
        .font(.caption)
        .foregroundStyle(Color(rgb: 0xbac3d9))
      }
      .padding(.top, 2)

      if host {
        RoomCreditLine(credit: room["credit"]) { onAction("claimCredits", [:]) }
        let label = hasInvalidModel
          ? tr("请选择大模型或邀请真人", "Select models or invite friends")
          : canFill
            ? tr("AI 补齐并开始", "Fill with AI & Start")
            : pendingNonCode
              ? tr("等待好友加入", "Waiting for friends")
              : humanWaiting
                ? tr("等待好友准备", "Waiting for ready")
                : tr("开始游戏", "Start game")
        FlagGoldButton(
          title: ArenaCredits.start(label, room),
          minHeight: 48,
          fontSize: 16,
          disabled: !room["credit"]["error"].text.isEmpty || hasInvalidModel || (humanWaiting && !canFill) || pendingNonCode
        ) {
          onAction("start", canFill ? ["fill": true] : [:])
        }
        .padding(.top, 4)
      } else {
        let ready = seats[me]["ready"].flag
        FlagGoldButton(
          title: ready ? tr("取消准备", "Unready") : tr("准备", "Ready"),
          minHeight: 48,
          fontSize: 16
        ) {
          onAction("ready", ["ready": !ready])
        }
        .padding(.top, 4)
      }
    }
    .padding(14)
    .background(Color(rgb: 0x0e1220).opacity(0.9), in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(.white.opacity(0.14)))
  }

  private var canDraft: Bool {
    !prompt.exists && !room["paused"].flag && state["phase"].text == "night"
      && state["players"][me]["alive"].flag && state["result"].text.isEmpty
      && state["speech_limit"].int > 0
  }

  // Never bind the private scratch text to a vote, a wolf discussion or last words.
  private var draftEditor: some View {
    let limit = state["speech_limit"].int
    return VStack(spacing: 6) {
      HStack {
        Text(nightStageLabel(room["nightStage"].text))
          .font(.subheadline.bold()).foregroundStyle(Color.ice)
        Spacer()
        speechCount(CouncilSpeech(nightDraft, limit: limit))
      }
      TextField(tr("预写发言 · 仅自己可见", "Draft a speech · Private"), text: $nightDraft, axis: .vertical)
        .focused($editing).lineLimit(2...5)
        .padding(10)
        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.ice.opacity(0.3)))
        .contentShape(Rectangle()).onTapGesture { editing = true }
        .accessibilityIdentifier("night-draft")
    }
  }

  private func speechCount(_ message: CouncilSpeech) -> some View {
    let excess = message.excess
    return Text(excess > 0
      ? tr("超出 \(excess) 字", "\(excess) over limit")
      : "\(message.count) / \(message.limit)")
      .font(.caption.monospacedDigit())
      .foregroundStyle(excess > 0 ? Color(rgb: 0xffa0a3) : message.count == message.limit ? .sand : .dim)
      .fixedSize(horizontal: true, vertical: false)
      .accessibilityIdentifier("speech-count")
  }

  private func playerPanel(faces: RoomFaces) -> some View {
    let card = state["players"][me]
    let active = prompt.exists && !room["paused"].flag
    let tint = card["team"].text == "wolf" ? Color(rgb: 0xff988a) : Color.sand
    let note: String = {
      if !card["alive"].flag {
        let cause = card["cause"].text
        return tr("已出局", "Out") + (cause.isEmpty ? "" : " · " + gameText(cause))
      }
      if state["potions"].exists {
        let heal = state["potions"]["heal"].flag ? tr("解药可用", "Antidote ready") : tr("解药已用", "Antidote used")
        let poison = state["potions"]["poison"].flag ? tr("毒药可用", "Poison ready") : tr("毒药已用", "Poison used")
        return heal + " · " + poison
      }
      return active ? "" : gameText(Self.roleHints[card["role"].text] ?? "")
    }()

    return VStack(alignment: .leading, spacing: 9) {
      HStack(spacing: 9) {
        faces.face(me, size: 34)
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 7) {
            Text(seats[me]["name"].text)
              .font(.subheadline.bold()).foregroundStyle(.white)
              .lineLimit(1).minimumScaleFactor(0.8)
            if !card["role_name"].text.isEmpty {
              Text(gameText(card["role_name"].text))
                .font(.caption.bold()).foregroundStyle(tint).lineLimit(1)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(tint.opacity(0.13), in: Capsule())
                .layoutPriority(1).accessibilityIdentifier("room-role")
            }
          }
          if !note.isEmpty {
            Text(note).font(.caption).foregroundStyle(Color(rgb: 0xc4d5f2))
          }
        }
        Spacer(minLength: 0)
        if !room["explodeTicket"].text.isEmpty && !room["paused"].flag {
          Button {
            confirmingExplode = true
          } label: {
            Label(tr("自爆", "Self-destruct"), systemImage: "flame.fill")
              .font(.caption.bold()).foregroundStyle(Color(rgb: 0xffa0a3))
              .padding(.horizontal, 10).frame(minHeight: 30)
              .background(Color.red.opacity(0.09), in: Capsule())
              .overlay(Capsule().stroke(Color.red.opacity(0.34)))
              .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }
          .buttonStyle(.plain).layoutPriority(1)
        }
      }
      if active {
        Divider().overlay(Color.white.opacity(0.09))
        actionPrompt
      }
    }
    .padding(.horizontal, 12).padding(.vertical, 10)
    .background(Color(rgb: 0x13182a), in: RoundedRectangle(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.sand.opacity(active ? 0.38 : 0.16)))
    .padding(.top, 8)
    .id("council-prompt")
  }

  @ViewBuilder private var actionPrompt: some View {
    let limit = prompt["limit"].int
    let message = CouncilSpeech(limit > 0 ? speech : "", limit: limit)
    let options = prompt["choices"].keys
    HStack(spacing: 8) {
      if limit > 0 {
        Image(systemName: "mic.fill").foregroundStyle(Color.sand).accessibilityHidden(true)
      }
      Text(gameText(prompt["title"].text)).font(.subheadline.bold()).foregroundStyle(.white)
      Spacer(minLength: 0)
      if prompt["listenMs"].exists {
        let seconds = (prompt["listenMs"].int + 999) / 1000
        Text(tr("剩余 \(seconds) 秒", "\(seconds)s left"))
          .font(.caption.monospacedDigit().bold()).foregroundStyle(Color.sand)
      }
      if limit > 0 { speechCount(message) }
    }
    if !prompt["hint"].text.isEmpty {
      Text(gameText(prompt["hint"].text)).font(.caption).foregroundStyle(Color(rgb: 0xc4d5f2))
    }
    if limit > 0 && state["phase"].text == "day_speech" && !prompt["text"].text.isEmpty
      && speech.isEmpty && !nightDraft.isEmpty {
      Button(tr("插入草稿", "Insert draft")) {
        speech = nightDraft
        nightDraft = ""
        editing = true
      }
      .font(.subheadline.bold()).foregroundStyle(Color.ice)
      .accessibilityIdentifier("insert-night-draft")
    }
    if options.count <= 1 {
      let inline = limit > 0 && !typeSize.isAccessibilitySize
      let layout = inline ? AnyLayout(HStackLayout(alignment: .bottom, spacing: 9))
        : AnyLayout(VStackLayout(spacing: 9))
      layout {
        if limit > 0 { speechField }
        actionButton(options.first ?? "", message: message, inline: inline)
      }
    } else {
      if limit > 0 { speechField }
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 112), spacing: 8)], spacing: 8) {
        ForEach(options, id: \.self) { option in actionButton(option, message: message) }
      }
    }
  }

  private var speechField: some View {
    let placeholder = prompt["text"].text.isEmpty ? tr("输入发言", "Message") : gameText(prompt["text"].text)
    return TextField(placeholder, text: $speech, prompt: Text(placeholder).foregroundColor(.dim), axis: .vertical)
      .focused($editing).font(.body).lineLimit(1...5)
      .accessibilityIdentifier("room-speech")
      .padding(.horizontal, 12).padding(.vertical, 9)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(Color(rgb: 0x090d19), in: RoundedRectangle(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).stroke(editing ? Color.sand.opacity(0.72) : .white.opacity(0.2)))
      .contentShape(Rectangle()).onTapGesture { editing = true }
  }

  private func actionButton(_ option: String, message: CouncilSpeech, inline: Bool = false) -> some View {
    let choice = prompt["choices"][option].text
    let disabled = busy || !message.canSend(required: prompt["required"].flag)
    return Button {
      onAct(option, message.line)
    } label: {
      Text(choice.isEmpty ? tr("确认", "Confirm") : gameText(choice))
        .font(.subheadline.bold()).foregroundStyle(Color(rgb: disabled ? 0xb4bdd0 : 0x2c2010))
        .padding(.horizontal, 12)
        .frame(minWidth: 80, maxWidth: inline ? 116 : .infinity, minHeight: 44)
        .background(
          LinearGradient(colors: disabled ? [Color(rgb: 0x2d3547)] : [Color(rgb: 0xffe399), Color(rgb: 0xffcf6a)],
            startPoint: .topLeading, endPoint: .bottomTrailing),
          in: RoundedRectangle(cornerRadius: 10))
    }
    .buttonStyle(.plain).disabled(disabled)
  }

  private func playPanel(scene: CouncilScene, faces: RoomFaces) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      playerPanel(faces: faces)

      if !state["result"].text.isEmpty {
        Text(gameText(state["result"].text))
          .font(.subheadline.bold())
          .foregroundStyle(Color.sand)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(11)
          .background(Color.sand.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
          .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.sand.opacity(0.4)))
      }

      if room["paused"].flag {
        HStack {
          Text(
            room["pause_reason"].text.isEmpty
              ? tr("已暂停", "Paused")
              : room["pause_reason"].text
          )
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(Color.sand)
          Spacer()
          if host {
            Button(tr("恢复", "Resume")) { onAction("resume", [:]) }
              .font(.subheadline.weight(.bold))
              .foregroundStyle(Color.lagoon)
          }
        }
        .padding(11)
        .background(Color.sand.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
      }

      if room["recovering"].flag {
        Label(tr("正在恢复对局", "Reconnecting players"), systemImage: "arrow.clockwise")
          .font(.caption.weight(.semibold))
          .foregroundStyle(Color.sand)
      }

      if canDraft { draftEditor }

      // Quick live actions
      let hasRaise = room["floor"].exists || room["requested"].flag
      let hasWithdraw = !room["withdrawTicket"].text.isEmpty
      if hasRaise || hasWithdraw {
        HStack(spacing: 8) {
          if room["floor"].exists {
            Button {
              onAction("raise", ["floor": room["floor"].text, "match": room["match"].text])
            } label: {
              Label(tr("举手发言", "Raise hand"), systemImage: "hand.raised.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.ice)
                .padding(.horizontal, 11)
                .frame(minHeight: 34)
                .background(Color.ice.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.ice.opacity(0.32)))
            }
            .buttonStyle(.plain)
          } else if room["requested"].flag {
            Text(tr("已举手", "Hand raised"))
              .font(.system(size: 12, weight: .semibold))
              .foregroundStyle(Color.ice)
              .padding(.horizontal, 10)
              .frame(minHeight: 34)
              .background(Color.ice.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
          }
          if hasWithdraw {
            Button {
              onAction("withdraw", ["ticket": room["withdrawTicket"].text, "match": room["match"].text])
            } label: {
              Text(tr("退水", "Withdraw"))
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.sand)
                .padding(.horizontal, 11)
                .frame(minHeight: 34)
                .background(Color.sand.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.sand.opacity(0.3)))
            }
            .buttonStyle(.plain)
          }
          Spacer()
        }
      }

      // 3-tab Journal matching web aside.journal (实录 / 席位 / 票型)
      VStack(spacing: 0) {
        HStack(spacing: 18) {
          tabButton(0, tr("实录", "Log"))
          tabButton(1, tr("席位", "Seats"))
          tabButton(2, tr("票型", "Votes"))
          Spacer()
        }
        .padding(.horizontal, 12)
        .overlay(alignment: .bottom) {
          Rectangle().fill(.white.opacity(0.12)).frame(height: 1)
        }

        if tab == 0 {
          let entries = state["log"].rows
          if entries.isEmpty {
            Text(tr("暂无实录", "No entries yet"))
              .font(.caption)
              .foregroundStyle(Color.dim)
              .padding(16)
          } else {
            LazyVStack(alignment: .leading, spacing: 0) {
              ForEach(entries.indices.reversed(), id: \.self) { i in
                let event = entries[i]
                let s = event["seat"].text
                let name = seats[s]["name"].text
                let secret = event["secret"].flag
                let tag: String = {
                  let kind = event["type"].text
                  if kind == "farewell" { return tr("遗言", "Last words") }
                  if kind == "whisper" { return tr("狼队密议", "Wolves") }
                  if event["interrupt"].flag { return tr("插话", "Interrupt") }
                  if secret { return tr("私密", "Secret") }
                  return ""
                }()
                HStack(alignment: .top, spacing: 9) {
                  if !s.isEmpty {
                    faces.face(s, size: 28)
                  }
                  VStack(alignment: .leading, spacing: 3) {
                    if !name.isEmpty || !tag.isEmpty {
                      HStack(spacing: 6) {
                        if !name.isEmpty {
                          Text(name)
                            .font(.caption.bold())
                            .foregroundStyle(s == me ? Color.ice : Color.sand)
                        }
                        if !tag.isEmpty {
                          Text(tag)
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(secret ? Color(rgb: 0xffa899) : Color(rgb: 0xc4d5f2))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 4))
                        }
                      }
                    }
                    Text(gameText(event["text"].text))
                      .font(.system(size: 13))
                      .foregroundStyle(.white.opacity(0.92))
                  }
                  Spacer(minLength: 0)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(secret ? Color(rgb: 0x3b1f29).opacity(0.32) : .clear)
                .overlay(alignment: .bottom) {
                  Rectangle().fill(.white.opacity(0.08)).frame(height: 1)
                }
              }
            }
          }
        } else if tab == 1 {
          let canRepair = host && (room["paused"].flag || room["recovering"].flag) && room["options"].exists
          VStack(spacing: 0) {
            ForEach(seatKeys, id: \.self) { key in
              let p = seats[key]
              let card = state["players"][key]
              let isAI = !p["human"].flag && !p["reserved"].flag
              let alive = card["alive"].flag
              Button {
                if canRepair && isAI { pickingSeat = key } else { pinnedSeat = key }
              } label: {
                HStack(spacing: 10) {
                  faces.face(key, size: 32)
                  VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 5) {
                      Text(seatLabel(key) + " · " + p["name"].text)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                      if key == me {
                        Text(tr("我", "Me")).font(.caption2.bold()).foregroundStyle(Color.ice)
                      }
                      if state["sheriff"].text == key {
                        Image(systemName: "star.fill").font(.caption2).foregroundStyle(Color.sand)
                      }
                    }
                    Text(
                      (!alive ? tr("出局", "Out") : tr("存活", "Alive"))
                        + (card["role_name"].text.isEmpty ? "" : " · " + gameText(card["role_name"].text))
                    )
                    .font(.caption2)
                    .foregroundStyle(alive ? Color(rgb: 0xc4d5f2) : Color(rgb: 0xffa0a3))
                  }
                  Spacer()
                  if canRepair && isAI {
                    Text(tr("换模型", "Model"))
                      .font(.caption2.bold())
                      .foregroundStyle(Color.sand)
                  } else {
                    Image(systemName: "chevron.right")
                      .font(.caption2)
                      .foregroundStyle(Color.dim)
                  }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .opacity(alive ? 1 : 0.6)
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
              .overlay(alignment: .bottom) {
                Rectangle().fill(.white.opacity(0.08)).frame(height: 1)
              }
            }
          }
        } else {
          VStack(spacing: 10) {
            CouncilVotes(scene: scene)
          }
          .padding(12)
        }
      }
      .background(Color(rgb: 0x0e1220).opacity(0.88), in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.12)))
    }
  }

  private func tabButton(_ idx: Int, _ label: String) -> some View {
    let active = tab == idx
    return Button {
      tab = idx
    } label: {
      Text(label)
        .font(.system(size: 13, weight: .bold))
        .foregroundStyle(active ? Color.sand : Color(rgb: 0xbac3d9))
        .frame(minHeight: 38)
        .overlay(alignment: .bottom) {
          if active {
            Rectangle().fill(Color.sand).frame(height: 2)
          }
        }
    }
    .buttonStyle(.plain)
  }

  private func seatActionButton(_ title: String, highlight: Bool = false, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title)
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(highlight ? Color(rgb: 0x2c2010) : .white)
        .padding(.horizontal, 8)
        .frame(minHeight: 28)
        .background(
          highlight ? Color.sand : Color.white.opacity(0.1),
          in: RoundedRectangle(cornerRadius: 7)
        )
        .overlay(
          RoundedRectangle(cornerRadius: 7)
            .stroke(highlight ? Color.sand : Color.white.opacity(0.2))
        )
    }
    .buttonStyle(.plain)
  }
}

private struct SeatPickID: Identifiable {
  let id: String
}
