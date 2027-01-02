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
  @State private var usage = false
  @State private var actor = "deepseek"
  @State private var blockFocus = ""
  @State private var confirmFlagExit = false

  private func back() {
    if s.game == .tetris && !blockFocus.isEmpty { blockFocus = "" }
    else if s.activeFlagPractice { confirmFlagExit = true }
    else { dismiss() }
  }
  @State private var s: Spectator
  init(route: StageRoute, library: Library) {
    self.route = route
    self.library = library
    _s = State(initialValue: Spectator(route, library))
  }
  init(archive: FlagArchive, library: Library) {
    let route = StageRoute(game: .junqi, start: archive.replay.first, paused: true)
    self.route = route
    self.library = library
    _s = State(initialValue: Spectator(route, library, archive: archive))
  }
  var body: some View {
    VStack(spacing: 0) {
      if route.movie != nil || (!s.ready && !(s.practice && s.game == .bubble)) {
        HStack {
          Button { dismiss() } label: {
            HStack(spacing: 6) {
              Image(systemName: "chevron.down")
              if let film = route.movie {
                Text(film.localizedTitle).font(.subheadline.bold()).lineLimit(2).multilineTextAlignment(.leading)
              } else {
                AppWordmark(size: 24)
              }
            }.padding(.leading, 12).frame(height: 44)
          }.accessibilityIdentifier("stage-close").accessibilityLabel(tr("返回大厅", "Close"))
          Spacer()
        }.foregroundStyle(.white).background(.black)
      }
      if let film = route.movie {
        HighlightPlayer(film: film)
      } else if s.practice && s.game == .bubble {
        SplashPractice(s: s, actor: actor, choosing: panel != nil) { show(.actor) }
      } else if s.ready && s.archive?.authorized != false {
        stage
      } else {
        Spacer()
        if !s.error { ProgressView().tint(.white) }
        Spacer()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      if s.game == .junqi && route.movie == nil && !s.ready { FlagBackdrop() }
      else { Color.black.ignoresSafeArea() }
    }.preferredColorScheme(.dark)
    .arenaSwipeBack(enabled: route.movie != nil || !s.ready || s.game != .mafia) { back() }
    .arenaDialog(presented: panel != nil || s.error) { dialog }
    .alert(tr("退出本局军棋？", "Leave this game?"), isPresented: $confirmFlagExit) {
      Button(tr("继续游玩", "Keep playing"), role: .cancel) {}
        .accessibilityIdentifier("flags-cancel-exit")
      Button(tr("退出本局", "Leave game"), role: .destructive) { dismiss() }
        .accessibilityIdentifier("flags-confirm-exit")
    } message: {
      Text(tr("退出后将无法继续本局。", "You won’t be able to resume this game."))
    }
    .onAppear {
      s.autoCamera = track
      s.reducedMotion = reduce
      if route.movie == nil { s.begin() }
    }
    .onChange(of: s.archive?.authorized, initial: true) { _, allowed in
      if allowed == false {
        usage = false
        s.stop()
        dismiss()
      }
    }
    .sheet(isPresented: $usage, onDismiss: closePanel) {
      if let archive = s.archive, archive.authorized,
        let source = RoomUsageSource(game: .junqi, replay: archive.replay.number) {
        NavigationStack {
          RoomUsage(source: source, siteOwner: archive.account.isOwner, request: archive.usage)
            .toolbar { Button(tr("完成", "Done")) { usage = false } }
        }.preferredColorScheme(.dark)
      }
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
        concealed: s.perspective != .all, close: closePanel
      ) { entry in
        let replay = entry.replay
        panel = nil
        resume = false
        if replay.key == s.match?.key {
          s.seek(0, play: true)
        } else {
          s.switchMatch(entry)
        }
      }
    case .army:
      ArenaChoices(
        title: tr("切换视角", "Perspective"), items: [""] + s.seats,
        selection: s.flagsStage.viewer,
        label: {
          $0.isEmpty ? gameText("全局明棋") : gameText(FlagMap.names[$0] ?? $0) + tr("视角", " view")
        },
        portrait: { $0.isEmpty ? nil : s.illustration($0) },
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
        title: s.failure ?? tr("对局加载失败", "Unable to load match"),
        close: { if s.ready { s.failure = nil } else { dismiss() } },
        retry: { s.begin() }, restart: restart)
    }
  }

  @ViewBuilder var stage: some View {
    let tint: Color = s.game == .bubble ? .lagoon : s.game == .tetris ? .white : .sand
    VStack(spacing: 0) {
      if s.game != .junqi {
        HStack(spacing: 2) {
          StageButton("chevron.left", blockFocus.isEmpty ? tr("返回大厅", "Close") : tr("返回全局", "All boards"), back)
            .accessibilityIdentifier("stage-close")
          if s.game == .tycoon {
            Artwork(name: "riviera").frame(maxWidth: 110, maxHeight: 38)
          } else {
            if s.game == .tetris { GameIcon(game: s.game) }
            VStack(alignment: .leading, spacing: 0) {
              Text(s.game.title).font(.headline).lineLimit(1).minimumScaleFactor(0.68)
              if let m = s.match, s.game == .mafia || s.game == .tetris {
                Text("#\(m.id)").mono(11).foregroundStyle(Color.dim).lineLimit(1)
                  .accessibilityIdentifier("stage-match-id")
              }
            }
          }
          if let m = s.match, s.game != .mafia && s.game != .tetris {
            Text("#\(m.id)").mono(11)
              .foregroundStyle(s.game == .tycoon ? Color.oceanInk : Color.dim).lineLimit(1)
          }
          Spacer(minLength: 0)
          if s.live { Text("LIVE").mono(11).foregroundStyle(.green) }
          if route.demo && !s.practice {
            Text(tr("演示", "Demo")).font(.caption.bold()).foregroundStyle(Color.sand)
          }
          if !s.practice && s.game.practice {
            StageButton("gamecontroller", tr("亲自上场", "Play")) {
              library.launch(s.game, practice: true)
            }
          }
          if let m = s.match {
            StageButton(
              library.bookmarks.contains(m.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
            ) { library.toggle(m) }.accessibilityIdentifier("stage-bookmark")
          }
          ShareLink(
            item: s.game.url(
              number: s.match?.id, turn: s.canonicalPosition,
              practice: s.practice)
          ) {
            Image(systemName: "square.and.arrow.up").frame(width: 34, height: 40)
          }.accessibilityIdentifier("stage-share").accessibilityLabel(tr("分享当前回合", "Share round"))
          if s.game != .mafia {
            StageButton(
              track ? "video.fill" : "video.slash",
              track ? tr("切换全景", "Wide view") : tr("开启自动运镜", "Auto camera")
            ) { track.toggle() }
            .foregroundStyle(track ? (s.game == .tycoon ? Color.oceanInk : Color.sand) : .dim)
            .accessibilityIdentifier("stage-camera")
          }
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
            .disabled(s.busy).foregroundStyle(tint).accessibilityIdentifier("council-reveal")
          }
          if s.practice {
            StageButton("arrow.triangle.2.circlepath", tr("换一局", "New game")) { s.restart() }
              .disabled(s.busy)
          }
          if !s.practice {
            StageButton("clock.arrow.circlepath", tr("历史对局", "Match history")) {
              show(.history)
            }.accessibilityIdentifier("stage-history")
          }
        }.frame(height: 44).padding(.horizontal, 8)
          .foregroundStyle(s.game == .tycoon ? Color.oceanInk : .white)
          .background(s.game == .tycoon ? Color(rgb: 0xfff9ef) : .clear, ignoresSafeAreaEdges: [])
        Divider()
      }
      switch s.game {
      case .mafia: CouncilView(s: s, automaticCamera: automaticCamera) { show(.member($0)) }
      case .junqi:
        FlagsView(
          s: s,
          perspective: { show(.army) },
          speed: speedButton,
          onClose: back,
          onHistory: s.archive == nil ? { show(.history) } : nil,
          onUsage: s.archive == nil ? nil : { pauseForPanel(); usage = true },
          onBookmark: s.match.map { m in { library.toggle(m) } },
          bookmarked: s.match.map { library.bookmarks.contains($0.key) } ?? false,
          soundEnabled: library.sound,
          soundFailed: s.audio.unavailable,
          onToggleSound: {
            if s.audio.unavailable {
              s.audio.stop()
            } else {
              s.mute()
            }
          },
          cameraOn: track,
          onToggleCamera: s.practice ? nil : { track.toggle() },
          onPractice: s.practice || s.archive != nil ? nil : { library.launch(.junqi, practice: true) },
          matchNumber: s.archive.map { -$0.replay.number } ?? s.match?.id,
          isDemo: route.demo,
          shareURL: s.archive == nil ? s.game.url(
            number: s.match?.id, turn: s.canonicalPosition, practice: s.practice) : nil
        )
      case .starorbit: GalaxyView(s: s)
      case .bubble: SplashReplay(s: s)
      case .tycoon: BayView(s: s)
      case .tetris: BlocksView(s: s, focus: $blockFocus)
      case .mystery: MysteryReplay(s: s)
      case .tank, .moto: EmptyView()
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
    let position = min(s.last, max(s.first, preview.map { Int($0) } ?? s.position))
    VStack(spacing: 0) {
      Slider(
        value: Binding(get: { Double(position) }, set: { preview = $0.rounded() }),
        in: Double(s.first)...max(Double(s.last), Double(s.first) + 1), step: 1
      ) { editing in
        if editing {
          s.playing = false
        } else if let p = preview {
          preview = nil
          s.seek(Int(p))
        }
      }.controlSize(.mini).frame(height: 26).accessibilityLabel(tr("播放进度", "Progress"))
        .disabled(s.first == s.last)
        .accessibilityIdentifier("stage-slider")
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
        StageButton("backward.end", tr("开局", "Beginning")) { s.seek(s.first) }.accessibilityIdentifier(
          "stage-start")
        StageButton("chevron.left", tr("上一步", "Previous")) { s.seek(s.position - 1) }.disabled(
          s.position == s.first)
          .accessibilityIdentifier("stage-previous")
        Button {
          if s.playing {
            s.playing = false
          } else if s.position == s.last && !s.live && (s.game != .mafia || s.director.complete)
            && (s.game != .junqi || s.flagsStage.complete) && (!s.roundGame || s.round.complete)
          {
            s.seek(s.first, play: true)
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
  @State private var original = false
  @State private var resumeAt = 0.0
  @State private var autoPlay = true
  @State private var resumeOnActive = false
  @State private var captions = [FilmCaption]()
  @State private var showCaptions = ArenaLanguage.isEnglish
  @State private var buffering = false
  @State private var caption = ""
  @Environment(\.scenePhase) private var phase
  private func reload(original: Bool, play: Bool) {
    resumeAt = current
    autoPlay = play
    resumeOnActive = false
    player?.pause()
    player = nil
    self.original = original
    failed = false
    retry += 1
  }

  var body: some View {
    GeometryReader { g in
      VStack(alignment: .leading, spacing: 8) {
        ZStack {
          if failed {
            Button(tr("播放失败，重新加载", "Retry playback")) {
              reload(original: original, play: true)
            }
          } else if let player {
            VideoPlayer(player: player).accessibilityIdentifier("native-film")
          }
          if !failed && (player == nil || buffering) {
            ProgressView(tr("正在缓冲", "Buffering…")).font(.caption)
              .padding(10).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 10))
              .allowsHitTesting(false)
          }
        }.frame(width: g.size.width, height: g.size.height * 0.58)
        if !captions.isEmpty && showCaptions {
          Text(caption.isEmpty ? " " : caption).font(.subheadline.weight(.medium)).lineLimit(3, reservesSpace: true)
            .multilineTextAlignment(.center).minimumScaleFactor(0.85)
            .frame(maxWidth: .infinity).accessibilityIdentifier("film-caption")
        }
        HStack {
          Text(film.seriesTitle).lineLimit(1).minimumScaleFactor(0.8)
          Spacer(minLength: 4)
          Text(film.languageLabel).lineLimit(1).minimumScaleFactor(0.8)
          if film.mobile == true {
            Button {
              reload(original: !original, play: player?.timeControlStatus != .paused)
            } label: {
              Text(original ? "HD" : "SD").bold().foregroundStyle(Color.ice)
                .frame(minWidth: 36, minHeight: 44)
            }.accessibilityLabel(original ? tr("切换到省流画质", "Use data saver") : tr("切换到原画", "Use original quality"))
              .accessibilityIdentifier("film-quality")
              .disabled(player == nil && !failed)
          }
          if !captions.isEmpty {
            Button { showCaptions.toggle() } label: {
              Image(systemName: showCaptions ? "captions.bubble.fill" : "captions.bubble")
                .font(.title3).foregroundStyle(showCaptions ? Color.ice : Color.dim)
                .frame(width: 44, height: 44)
            }.accessibilityIdentifier("film-cc").accessibilityLabel(tr("英文字幕", "English captions"))
              .accessibilityValue(showCaptions ? tr("开", "On") : tr("关", "Off"))
          }
        }.font(.caption).foregroundStyle(Color.dim)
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
                Portrait(model: Cast.artwork(ch.title)).frame(width: 30, height: 40)
                VStack(alignment: .leading) {
                  Text(Highlight.chapter(ch.title))
                  if let opponent = ch.opponent { Text(gameText(opponent)) }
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
      .onChange(of: phase) { _, v in
        guard let player else { return }
        if v != .active {
          if player.timeControlStatus != .paused { resumeOnActive = true }
          player.pause()
        } else if resumeOnActive {
          resumeOnActive = false
          player.play()
        }
      }
      .task(id: retry) {
        buffering = false
        captions = FilmCaption.load(film)
        caption = ""
        let useMobile = film.mobile == true && !original
        do {
          let stream = try await FilmStream.open(film, original: original)
          let local = stream.makePlayer()
          defer {
            local.pause()
            withExtendedLifetime(stream) {}
          }
          // Wait for a playable item, not an entire byte range. If the network
          // falls behind, leave AVPlayer in charge of rebuffering. Never undo
          // a user pause by blindly calling play() whenever rate becomes zero.
          let started = ContinuousClock.now
          while local.currentItem?.status != .readyToPlay || local.status != .readyToPlay {
            guard local.status != .failed, local.currentItem?.status != .failed,
                  started.duration(to: .now) < .seconds(90) else { throw ArenaError.invalid }
            try await Task.sleep(for: .milliseconds(100))
          }
          try Task.checkCancellation()
          if resumeAt > 0 {
            await local.seek(to: CMTime(seconds: resumeAt, preferredTimescale: 600),
                             toleranceBefore: .zero, toleranceAfter: .zero)
            try Task.checkCancellation()
          }
          player = local
          if autoPlay {
            if phase == .active { local.play() }
            else { resumeOnActive = true }
          }
          var lastAdvance = ContinuousClock.now
          var previous = -1.0
          var nudged = false
          while !Task.isCancelled {
            try await Task.sleep(for: .milliseconds(100))
            guard local.status != .failed, local.currentItem?.status != .failed else {
              throw ArenaError.invalid
            }
            let time = local.currentTime().seconds
            let waiting = local.timeControlStatus == .waitingToPlayAtSpecifiedRate && phase == .active
            if !waiting || (time.isFinite && time != previous) {
              lastAdvance = .now
              nudged = false
            }
            let stalled = lastAdvance.duration(to: .now)
            buffering = waiting && stalled > .seconds(1)
            if stalled > .seconds(90) { throw URLError(.timedOut) }
            // AVPlayer may otherwise wait for most of a large progressive MP4.
            if waiting && !nudged && stalled > .seconds(1), let item = local.currentItem,
               item.loadedTimeRanges.contains(where: { value in
                 let range = value.timeRangeValue
                 return range.start.seconds <= time + 0.05 && range.end.seconds >= time + 2.5
               }) {
              nudged = true
              local.playImmediately(atRate: 1)
            }
            guard time.isFinite else { continue }
            if time != previous {
              previous = time
              current = time
              caption = captions.first { $0.start <= time && time < $0.end }?.text ?? ""
            }
          }
        } catch {
          if !Task.isCancelled {
            if useMobile {
              // An already fetched lobby can outlive a removed mobile encode.
              reload(original: true, play: autoPlay)
              return
            }
            failed = true
            caption = ""
            player = nil
          }
        }
      }
  }
}
