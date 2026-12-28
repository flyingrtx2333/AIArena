import SpriteKit
import SwiftUI

struct PlayerScreen: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduce
  @State private var player: Playback
  @State private var scrubbing: Double?
  @State private var historyOpen = false
  @State private var resume = false
  @State private var follow = false
  @AppStorage("tank.director") private var automaticCamera = false
  @State private var expand = false
  @State private var selection: String?
  private var match: Match { player.match }
  private var library: Library { player.library }

  init(route: Route, library: Library) {
    _player = State(initialValue: Playback(route: route, library: library))
  }

  @AppStorage("tank.trails") private var trails = false
  @State private var calls = [DuelCall]()
  private struct LogSeat: Identifiable { let id: String }
  @State private var historySeat: LogSeat?
  @State private var resumeAfterFocus = false
  @State private var hitVisible = false
  private let ink = Color(rgb: 0x171c32)
  private let blue = Color(rgb: 0x1548ff)

  var body: some View {
    GeometryReader { geo in
      let wide = geo.size.width > geo.size.height
      let immersive = wide || expand
      let available = max(1, geo.size.width - (expand ? 0 : 16))
      let boardHeight = max(
        1,
        immersive
          ? max(90, geo.size.height - (expand ? 0 : 102))
          : min(available * 9 / 13, geo.size.height * 0.4))
      let room = max(220, geo.size.height - boardHeight - 157)
      VStack(spacing: 0) {
        if !expand { bar.frame(height: 44) }
        ScrollView {
          VStack(spacing: 0) {
            battlefield.frame(width: min(available, boardHeight * 13 / 9), height: boardHeight)
              .shadow(color: .black.opacity(0.16), radius: 7, y: 6)
              .overlay(alignment: .topTrailing) {
                if expand {
                  Button {
                    expand = false
                  } label: {
                    Image(systemName: "arrow.down.right.and.arrow.up.left")
                      .frame(width: 44, height: 44).background(.white.opacity(0.84), in: Circle())
                  }.accessibilityIdentifier("shrink").accessibilityLabel(
                    tr("退出全屏", "Exit full screen"))
                }
              }
            if !immersive {
              roster(room: room)
              highlights
            }
          }.frame(maxWidth: .infinity)
        }.scrollDisabled(immersive)
        if !expand { controls }
      }
    }
    .foregroundStyle(ink)
    .background {
      ZStack {
        LinearGradient(
          colors: [Color(rgb: 0xf6f8ff), Color(rgb: 0xe6ebfa), Color(rgb: 0xf5f7ff)],
          startPoint: .top, endPoint: .bottom)
        LinearGradient(
          colors: [Color.blue.opacity(0.125), .clear, Color.pink.opacity(0.12)],
          startPoint: .leading, endPoint: .trailing)
      }.ignoresSafeArea()
    }
    .task(id: match.key) {
      calls = (try? await DuelCall.read(.tank, match: match.id)) ?? []
    }
    .sheet(item: $historySeat, onDismiss: closePanel) { item in
      let logSeat = item.id
      DuelLog(
        game: .tank, match: match.id, model: match.model(logSeat), seat: logSeat, turn: player.turn,
        plan: player.frame?.state.tanks[logSeat]?.plan ?? "", loaded: calls
      ) { turn in
        resume = false
        player.seek(turn)
      }
    }
    .onChange(of: trails) { _, v in player.scene.showTrails = v }
    .onChange(of: player.turn) { _, _ in
      selection = nil
      resumeAfterFocus = false
      hitVisible = false
    }
    .task(id: player.hit?.tick) {
      guard player.hit != nil else { return }
      hitVisible = true
      try? await Task.sleep(for: .seconds(2.4))
      if !Task.isCancelled { hitVisible = false }
    }

    .arenaDialog(presented: historyOpen || player.readError != nil) {
      if historyOpen {
        HistoryDialog(
          game: .tank, library: library, current: Replay(match),
          live: player.live, close: closePanel
        ) { row in
          historyOpen = false
          if row.id == match.key {
            player.seek(0, play: true)
          } else {
            player.close()
            library.openHistory(row)
          }
        }
      } else if let error = player.readError {
        RecoveryDialog(
          title: error,
          close: {
            player.close()
            library.route = nil
          }, retry: player.retry)
      }
    }
    .preferredColorScheme(.light)
    .tint(blue)
    .onAppear {
      player.scene.automaticCamera = automaticCamera
      player.scene.showTrails = trails
      player.scene.onFocusEnd = { finishFocus() }
      player.reduced = reduce
      player.begin()
    }
    .onChange(of: automaticCamera) { _, value in player.scene.automaticCamera = value }
    .onDisappear {
      player.scene.onFocusEnd = nil
      player.close()
    }
    .task(id: phase) { if phase == .active { await player.watch() } }
    .task { await player.indexHighlights() }
    .onChange(of: phase) { old, new in
      if old == .active {
        resume = false
        player.background()
      }
      if new == .active { player.foreground() }
    }
    .onChange(of: library.sound) { _, on in player.scene.audio(on) }
    .onChange(of: reduce) { _, on in player.reduced = on }
  }

  private func pauseForPanel() {
    resume = player.playing || resumeAfterFocus
    resetFocus()
    follow = player.following
    if resume { player.pause() }
  }
  private func closePanel() {
    historyOpen = false
    guard resume, !player.playing, phase == .active else { return }
    if follow && player.live { player.follow() } else if !player.atEnd { player.toggle() }
  }

  private func short(_ seat: String) -> String {
    DuelCast.title(match.model(seat), seat: seat, players: match.seats.map(match.model))
  }
  private func finishFocus() {
    selection = nil
    let shouldPlay = resumeAfterFocus
    resumeAfterFocus = false
    if shouldPlay && phase == .active && !player.playing && !player.atEnd && !historyOpen
      && historySeat == nil
    {
      player.toggle()
    }
  }
  private func focus(_ seat: String) {
    if selection == seat {
      player.scene.closeUp(nil)
      finishFocus()
      return
    }
    if selection == nil { resumeAfterFocus = player.playing }
    if player.playing { player.pause() }
    selection = seat
    player.scene.closeUp(seat)
  }
  private func resetFocus() {
    guard selection != nil else { return }
    resumeAfterFocus = false
    selection = nil
    player.scene.closeUp(nil)
  }

  private var bar: some View {
    HStack(spacing: 1) {
      StageButton("chevron.left", tr("返回", "Back")) {
        player.close()
        library.route = nil
      }.accessibilityIdentifier("close")
      Text("ROUND \(Int(scrubbing ?? Double(player.turn)))").font(
        .system(size: 16, weight: .heavy).italic()
      )
      .lineLimit(1).minimumScaleFactor(0.7)
      .accessibilityLabel("\(player.turn) / \(match.latest)").accessibilityIdentifier("round")
      if player.following { Text("LIVE").mono(11).foregroundStyle(.red) }
      Spacer(minLength: 0)
      StageButton("clock.arrow.circlepath", tr("历史对局", "Match history")) {
        pauseForPanel()
        historyOpen = true
      }.accessibilityIdentifier("stage-history")
      StageButton(
        library.bookmarks.contains(match.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
      ) { library.toggle(match) }
      .accessibilityIdentifier("save-\(match.id)")
      ShareLink(item: match.link(turn: player.turn), subject: Text("钢铁防线 #\(match.id)")) {
        Image(systemName: "square.and.arrow.up").frame(width: 35, height: 42)
      }.accessibilityIdentifier("share").accessibilityLabel(tr("分享当前回合", "Share round"))
      StageButton("arrow.up.left.and.arrow.down.right", tr("全屏", "Full screen")) { expand = true }
        .accessibilityIdentifier("expand")
    }.padding(.horizontal, 8).font(.system(size: 16, weight: .semibold)).background(
      .white.opacity(0.68))
  }

  private var battlefield: some View {
    ZStack {
      SpriteView(
        scene: player.scene, isPaused: phase != .active,
        preferredFramesPerSecond: !player.playing && player.finishedTurn && selection == nil
          ? 15 : (reduce ? 30 : 60)
      )
      .clipShape(RoundedRectangle(cornerRadius: 13))
      .accessibilityLabel(tr("坦克战场", "Battlefield"))
      if let seat = selection, let tank = player.frame?.state.tanks[seat] {
        HStack(spacing: 8) {
          DuelPortrait(
            model: match.model(seat), index: 0, mood: tank.alive ? .thinking : .loss,
            talking: !(tank.radio ?? "").isEmpty
          )
          .frame(width: 166, height: 224)
          .offset(y: -20)
          .frame(width: 98, height: 118, alignment: .top)
          .clipped()
          .mask(
            LinearGradient(
              colors: [.clear, .white, .white, .white, .white, .clear], startPoint: .leading,
              endPoint: .trailing))
          VStack(alignment: .leading, spacing: 5) {
            HStack {
              DuelLogo(model: match.model(seat)).frame(width: 22, height: 22)
              Text(short(seat)).font(.headline.bold())
              Text(Hub.shortName(match.model(seat))).font(.caption.bold()).padding(.horizontal, 7)
                .padding(.vertical, 3).background(.white.opacity(0.18), in: Capsule())
            }.lineLimit(1).minimumScaleFactor(0.67)
            if let plan = tank.plan, !plan.isEmpty {
              Text(plan).font(.footnote.bold()).lineLimit(2)
            }
            if let quote = tank.radio, !quote.isEmpty {
              Text("“\(quote)”").font(.caption).lineLimit(2)
            }
          }
          Spacer(minLength: 0)
        }.padding(.horizontal, 18).foregroundStyle(.white)
          .background {
            CutInBand().fill(
              LinearGradient(
                colors: [Color(rgb: 0x0a0e1c), Color(rgb: 0x5e6473), Color(rgb: 0x111529)],
                startPoint: .leading, endPoint: .trailing)
            )
            .opacity(0.96).overlay(alignment: .top) {
              Rectangle().fill(.white.opacity(0.7)).frame(height: 3)
            }
            .overlay(alignment: .bottom) { Rectangle().fill(.white).frame(height: 3) }
            .clipShape(CutInBand())
            .shadow(color: .black.opacity(0.38), radius: 12, y: 7)
          }
          .frame(maxWidth: 540)
          .id(seat)
          .transition(
            reduce
              ? .opacity
              : .asymmetric(insertion: .move(edge: .leading), removal: .move(edge: .trailing))
                .combined(with: .opacity)
          )
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("tank-closeup")
          .onTapGesture { focus(seat) }
      } else if player.loading && player.frame == nil {
        ProgressView()
      } else if player.atEnd {
        let seat = player.finalSeat ?? ""
        Text(seat.isEmpty ? tr("平局", "Draw") : short(seat) + tr("胜出", " wins"))
          .font(.headline.bold()).padding(.horizontal, 22).padding(.vertical, 10)
          .background(.white.opacity(0.93), in: Capsule()).shadow(
            color: .black.opacity(0.12), radius: 6, y: 4
          )
          .accessibilityIdentifier("outcome").padding(.top, 22)
          .frame(maxHeight: .infinity, alignment: .top).allowsHitTesting(false)
      } else if hitVisible, let hit = player.hit, let target = hit.seat, let owner = hit.owner,
        player.scene.directed
      {
        let trade =
          player.frame?.kills.contains {
            $0.tick == hit.tick && $0.seat == owner && $0.owner == target && owner != target
          } ?? false
        let count = hit.bounces ?? 0
        let tag =
          trade
          ? tr("同时击毁", "Trade")
          : owner == target
            ? tr("反弹自伤", "Self hit")
            : count > 0 ? tr("反弹 \(count) 次击毁", "\(count) bounces") : tr("直射击毁", "Direct hit")
        HStack(spacing: 6) {
          DuelLogo(model: match.model(owner)).frame(width: 21, height: 21)
          Text(short(owner))
          Text(tag).font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 3)
            .background(
              LinearGradient(colors: [.orange, .red], startPoint: .leading, endPoint: .trailing),
              in: Capsule())
          DuelLogo(model: match.model(target)).frame(width: 21, height: 21)
          Text(short(target)).opacity(0.76)
        }.font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.7)
          .foregroundStyle(.white).padding(.horizontal, 16).padding(.vertical, 9)
          .background(Color(rgb: 0x1e2438), in: Capsule()).overlay(
            Capsule().stroke(.orange, lineWidth: 0.8)
          )
          .shadow(color: .black.opacity(0.24), radius: 8, y: 4).padding(14)
          .frame(maxHeight: .infinity, alignment: .top).accessibilityElement(children: .combine)
          .accessibilityIdentifier("tank-impact")
      }
    }.clipped().animation(.easeOut(duration: reduce ? 0.1 : 0.21), value: selection)
  }
  private var controls: some View {
    HStack(spacing: 0) {
      StageButton("backward.end.fill", tr("回到开局", "Restart")) {
        resetFocus()
        player.seek(0)
      }.accessibilityIdentifier("first")
      StageButton("backward.frame.fill", tr("上回合", "Previous")) {
        resetFocus()
        player.seek(player.turn - 1)
      }.disabled(player.turn == 0).accessibilityIdentifier("previous")
      Button {
        resetFocus()
        player.playButton()
      } label: {
        Image(
          systemName: player.playing && !player.single
            ? "pause.fill" : player.atEnd ? "arrow.counterclockwise" : "play.fill"
        )
        .foregroundStyle(.white).frame(width: 40, height: 40).background(
          blue.gradient, in: RoundedRectangle(cornerRadius: 10))
      }.accessibilityIdentifier("play").accessibilityLabel(
        player.playing && !player.single ? tr("暂停", "Pause") : tr("播放", "Play"))
      StageButton("forward.frame.fill", tr("下一回合", "Next")) {
        resetFocus()
        player.step()
      }
      .disabled(player.loading || player.turn >= match.latest).accessibilityIdentifier("next")
      Slider(
        value: Binding(get: { scrubbing ?? Double(player.turn) }, set: { scrubbing = $0 }),
        in: 0...Double(max(1, match.latest)), step: 1
      ) { editing in
        if editing {
          resetFocus()
          player.pause()
        } else if let n = scrubbing {
          player.seek(Int(n))
          scrubbing = nil
        }
      }.controlSize(.mini).tint(blue).frame(minWidth: 42).accessibilityLabel(tr("回合进度", "Timeline"))
      mode("video.fill", tr("导演", "Director"), automaticCamera) { automaticCamera.toggle() }
        .accessibilityIdentifier("tank-camera")
      mode("point.topleft.down.to.point.bottomright.curvepath", tr("弹道", "Trails"), trails) {
        trails.toggle()
      }.accessibilityIdentifier("tank-trails")
      mode(
        library.sound ? "speaker.wave.2.fill" : "speaker.slash", tr("音效", "Sound"), library.sound
      ) { library.sound.toggle() }.accessibilityIdentifier("tank-sound")
      ReplaySpeedButton(
        rate: player.rate, pause: pauseForPanel, close: closePanel, choose: player.setRate
      )
      .font(.caption).overlay(
        RoundedRectangle(cornerRadius: 9).stroke(blue.opacity(0.32)).frame(height: 34)
          .allowsHitTesting(false))
    }.font(.system(size: 14, weight: .semibold)).padding(.horizontal, 6).frame(height: 56)
      .background(.white.opacity(0.52))
  }
  private func mode(_ icon: String, _ title: String, _ on: Bool, _ action: @escaping () -> Void)
    -> some View
  {
    Button(action: action) {
      VStack(spacing: 4) {
        Image(systemName: icon)
        Text(title).font(.system(size: 10, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.65)
      }.frame(width: 36, height: 44).foregroundStyle(on ? blue : ink.opacity(0.62))
    }.accessibilityLabel(title).accessibilityValue(on ? tr("开", "On") : tr("关", "Off"))
  }
  @ViewBuilder private var highlights: some View {
    if player.live && !player.following {
      Button(tr("回到直播", "Go live")) {
        resetFocus()
        player.follow()
      }.buttonStyle(.bordered)
    } else if match.done {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 16) {
          ForEach(player.killTurns.sorted(), id: \.self) { turn in
            Button {
              resetFocus()
              player.replayHit(turn)
            } label: {
              Label(
                turn == match.latest ? tr("决胜回合", "Final hit") : tr("击毁 · \(turn)", "KO · \(turn)"),
                systemImage: "scope"
              )
              .frame(height: 36)
            }.accessibilityIdentifier("kill-\(turn)")
          }
        }.foregroundStyle(blue).font(.caption.bold()).padding(.horizontal, 18)
      }.frame(height: 40)
    }
  }

  private func roster(room: CGFloat) -> some View {
    let h = match.seats.count > 2 ? max(190, (room - 8) / 2) : min(480, room)
    return LazyVGrid(
      columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 8
    ) {
      ForEach(Array(match.seats.enumerated()), id: \.element) { index, seat in
        pilot(seat, index, h)
      }
    }.padding(.horizontal, 10).padding(.top, 7)
  }
  private func pilot(_ seat: String, _ index: Int, _ h: CGFloat) -> some View {
    let model = match.model(seat)
    let tank = player.frame?.state.tanks[seat]
    let eliminated =
      tank?.alive == false
      && (player.casualties.contains(seat)
        || !(player.frame?.kills.contains { $0.seat == seat } ?? false))
    let dead =
      eliminated
      && (player.finishedTurn || !(player.frame?.kills.contains { $0.seat == seat } ?? false))
    let won = player.finalSeat == seat
    let line = tank?.radio ?? ""
    let action = tank?.plan ?? ""
    let showAction = (player.atEnd && !action.isEmpty) || !line.isEmpty
    let call = calls.last { $0.seat == seat && $0.turn == player.turn }
    let color = Color(uiColor: TankArt.paint(seat))
    let compact = h < 300
    let mood: DuelPortrait.Mood =
      eliminated
      ? (dead ? .loss : .hit)
      : won
        ? .win
        : player.hit?.owner == seat
          ? .clear : !player.finishedTurn && tank?.fired == true ? .attack : .idle
    return VStack(spacing: 0) {
      ZStack {
        Text(seat).font(.system(size: compact ? 72 : 140, weight: .black).italic()).foregroundStyle(
          color.opacity(0.09)
        )
        .frame(height: compact ? 60 : 96).allowsHitTesting(false)
        VStack(spacing: 3) {
          HStack(spacing: 7) {
            DuelLogo(model: model).frame(width: compact ? 20 : 28, height: compact ? 20 : 28)
            Text(short(seat)).font(.system(size: compact ? 17 : 22, weight: .bold).italic())
          }
          if dead || won {
            Text(dead ? tr("已淘汰", "Out") : tr("胜出", "Winner")).foregroundStyle(
              won ? blue : ink.opacity(0.72))
          } else {
            Text(Hub.shortName(model)).font(
              .system(size: 11, weight: .semibold, design: .monospaced))
          }
          if let n = call?.tokens {
            Text(tr("思考 · \(n) tok", "Thinking · \(n) tok")).font(
              .system(size: 10, weight: .semibold, design: .monospaced)
            )
            .foregroundStyle(n > 0 ? blue : ink.opacity(0.62)).padding(.horizontal, 8).padding(
              .vertical, 2
            )
            .background(.white.opacity(0.56), in: Capsule()).overlay(
              Capsule().stroke(blue.opacity(0.18)))
          }
        }.lineLimit(1).minimumScaleFactor(0.56).font(.caption)
      }.frame(height: compact ? 68 : 102)
      Button {
        focus(seat)
      } label: {
        DuelPortrait(
          model: model, index: index, mood: mood, talking: !line.isEmpty,
          active: player.playing || player.finishedTurn
        )
        .saturation(dead ? 0.33 : 1)
        .mask(
          LinearGradient(
            colors: [.white, .white, .clear], startPoint: UnitPoint(x: 0.5, y: 0.78),
            endPoint: .bottom)
        )
        .shadow(color: color.opacity(0.17), radius: 8, y: 3).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityLabel(short(seat)).accessibilityIdentifier("pilot-" + seat)
      if showAction {
        VStack(alignment: .leading, spacing: 3) {
          if player.atEnd {
            Text(tr("终局动作", "Final action") + (call.map { " · " + $0.duration } ?? ""))
              .foregroundStyle(ink.opacity(0.68)).font(.system(size: 10, weight: .semibold))
          }
          Text(player.atEnd && !action.isEmpty ? action : line).font(
            .system(size: 12, weight: .semibold)
          )
          .lineLimit(compact ? 1 : 2).minimumScaleFactor(0.68)
        }.padding(7).frame(maxWidth: .infinity, alignment: .leading).frame(
          height: compact ? (player.atEnd ? 42 : 28) : (player.atEnd ? 54 : 40)
        )
        .background(.white.opacity(0.83), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(.black.opacity(0.09)))
      }
      HStack(spacing: 12) {
        Button {
          focus(seat)
        } label: {
          Text(tr("特写", "Focus")).frame(minWidth: 42, minHeight: 32).contentShape(Rectangle())
        }.accessibilityIdentifier("tank-focus-" + seat)
        Button {
          pauseForPanel()
          historySeat = LogSeat(id: seat)
        } label: {
          Text(tr("思考记录", "History")).frame(minWidth: 62, minHeight: 32).contentShape(Rectangle())
        }.accessibilityIdentifier("tank-log-" + seat)
      }.font(.system(size: compact ? 11 : 12, weight: .medium)).foregroundStyle(ink.opacity(0.78))
        .frame(height: compact ? 31 : 40)
    }.frame(height: h)
  }
}

private struct CutInBand: Shape {
  func path(in rect: CGRect) -> Path {
    let dx = rect.height * 0.19
    return Path { path in
      path.move(to: CGPoint(x: rect.minX + dx, y: rect.minY))
      path.addLine(to: CGPoint(x: rect.maxX + dx / 2, y: rect.minY))
      path.addLine(to: CGPoint(x: rect.maxX - dx, y: rect.maxY))
      path.addLine(to: CGPoint(x: rect.minX - dx / 2, y: rect.maxY))
      path.closeSubpath()
    }
  }
}
