import Combine
import SpriteKit
import SwiftUI

struct PlayerScreen: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduce
  // The overlay may be rebuilt when saving each turn to the lobby. Keep
  // construction of the scene and eight JS actors lazy for the route lifetime.
  @MainActor private final class Session: ObservableObject {
    let player: Playback
    init(_ route: Route, _ library: Library) {
      player = Playback(route: route, library: library)
    }
  }
  @StateObject private var session: Session
  private var player: Playback { session.player }
  @State private var sharing: RoundShare?
  @State private var historyOpen = false
  @State private var resume = false
  @State private var follow = false
  @AppStorage("tank.director") private var automaticCamera = false
  @State private var rotation = 0
  @State private var expand = false
  @State private var selection: String?
  private var match: Match { player.match }
  private var library: Library { player.library }

  let presentation: TankPresentation

  init(route: Route, library: Library, presentation: TankPresentation) {
    self.presentation = presentation
    _session = StateObject(wrappedValue: Session(route, library))
  }

  @AppStorage("tank.trails") private var trails = false
  @State private var calls = [DuelCall]()
  private struct LogSeat: Identifiable { let id: String }
  @State private var historySeat: LogSeat?
  @State private var resumeAfterFocus = false
  @State private var followAfterFocus = false
  @State private var hitVisible = false
  private let ink = Color(rgb: 0x171c32)
  private let blue = Color(rgb: 0x1548ff)

  var body: some View {
    GeometryReader { geo in
      let wide = geo.size.width > geo.size.height
      VStack(spacing: 0) {
        if !expand { bar(wide: wide).frame(height: 44) }
        stage(wide: wide)
        if !expand { controls.frame(height: wide ? 46 : 56) }
      }
      .overlay(alignment: .topTrailing) {
        if expand {
          Button { expand = false } label: {
            Image(systemName: "arrow.down.right.and.arrow.up.left")
              .font(.system(size: 14, weight: .bold)).frame(width: 34, height: 34)
              .background(.regularMaterial, in: Circle()).frame(width: 44, height: 44)
          }.accessibilityIdentifier("shrink").accessibilityLabel(tr("退出全屏", "Exit full screen"))
        }
      }
    }
    .background { TankOrientation(presentation: presentation, toggle: rotation).frame(width: 0, height: 0) }
    .statusBarHidden(true)
    .persistentSystemOverlays(expand ? .hidden : .automatic)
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
    .task(id: match.latest) {
      let after = calls.last?.id ?? 0
      if let rows = try? await DuelCall.read(.tank, match: match.id, after: after),
        !Task.isCancelled {
        calls += rows.filter { $0.id > after }
      }
    }
    .sheet(item: $sharing) { $0 }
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
    .onChange(of: selection != nil || hitVisible ? player.turn : nil) { old, new in
      guard old != nil && new != nil else { return }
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

    .arenaSwipeBack {
      if let selection { focus(selection) }
      else if expand { expand = false }
      else { leave() }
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

  private func leave() {
    player.close()
    library.route = nil
  }

  private func pauseForPanel() {
    resume = player.playing || resumeAfterFocus
    follow = selection == nil ? player.following : followAfterFocus
    resetFocus()
    if resume { player.pause() }
  }
  private func closePanel() {
    historyOpen = false
    guard resume, !player.playing, phase == .active else { return }
    if follow && player.live { player.follow() } else if !player.atEnd { player.toggle() }
  }

  private func short(_ seat: String) -> String {
    player.seatTitles[seat] ?? seat
  }
  private func finishFocus() {
    selection = nil
    let shouldPlay = resumeAfterFocus
    resumeAfterFocus = false
    if shouldPlay && phase == .active && !player.playing && !player.atEnd && !historyOpen
      && historySeat == nil
    {
      if followAfterFocus && player.live { player.follow() } else { player.toggle() }
    }
  }
  private func focus(_ seat: String) {
    if selection == seat {
      player.scene.closeUp(nil)
      finishFocus()
      return
    }
    if selection == nil {
      resumeAfterFocus = player.playing
      followAfterFocus = player.following
    }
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

  private func bar(wide: Bool) -> some View {
    HStack(spacing: 1) {
      StageButton("chevron.left", tr("返回", "Back"), leave).accessibilityIdentifier("close")
      VStack(alignment: .leading, spacing: 0) {
        RoundNumber(position: player.position, latest: match.latest)
          .frame(width: match.latest >= 100 ? 108 : 96, height: 20, alignment: .leading)
        Text("#\(match.id)").mono(12).foregroundStyle(ink.opacity(0.76)).lineLimit(1)
          .accessibilityIdentifier("stage-match-id")
      }
      if player.following { Text("LIVE").mono(11).foregroundStyle(.red) }
      if wide {
        highlights.padding(.leading, 8)
      }
      Spacer(minLength: 0)
      StageButton("clock.arrow.circlepath", tr("历史对局", "Match history")) {
        pauseForPanel()
        historyOpen = true
      }.accessibilityIdentifier("stage-history")
      StageButton(
        library.bookmarks.contains(match.key) ? "bookmark.fill" : "bookmark", tr("收藏", "Bookmark")
      ) { library.toggle(match) }
      .accessibilityIdentifier("save-\(match.id)")
      Button {
        sharing = RoundShare(match: match, turn: player.turn)
      } label: {
        Image(systemName: "square.and.arrow.up").frame(width: 35, height: 42)
      }.accessibilityIdentifier("share").accessibilityLabel(tr("分享当前回合", "Share round"))
      StageButton("rectangle.landscape.rotate", tr("旋转屏幕", "Rotate")) { rotation += 1 }
        .accessibilityIdentifier("rotate-tank")
      StageButton("arrow.up.left.and.arrow.down.right", tr("全屏", "Full screen")) { expand = true }
        .accessibilityIdentifier("expand")
    }.padding(.horizontal, 8).font(.system(size: 16, weight: .semibold)).background(
      .white.opacity(0.68))
  }

  private var battlefield: some View {
    ZStack {
      TankBattleView(
        scene: player.scene, pilots: player.pilots, paused: phase != .active,
        cadence: selection != nil || hitVisible ? .battle : player.cadence,
        reduceMotion: reduce
      )
      .clipShape(RoundedRectangle(cornerRadius: 13))
      .accessibilityLabel(tr("坦克战场", "Battlefield"))
      if let seat = selection, let tank = player.frame?.state.tanks[seat] {
        HStack(spacing: 8) {
          TankPortrait(pilots: player.pilots, seat: seat, model: match.model(seat),
            index: match.seats.firstIndex(of: seat) ?? 0, mood: tank.alive ? .thinking : .loss,
            thinking: player.isThinking(seat))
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
      } else if player.loading && !player.hasFrame {
        ProgressView()
      } else if player.atEnd {
        let winners = player.winners
        let name = player.layout.winningSide(winners)?.title ?? winners.map(short).joined(separator: " · ")
        Text(winners.isEmpty ? tr("平局", "Draw") : name + tr("胜出", " wins"))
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
      }.disabled(!player.hasPrevious).accessibilityIdentifier("previous")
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
      }.disabled(player.loading || !player.hasNext).accessibilityIdentifier("next")
      RoundSlider(position: player.position, latest: match.latest) {
        resetFocus()
        player.pause()
      } seek: { turn in
        player.seek(turn)
      }.frame(minWidth: 42, maxWidth: .infinity, minHeight: 40)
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
    }.font(.system(size: 14, weight: .semibold)).padding(.horizontal, 6).frame(maxHeight: .infinity)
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

  // Preserve the battlefield and both wings across rotation.
  private func stage(wide: Bool) -> some View {
    GeometryReader { geo in
      let w = max(1, geo.size.width)
      let h = max(1, geo.size.height)
      let size = player.layout.size
      let aspect = size.width / size.height
      let board = wide ? min(h * aspect, w - 2 * min(126, w * 0.19))
        : max(1, min(w - 12, h * 0.52 * aspect))
      let height = board / aspect
      let rail = wide ? (w - board) / 2 : w / 2
      let room = wide ? h : max(1, h - height - (expand ? 0 : 40))
      ZStack {
        ForEach(0..<2, id: \.self) { i in
          wing(i, w: rail, h: room)
            .position(x: i == 0 ? rail / 2 : w - rail / 2, y: wide ? h / 2 : height + room / 2)
        }
        battlefield.frame(width: board, height: height)
          .shadow(color: .black.opacity(0.16), radius: 6, y: 4)
          .contentShape(Rectangle())
          .onTapGesture { if selection == nil { expand.toggle() } }
          .position(x: w / 2, y: wide ? h / 2 : height / 2)
        if !wide && !expand {
          highlights.frame(width: w, height: 40).position(x: w / 2, y: h - 20)
        }
      }
    }
  }

  private func out(_ seat: String) -> Bool {
    player.seats[seat]?.eliminated == true
  }

  private struct TeamHeader: View {
    let team: TankSide
    let seats: [Playback.SeatStatus]
    var body: some View {
      HStack(spacing: 5) {
        Text(team.title).lineLimit(1)
        Image(systemName: "person.2.fill").font(.caption2)
        Text("\(seats.filter { !$0.eliminated }.count)/4").monospacedDigit()
      }
      .font(.system(size: 12, weight: .bold)).minimumScaleFactor(0.7)
    }
  }

  private func wing(_ side: Int, w: CGFloat, h: CGFloat) -> some View {
    let indices = player.layout.wing(side)
    let team = indices.first.flatMap { player.layout.teams[match.seats[$0]] }
    let header: CGFloat = team == nil ? 0 : expand ? 38 : 25
    let height = max(1, h - header) / CGFloat(max(1, indices.count))
    return VStack(spacing: 0) {
      if let team {
        TeamHeader(team: team, seats: indices.compactMap { player.seats[match.seats[$0]] })
          .padding(.trailing, expand && side == 1 ? 38 : 0)
          .frame(width: w, height: header)
          .foregroundStyle(.white)
          .background(Color(uiColor: TankArt.paint(team.paintKey)))
          .accessibilityIdentifier("tank-team-" + team.rawValue)
      }
      ForEach(indices, id: \.self) { i in
        if match.seats.count == 8 {
          squadSeat(match.seats[i], index: i, left: side == 0, w: w, h: height)
        } else {
          pilot(match.seats[i], i, w, height)
        }
      }
    }.frame(width: w, height: h)
  }

  private func squadSeat(_ seat: String, index: Int, left: Bool, w: CGFloat, h: CGFloat) -> some View {
    let model = match.model(seat)
    let team = player.layout.teams[seat]
    let tint = Color(uiColor: TankArt.paint(player.layout.paintKey(seat)))
    let waiting = player.isThinking(seat)
    let eliminated = out(seat)
    let won = player.winners.contains(seat)
    let status = won ? tr("胜出", "Won") : eliminated ? tr("已淘汰", "Out")
      : waiting ? tr("思考中", "Thinking") : player.seats[seat]?.radio ?? ""
    let art = min(w * 0.49, h * 1.04)
    let details = Button {
      pauseForPanel()
      historySeat = LogSeat(id: seat)
    } label: {
      VStack(spacing: 3) {
        Text(seat).font(.system(size: 12, weight: .heavy)).foregroundStyle(.white)
          .frame(width: 19, height: 19).background(tint, in: Circle())
        Text(team == nil ? short(seat) : DuelCast.name(model))
          .font(.system(size: 13, weight: .bold)).lineLimit(1).minimumScaleFactor(0.68)
        if !status.isEmpty && h > 55 {
          Text(status).font(.system(size: 11, weight: .medium))
            .foregroundStyle(waiting || won ? tint : ink.opacity(0.7))
            .lineLimit(h > 88 ? 2 : 1).minimumScaleFactor(0.8)
        }
      }.padding(.horizontal, 2).frame(width: w - art, height: h).contentShape(Rectangle())
    }
    .accessibilityIdentifier("tank-log-" + seat)
    .accessibilityLabel(short(seat) + " " + tr("思考记录", "History"))
    .accessibilityValue([team?.title, status].compactMap { $0 }.joined(separator: " "))
    return HStack(spacing: 0) {
      if left { details }
      Button { focus(seat) } label: {
        TankPortrait(pilots: player.pilots, seat: seat, model: model, index: index,
          mood: won ? .win : eliminated ? .loss : waiting ? .thinking : .idle, thinking: waiting)
          .frame(width: art, height: art * 732 / 540)
          .offset(y: -art * 0.065)
          .frame(width: art, height: h, alignment: .top)
          .clipped().contentShape(Rectangle())
      }.accessibilityIdentifier("tank-focus-" + seat)
        .accessibilityLabel(short(seat) + " " + tr("特写", "Focus"))
        .disabled(!player.hasFrame)
      if !left { details }
    }
    .buttonStyle(.plain)
    .frame(width: w, height: h).clipped()
    .opacity(eliminated && !won ? 0.5 : 1)
    .background(tint.opacity(selection == seat || waiting ? 0.17 : 0.055))
    .overlay(alignment: .bottom) { Divider() }
  }

  private func pilot(_ seat: String, _ index: Int, _ w: CGFloat, _ h: CGFloat) -> some View {
    let model = match.model(seat)
    let tank = player.frame?.state.tanks[seat]
    let eliminated = out(seat)
    let won = player.winners.contains(seat)
    let waiting = player.isThinking(seat)
    let mood: DuelPortrait.Mood = won ? .win : eliminated ? .loss : waiting ? .thinking : .idle
    let tint = Color(uiColor: TankArt.paint(seat))
    let compact = h < 206
    let titleH: CGFloat = compact ? 31 : 54
    let footH: CGFloat = compact || expand ? 0 : 33
    let artH = max(1, h - titleH - footH)
    // Fill the side with the head and shoulders on short screens. Clip the
    // costume below the waist instead of scaling the entire face to a thumbnail.
    let artW = min(w * (compact ? 1.18 : 1.10), artH * (compact ? 1.18 : 1.0))
    let line = eliminated || won ? "" : tank?.radio ?? ""
    let call = calls.last { $0.seat == seat && $0.turn == player.turn }
    let status = won ? tr("胜出", "Winner") : eliminated ? tr("已淘汰", "Out")
      : waiting ? tr("思考中", "Thinking") : Hub.shortName(model)
    return VStack(spacing: 0) {
      Button {
        pauseForPanel()
        historySeat = LogSeat(id: seat)
      } label: {
        VStack(spacing: 2) {
          HStack(spacing: 5) {
            DuelLogo(model: model).frame(width: compact ? 16 : 20, height: compact ? 16 : 20)
            Text(short(seat)).font(.system(size: compact ? 14 : 19, weight: .heavy).italic())
            if compact && (eliminated || won || waiting) {
              Text(won ? "★" : eliminated ? "OUT" : "…").font(.caption2.bold())
                .foregroundStyle(won ? .orange : tint)
            }
          }
          if !compact {
            Text(status).font(.system(size: 11, weight: .semibold, design: .monospaced))
              .foregroundStyle(waiting || won ? tint : ink.opacity(0.7))
          }
        }.lineLimit(1).minimumScaleFactor(0.6)
          .padding(.horizontal, 5).frame(width: w, height: titleH).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityIdentifier("tank-log-" + seat)
        .accessibilityLabel(short(seat) + " " + tr("思考记录", "History"))
        .accessibilityValue(status)
      Button { focus(seat) } label: {
        ZStack(alignment: .bottom) {
          Text(seat).font(.system(size: min(w, artH) * 0.88, weight: .black).italic())
            .foregroundStyle(tint.opacity(0.10)).frame(height: artH)
          TankPortrait(pilots: player.pilots, seat: seat, model: model, index: index, mood: mood,
            thinking: waiting)
            .frame(width: artW, height: artW * 732 / 540)
            .offset(y: compact ? -artW * 0.09 : 0)
            .frame(width: w, height: artH, alignment: .top)
            .saturation(eliminated ? 0.42 : 1)
            .mask(LinearGradient(colors: [.white, .clear], startPoint: .init(x: 0.5, y: 0.83),
              endPoint: .bottom))
          if !line.isEmpty && artH > 84 {
            Text(line).font(.system(size: compact ? 11 : 12, weight: .semibold))
              .lineLimit(compact ? 1 : 2).minimumScaleFactor(0.8)
              .padding(.horizontal, 8).padding(.vertical, 4)
              .background(.white.opacity(0.92), in: RoundedRectangle(cornerRadius: 8))
              .padding(.horizontal, 4).padding(.bottom, 3)
          }
        }.frame(width: w, height: artH).clipped().contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityIdentifier("tank-focus-" + seat)
        .accessibilityLabel(short(seat) + " " + tr("特写", "Focus"))
        .disabled(!player.hasFrame)
      if footH > 0 {
        Button {
          pauseForPanel()
          historySeat = LogSeat(id: seat)
        } label: {
          HStack(spacing: 4) {
            Image(systemName: "text.bubble")
            Text(call?.tokens.flatMap { $0 > 0 ? "\($0) tok" : nil } ?? tr("思考记录", "History"))
          }.font(.system(size: 12, weight: .semibold))
            .foregroundStyle(ink.opacity(0.72)).frame(width: w, height: footH)
            .contentShape(Rectangle())
        }.buttonStyle(.plain)
      }
    }
    .frame(width: w, height: h).clipped()
    .background(RadialGradient(colors: [tint.opacity(0.18), .clear], center: .center,
      startRadius: 0, endRadius: max(w, h * 0.62)))
    .overlay(alignment: .top) {
      Capsule().fill(tint).frame(width: w * 0.38, height: 3)
    }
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

// Updating these two UIKit properties does not remeasure the action bars or
// rebuild the accessibility tree for every shot. Both subscriptions end with
// their views, including when the battlefield expands to full screen.
private struct RoundNumber: UIViewRepresentable {
  let position: CurrentValueSubject<Int, Never>
  let latest: Int
  final class Label: UILabel {
    var observation: AnyCancellable?
    var latest = 0
    func display(_ turn: Int) {
      text = "ROUND \(turn)"
      accessibilityLabel = "\(turn) / \(latest)"
    }
  }
  func makeUIView(context: Context) -> Label {
    let label = Label()
    let font = UIFont.monospacedDigitSystemFont(ofSize: 16, weight: .heavy)
    label.font = font.fontDescriptor.withSymbolicTraits(.traitItalic).map { UIFont(descriptor: $0, size: 16) } ?? font
    label.textColor = UIColor(Color(rgb: 0x171c32))
    label.adjustsFontSizeToFitWidth = true
    label.minimumScaleFactor = 0.7
    label.accessibilityIdentifier = "round"
    label.latest = latest
    label.observation = position.sink { [weak label] in label?.display($0) }
    return label
  }
  func updateUIView(_ label: Label, context: Context) {
    if label.latest != latest {
      label.latest = latest
      label.display(position.value)
    }
  }
}

private struct RoundSlider: UIViewRepresentable {
  let position: CurrentValueSubject<Int, Never>
  let latest: Int
  let begin: () -> Void
  let seek: (Int) -> Void
  final class Slider: UISlider {
    var observation: AnyCancellable?
    var control: RoundSlider?
    private var origin: Int?
    @objc func start() {
      guard let control else { return }
      origin = control.position.value
      control.begin()
    }
    @objc func changed() {
      guard let control else { return }
      let turn = Int(value.rounded())
      if origin == nil { // VoiceOver adjustments have no touch-down event.
        control.begin()
        control.seek(turn)
      } else if control.position.value != turn {
        control.position.send(turn)
      }
    }
    @objc func finish() {
      guard origin != nil else { return }
      origin = nil
      let turn = Int(value.rounded())
      value = Float(turn)
      control?.seek(turn)
    }
    @objc func cancel() {
      guard let origin else { return }
      self.origin = nil
      value = Float(origin)
      control?.position.send(origin)
    }
    func display(_ turn: Int) {
      if origin == nil { value = Float(turn) }
    }
  }
  func makeUIView(context: Context) -> Slider {
    let slider = Slider()
    slider.minimumTrackTintColor = UIColor(Color(rgb: 0x1548ff))
    slider.accessibilityLabel = tr("回合进度", "Timeline")
    slider.setContentHuggingPriority(.defaultLow, for: .horizontal)
    slider.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    slider.maximumValue = Float(max(1, latest))
    slider.addTarget(slider, action: #selector(Slider.start), for: .touchDown)
    slider.addTarget(slider, action: #selector(Slider.changed), for: .valueChanged)
    slider.addTarget(slider, action: #selector(Slider.finish), for: [.touchUpInside, .touchUpOutside])
    slider.addTarget(slider, action: #selector(Slider.cancel), for: .touchCancel)
    slider.observation = position.sink { [weak slider] in slider?.display($0) }
    return slider
  }
  func updateUIView(_ slider: Slider, context: Context) {
    slider.control = self
    slider.maximumValue = Float(max(1, latest))
    slider.display(position.value)
  }
  static func dismantleUIView(_ slider: Slider, coordinator: ()) {
    slider.cancel()
    slider.control = nil
    slider.observation = nil
  }
}

// Resolve the exact round once, at the instant Share is tapped.
private struct RoundShare: UIViewControllerRepresentable, Identifiable {
  let match: Match
  let turn: Int
  var id: URL { match.link(turn: turn) }
  func makeUIViewController(context: Context) -> UIActivityViewController {
    let config = UIActivityItemsConfiguration(objects: [id as NSURL])
    config.metadataProvider = { key in key == .title ? "钢铁防线 #\(match.id)" : nil }
    return UIActivityViewController(activityItemsConfiguration: config)
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
