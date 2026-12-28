import AVKit
import SwiftUI

extension Color {
  init(rgb: Int) {
    self.init(
      red: Double(rgb >> 16 & 255) / 255, green: Double(rgb >> 8 & 255) / 255,
      blue: Double(rgb & 255) / 255)
  }
  static let sand = Color(rgb: 0xffd58e)
  static let lagoon = Color(rgb: 0x43edda)
  static let oceanInk = Color(rgb: 0x123553)
}

struct StageButton: View {
  let icon: String
  let label: String
  let action: () -> Void
  init(_ icon: String, _ label: String, _ action: @escaping () -> Void) {
    self.icon = icon
    self.label = label
    self.action = action
  }
  var body: some View {
    Button(action: action) {
      Image(systemName: icon).frame(minWidth: 34, minHeight: 40).contentShape(Rectangle())
    }
    .accessibilityLabel(label)
  }
}

struct Theater: View {
  @AppStorage("council.automaticCamera") private var automaticCamera = true
  @AppStorage("replay.automaticCamera") private var track = true
  @Environment(\.accessibilityReduceMotion) private var reduce
  let route: StageRoute
  let library: Library
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @Environment(\.verticalSizeClass) private var vertical
  private var wideFlags: Bool {
    s.game == .junqi && vertical == .compact && route.movie == nil && s.ready
  }
  private enum Panel {
    case history, army, actor
    case member(String)
  }
  @State private var panel: Panel?
  @State private var resume = false
  @State private var mixing = false
  @State private var actor = "deepseek"
  @State private var s: Spectator
  init(route: StageRoute, library: Library) {
    self.route = route
    self.library = library
    _s = State(initialValue: Spectator(route, library))
  }
  var body: some View {
    VStack(spacing: 0) {
      if !wideFlags && !([Game.tetris, .mafia].contains(s.game) && s.ready && route.movie == nil) {
        HStack(spacing: 4) {
          Button {
            dismiss()
          } label: {
            HStack(spacing: 6) {
              Image(systemName: "chevron.down")
              if let film = route.movie {
                Text(film.title).font(.subheadline.bold()).lineLimit(1)
              } else {
                Artwork(name: "wordmark", ext: "png").frame(width: 96, height: 26)
              }
            }.padding(.leading, 12).frame(height: 44)
          }.accessibilityIdentifier("stage-close").accessibilityLabel(tr("返回大厅", "Close"))
          if let m = s.match {
            Text("#\(m.id)").mono().foregroundStyle(Color.dim)
            if s.live { Text("LIVE").mono().foregroundStyle(.green) }
            Spacer()
            StageButton(
              library.bookmarks.contains(m.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
            ) { library.toggle(m) }
            .accessibilityIdentifier("stage-bookmark")
          } else {
            Spacer()
          }
          if route.demo && !s.practice {
            Text(tr("演示", "Demo")).font(.caption.bold()).foregroundStyle(Color.sand)
          }
          if route.movie == nil {
            ShareLink(
              item: s.game.url(
                number: s.match?.id, turn: s.canonicalPosition, practice: s.practice,
                demo: route.demo)
            ) {
              Image(systemName: "square.and.arrow.up").frame(width: 42, height: 42)
            }
          }
        }.font(.system(size: 16, weight: .medium)).foregroundStyle(.white).background(.black)
      }
      if let film = route.movie {
        HighlightPlayer(film: film)
      } else if s.practice && s.game == .bubble {
        SplashPractice(s: s, actor: actor, choosing: panel != nil) { show(.actor) }
      } else if s.ready {
        stage
      } else {
        Spacer()
        if !s.error { ProgressView().tint(.white) }
        Spacer()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.black).preferredColorScheme(.dark)
    .arenaDialog(presented: panel != nil || s.error) { dialog }
    .onAppear {
      s.autoCamera = track
      s.reducedMotion = reduce
      if route.movie == nil { s.begin() }
    }
    .onChange(of: track) { _, value in s.autoCamera = value }
    .onChange(of: reduce) { _, value in s.reducedMotion = value }
    .onDisappear { s.stop() }
    .onChange(of: phase) { _, v in
      s.suspended = v != .active
      if v != .active {
        s.playing = false
        resume = false
      }
    }
    .task(id: s.playing) {
      guard s.playing else { return }
      if s.game == .junqi {
        await s.runFlagClock()
        return
      }
      if s.game == .mafia {
        await s.runCouncilClock()
        return
      }
      if s.roundGame { await s.runRoundClock() }
    }
  }
  private func pauseForPanel() {
    resume = s.playing
    s.playing = false
  }
  private func show(_ next: Panel) {
    pauseForPanel()
    panel = next
  }
  private var speedButton: ReplaySpeedButton {
    ReplaySpeedButton(rate: s.speed, pause: pauseForPanel, close: closePanel) { s.speed = $0 }
  }
  private func closePanel() {
    panel = nil
    if resume && phase == .active && !s.error { s.playing = true }
    resume = false
  }

  @ViewBuilder private var dialog: some View {
    switch panel {
    case .history:
      HistoryDialog(
        game: s.game, library: library, current: s.match, live: s.live,
        concealed: !s.reveal || !s.flagsStage.viewer.isEmpty, close: closePanel
      ) { entry in
        let replay = entry.replay
        panel = nil
        resume = false
        if replay.key == s.match?.key {
          s.seek(0, play: true)
        } else {
          s.stop()
          library.openHistory(entry)
        }
      }
    case .army:
      ArenaChoices(
        title: tr("切换视角", "Perspective"), items: [""] + s.seats,
        selection: s.flagsStage.viewer,
        label: {
          $0.isEmpty ? gameText("全局明棋") : gameText(FlagMap.names[$0] ?? $0) + tr("视角", " view")
        },
        portrait: { $0.isEmpty ? nil : s.model($0) },
        close: closePanel, select: s.switchArmy)
    case .member(let seat):
      CouncilDetail(scene: CouncilScene(s), seat: seat, close: closePanel)
    case .actor:
      ArenaChoices(
        title: tr("选择角色", "Choose character"),
        items: [
          "deepseek", "grok", "gpt", "gemini", "kimi", "claude", "qwen", "glm", "hy4", "doubao",
          "mimo",
          "solar", "muse", "inkling",
        ],
        selection: actor, label: Hub.label, portrait: { $0 }, close: closePanel
      ) { actor = $0 }
    case nil:
      let restart: (() -> Void)? = s.practice ? { s.restart() } : nil
      RecoveryDialog(
        title: tr("对局加载失败", "Unable to load match"),
        close: { if s.ready { s.error = false } else { dismiss() } },
        retry: { s.begin() }, restart: restart)
    }
  }

  @ViewBuilder var stage: some View {
    let tint: Color = s.game == .bubble ? .lagoon : s.game == .tetris ? .white : .sand
    VStack(spacing: 0) {
      HStack(spacing: 2) {
        if s.game == .tetris || s.game == .mafia {
          StageButton("chevron.left", tr("返回大厅", "Close")) { dismiss() }.accessibilityIdentifier(
            "stage-close")
        }
        if wideFlags {
          StageButton("chevron.down", tr("返回大厅", "Close")) { dismiss() }.accessibilityIdentifier(
            "stage-close")
          if let m = s.match {
            Text("#\(m.id)").mono().foregroundStyle(Color.dim)
            StageButton(
              library.bookmarks.contains(m.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
            ) { library.toggle(m) }.accessibilityIdentifier("stage-bookmark")
          }
        }
        if s.game == .tycoon {
          Artwork(name: "riviera").frame(maxWidth: 110, maxHeight: 38)
        } else {
          if [.tetris, .starorbit, .bubble].contains(s.game) { GameIcon(game: s.game) }
          Text(s.game == .mafia ? tr("狼人杀", "Werewolf") : s.game.title).font(.headline).lineLimit(1)
            .minimumScaleFactor(0.68)
        }
        Spacer()
        if !s.practice && s.game.practice {
          StageButton("gamecontroller", tr("亲自上场", "Play")) {
            library.launch(s.game, practice: true)
          }
        }
        if s.game == .tetris || s.game == .mafia {
          if s.live { Text("LIVE").mono(11).foregroundStyle(.green) }
          if route.demo { Text(tr("演示", "Demo")).font(.caption.bold()).foregroundStyle(Color.sand) }
          if let m = s.match {
            StageButton(
              library.bookmarks.contains(m.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
            ) { library.toggle(m) }.accessibilityIdentifier("stage-bookmark")
          }
          ShareLink(
            item: s.game.url(
              number: s.match?.id, turn: s.canonicalPosition,
              practice: s.practice, demo: route.demo)
          ) {
            Image(systemName: "square.and.arrow.up").frame(width: 34, height: 40)
          }.accessibilityIdentifier("stage-share").accessibilityLabel(tr("分享当前回合", "Share round"))
        }
        if !s.practice && s.game != .mafia {
          StageButton(
            track ? "video.fill" : "video.slash",
            track ? tr("切换全景", "Wide view") : tr("开启自动运镜", "Auto camera")
          ) { track.toggle() }
          .foregroundStyle(track ? (s.game == .tycoon ? Color.oceanInk : Color.sand) : .dim)
          .accessibilityIdentifier("stage-camera")
        }
        if !s.practice || s.game == .junqi {
          let failed = s.game == .mafia ? s.councilAudio.unavailable : s.audio.unavailable
          StageButton(
            failed
              ? "speaker.badge.exclamationmark"
              : library.sound ? "speaker.wave.2.fill" : "speaker.slash", tr("音效", "Sound")
          ) {
            if failed {
              s.councilAudio.stop()
              s.audio.stop()
            } else {
              s.mute()
            }
          }.foregroundStyle(
            failed ? Color.orange : library.sound ? (s.game == .tycoon ? .oceanInk : .ice) : .dim
          )
          .accessibilityIdentifier("stage-sound")
          .accessibilityValue(
            failed
              ? tr("声音不可用，轻点重试", "Audio unavailable, tap to retry")
              : library.sound ? tr("开", "On") : tr("关", "Off"))
        }
        if s.game == .mafia {
          StageButton("slider.horizontal.3", tr("混音", "Audio mix")) { mixing = true }
            .accessibilityIdentifier("council-mix")
            .sheet(isPresented: $mixing) {
              CouncilMixer(audio: s.councilAudio, sound: library.sound, toggle: s.mute)
                .presentationDetents([.height(270)]).presentationDragIndicator(.visible)
            }
          StageButton(
            automaticCamera ? "video.fill" : "video.slash",
            automaticCamera ? gameText("切换全景") : gameText("开启自动运镜")
          ) { automaticCamera.toggle() }
          .foregroundStyle(automaticCamera ? Color.sand : Color.dim).accessibilityIdentifier(
            "council-camera")
          StageButton(s.reveal ? "eye" : "eye.slash", tr("切换视角", "Change perspective")) {
            s.flipPerspective()
          }
          .foregroundStyle(tint).accessibilityIdentifier("council-reveal")
        }
        if s.game == .tiandao && s.match == nil || s.practice {
          StageButton("arrow.triangle.2.circlepath", tr("换一局", "New game")) { s.restart() }
            .disabled(s.busy)
        }
        if !s.practice {
          StageButton("clock.arrow.circlepath", tr("历史对局", "Match history")) {
            show(.history)
          }.accessibilityIdentifier("stage-history")
          if s.game != .tetris && s.game != .mafia {
            Button(tr("退出回放", "Exit")) { dismiss() }.font(.caption.bold()).fixedSize()
              .foregroundStyle(.black)
              .padding(8)
              .background(tint.gradient, in: RoundedRectangle(cornerRadius: 8))
          }
        }
      }.frame(height: 44).padding(.horizontal, 10)
        .foregroundStyle(s.game == .tycoon ? Color.oceanInk : .white)
        .background(s.game == .tycoon ? Color(rgb: 0xfff9ef) : .clear)
      Divider()
      switch s.game {
      case .mafia: CouncilView(s: s, automaticCamera: automaticCamera) { show(.member($0)) }
      case .junqi: FlagsView(s: s, perspective: { show(.army) }, speed: speedButton)
      case .starorbit: GalaxyView(s: s)
      case .bubble: SplashReplay(s: s)
      case .tiandao: AscensionView(s: s)
      case .tycoon: BayView(s: s)
      case .tetris: BlocksView(s: s)
      case .sanguo: SignalFires(s: s)
      case .mystery: MysteryReplay(s: s)
      case .tank: EmptyView()
      }
      if !s.practice && !wideFlags { Scrubber(s: s, tint: tint, speed: speedButton) }
    }
    .background(background.ignoresSafeArea(edges: .bottom))
    .tint(tint).buttonStyle(.plain)
  }
  var background: Color {
    switch s.game {
    case .junqi: Color(rgb: 0x15275b)
    case .mafia: Color(rgb: 0x0e101a)
    case .tiandao: Color(rgb: 0x141e2c)
    case .bubble: Color(rgb: 0x082034)
    case .tycoon: Color(rgb: 0xfffbf1)
    default: Color(rgb: 0x040509)
    }
  }
}

struct Scrubber: View {
  let s: Spectator
  let tint: Color
  let speed: ReplaySpeedButton
  @State private var preview: Double?
  var body: some View {
    let position = s.position
    VStack(spacing: 0) {
      Slider(
        value: Binding(get: { preview ?? Double(position) }, set: { preview = $0.rounded() }),
        in: 0...Double(max(s.last, 1)), step: 1
      ) { editing in
        if editing {
          s.playing = false
        } else if let p = preview {
          preview = nil
          s.seek(Int(p))
        }
      }.controlSize(.mini).frame(height: 26).accessibilityLabel(tr("播放进度", "Progress"))
        .onChange(of: position) { _, _ in preview = nil }
      HStack(spacing: 1) {
        VStack(alignment: .leading, spacing: 2) {
          Text(
            s.game == .mafia
              ? tr("节点", "Node") : s.game == .junqi ? tr("步数", "Move") : tr("回合", "Round")
          ).font(.caption2)
          Text("\(position) / \(s.last)").mono(11)
            .accessibilityIdentifier("stage-position")
        }.frame(minWidth: 62, alignment: .leading)
        Spacer(minLength: 0)
        StageButton("backward.end", tr("开局", "Beginning")) { s.seek(0) }.accessibilityIdentifier(
          "stage-start")
        StageButton("chevron.left", tr("上一步", "Previous")) { s.seek(s.position - 1) }.disabled(
          s.position == 0)
        Button {
          if s.playing {
            s.playing = false
          } else if s.position == s.last && !s.live && (s.game != .mafia || s.director.complete)
            && (s.game != .junqi || s.flagsStage.complete) && (!s.roundGame || s.round.complete)
          {
            s.seek(0, play: true)
          } else {
            if s.game == .junqi && s.position == 0 && s.flagsStage.complete && !s.live {
              s.flagsStage.skipTour()
            }
            s.round.single = false
            s.playing = true
          }
        } label: {
          Image(systemName: s.playing ? "pause.fill" : "play.fill").font(.title3).foregroundStyle(
            .black
          )
          .frame(width: 42, height: 42).background(tint.gradient, in: Circle())
        }.accessibilityLabel(s.playing ? tr("暂停", "Pause") : tr("播放", "Play"))
          .accessibilityIdentifier("stage-play")
        StageButton("chevron.right", tr("下一步", "Next")) { s.stepForward() }.disabled(
          s.position == s.last || s.busy
        )
        .accessibilityIdentifier("stage-next")
        StageButton("forward.end", tr("最新", "Latest")) { s.seek(s.last, play: s.live) }
        Spacer(minLength: 0)
        speed
      }
    }.padding(.horizontal, 12).padding(.bottom, 4).foregroundStyle(.white)
      .background(s.game == .tycoon ? Color.oceanInk : .black.opacity(0.25))
  }
}

struct HighlightPlayer: View {
  let film: Highlight
  @State private var player: AVPlayer?
  @State private var failed = false
  @State private var retry = 0
  @State private var current = 0.0
  @Environment(\.scenePhase) private var phase
  var body: some View {
    GeometryReader { g in
      VStack(alignment: .leading, spacing: 8) {
        ZStack {
          if failed {
            Button(tr("播放失败，重新加载", "Retry playback")) {
              failed = false
              retry += 1
            }
          } else if let player {
            VideoPlayer(player: player).accessibilityIdentifier("native-film")
          } else {
            ProgressView()
          }
        }.frame(width: g.size.width, height: g.size.height * 0.58)
        Text(film.game + " · " + film.episode).font(.caption).foregroundStyle(Color.dim)
        Text(film.title).font(.headline)
        ScrollView {
          ForEach(Array((film.chapters ?? []).enumerated()), id: \.offset) { i, ch in
            let active =
              current >= ch.start
              && current < ((film.chapters ?? []).dropFirst(i + 1).first?.start ?? .infinity)
            Button {
              player?.seek(
                to: CMTime(seconds: ch.start, preferredTimescale: 600), toleranceBefore: .zero,
                toleranceAfter: .zero)
              player?.play()
            } label: {
              HStack {
                Text(String(format: "%02d:%02d", Int(ch.start) / 60, Int(ch.start) % 60)).mono()
                Portrait(model: ch.title).frame(width: 30, height: 40)
                VStack(alignment: .leading) {
                  Text(ch.title)
                  if let opponent = ch.opponent { Text(opponent) }
                }.font(.subheadline)
                Spacer()
              }.padding(7).background(active ? Color.ice.opacity(0.13) : .clear)
            }.buttonStyle(.plain).accessibilityValue(active ? "playing" : "")
              .accessibilityIdentifier("film-chapter-\(i)").disabled(player == nil)
          }
        }
      }
    }.padding(.horizontal, 12).plate(16).padding(10)
      .onDisappear {
        player?.pause()
        player = nil
      }
      .onChange(of: phase) { _, v in if v != .active { player?.pause() } }
      .task(id: retry) {
        do {
          let stream = try await FilmStream.open(film)
          let local = stream.makePlayer()
          defer {
            local.pause()
            withExtendedLifetime(stream) {}
          }
          for t in 0...80 {
            if local.status == .readyToPlay && local.currentItem?.status == .readyToPlay { break }
            if t == 80 || local.status == .failed || local.currentItem?.status == .failed {
              throw ArenaError.invalid
            }
            try await Task.sleep(for: .milliseconds(250))
          }
          try Task.checkCancellation()
          player = local
          local.play()
          while !Task.isCancelled {
            try await Task.sleep(for: .milliseconds(500))
            if local.currentItem?.status == .failed { throw ArenaError.invalid }
            current = local.currentTime().seconds
          }
        } catch {
          if !Task.isCancelled {
            failed = true
            player = nil
          }
        }
      }
  }
}
