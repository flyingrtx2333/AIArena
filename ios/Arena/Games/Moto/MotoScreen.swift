import SwiftUI
import UIKit

@MainActor
@Observable
final class MotoRaceController {
  var phase: Phase = .picker
  var world: MotoWorld = .coast
  var seedText: String = String(Int.random(in: 100000...999999))
  var opponents: [MotoOpponent] = []
  var selectedIDs: [String] = []
  var loadingList = false
  var listError: String?

  var simulation: MotoSimulation?
  var replayStage: MotoReplayStage?
  var replayPlaying = true
  var scrubbing = false
  var replayTime: Double = 0
  var replaySpeed: Double = 1.0
  var replayFocusIndex: Int = 0
  var camera: MotoCamera = .chase
  var replayError: String?
  var raceError: String?
  var savedReplayID: Int?
  var savingReplay = false

  // Live HUD state (updated at display refresh)
  var countdownValue: Int = 3
  var speedKmh: Int = 0
  var remainingMeters: Int = 0
  var hp: Int = 100
  var nitro: Int = 65
  var place: Int = 1
  var totalRiders: Int = 2
  var raceTime: Double = 0
  var distanceText: String = ""
  var bendCue: MotoBendCue? = nil
  var isDown = false
  var kickCooldown: Double = 0
  var canKickLeft = false
  var canKickRight = false
  var playerS: Double = 0
  var aiS: [Double] = []
  var finishTitle: String = ""
  var finishTimeText: String = ""
  var finishGapText: String = ""

  // Input & hardware
  var gyroEnabled = false
  var touchLeft = false
  var touchRight = false
  var controls = MotoControls()

  var sceneController = MotoSceneController()
  let gyro = MotoGyroController()
  let audio = MotoAudio()

  enum Phase {
    case picker, loading, racing, finished, replayLoading, replay
  }

  private var lastCountdownTick = 4
  private var currentOpponents: [MotoOpponent] = []
  private var currentSeed: Int = 0

  var selectedOpponents: [MotoOpponent] {
    let set = Set(selectedIDs)
    return opponents.filter { set.contains($0.id) }
  }

  var parsedSeed: Int {
    if let v = Int(seedText.trimmingCharacters(in: .whitespaces)), (0..<2_147_483_648).contains(v) {
      return v
    }
    return Int.random(in: 100000...999999)
  }

  func configure(route: StageRoute) {
    if let raw = route.motoWorld, let preset = MotoWorld(rawValue: raw) {
      world = preset
    }
    if let presetSeed = route.motoSeed {
      seedText = String(presetSeed)
    }
    gyroEnabled = gyro.isAvailable
  }

  func loadOpponents(account: PlayerAccount) async {
    loadingList = true
    listError = nil
    do {
      let rows = try await MotoAPI.listOpponents(account: account)
      opponents = rows
      if selectedIDs.isEmpty, let first = rows.first {
        selectedIDs = [first.id]
      } else {
        let valid = Set(rows.map(\.id))
        selectedIDs = selectedIDs.filter { valid.contains($0) }
        if selectedIDs.isEmpty, let first = rows.first {
          selectedIDs = [first.id]
        }
      }
    } catch {
      listError = error.localizedDescription
    }
    loadingList = false
  }

  func toggleOpponent(_ opp: MotoOpponent) {
    if let idx = selectedIDs.firstIndex(of: opp.id) {
      selectedIDs.remove(at: idx)
    } else if selectedIDs.count < 7 {
      selectedIDs.append(opp.id)
    }
  }

  func randomizeSeed() {
    seedText = String(Int.random(in: 100000...999999))
  }

  func startRace(account: PlayerAccount, soundEnabled: Bool) async {
    let picked = selectedOpponents
    guard !picked.isEmpty else { return }
    currentOpponents = picked
    currentSeed = parsedSeed
    seedText = String(currentSeed)
    phase = .loading
    raceError = nil
    savedReplayID = nil
    savingReplay = false
    resetInputs()
    audio.enabled = soundEnabled
    audio.prepareHaptics()
    audio.ignite()

    do {
      let frame = try await MotoAPI.startLocalRace(
        opponents: picked, world: world, seed: currentSeed, account: account)
      let sim = MotoSimulation(frame: frame)
      let renderer = await Task.detached(priority: .userInitiated) {
        let renderer = MotoSceneController()
        renderer.load(simulation: sim)
        return renderer
      }.value
      guard !Task.isCancelled, phase == .loading else { return }
      sceneController = renderer
      simulation = sim
      lastCountdownTick = 4
      updateHUD(from: sim)
      if gyroEnabled && gyro.isAvailable {
        gyro.start()
      }
      phase = .racing
    } catch {
      audio.stop()
      raceError = error.localizedDescription
      phase = .picker
    }
  }

  func rematch(account: PlayerAccount, soundEnabled: Bool) async {
    await startRace(account: account, soundEnabled: soundEnabled)
  }

  func loadReplay(replay: Replay, stageNumber: Int? = nil, paused: Bool = false, library: Library) async {
    stopHardware()
    phase = .replayLoading
    replayError = nil
    let targetStage = max(1, min(replay.turns, stageNumber ?? 1))
    do {
      let stage = try await MotoAPI.loadReplayStage(
        matchID: replay.id, stage: targetStage, players: replay.players)
      let renderer = await Task.detached(priority: .userInitiated) {
        let renderer = MotoSceneController()
        renderer.loadReplay(stage: stage)
        return renderer
      }.value
      guard !Task.isCancelled, phase == .replayLoading else { return }
      sceneController = renderer
      replayStage = stage
      replayTime = 0
      replayFocusIndex = 0
      camera = .chase
      scrubbing = false
      replayPlaying = !paused
      updateReplayHUD(stage: stage, time: 0)
      library.save(replay, turn: stage.stage)
      phase = .replay
    } catch {
      replayError = error.localizedDescription
    }
  }

  func stepReplay(dt: Double) {
    guard phase == .replay, !scrubbing, let stage = replayStage else { return }
    if replayPlaying {
      let from = replayTime
      replayTime = min(stage.duration, replayTime + dt * replaySpeed)
      audio.replay(stage, focus: replayFocusIndex, from: from, to: replayTime, camera: camera)
      if replayTime >= stage.duration {
        replayPlaying = false
        audio.finish()
      }
    }
    sceneController.syncReplay(stage: stage, time: replayTime, focusIndex: replayFocusIndex)
    updateReplayHUD(stage: stage, time: replayTime)
  }

  func seekReplay(to time: Double) {
    guard let stage = replayStage else { return }
    audio.reset()
    replayTime = MotoTrafficMath.clamp(time, 0, stage.duration)
    sceneController.syncReplay(stage: stage, time: replayTime, focusIndex: replayFocusIndex)
    updateReplayHUD(stage: stage, time: replayTime)
  }

  func selectReplayRider(_ index: Int) {
    guard let stage = replayStage else { return }
    audio.reset()
    replayFocusIndex = min(max(0, index), max(0, stage.seats.count - 1))
    sceneController.syncReplay(stage: stage, time: replayTime, focusIndex: replayFocusIndex)
    updateReplayHUD(stage: stage, time: replayTime)
  }

  private func updateReplayHUD(stage: MotoReplayStage, time: Double) {
    let focus = min(max(0, replayFocusIndex), max(0, stage.seats.count - 1))
    let bike = stage.bikeState(seatIndex: focus, at: time)
    speedKmh = Int((bike.v * 3.6).rounded())
    remainingMeters = max(0, Int(ceil(stage.course.length - bike.s)))
    hp = max(0, Int(bike.hp.rounded()))
    nitro = max(0, min(100, Int(bike.nitro.rounded())))
    raceTime = time
    totalRiders = stage.seats.count
    var allS: [Double] = []
    var ahead = 0
    for i in 0..<stage.seats.count {
      let sVal = stage.bikeState(seatIndex: i, at: time).s
      if i != focus {
        allS.append(sVal)
        if sVal > bike.s { ahead += 1 }
      }
    }
    place = ahead + 1
    playerS = bike.s
    aiS = allS
  }

  func backToPicker() {
    stopHardware()
    simulation = nil
    replayStage = nil
    sceneController = MotoSceneController()
    phase = .picker
  }

  func stopHardware() {
    gyro.stop()
    audio.stop()
    resetInputs()
  }

  func toggleGyro() {
    guard gyro.isAvailable else { return }
    gyroEnabled.toggle()
    if gyroEnabled && phase == .racing {
      gyro.start()
    } else {
      gyro.stop()
    }
  }

  func recalibrateGyro() {
    if gyroEnabled && gyro.isAvailable {
      gyro.recalibrate()
      audio.triggerTick()
    }
  }

  func stepFrame(dt: Double, orientation: UIInterfaceOrientation, account: PlayerAccount) {
    guard phase == .racing, let sim = simulation else { return }

    let touchSteer = (touchRight ? 1.0 : 0.0) - (touchLeft ? 1.0 : 0.0)
    if gyroEnabled && gyro.isAvailable && touchSteer == 0 {
      controls.steer = gyro.sample(orientation: orientation)
    } else {
      controls.steer = touchSteer
    }

    sim.lastCollisionImpulse = 0
    sim.lastKickHit = false
    sim.advance(dt: dt, controls: &controls)
    sceneController.sync(simulation: sim, controls: controls)

    if sim.countdown > 0 {
      let c = Int(ceil(sim.countdown))
      if c != lastCountdownTick {
        lastCountdownTick = c
        audio.triggerTick()
      }
    }
    if sim.countdown <= 0 && lastCountdownTick != 0 {
      lastCountdownTick = 0
      audio.triggerTick(go: true)
    }
    audio.race(sim, controls: controls)

    updateHUD(from: sim)

    if let result = sim.result {
      finishRace(sim: sim, result: result, account: account)
    }
  }

  private func resetInputs() {
    touchLeft = false
    touchRight = false
    controls = MotoControls()
  }

  private func updateHUD(from sim: MotoSimulation) {
    countdownValue = sim.countdown > 0 ? Int(ceil(sim.countdown)) : 0
    speedKmh = Int((sim.me.v * 3.6).rounded())
    remainingMeters = max(0, Int(ceil(sim.frame.course.length - sim.me.s)))
    hp = max(0, Int(sim.me.hp.rounded()))
    nitro = max(0, min(100, Int(sim.me.nitro.rounded())))
    place = sim.place
    totalRiders = 1 + sim.ais.count
    raceTime = sim.time
    isDown = sim.me.down > 0
    kickCooldown = sim.me.cooldown
    canKickLeft = sim.canKickLeft
    canKickRight = sim.canKickRight
    bendCue = sim.bendCue()
    playerS = sim.me.s
    aiS = sim.ais.map(\.s)

    let leaderS = sim.ais.map(\.s).max() ?? 0
    let diff = sim.me.s - leaderS
    if sim.ais.count == 1 {
      distanceText = String(
        format: "%@ %.1f m",
        diff >= 0 ? tr("领先", "Ahead") : tr("落后", "Behind"),
        abs(diff))
    } else {
      distanceText = String(
        format: "P%d/%d · %@ %.1f m",
        place, totalRiders,
        diff >= 0 ? tr("领跑 +", "Lead +") : tr("距头名", "Gap"),
        abs(diff))
    }
  }

  private func finishRace(sim: MotoSimulation, result: [String: Double], account: PlayerAccount) {
    gyro.stop()
    audio.finish()
    phase = .finished

    let myTime = result["A"]
    let bestAI = sim.ais.compactMap { result[$0.seat] }.min()
    let total = 1 + sim.ais.count
    let p = sim.place

    if myTime == nil && bestAI == nil {
      finishTitle = tr("全员超时", "Time limit")
    } else if p == 1 && myTime != nil {
      finishTitle = tr("你夺冠了！", "You win!")
    } else if sim.ais.count == 1 {
      finishTitle = tr("AI 获胜", "AI wins")
    } else {
      finishTitle = tr("完赛 · 第 \(p) / \(total) 名", "Finished · P\(p) / \(total)")
    }

    let shownTime = myTime ?? sim.finishTime
    finishTimeText = String(format: "%.3f s", shownTime)
    if let myTime, let bestAI {
      let gap = abs(myTime - bestAI)
      finishGapText =
        (myTime <= bestAI ? tr("领先次席 ", "Ahead by ") : tr("落后冠军 ", "Behind by "))
        + String(format: "%.3f s", gap)
    } else {
      finishGapText = distanceText
    }

    guard sim.recorded.count >= 2 else { return }
    savingReplay = true
    let samples = sim.recorded
    let opponents = currentOpponents
    let world = self.world
    let seed = currentSeed
    Task {
      defer { self.savingReplay = false }
      if let id = try? await MotoAPI.saveReplay(
        seed: seed, world: world, opponents: opponents,
        samples: samples, times: result, account: account
      ) {
        self.savedReplayID = id
      }
    }
  }
}

struct MotoScreen: View {
  let library: Library
  let route: StageRoute
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var reducedMotion
  @State private var controller = MotoRaceController()
  @AppStorage("moto.music") private var music = true
  @AppStorage("moto.effects") private var effects = true
  @Environment(\.verticalSizeClass) private var verticalSize
  @State private var copiedInvite = false

  private var currentOrientation: UIInterfaceOrientation {
    (UIApplication.shared.connectedScenes.first as? UIWindowScene)?
      .effectiveGeometry.interfaceOrientation ?? .portrait
  }

  var body: some View {
    ZStack {
      Color.ink.ignoresSafeArea()

      switch controller.phase {
      case .picker:
        pickerView
      case .loading:
        loadingView
      case .racing, .finished:
        raceView
      case .replayLoading:
        replayLoadingView
      case .replay:
        replayView
      }
    }
    .background(MotoOrientation().allowsHitTesting(false))
    .preferredColorScheme(.dark)
    .statusBarHidden(true)
    .onAppear {
      controller.configure(route: route)
      controller.audio.enabled = library.sound
      controller.audio.effects = effects
      controller.audio.music = music
    }
    .onChange(of: music) { _, value in controller.audio.music = value }
    .onChange(of: effects) { _, value in controller.audio.effects = value }
    .onChange(of: library.sound) { _, value in controller.audio.enabled = value }
    .task {
      if !route.practice, let replay = route.replay {
        await controller.loadReplay(replay: replay, stageNumber: route.start, paused: route.paused, library: library)
      } else {
        await controller.loadOpponents(account: library.account)
      }
    }
    .onDisappear {
      controller.backToPicker()
    }
    .onChange(of: scenePhase) { _, next in
      if next != .active {
        controller.stopHardware()
        controller.replayPlaying = false
      } else if controller.phase == .racing && controller.gyroEnabled && controller.gyro.isAvailable {
        controller.gyro.start()
      }
    }
    .task(id: controller.phase == .racing && scenePhase == .active) {
      guard controller.phase == .racing && scenePhase == .active else { return }
      await GameFrameClock.run(
        while: { controller.phase == .racing && scenePhase == .active },
        reduced: { reducedMotion }
      ) { dt in
        controller.stepFrame(
          dt: dt, orientation: currentOrientation, account: library.account)
      }
    }
    .task(id: controller.phase == .replay && controller.replayPlaying) {
      guard controller.phase == .replay && controller.replayPlaying else { return }
      await GameFrameClock.run(
        while: { controller.phase == .replay && controller.replayPlaying },
        reduced: { reducedMotion }
      ) { dt in
        controller.stepReplay(dt: dt)
      }
    }
  }

  // MARK: - Picker View

  private var pickerView: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          // Route + Seed row
          HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
              Text(tr("路线", "Route")).font(.caption).foregroundStyle(Color.dim)
              Menu {
                ForEach(MotoWorld.allCases) { w in
                  Button {
                    controller.world = w
                  } label: {
                    if controller.world == w {
                      Label(w.title, systemImage: "checkmark")
                    } else {
                      Text(w.title)
                    }
                  }
                }
              } label: {
                HStack {
                  Text(controller.world.title).font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white).lineLimit(1)
                  Spacer()
                  Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(Color.dim)
                }
                .padding(.horizontal, 12).frame(height: 44)
                .background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.14)))
              }
            }
            .frame(maxWidth: .infinity)

            VStack(alignment: .leading, spacing: 6) {
              Text(tr("种子", "Seed")).font(.caption).foregroundStyle(Color.dim)
              HStack(spacing: 6) {
                TextField("338507", text: $controller.seedText)
                  .keyboardType(.numberPad)
                  .font(.subheadline.monospacedDigit())
                  .foregroundStyle(.white)
                Button {
                  controller.randomizeSeed()
                } label: {
                  Image(systemName: "dice").foregroundStyle(Color.ice)
                    .frame(width: 28, height: 28)
                }
                .accessibilityLabel(tr("随机种子", "Random seed"))
              }
              .padding(.horizontal, 12).frame(height: 44)
              .background(Color.panel, in: RoundedRectangle(cornerRadius: 12))
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.14)))
            }
            .frame(width: 146)
          }

          if let err = controller.raceError {
            Text(err)
              .font(.footnote)
              .foregroundStyle(.orange)
              .padding(12)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
          }

          // Opponents section header
          HStack {
            Text(
              controller.selectedIDs.isEmpty
                ? tr("选择对手", "Opponents")
                : tr("选择对手 (\(controller.selectedIDs.count)/7)", "Opponents (\(controller.selectedIDs.count)/7)")
            )
            .font(.headline).foregroundStyle(.white)
            Spacer()
            Text(tr("最多 7 位 · 每站均分", "Up to 7 · Avg pts"))
              .font(.caption).foregroundStyle(Color.dim)
          }

          if controller.loadingList && controller.opponents.isEmpty {
            HStack {
              Spacer()
              ProgressView().tint(.white).padding(.vertical, 36)
              Spacer()
            }
          } else if let err = controller.listError, controller.opponents.isEmpty {
            VStack(spacing: 12) {
              Text(err).font(.subheadline).foregroundStyle(.orange)
              Button(tr("重试", "Retry")) {
                Task { await controller.loadOpponents(account: library.account) }
              }
              .buttonStyle(.borderedProminent).tint(.ice)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 28)
          } else if controller.opponents.isEmpty {
            Text(tr("暂无可用对手，请先完成一场 AI 比赛。", "No opponents available yet."))
              .font(.subheadline).foregroundStyle(Color.dim)
              .frame(maxWidth: .infinity).padding(.vertical, 28)
          } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 290), spacing: 10)], spacing: 10) {
              ForEach(controller.opponents) { opp in
                opponentRow(opp)
              }
            }
          }
        }
        .padding(16)
        .frame(maxWidth: 940)
        .frame(maxWidth: .infinity)
      }
      .safeAreaInset(edge: .bottom) {
        pickerFooter
      }
      .navigationTitle(tr("暴力摩托 · 真人 VS AI", "Road Rash · Player vs AI"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button {
            dismiss()
          } label: {
            Image(systemName: "xmark")
          }
          .accessibilityLabel(tr("关闭", "Close"))
        }
        ToolbarItem(placement: .topBarTrailing) { soundMenu }
        ToolbarItem(placement: .topBarTrailing) {
          ShareLink(item: MotoAPI.inviteURL(world: controller.world, seed: controller.parsedSeed)) {
            Image(systemName: "square.and.arrow.up")
          }
          .accessibilityLabel(tr("分享邀请链接", "Share invite"))
        }
      }
    }
  }

  private func opponentRow(_ opp: MotoOpponent) -> some View {
    let selected = controller.selectedIDs.contains(opp.id)
    let brand = Cast.brand(opp.model)
    return Button {
      controller.toggleOpponent(opp)
    } label: {
      HStack(spacing: 12) {
        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
          .font(.title3)
          .foregroundStyle(selected ? Color.sand : Color.dim)

        if let brand, let img = UIImage(named: "mark-\(brand).png") {
          Image(uiImage: img).resizable().scaledToFit()
            .frame(width: 26, height: 26)
            .clipShape(RoundedRectangle(cornerRadius: 6))
        } else {
          Image(systemName: "cpu").foregroundStyle(Color.ice)
            .frame(width: 26, height: 26)
        }

        VStack(alignment: .leading, spacing: 3) {
          Text(opp.displayName)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .lineLimit(1)
          Text(tr("赛事 #\(opp.source) · \(opp.wins)/\(opp.runs) 胜", "Race #\(opp.source) · \(opp.wins)/\(opp.runs) wins"))
            .font(.caption)
            .foregroundStyle(Color.dim)
        }

        Spacer(minLength: 6)

        Text(String(format: "%.2f", opp.average))
          .font(.subheadline.bold().monospacedDigit())
          .foregroundStyle(Color.sand)
      }
      .padding(.horizontal, 14).padding(.vertical, 11)
      .background(
        selected ? Color.sand.opacity(0.10) : Color.panel,
        in: RoundedRectangle(cornerRadius: 14)
      )
      .overlay(
        RoundedRectangle(cornerRadius: 14)
          .stroke(selected ? Color.sand : .white.opacity(0.12), lineWidth: selected ? 1.5 : 0.8)
      )
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  private var pickerFooter: some View {
    HStack(spacing: 12) {
      Button {
        let url = MotoAPI.inviteURL(world: controller.world, seed: controller.parsedSeed)
        UIPasteboard.general.string = url.absoluteString
        copiedInvite = true
        Task {
          try? await Task.sleep(for: .seconds(2))
          copiedInvite = false
        }
      } label: {
        Label(
          copiedInvite ? tr("已复制邀请链接", "Link copied") : tr("复制邀请链接", "Copy invite"),
          systemImage: copiedInvite ? "checkmark" : "link"
        )
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, minHeight: 48)
        .background(Color.panel, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(.white.opacity(0.18)))
      }
      .buttonStyle(.plain)

      Button {
        Task {
          await controller.startRace(account: library.account, soundEnabled: library.sound)
        }
      } label: {
        Text(tr("开始对战", "Start race"))
          .font(.headline.bold())
          .foregroundStyle(.black)
          .frame(maxWidth: .infinity, minHeight: 48)
          .background(
            controller.selectedOpponents.isEmpty ? Color.gray.opacity(0.4) : Color.sand,
            in: RoundedRectangle(cornerRadius: 13)
          )
      }
      .buttonStyle(.plain)
      .disabled(controller.selectedOpponents.isEmpty)
    }
    .padding(.horizontal, 16).padding(.vertical, 6)
    .background(.ultraThinMaterial)
  }

  // MARK: - Loading View

  private var loadingView: some View {
    MotoIgnition(label: tr("准备发车…", "Preparing grid…"))
  }

  private var replayLoadingView: some View {
    ZStack(alignment: .topLeading) {
      if let err = controller.replayError {
        VStack(spacing: 16) {
          Text(err).font(.subheadline).foregroundStyle(.orange).multilineTextAlignment(.center)
          if let replay = route.replay {
            Button(tr("重试加载", "Retry")) {
              Task { await controller.loadReplay(replay: replay, stageNumber: route.start, paused: route.paused, library: library) }
            }
            .buttonStyle(.borderedProminent).tint(.sand).foregroundStyle(.black)
          }
        }.padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        MotoIgnition(label: tr("正在载入赛道…", "Loading track…"))
      }
      Button { dismiss() } label: {
        Image(systemName: "chevron.down")
          .font(.headline).foregroundStyle(.white)
          .frame(width: 44, height: 44)
      }
      .padding(.horizontal, 8)
      .accessibilityLabel(tr("返回大厅","Close"))
    }
  }

  @ViewBuilder private var riders: some View {
    // Rider camera switcher pills
    if let stage = controller.replayStage, stage.seats.count > 1 {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(stage.seats.indices, id: \.self) { idx in
            let active = controller.replayFocusIndex == idx
            let dotColor = Color(MotoPalette.bikeColors[idx % MotoPalette.bikeColors.count])
            Button {
              controller.selectReplayRider(idx)
            } label: {
              HStack(spacing: 5) {
                Circle().fill(dotColor).frame(width: 8, height: 8)
                Text(stage.names[idx]).font(.caption.weight(active ? .bold : .medium))
                  .lineLimit(1)
              }
              .foregroundStyle(active ? .black : .white)
              .padding(.horizontal, 10).frame(height: 30)
              .background(active ? Color.sand : .black.opacity(0.58), in: Capsule())
              .overlay(Capsule().stroke(active ? Color.sand : .white.opacity(0.18)))
            }
            .buttonStyle(.plain)
          }
        }
      }
    }
  }

  private func replaySlider(_ stage: MotoReplayStage) -> some View {
    Slider(
      value: Binding(
        get: { controller.replayTime },
        set: { controller.seekReplay(to: $0) }
      ),
      in: 0...max(0.2, stage.duration),
      onEditingChanged: { editing in
        controller.scrubbing = editing
        if editing { controller.audio.reset() }
      }
    )
    .tint(Color.sand)
  }

  private var replayView: some View {
    ZStack {
      MotoSceneView(controller: controller.sceneController)
        .ignoresSafeArea()

      VStack(spacing: 8) {
        // Top bar
        HStack(alignment: .top, spacing: 10) {
          VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
              Button { dismiss() } label: {
                Image(systemName: "chevron.left")
                  .font(.subheadline.bold()).foregroundStyle(.white)
                  .frame(width: 34, height: 34)
                  .background(.black.opacity(0.58), in: Circle())
              }
              .accessibilityLabel(tr("返回大厅", "Close"))

              if let stage = controller.replayStage {
                Text("#\(stage.matchID) · \(stage.course.world.title)")
                  .font(.caption.bold()).foregroundStyle(.white)
                  .padding(.horizontal, 10).frame(height: 32)
                  .background(.black.opacity(0.58), in: Capsule())

                if stage.totalStages > 1, let replay = route.replay {
                  Menu {
                    ForEach(1...stage.totalStages, id: \.self) { idx in
                      Button {
                        Task { await controller.loadReplay(replay: replay, stageNumber: idx, library: library) }
                      } label: {
                        if idx == stage.stage {
                          Label(tr("第 \(idx) 赛段", "Stage \(idx)"), systemImage: "checkmark")
                        } else {
                          Text(tr("第 \(idx) 赛段", "Stage \(idx)"))
                        }
                      }
                    }
                  } label: {
                    HStack(spacing: 4) {
                      Text("\(stage.stage)/\(stage.totalStages)")
                      Image(systemName: "chevron.down").font(.caption2)
                    }
                    .font(.caption.bold()).foregroundStyle(Color.sand)
                    .padding(.horizontal, 10).frame(height: 32)
                    .background(.black.opacity(0.58), in: Capsule())
                  }
                }
              }

              Button {
                controller.backToPicker()
                Task { await controller.loadOpponents(account: library.account) }
              } label: {
                Label(tr("亲自上场", "Play"), systemImage: "gamecontroller.fill")
                  .labelStyle(.iconOnly)
                  .frame(width: 24)
                  .font(.caption.bold()).foregroundStyle(.black)
                  .padding(.horizontal, 10).frame(height: 32)
                  .background(Color.ice, in: Capsule())
              }
              .buttonStyle(.plain)
            }

            .lineLimit(1)
            .minimumScaleFactor(0.8)

            // Telemetry badge for followed rider
            VStack(alignment: .leading, spacing: 4) {
              HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("P\(controller.place)/\(controller.totalRiders)")
                  .font(.caption.bold().monospacedDigit()).foregroundStyle(Color.sand)
                Text("\(controller.speedKmh)")
                  .font(.system(size: 26, weight: .black, design: .rounded).monospacedDigit())
                  .foregroundStyle(.white)
                Text("km/h · \(controller.remainingMeters) m")
                  .font(.caption2.monospacedDigit()).foregroundStyle(Color.dim)
              }
              HStack(spacing: 8) {
                meterBar(label: "HP", value: Double(controller.hp) / 100.0, color: controller.hp > 35 ? .green : .red)
                meterBar(label: "N₂O", value: Double(controller.nitro) / 100.0, color: Color.ice)
              }
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(.black.opacity(0.58), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.14)))
          }

          Spacer()

          if verticalSize == .compact { riders.frame(height: 36) }
          if let stage = controller.replayStage {
            MotoMinimapView(geometry: stage.geometry, playerS: controller.playerS, aiS: controller.aiS)
          }
        }

        Spacer()

        if verticalSize != .compact { riders.frame(height: 36) }
        // Bottom playback scrubber bar
        if let stage = controller.replayStage {
          let layout = verticalSize == .compact ? AnyLayout(HStackLayout(spacing: 12)) : AnyLayout(VStackLayout(spacing: 6))
          layout {
            if verticalSize != .compact { replaySlider(stage) }
            HStack(spacing: 14) {
              Button {
                if controller.replayTime >= stage.duration - 0.05 {
                  controller.seekReplay(to: 0)
                }
                controller.audio.stop()
                controller.replayPlaying.toggle()
              } label: {
                Image(systemName: controller.replayPlaying ? "pause.fill" : "play.fill")
                  .font(.title3).foregroundStyle(.black)
                  .frame(width: 40, height: 40)
                  .background(Color.sand, in: Circle())
              }
              .buttonStyle(.plain)

              .accessibilityLabel(controller.replayPlaying ? tr("暂停", "Pause") : tr("播放", "Play"))
              Text(String(format: "%.1f / %.1f", controller.replayTime, stage.duration))
                .font(.caption.monospacedDigit()).foregroundStyle(.white)

              if verticalSize == .compact { replaySlider(stage) } else { Spacer() }

              soundMenu
              Menu {
                ForEach(MotoCamera.allCases, id: \.self) { option in
                  Button {
                    controller.camera = option
                    controller.sceneController.mode = option
                    controller.seekReplay(to: controller.replayTime)
                  } label: {
                    if controller.camera == option {
                      Label(option.title, systemImage: "checkmark")
                    } else { Text(option.title) }
                  }
                }
              } label: {
                Image(systemName: "video.fill").frame(width: 36, height: 36)
                  .background(.white.opacity(0.14), in: Circle())
              }
              .foregroundStyle(.white)
              .accessibilityLabel(controller.camera.title)

              Button {
                let speeds = [0.5, 1.0, 1.5, 2.0]
                let cur = speeds.firstIndex(of: controller.replaySpeed) ?? 1
                controller.replaySpeed = speeds[(cur + 1) % speeds.count]
              } label: {
                Text(String(format: "%g×", controller.replaySpeed))
                  .font(.caption.bold().monospacedDigit()).foregroundStyle(.white)
                  .padding(.horizontal, 12).frame(height: 32)
                  .background(.white.opacity(0.14), in: Capsule())
              }
              .buttonStyle(.plain)
            }
          }
          .padding(.horizontal, 12).padding(.vertical, 5)
          .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16))
          .overlay(RoundedRectangle(cornerRadius: 16).stroke(.white.opacity(0.16)))
        }
      }
      .padding(.horizontal, 12).padding(.vertical, 10)
    }
  }

  // MARK: - Race View

  private var raceView: some View {
    ZStack {
      MotoSceneView(controller: controller.sceneController)
        .ignoresSafeArea()

      // Top HUD + Minimap
      ZStack(alignment: .top) {
        topHUD
        if let cue = controller.bendCue, controller.phase == .racing {
          Text(cue.text)
            .font(.caption.bold().monospacedDigit())
            .foregroundStyle(.white)
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(
              cue.danger ? Color.red.opacity(0.86) : Color.black.opacity(0.62),
              in: Capsule()
            )
            .overlay(Capsule().stroke(cue.danger ? Color.white.opacity(0.6) : .white.opacity(0.2)))
            .padding(.top, verticalSize == .compact ? 0 : 118)
        }
      }
      .frame(maxHeight: .infinity, alignment: .top)
      .padding(.horizontal, 12).padding(.top, 8)

      // Center countdown
      if controller.phase == .racing && controller.countdownValue > 0 {
        Text("\(controller.countdownValue)")
          .font(.system(size: 82, weight: .black, design: .rounded))
          .foregroundStyle(Color.sand)
          .shadow(color: .black.opacity(0.75), radius: 12)
      }

      // Recovering banner
      if controller.phase == .racing && controller.isDown {
        Text(tr("摔车恢复中", "Recovering"))
          .font(.title3.bold())
          .foregroundStyle(.white)
          .padding(.horizontal, 18).padding(.vertical, 10)
          .background(.red.opacity(0.82), in: Capsule())
      }

      // Touch Controls (racing only)
      if controller.phase == .racing {
        VStack {
          Spacer()
          controlsOverlay
        }
        .padding(.horizontal, 14).padding(.bottom, 14)
      }

      // Finish Overlay
      if controller.phase == .finished {
        finishOverlay
      }
    }
  }

  private var soundMenu: some View {
    Menu {
      Toggle(tr("声音", "Sound"), isOn: Binding(get: { library.sound }, set: { library.sound = $0 }))
      Divider()
      Toggle(tr("音效", "Effects"), isOn: $effects)
      Toggle(tr("背景音乐", "Music"), isOn: $music)
    } label: {
      Image(systemName: library.sound && (effects || music) ? "speaker.wave.2.fill" : "speaker.slash.fill")
        .font(.subheadline.bold()).foregroundStyle(.white)
        .frame(width: 36, height: 36)
        .background(.black.opacity(0.55), in: Circle())
    }
    .accessibilityLabel(tr("声音设置", "Audio settings"))
  }

  private var topHUD: some View {
    HStack(alignment: .top, spacing: 10) {
      // Left: exit + speed + telemetry
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 8) {
          Button {
            controller.backToPicker()
          } label: {
            Image(systemName: "chevron.left")
              .font(.subheadline.bold())
              .foregroundStyle(.white)
              .frame(width: 34, height: 34)
              .background(.black.opacity(0.55), in: Circle())
          }
          .accessibilityLabel(tr("退出比赛", "Exit race"))

          if controller.gyro.isAvailable {
            Button {
              controller.toggleGyro()
            } label: {
              Label(
                controller.gyroEnabled ? tr("陀螺仪：开", "Gyro: On") : tr("陀螺仪", "Gyro"),
                systemImage: "gyroscope"
              )
              .font(.caption.bold())
              .foregroundStyle(controller.gyroEnabled ? .black : .white)
              .padding(.horizontal, 10).frame(height: 32)
              .background(controller.gyroEnabled ? Color.ice : .black.opacity(0.55), in: Capsule())
            }
            .buttonStyle(.plain)
            .simultaneousGesture(
              LongPressGesture(minimumDuration: 0.4).onEnded { _ in
                controller.recalibrateGyro()
              }
            )
          }

          soundMenu
        }

        // Speed + HP + N2O card
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(controller.speedKmh)")
              .font(.system(size: 30, weight: .black, design: .rounded).monospacedDigit())
              .foregroundStyle(.white)
            Text("km/h")
              .font(.caption.bold()).foregroundStyle(Color.dim)
            Text("· \(controller.remainingMeters) m")
              .font(.caption.bold().monospacedDigit()).foregroundStyle(Color.sand)
          }

          Text("\(String(format: "%.1f s", controller.raceTime)) · \(controller.distanceText)")
            .font(.caption2.monospacedDigit())
            .foregroundStyle(.white.opacity(0.88))

          HStack(spacing: 8) {
            meterBar(label: "HP", value: Double(controller.hp) / 100.0, color: controller.hp > 35 ? .green : .red)
            meterBar(label: "N₂O", value: Double(controller.nitro) / 100.0, color: Color.ice)
          }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.14)))
      }

      Spacer()

      if let sim = controller.simulation {
        MotoMinimapView(geometry: sim.geometry, playerS: controller.playerS, aiS: controller.aiS)
      }
    }
  }

  private func meterBar(label: String, value: Double, color: Color) -> some View {
    HStack(spacing: 4) {
      Text(label).font(.system(size: 10, weight: .bold)).foregroundStyle(.white.opacity(0.8))
      GeometryReader { geo in
        ZStack(alignment: .leading) {
          Capsule().fill(.white.opacity(0.18))
          Capsule().fill(color).frame(width: max(0, geo.size.width * min(1, max(0, value))))
        }
      }
      .frame(width: 54, height: 6)
    }
  }

  private var controlsOverlay: some View {
    VStack(spacing: 10) {
      // Combat action row (Kick L / Guard / Kick R)
      HStack(spacing: 6) {
        MotoHoldButton(
          label: tr("左踢", "Kick L"),
          active: controller.controls.kickLeft,
          highlight: controller.canKickLeft,
          accent: .orange
        ) { pressed in
          controller.controls.kickLeft = pressed
          if pressed { controller.controls.tapKickLeft = true }
        }
        .frame(width: 72, height: 42)

        MotoHoldButton(
          label: tr("格挡", "Guard"),
          active: controller.controls.guardHold,
          highlight: false,
          accent: .ice
        ) { pressed in
          controller.controls.guardHold = pressed
          if pressed { controller.controls.tapGuard = true }
        }
        .frame(width: 72, height: 42)

        MotoHoldButton(
          label: tr("右踢", "Kick R"),
          active: controller.controls.kickRight,
          highlight: controller.canKickRight,
          accent: .orange
        ) { pressed in
          controller.controls.kickRight = pressed
          if pressed { controller.controls.tapKickRight = true }
        }
        .frame(width: 72, height: 42)

        Spacer()
      }

      // Main driving pedals / steering
      HStack(alignment: .bottom, spacing: 8) {
        if !controller.gyroEnabled || !controller.gyro.isAvailable {
          HStack(spacing: 6) {
            MotoHoldButton(
              label: "←",
              active: controller.touchLeft,
              highlight: false,
              accent: .white
            ) { controller.touchLeft = $0 }
            .frame(minWidth: 44, maxWidth: 76, minHeight: 68, maxHeight: 68)

            MotoHoldButton(
              label: "→",
              active: controller.touchRight,
              highlight: false,
              accent: .white
            ) { controller.touchRight = $0 }
            .frame(minWidth: 44, maxWidth: 76, minHeight: 68, maxHeight: 68)
          }
        } else {
          MotoHoldButton(
            label: tr("刹车", "Brake"),
            active: controller.controls.brake,
            highlight: false,
            accent: .red
          ) { controller.controls.brake = $0 }
          .frame(width: 88, height: 68)
        }

        Spacer(minLength: 0)

        HStack(spacing: 6) {
          if !controller.gyroEnabled || !controller.gyro.isAvailable {
            MotoHoldButton(
              label: tr("刹车", "Brake"),
              active: controller.controls.brake,
              highlight: false,
              accent: .red
            ) { controller.controls.brake = $0 }
            .frame(minWidth: 44, maxWidth: 68, minHeight: 68, maxHeight: 68)
          }

          MotoHoldButton(
            label: tr("氮气", "N₂O"),
            active: controller.controls.boost,
            highlight: controller.nitro >= 10,
            accent: .ice
          ) { controller.controls.boost = $0 }
          .frame(minWidth: 44, maxWidth: 74, minHeight: 68, maxHeight: 68)

          MotoHoldButton(
            label: tr("油门", "Gas"),
            active: controller.controls.throttle,
            highlight: false,
            accent: .sand
          ) { controller.controls.throttle = $0 }
          .frame(minWidth: 44, maxWidth: 92, minHeight: 74, maxHeight: 74)
        }
      }
    }
  }

  private var finishOverlay: some View {
    VStack(spacing: 14) {
      Text(controller.finishTitle)
        .font(.system(size: 30, weight: .black))
        .foregroundStyle(Color.sand)

      Text(controller.finishTimeText)
        .font(.title2.bold().monospacedDigit())
        .foregroundStyle(.white)

      if !controller.finishGapText.isEmpty {
        Text(controller.finishGapText)
          .font(.subheadline.monospacedDigit())
          .foregroundStyle(Color.dim)
      }

      if controller.savingReplay {
        HStack(spacing: 6) {
          ProgressView().controlSize(.small).tint(.white)
          Text(tr("正在保存回放…", "Saving replay…")).font(.caption).foregroundStyle(Color.dim)
        }
      } else if let id = controller.savedReplayID {
        Label(
          tr("已自动保存至历史对局 #\(id)", "Saved to Match History #\(id)"),
          systemImage: "checkmark.circle.fill"
        )
        .font(.caption.weight(.medium))
        .foregroundStyle(.green)
      }

      HStack(spacing: 12) {
        Button {
          controller.backToPicker()
        } label: {
          Text(tr("更换对手", "Opponents"))
            .font(.subheadline.bold())
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)

        Button {
          Task {
            await controller.rematch(account: library.account, soundEnabled: library.sound)
          }
        } label: {
          Text(tr("再战一局", "Rematch"))
            .font(.subheadline.bold())
            .foregroundStyle(.black)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Color.sand, in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
      }
      .padding(.top, 4)
    }
    .padding(22)
    .frame(maxWidth: 340)
    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22))
    .overlay(RoundedRectangle(cornerRadius: 22).stroke(.white.opacity(0.2)))
    .shadow(color: .black.opacity(0.5), radius: 24)
  }
}

private struct MotoHoldButton: View {
  let label: String
  let active: Bool
  let highlight: Bool
  let accent: Color
  let onChange: (Bool) -> Void

  @State private var isPressed = false

  var body: some View {
    Text(label)
      .font(.subheadline.bold())
      .foregroundStyle(active ? .black : .white)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(
        active ? accent : (highlight ? accent.opacity(0.28) : Color.black.opacity(0.58)),
        in: RoundedRectangle(cornerRadius: 14)
      )
      .overlay(
        RoundedRectangle(cornerRadius: 14)
          .stroke(active ? accent : (highlight ? accent : .white.opacity(0.24)), lineWidth: highlight ? 1.8 : 1)
      )
      .scaleEffect(active ? 0.96 : 1.0)
      .animation(.easeOut(duration: 0.08), value: active)
      .contentShape(Rectangle())
      .gesture(
        DragGesture(minimumDistance: 0)
          .onChanged { _ in
            if !isPressed {
              isPressed = true
              onChange(true)
            }
          }
          .onEnded { _ in
            if isPressed {
              isPressed = false
              onChange(false)
            }
          }
      )
      .onDisappear {
        if isPressed {
          isPressed = false
          onChange(false)
        }
      }
  }
}
