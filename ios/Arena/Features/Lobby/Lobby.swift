import SwiftUI

struct Bookmark: View {
  let library: Library
  let match: Match
  var body: some View {
    let marked = library.bookmarks.contains(match.key)
    Button {
      library.toggle(match)
    } label: {
      Image(systemName: marked ? "bookmark.fill" : "bookmark")
        .font(.system(size: 17, weight: .semibold)).foregroundStyle(marked ? Color.ice : .dim)
        .frame(width: 44, height: 44)
    }
    .accessibilityLabel(marked ? tr("取消收藏", "Remove bookmark") : tr("收藏", "Bookmark"))
    .accessibilityIdentifier("save-\(match.id)")
  }
}

struct Artwork: View {
  let name: String
  var ext = "webp"
  var body: some View {
    if let image = UIImage(named: name + "." + ext) {
      Image(uiImage: image).resizable().scaledToFit().accessibilityHidden(true)
    }
  }
}

struct GameIcon: View {
  let game: Game
  var body: some View {
    if game == .mystery {
      Image(systemName: "magnifyingglass.circle.fill").foregroundStyle(Color.sand).frame(
        width: 23, height: 23)
    } else {
      Artwork(name: "icon-" + game.id, ext: "png").frame(width: 23, height: 23)
    }
  }
}

struct GameDock: View {
  let games: [Game]
  let selected: Game?
  var includeAll = true
  var change: (Game?) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduce
  var body: some View {
    ViewThatFits(in: .horizontal) {
      items(expanded: true)
      ScrollViewReader { reader in
        ScrollView(.horizontal) {
          items(expanded: false)
        }
        .scrollIndicators(.hidden)
        .onChange(of: selected, initial: true) { old, game in
          withAnimation(reduce || old == game ? nil : .easeOut(duration: 0.23)) {
            reader.scrollTo(game?.id ?? "all", anchor: .center)
          }
        }
      }
    }
    .overlay(alignment: .bottom) { Color.hairline.frame(height: 0.5) }
  }

  private func items(expanded: Bool) -> some View {
    HStack(spacing: 0) {
      if includeAll { item(nil, expanded: expanded) }
      ForEach(games) { game in item(game, expanded: expanded) }
    }.padding(.horizontal, 4).padding(.vertical, 0.5)
  }

  private func item(_ game: Game?, expanded: Bool) -> some View {
    let active = selected == game
    let id = game?.id ?? "all"
    let name = game?.title ?? tr("全部", "All")
    return Button {
      change(game)
    } label: {
      Text(name).font(.footnote.weight(active ? .bold : .medium))
        .foregroundStyle(active ? Color.white : Color.dim)
        .fixedSize().padding(.horizontal, expanded ? 3 : 10)
        .frame(maxWidth: expanded ? .infinity : nil, minHeight: 44)
        .contentShape(Rectangle())
        .overlay(alignment: .bottom) {
          if active { Capsule().fill(Color.ice).frame(width: 25, height: 3) }
        }
    }.buttonStyle(.plain).id(id)
      .accessibilityIdentifier("game-" + id)
      .accessibilityAddTraits(active ? .isSelected : [])
  }
}

enum LobbyFallback {
  case practice, demo, history

  init(_ game: Game) {
    if game.entry?.mobile?.practice == "demo=1" { self = .demo }
    else if game.practice { self = .practice }
    else { self = .history }
  }

  var action: String {
    switch self {
    case .practice: tr("亲自上场", "Play")
    case .demo: tr("观看演示", "Watch demo")
    case .history: tr("历史对局", "Match history")
    }
  }

  var status: String {
    switch self {
    case .practice: tr("可试玩", "Practice")
    case .demo: tr("演示", "Demo")
    case .history: tr("暂无回放", "No replays yet")
    }
  }
}

struct GameStage: View {
  @State private var setup: Game?
  @State private var started: Game?
  @State private var createdNotice = false
  let library: Library
  let previewEnabled: Bool
  let showRanks: () -> Void
  let showHistory: () -> Void
  let playInRoom: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduce
  @Environment(\.dynamicTypeSize) private var type
  private var game: Game { library.selection }
  private var row: Replay? { library.feature(game) }
  private var live: Bool { library.isLive(game) }
  private var historyOnly: Bool { !live && row == nil && LobbyFallback(game) == .history }
  private var position: Int {
    guard let row, !live else { return 0 }
    return library.resume(row)
  }
  private var action: String {
    if live { return tr("观看直播", "Watch live") }
    if position > 0 { return tr("继续观看", "Resume") }
    if let row, library.completed(row) { return tr("重新观看", "Watch again") }
    if row != nil { return tr("观看回放", "Watch replay") }
    return LobbyFallback(game).action
  }
  private var state: String {
    if live { return tr("直播中", "LIVE") }
    if let row {
      if library.historyState(row) == "paused" {
        return tr("已暂停 #\(row.id)", "Paused #\(row.id)")
      }
      if position > 0 {
        let progress = game == .mafia
          ? tr("节点 \(position)", "Node \(position)") : "\(position) / \(row.turns) \(game.unit)"
        return "#\(row.id) · \(progress)"
      }
      if library.showingSamples && game != .tank { return tr("精选示例", "Featured sample") }
      return tr("完赛 #\(row.id)", "Match #\(row.id)")
    }
    return LobbyFallback(game).status
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      GameDock(games: library.availableGames, selected: game, includeAll: false) { item in
        if let item { library.select(item) }
      }
      VStack(spacing: 0) {
        ZStack {
          LobbyMotion(name: game.id, enabled: previewEnabled) { player in
            LobbyArtwork(game: game, player: player)
          }.id(game).transition(.opacity)
        }.frame(maxWidth: .infinity).aspectRatio(540 / 268, contentMode: .fit)
          .overlay(LinearGradient(colors: [.clear, Color.panel], startPoint: UnitPoint(x: 0.5, y: 0.72), endPoint: .bottom).allowsHitTesting(false))
          .contentShape(Rectangle())
          .gesture(
            DragGesture(minimumDistance: 26).onEnded { drag in
              let list = library.availableGames
              guard abs(drag.translation.width) > abs(drag.translation.height) * 1.4,
                let index = list.firstIndex(of: game)
              else { return }
              library.select(
                list[(index + (drag.translation.width < 0 ? 1 : -1) + list.count) % list.count])
            }
          )
          .animation(reduce ? nil : .easeInOut(duration: 0.27), value: game)
        HStack(spacing: 0) {
          VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(game.title).font(.title2.bold())
              if !library.account.isOwner, !library.showingSamples, !library.hubOffline,
                 let count = library.hub.live?[game.id]?.matches, count > 0 {
                Text(tr("\(count) 场", "\(count) matches")).font(.caption.monospacedDigit()).foregroundStyle(Color.dim)
              }
            }
            HStack(spacing: 6) {
              if live { Circle().fill(.green).frame(width: 7, height: 7) }
              Text(state)
              let info = game.info.hasPrefix(game.title + " · ") ? String(game.info.dropFirst(game.title.count + 3)) : game.info
              if !info.isEmpty { Text("·"); Text(info) }
            }.font(.footnote).foregroundStyle(Color.dim)
          }
          Spacer(minLength: 4)
          if library.account.isOwner && game.entry?.mobile?.counts?.isEmpty == false {
            Button { setup = game } label: {
              Label(tr("新建对局", "New match"), systemImage: "plus.circle.fill")
                .font(.subheadline.bold()).foregroundStyle(Color.ice).frame(minHeight: 44)
            }.accessibilityIdentifier("owner-new")
          }
          if !historyOnly {
            Button(action: showHistory) {
              Image(systemName: "clock.arrow.circlepath")
                .frame(width: 44, height: 44).contentShape(Rectangle())
            }.foregroundStyle(Color.dim)
              .accessibilityLabel(tr("历史对局", "Match history")).accessibilityIdentifier("game-history")
          }
          Button(action: showRanks) {
            Image(systemName: "chart.bar.xaxis").foregroundStyle(Color.dim).arenaTarget()
              .accessibilityLabel(tr("查看战绩", "Stats"))
          }.accessibilityIdentifier("game-ranks")
        }.padding(.horizontal, 16).padding(.top, 2)
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
        layout { actions }.padding(16)
      }.clipShape(RoundedRectangle(cornerRadius: 22)).arenaSurface(22).padding(.top, 14)
    }
    .sheet(item: $setup, onDismiss: {
      guard let game = started else { return }
      started = nil
      Task {
        await library.refresh()
        guard library.account.isOwner, library.route == nil, library.stage == nil else { return }
        if library.isLive(game) && (game != .tank || (!library.offline && library.feature(.tank) != nil)) {
          library.launch(game)
        } else {
          createdNotice = true
        }
      }
    }) { game in
      OwnerMatchSheet(draft: OwnerMatch(game), load: {
        try await library.account.ownerStatus(game)
      }, send: { body in
        try await library.account.controlMatch(game, body: body)
      }, created: { started = game })
    }
    .alert(tr("对局已创建", "Match created"), isPresented: $createdNotice) {
      Button(tr("刷新大厅", "Refresh lobby")) { Task { await library.refresh() } }
      Button(tr("好", "OK"), role: .cancel) {}
    } message: {
      Text(tr("暂未获取直播，可刷新大厅或查看历史对局。", "Live view unavailable. Refresh the lobby or check match history."))
    }
    .onChange(of: library.account.isOwner) { _, owner in
      if !owner { setup = nil }
    }
  }

  @ViewBuilder private var actions: some View {
    if (!game.practice && game.entry?.sizes?.isEmpty == false) || (game.practice && (row != nil || live || game == .mystery)) {
      Button {
        if !game.practice { playInRoom() }
        else { library.launch(game, practice: true) }
      } label: {
        Label(tr("亲自上场", "Play"), systemImage: "gamecontroller.fill")
      }.buttonStyle(ArenaAction()).accessibilityIdentifier(game == .mafia ? "play-mafia" : "practice-" + game.id)
    }
    Button {
      if historyOnly { showHistory() }
      else { library.launch(game, replay: row, practice: LobbyFallback(game) == .practice && !live && row == nil) }
    } label: {
      Label(action, systemImage: historyOnly ? "clock.arrow.circlepath" : "play.fill")
    }.buttonStyle(ArenaAction(primary: false)).accessibilityLabel("\(action) · \(game.title) · \(state)")
      .accessibilityIdentifier("featured")
      .task(id: row.map { "\($0.key)/\(library.progress[$0.key] ?? 0)/\(live)" }) {
        await library.resolveEnd(row)
      }
  }
}

// Both localized lists use local art. New episodes cannot bring back the
// website's model-character collages via remote or cached cover images.
private struct FilmPoster: View {
  let item: Highlight

  var body: some View {
    let pair = item.coverActors
    Color.panel.overlay {
      GeometryReader { geo in
        let w = geo.size.width, h = geo.size.height
        ZStack {
          Image(uiImage: UIImage(named: item.coverScene + ".webp") ?? UIImage())
            .resizable().scaledToFill().frame(width: w, height: h)
          LinearGradient(colors: [Color(rgb: 0x153460).opacity(0.9), .clear,
                                  Color(rgb: 0x492346).opacity(0.9)],
                         startPoint: .leading, endPoint: .trailing)
          HStack(spacing: 0) {
            Portrait(model: pair.left).frame(width: w * 0.42)
            Spacer(minLength: 0)
            Portrait(model: pair.right, flip: true).frame(width: w * 0.42)
          }
          .shadow(color: .black.opacity(0.55), radius: 4, y: 2)
          .offset(y: h * 0.05)
        }.frame(width: w, height: h)
      }
    }.clipped().accessibilityHidden(true)
  }
}

struct MovieRow: View {
  let item: Highlight
  let open: () -> Void
  var body: some View {
    Button(action: open) {
      HStack(spacing: 13) {
        FilmPoster(item: item).aspectRatio(16 / 9, contentMode: .fit)
          .overlay(alignment: .bottomTrailing) {
            Text(String(format: "%02d:%02d", item.duration / 60, item.duration % 60))
              .monospacedDigit().font(.caption.weight(.semibold)).padding(.horizontal, 6).padding(.vertical, 3)
              .background(.black.opacity(0.78), in: RoundedRectangle(cornerRadius: 6)).padding(7)
          }.clipShape(RoundedRectangle(cornerRadius: 13))
          .frame(maxWidth: .infinity)
        VStack(alignment: .leading, spacing: 7) {
          Text(item.seriesTitle).font(.caption).foregroundStyle(Color.dim)
          Text(item.localizedTitle).font(.subheadline.weight(.semibold)).lineLimit(3)
            .minimumScaleFactor(0.8)
            .multilineTextAlignment(.leading)
          if ArenaLanguage.isEnglish && item.captioned {
            Image(systemName: "captions.bubble.fill").font(.caption).foregroundStyle(Color.ice)
              .accessibilityLabel("English captions")
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
      }.frame(maxWidth: .infinity).contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityIdentifier("film-" + item.id)
  }
}

struct ParticipantFace: View {
  let model: String
  var size: CGFloat = 30
  var illustration: String?
  var body: some View {
    PlayerFace(avatar: illustration ?? Cast.artwork(model), size: size)
      .overlay(alignment: .bottomTrailing) {
        if Cast.publicNames[model] == nil, Cast.brand(model) != nil {
          ModelMark(model: model).padding(2).background(Color.black, in: Circle())
            .offset(x: 5, y: 3)
        }
      }.padding(.trailing, 4).accessibilityHidden(true)
  }
}

// Keep the public lineup independent of the result visibility setting.
struct LineupPreview: View {
  let players: [String]
  private let limit = 5

  var body: some View {
    HStack(spacing: 8) {
      HStack(spacing: -7) {
        ForEach(players.prefix(limit).indices, id: \.self) { index in
          ParticipantFace(model: players[index], size: 28)
            .overlay(Circle().stroke(Color.ink, lineWidth: 1.5))
        }
      }
      if players.count > limit { Text("+\(players.count - limit)").monospacedDigit() }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(players.map { Hub.label($0) }.joined(separator: "、"))
  }
}

struct ReplayRoster {
  let seats: [String]
  let layout: TankLayout?
  init(replay: Replay, match: Match?, history: HistoryEntry? = nil) {
    // The compact history response omits team_mode, even for 4v4 draws.
    // Only use the full configuration if it belongs to this exact lineup.
    let current = match.flatMap { Replay($0) == replay ? $0 : nil }
    let archived = history?.replay == replay ? history : nil
    guard replay.kind == .tank, let source = current ?? archived?.tank,
      Set(source.seats).count == replay.players.count else {
      seats = []
      layout = nil
      return
    }
    seats = source.seats
    let teams = source.config.team_mode ?? archived?.tank.config.team_mode ?? false
    let table = TankLayout(seats: seats, teamMode: teams)
    layout = table.teams.count == 8 ? table : nil
  }

  func order(singleColumn: Bool) -> [Int] {
    guard let layout else { return Array(seats.indices) }
    let left = layout.wing(0), right = layout.wing(1)
    return singleColumn ? left + right : zip(left, right).flatMap { [$0, $1] }
  }
}

private struct ReplayLineup: View {
  let result: HistoryEntry?
  let players: [String]
  let roster: ReplayRoster
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let illustrations = Cast.artwork(for: players)
    let count = typeSize.isAccessibilitySize || players.count == 1 ? 1 : 2
    let order = roster.seats.isEmpty ? Array(players.indices) : roster.order(singleColumn: count == 1)
    Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 9) {
      ForEach(Array(stride(from: 0, to: order.count, by: count)), id: \.self) { start in
        GridRow {
          ForEach(start..<min(start + count, order.count), id: \.self) { slot in
            let i = order[slot]
            participant(i, id: roster.seats.indices.contains(i) ? roster.seats[i] : nil, art: illustrations[i])
          }
        }
      }
    }.padding(.vertical, 7)
  }

  private func participant(_ i: Int, id: String?, art: String) -> some View {
    let model = players[i]
    let seat = result?.players[i]
    return HStack(spacing: 6) {
      if let id {
        let side = roster.layout?.teams[id]
        Text(id).mono(11)
          .foregroundStyle(side.map { Color.seat($0.paintKey) } ?? Color.dim)
          .accessibilityLabel([side?.title, id].compactMap { $0 }.joined(separator: " "))
      }
      ParticipantFace(model: model, size: 33, illustration: art)
        .opacity(seat?.eliminated == true ? 0.55 : 1)
      VStack(alignment: .leading, spacing: 3) {
        Text(Hub.label(model)).font(.caption.weight(.medium))
          .lineLimit(typeSize.isAccessibilitySize ? nil : 2).minimumScaleFactor(0.83)
          .fixedSize(horizontal: false, vertical: true)
        if let seat {
          HStack(spacing: 4) {
            if seat.won {
              Image(systemName: "trophy.fill").foregroundStyle(Color.sand)
                .accessibilityLabel(tr("获胜", "Winner"))
            }
            Text(seat.metrics).foregroundStyle(seat.won ? Color.sand : Color.dim)
              .fixedSize(horizontal: false, vertical: true)
          }.font(.caption2)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct ReplayTiming: View {
  let replay: Replay
  let info: HistoryMetadata?
  let state: String

  var body: some View {
    let start = Date(timeIntervalSince1970: TimeInterval(replay.created))
    let startText = start.formatted(date: .abbreviated, time: .shortened)
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Label(state == "live" ? tr("进行中", "Live") : state == "paused" ? tr("已暂停", "Paused") : tr("已完赛", "Finished"),
            systemImage: state == "live" ? "dot.radiowaves.left.and.right" : state == "paused" ? "pause.circle" : "checkmark.circle")
        .foregroundStyle(state == "live" ? Color.green : Color.dim)
        .layoutPriority(1)
      if let end = info?.ended, end >= replay.created, end > 0 {
        let finish = Date(timeIntervalSince1970: TimeInterval(end))
        let sameDay = Calendar.current.isDate(start, inSameDayAs: finish)
        let endText = finish.formatted(date: sameDay ? .omitted : .abbreviated, time: .shortened)
        let approx = info?.estimated == true ? "≈ " : ""
        Text(startText + " – " + approx + endText)
          .accessibilityLabel(tr("开局 ", "Started ") + startText + tr("，结束 ", ", ended ") + approx + endText)
      } else {
        Text(tr("开局 ", "Started ") + startText)
      }
    }
    .font(.caption).foregroundStyle(Color.dim)
    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
  }
}

private struct ReplayHeading: View {
  let row: Replay
  let game: Game
  let position: Int
  let completed: Bool
  let live: Bool
  let showDate: Bool

  private var title: some View {
    HStack(spacing: 6) {
      GameIcon(game: game)
      Text(game.title).font(.subheadline.bold())
      Text("#\(row.id)").font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Color.dim)
      if completed {
        Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.ice)
          .accessibilityLabel(tr("已看完，重新观看", "Finished, watch again"))
      }
      if game == .tank && ArenaAPI.samples.contains(where: { $0.key == row.key }) {
        Image(systemName: "arrow.down.circle.fill").foregroundStyle(Color.ice)
          .accessibilityLabel(tr("可离线观看", "Available offline"))
      }
    }
  }

  private var details: some View {
    HStack(spacing: 8) {
      if live && showDate {
        Text(tr("直播", "Live")).foregroundStyle(.green)
      } else {
        if !row.players.isEmpty {
          Label(String(row.players.count), systemImage: "person.2")
        }
        if position > 0 {
          // A werewolf dialogue node is not a phase. Never divide one by the other.
          Text(game == .mafia ? tr("节点 \(position)", "Node \(position)") : "\(position) / \(row.turns) \(game.unit)")
            .foregroundStyle(Color.ice).fontWeight(.semibold)
        } else {
          Text("\(row.turns) \(game.unit)")
        }
        if showDate {
          Text(Date(timeIntervalSince1970: TimeInterval(row.created)),
            format: .dateTime.month(.twoDigits).day(.twoDigits))
        }
      }
      Image(systemName: "play.fill").foregroundStyle(Color.ice)
        .accessibilityLabel(position > 0 ? tr("继续观看", "Resume") : tr("播放", "Play"))
    }.foregroundStyle(Color.dim).monospacedDigit()
  }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 8) {
        title.fixedSize()
        Spacer(minLength: 0)
        details.fixedSize()
      }
      VStack(alignment: .leading, spacing: 7) {
        title
        details
      }
      .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
      .padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(.caption).frame(minHeight: 44).padding(.trailing, 44)
  }
}

struct ReplayList: View {
  let library: Library
  let rows: [MatchFeed<Replay>]
  var showHistoryDetails = false
  @AppStorage("historyResults") private var mode = ResultMode.automatic

  @State private var expanded = Set<String>()
  @Environment(\.accessibilityReduceMotion) private var reduce

  private func roster(for row: Replay) -> ReplayRoster {
    guard row.kind == .tank, row.players.count == 8 || Set(row.players).count < row.players.count else {
      return ReplayRoster(replay: row, match: nil)
    }
    return ReplayRoster(replay: row, match: library.matches.first { $0.key == row.key },
      history: library.historyEntries[row.key])
  }

  private func result(for row: Replay) -> HistoryEntry? {
    guard showHistoryDetails, library.stage == nil, library.route == nil, mode.allows(row, in: library),
      let entry = library.historyEntries[row.key], entry.finished, !entry.live,
      entry.replay == row, entry.players.count == row.players.count,
      library.historyState(row) == "finished"
    else { return nil }
    return entry
  }
  var body: some View {
    if showHistoryDetails {
      LazyVStack(spacing: 0) { entries }
    } else {
      // The home page has at most eight rows. Measure their actual heights so
      // lazy estimates changing after a refresh cannot move the game controls.
      VStack(spacing: 0) { entries }
    }
  }

  private var entries: some View {
    Group {
      ForEach(rows) { entry in
        if case .cup(let cup) = entry {
          TankCupRow(cup: cup)
        } else if case .game(let row, _) = entry, let game = row.kind {
          let marked = library.bookmarks.contains(row.key)
          let state = library.historyState(row)
          let live = state == "live" || (game == .tank && library.liveID == row.id)
          VStack(alignment: .leading, spacing: 0) {
            Button {
              library.launch(game, replay: row)
            } label: {
              VStack(alignment: .leading, spacing: 4) {
                ReplayHeading(row: row, game: game, position: live ? 0 : library.resume(row),
                  completed: !live && library.completed(row), live: live, showDate: !showHistoryDetails)
                if showHistoryDetails {
                  ReplayTiming(replay: row, info: library.historyMetadata[row.key], state: state)
                }
                let outcome = result(for: row)
                if let outcome {
                  Text(outcome.outcome).font(.caption.bold()).foregroundStyle(Color.sand)
                    .padding(.vertical, 3)
                }
              }.contentShape(Rectangle())
            }.accessibilityIdentifier("replay-\(game.id)-\(row.id)")
              .accessibilityValue(row.players.map { Hub.label($0) }.joined(separator: "、"))
              .task(id: row.timelineKey) { await library.resolveEnd(row) }
              .overlay(alignment: .topTrailing) {
                Button {
                  library.toggle(row)
                } label: {
                  Image(systemName: marked ? "bookmark.fill" : "bookmark")
                    .foregroundStyle(marked ? Color.ice : .dim).frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                }.accessibilityLabel(marked ? tr("取消收藏", "Unsave") : tr("收藏", "Bookmark"))
              }.buttonStyle(.plain)
            if !row.players.isEmpty {
              let open = expanded.contains(row.key)
              Button {
                withAnimation(reduce ? nil : .easeInOut(duration: 0.2)) {
                  if open { expanded.remove(row.key) } else { expanded.insert(row.key) }
                }
              } label: {
                HStack(spacing: 8) {
                  if !open {
                    LineupPreview(players: row.players).accessibilityHidden(true)
                  }
                  Spacer()
                  Text(open ? tr("收起", "Collapse") : tr("阵容", "Lineup"))
                  Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption.bold())
                }.font(.footnote.weight(.medium)).foregroundStyle(Color.dim).frame(minHeight: 44).contentShape(Rectangle())
              }.buttonStyle(.plain).accessibilityIdentifier("lineup-" + row.key)
              if open { ReplayLineup(result: result(for: row), players: row.players, roster: roster(for: row)) }
            }
          }.padding(.vertical, 6)
        }
        if entry.id != rows.last?.id { Divider() }
      }
    }
  }
}

struct Lobby: View {
  @Environment(\.scenePhase) private var phase
  @State private var tankPresentation = TankPresentation()
  @Bindable var library: Library
  @State private var query = ""
  @AppStorage("historyResults") private var resultMode = ResultMode.automatic
  @State private var showingHighlights = false
  @State private var filter: Game?
  @State private var options = ReplayOptions()
  @State private var participation = ParticipantHistory()
  @State private var filtersOpen = false
  @State private var ranking: Game?
  @State private var showingMember = false
  @State private var showingStandings = false
  @State private var preferredRoom: Game?
  @State private var history: (game: Game, tab: HistoryDialog.Tab)?
  @State private var confirm = false
  @State private var clearOwner = ""
  @State private var retryIndex = 0
  @State private var picker = false
  @FocusState private var searching: Bool
  @State private var previousTabs: [Int] = []

  private func page<Content: View>(@ViewBuilder body: () -> Content) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) { body() }
        .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 24)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
    }.scrollDismissesKeyboard(.interactively)
      .defaultScrollAnchor(.top)
      .overlay(alignment: .top) {
        // Tab pages without a navigation bar can scroll underneath the status icons.
        Color.clear.frame(height: 1).background(Color.ink, ignoresSafeAreaEdges: .top)
          .allowsHitTesting(false)
      }
      .refreshable {
        await library.refresh()
        if library.screen == 1 && !showingHighlights { retryIndex += 1 }
      }.background(Color.ink.ignoresSafeArea())
  }

  private var header: some View {
    HStack(spacing: 0) {
      AppWordmark(size: 30)
      Spacer(minLength: 0)
      if library.hubOffline || library.offline {
        Button {
          Task { await library.refresh() }
        } label: {
          Image(systemName: "wifi.exclamationmark").foregroundStyle(.yellow).frame(
            width: 40, height: 44)
        }.accessibilityLabel(tr("重试连接", "Retry"))
      }
      Button {
        query = ""
        filter = nil
        options = ReplayOptions()
        showingHighlights = false
        library.screen = 1
        searching = true
      } label: {
        Image(systemName: "magnifyingglass").frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel(tr("搜索", "Search"))
      Button {
        ranking = nil
        showingStandings = true
      } label: {
        Image(systemName: "trophy").frame(width: 44, height: 44).contentShape(Rectangle())
      }
      .accessibilityLabel(tr("总排行榜", "Overall standings"))
      Button {
        picker = true
      } label: {
        Image(systemName: "square.grid.2x2").frame(width: 44, height: 44).contentShape(Rectangle())
      }.accessibilityLabel(tr("全部游戏", "All games")).accessibilityIdentifier("all-games")
    }.font(.system(size: 18, weight: .medium)).buttonStyle(.plain).padding(.trailing, -9)
  }

  private var dialogOpen: Bool {
    picker || confirm || history != nil || library.message != nil
  }

  private var previewEnabled: Bool {
    library.screen == 0 && !dialogOpen && !showingMember && !showingStandings && !blockingNotice
      && library.route == nil && library.stage == nil
  }

  private var blockingNotice: Bool {
    if let item = library.notices.current { return item.style != .banner || library.notices.expanded }
    return false
  }

  private var awayFromHome: Bool {
    library.screen != 0 || dialogOpen || showingMember || showingStandings
      || library.route != nil || library.stage != nil || library.notices.center
  }

  private func noticeAction(_ item: ArenaNotice) {
    switch item.action {
    case .dismiss: break
    case .play: library.screen = 0
    case .credits:
      library.screen = 3
      showingMember = true
    case .game:
      library.screen = 0
      if let game = item.game { library.select(game) }
    }
  }

  // Refreshing the recent rows can shift the scroll offset. Navigation
  // stays in the safe area and remains reachable at any scroll position.
  private var home: some View {
    VStack(spacing: 0) {
      header.padding(.horizontal, 20).padding(.top, 6).frame(maxWidth: 640)
      homeContent
    }.background(Color.ink.ignoresSafeArea())
  }

  private var homeContent: some View {
    page {
      if library.availableGames.isEmpty {
        ContentUnavailableView(tr("暂无可用游戏", "No games available"), systemImage: "gamecontroller")
      } else {
        GameStage(library: library, previewEnabled: previewEnabled) {
          let game = library.selection
          if game.isPlayerGame {
            ranking = game
            showingStandings = true
          } else {
            history = (game, .ranks)
          }
        } showHistory: {
          history = (library.selection, .all)
        } playInRoom: {
          preferredRoom = library.selection
          library.screen = 2
        }
      }
      let films = library.hub.films.filter(\.supported)
      if !films.isEmpty {
        Button {
          showingHighlights = true
          searching = false
          library.screen = 1
        } label: {
          HStack {
            Text(tr("精彩集锦", "Highlights")).font(.title3.bold())
            Spacer()
            Text(
              library.hubOffline
                ? tr("离线 · 仅可浏览目录", "Offline · Catalog only")
                : library.showingSamples ? tr("查看全部", "View all") : tr("全部 \(films.count) 部", "All \(films.count)")
            ).font(.caption)
            Image(systemName: "chevron.right").font(.caption.bold())
          }.foregroundStyle(.white).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityIdentifier("all-highlights")
        ForEach(films.prefix(3)) { item in
          MovieRow(item: item) { library.stage = StageRoute(movie: item) }.disabled(
            library.hubOffline)
        }
        Divider().padding(.top, 4)
      }
      HStack {
        Button { openRecent(query: "") } label: {
          HStack {
            Text(tr("最近对局", "Recent matches")).font(.system(size: 19, weight: .semibold))
            Image(systemName: "chevron.right").font(.subheadline.bold()).foregroundStyle(Color.dim)
          }.frame(minHeight: 44)
        }
        Spacer()
        if !library.tankCups.isEmpty {
          Button { openRecent(query: tr("锦标赛", "Tank Cup")) } label: {
            Label(tr("锦标赛", "Tank Cup"), systemImage: "trophy.fill")
              .font(.subheadline.bold()).foregroundStyle(Color.sand).frame(minHeight: 44)
          }.accessibilityIdentifier("recent-cups")
        }
      }.buttonStyle(.plain)
      let recent = MatchFeed.discover(library.allReplays, cups: library.tankCups, selected: library.selection)
      ReplayList(library: library, rows: Array(recent.prefix(8))).padding(.top, -12)
    }
  }

  private func openRecent(query: String) {
    filter = nil
    options = ReplayOptions()
    self.query = query
    showingHighlights = false
    library.screen = 1
  }

  private var replays: some View {
    page {
      HStack(spacing: 15) {
        replaySection(tr("历史对局", "Matches"), highlights: false)
        replaySection(tr("精彩集锦", "Highlights"), highlights: true)
        Spacer(minLength: 0)
        if !showingHighlights && (library.loadingHistory || participation.loading) {
          ProgressView().controlSize(.small)
        }
        if !showingHighlights {
          Menu {
            Picker(tr("显示赛果", "Results"), selection: $resultMode) {
              ForEach(ResultMode.allCases, id: \.self) { mode in Text(mode.title).tag(mode) }
            }
          } label: {
            Label(tr("赛果", "Results"), systemImage: resultMode == .hidden ? "eye.slash" : "trophy")
              .font(.subheadline.weight(.medium)).foregroundStyle(resultMode == .all ? Color.sand : Color.dim)
              .frame(minHeight: 44)
          }.accessibilityIdentifier("results-mode").accessibilityValue(resultMode.title)
        }
      }.lineLimit(1).minimumScaleFactor(0.75)
      if showingHighlights {
        highlightsContent
      } else {
        historyContent
      }
    }
  }

  private func replaySection(_ label: String, highlights: Bool) -> some View {
    let selected = showingHighlights == highlights
    return Button {
      searching = false
      showingHighlights = highlights
    } label: {
      Text(label)
        .font(.title3.bold()).foregroundStyle(selected ? Color.white : .dim)
        .frame(minHeight: 46)
        .overlay(alignment: .bottomLeading) {
          if selected { Capsule().fill(Color.ice).frame(width: 28, height: 3) }
        }
    }.buttonStyle(.plain)
      .accessibilityIdentifier(highlights ? "replay-highlights" : "replay-history")
      .accessibilityAddTraits(selected ? .isSelected : [])
  }

  @ViewBuilder private var highlightsContent: some View {
    let films = library.hub.films.filter(\.supported)
    HStack {
      Text(tr("共 \(films.count) 部", "\(films.count) films")).font(.subheadline)
      Spacer()
      if library.hubOffline {
        Text(tr("离线 · 仅可浏览目录", "Offline · Catalog only"))
      } else {
        Text(tr("最新发布", "Latest releases"))
      }
      Button {
        Task { await library.refreshHub() }
      } label: {
        Image(systemName: "arrow.clockwise").arenaTarget()
      }.buttonStyle(.plain).accessibilityLabel(tr("刷新集锦", "Refresh highlights"))
    }.foregroundStyle(Color.dim).font(.subheadline)
    if films.isEmpty {
      ContentUnavailableView(
        library.hubOffline ? tr("网络不可用", "Offline") : tr("暂无精彩集锦", "No highlights yet"),
        systemImage: "film")
    } else {
      LazyVStack(spacing: 15) {
        ForEach(films) { item in
          MovieRow(item: item) { library.stage = StageRoute(movie: item) }.disabled(
            library.hubOffline)
        }
      }
    }
  }

  @ViewBuilder private var historyContent: some View {
    let personal = participation.rows(for: library.account)
    if library.account.signedIn {
      HistoryScope(onlyMine: $options.onlyMine)
        .task(id: "\(library.account.ref)/\(historyActive)/\(retryIndex)/\(library.availableGames.map(\.id))") {
          if historyActive { await participation.load(library.account, games: library.availableGames) }
        }
    }
    HStack(spacing: 10) {
      HStack {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.dim)
        let prompt = tr("搜索游戏、模型或局号", "Game, model or match")
        TextField(prompt, text: $query, prompt: Text(prompt).foregroundStyle(Color.slate))
          .submitLabel(.search).focused($searching).autocorrectionDisabled().textInputAutocapitalization(.never)
          .accessibilityIdentifier("search")
        if !query.isEmpty {
          Button {
            query = ""
          } label: {
            Image(systemName: "xmark.circle.fill").frame(width: 36, height: 44)
              .contentShape(Rectangle()).padding(.trailing, -8)
          }
          .accessibilityLabel(tr("清空", "Clear"))
        }
      }.font(.subheadline).padding(.horizontal, 12).frame(height: 44).plate(12)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(searching ? Color.ice : .clear)
          .allowsHitTesting(false))
      Button {
        searching = false
        filtersOpen = true
      } label: {
        Image(systemName: "slider.horizontal.3").font(.headline)
          .foregroundStyle(hasFilters ? Color.black : Color.ice)
          .frame(width: 44, height: 44)
          .background(hasFilters ? Color.ice : Color.ice.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
      }.buttonStyle(.plain).accessibilityLabel(tr("筛选", "Filter")).accessibilityIdentifier("filters")
    }.sheet(isPresented: $filtersOpen) {
      ReplayFilterSheet(games: library.availableGames, personal: personal, rows: library.replayIndex,
        draft: options, game: filter) { next, selected in
          options = next
          filter = selected
        }
    }
      .task(id: "\(filter?.id ?? "*")/\(historyActive)/\(retryIndex)/\(library.availableGames.map(\.id))") {
        guard historyActive else { return }
        while !Task.isCancelled {
          async let cups: Void = refreshCupArchive()
          await library.loadHistory(filter)
          await cups
          do { try await Task.sleep(for: .seconds(30)) } catch { return }
        }
      }
    let mine = options.participants(personal, game: filter, query: query)
    let rows = options.onlyMine ? [] : options.results(library, game: filter, query: query)
    if hasFilters {
      HStack {
        Button { filtersOpen = true } label: {
          Text(([filter?.title].compactMap { $0 } + options.labels).joined(separator: " · "))
            .multilineTextAlignment(.leading).foregroundStyle(Color.ice)
        }
        Spacer()
        Button(tr("重置", "Reset")) { filter = nil; options = ReplayOptions() }
          .foregroundStyle(Color.dim)
      }.font(.subheadline).buttonStyle(.plain)
    }
    let publicFailure = !options.onlyMine && (library.incompleteHistory || ((filter == nil || filter == .tank) && library.offline))
    let privateFailure = library.account.signedIn && participation.failed
    if !library.loadingHistory && (publicFailure || privateFailure) {
      Button(tr("部分历史未加载，点此重试", "Some matches unavailable. Retry")) {
        retryIndex += 1
        if library.offline { Task { await library.refreshTank() } }
      }.font(.callout)
    }
    if !mine.isEmpty {
      ParticipantMatches(library: library, account: library.account, rows: mine).id(library.account.ref)
    }
    if rows.isEmpty && mine.isEmpty && !library.loadingHistory && !participation.loading && !publicFailure && !privateFailure {
      if options.onlyMine && !hasFilters && query.isEmpty {
        ContentUnavailableView(tr("还没有参与的对局", "No matches played yet"), systemImage: "person")
      } else if let game = filter, query.isEmpty, options.labels.isEmpty, !options.onlyMine {
        ContentUnavailableView {
          Label(tr("暂无完赛回放", "No replays yet"), systemImage: "play.rectangle")
        } actions: {
          if library.isLive(game) {
            Button(tr("观看直播", "Watch live")) { library.launch(game) }
          } else {
            let fallback = LobbyFallback(game)
            Button(fallback.action) {
              if fallback == .history { history = (game, .all) }
              else { library.launch(game, practice: fallback == .practice) }
            }
          }
        }
      } else if !query.isEmpty {
        ContentUnavailableView {
          Label(tr("没有找到对局", "No matches found"), systemImage: "magnifyingglass")
        } actions: {
          Button(tr("清除搜索", "Clear search")) { query = "" }
            .controlSize(.large).tint(Color.ice)
        }
      } else {
        ContentUnavailableView(tr("没有符合条件的对局", "No matches found"), systemImage: "line.3.horizontal.decrease.circle")
      }
    } else if !rows.isEmpty {
      ReplayList(library: library, rows: rows, showHistoryDetails: true)
    }
  }

  private func refreshCupArchive() async {
    if filter == nil || filter == .tank { await library.refreshCups() }
  }

  private var hasFilters: Bool { filter != nil || !options.labels.isEmpty }

  private var standings: some View {
    page {
      GameDock(games: library.availableGames.filter(\.isPlayerGame), selected: ranking) { ranking = $0 }
      let rows = library.hub.rankings(ranking)
      if rows.isEmpty {
        if library.hub.leaderboard == nil && !library.hubOffline {
          ProgressView().frame(maxWidth: .infinity).padding()
        } else {
          ContentUnavailableView(
            library.hubOffline ? tr("网络不可用", "Offline") : tr("暂无战绩", "No results yet"),
            systemImage: "trophy")
        }
      } else {
        LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
          Section {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
              let record = row.record(ranking)
              Button {
                query = Hub.shortName(row.id)
                showingStandings = false
                filter = ranking
                options = ReplayOptions()
                showingHighlights = false
                library.screen = 1
              } label: {
                StandingRow(rank: index + 1, model: row.id, wins: record.wins, played: record.played)
              }.buttonStyle(.plain).accessibilityIdentifier("standing-\(index + 1)")
              Divider()
            }
          } header: {
            StandingHeader(title: ranking?.title ?? tr("总榜", "Overall")).background(Color.ink)
          }
        }
      }
    }
  }

  private var personal: some View {
    GeometryReader { viewport in
      page {
        PersonalLibrary(
          library: library, compact: viewport.size.height < 670,
          openMember: { showingMember = true },
          openRooms: { library.screen = 2 },
          clearHistory: {
            clearOwner = library.account.ref
            confirm = true
          },
          browse: {
            filter = nil
            options = ReplayOptions()
            query = ""
            showingHighlights = false
            library.screen = 1
          })
      }
    }
  }

  private var historyActive: Bool {
    phase == .active && library.screen == 1 && library.stage == nil && library.route == nil
  }

  var body: some View {
    @Bindable var notices = library.notices
    TabView(selection: $library.screen) {
      home
        .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { _ in
          if notices.current == nil { notices.interrupt() }
        })
        .tabItem { Label(tr("竞技场", "Arena"), systemImage: "gamecontroller.fill") }.tag(0)
      replays
        .arenaSwipeBack {
          if searching { searching = false }
          else { library.screen = previousTabs.last ?? 0 }
        }
        .tabItem { Label(tr("回放", "Replays"), systemImage: "play.rectangle.fill") }.tag(1)
      NavigationStack {
        RoomPanel(library: library, preferredGame: preferredRoom) {
          library.screen = previousTabs.last ?? 0
        }
      }.tabItem { Label(tr("大厅", "Lobby"), systemImage: "person.2.fill") }.tag(2)
      personal
        .arenaSwipeBack { library.screen = previousTabs.last ?? 0 }
        .tabItem { Label(tr("我的", "Library"), systemImage: "person.fill") }.tag(3)
    }
    .accessibilityHidden(blockingNotice)
    .overlay {
      if let item = notices.current {
        NoticePopup(item: item, expanded: $notices.expanded) { clicked in
          guard notices.current == item else { return }
          notices.track(item, clicked ? "click" : "read", library.account)
          withAnimation(.easeOut(duration: 0.16)) { notices.interrupt() }
          if clicked { noticeAction(item) }
        }
        .onAppear { notices.track(item, "show", library.account) }
      }
    }
    .task(id: phase) {
      if phase == .active && !awayFromHome { await notices.launch(library.account) }
      if phase == .background { notices.interrupt() }
    }
    .onChange(of: awayFromHome) { _, away in
      if away { notices.interrupt() }
    }
    .sheet(isPresented: $notices.center, onDismiss: {
      if let item = notices.pending {
        notices.pending = nil
        noticeAction(item)
      }
    }) { NoticeCenter(library: library).tint(.ice) }
    .onChange(of: library.screen) { old, current in
      tankPresentation.unlock()
      if old == 2 { preferredRoom = nil }
      // Revisiting an earlier tab unwinds the path instead of creating a loop.
      if current == 0 {
        previousTabs.removeAll()
      } else if let index = previousTabs.firstIndex(of: current) {
        previousTabs.removeSubrange(index...)
      } else {
        previousTabs.append(old)
      }
    }
    .task(id: library.screen) {
      if library.screen == 0 || library.screen == 1 { await library.refresh() }
    }
    .onChange(of: library.account.ref) { _, member in
      if member.isEmpty { participation = ParticipantHistory() }
      confirm = false
      ranking = nil
      filter = nil
      options = ReplayOptions()
      query = ""
      filtersOpen = false
      history = nil
    }
    .onChange(of: library.account.isOwner) { _, _ in
      Task { await library.refresh() }
    }
    .sheet(isPresented: $showingMember) {
      NavigationStack {
        MemberPanel(library: library)
          .arenaSwipeBack { showingMember = false }
          .toolbar {
            ToolbarItem(placement: .confirmationAction) {
              Button { showingMember = false } label: {
                if library.account.signedIn {
                  Text(tr("完成", "Done"))
                } else {
                  Image(systemName: "xmark").foregroundStyle(.white)
                }
              }.accessibilityLabel(library.account.signedIn ? tr("完成", "Done") : tr("关闭", "Close"))
            }
          }
      }.presentationBackground(Color.ink).tint(.ice)
    }
    .sheet(isPresented: $showingStandings) {
      NavigationStack {
        standings
          .navigationTitle(tr("战绩榜", "Standings"))
          .navigationBarTitleDisplayMode(.inline)
          .arenaSwipeBack { showingStandings = false }
          .toolbar {
            ToolbarItem(placement: .confirmationAction) {
              Button(tr("完成", "Done")) { showingStandings = false }
            }
          }
      }.presentationBackground(Color.ink).tint(.ice)
    }
    .arenaDialog(presented: dialogOpen) {
      if let message = library.message {
        ArenaDialog(
          title: tr("无法打开", "Unavailable"), width: 365, height: 182,
          close: { library.message = nil }
        ) {
          ScrollView { Text(message).padding(.horizontal).padding(.top, 6) }
          Button(tr("好", "OK")) { library.message = nil }
            .frame(maxWidth: .infinity, minHeight: 48).foregroundStyle(Color.ice)
        }
      } else if confirm {
        ArenaDialog(
          title: tr("清空观看记录？", "Clear history?"), width: 365, height: 188,
          close: { confirm = false }
        ) {
          Text(
            !library.account.usesCloud
              ? tr(
                "仅清空本机的观看记录和进度。收藏会保留。",
                "History and progress on this device will be cleared. Bookmarks stay.")
              : tr(
                "将清空所有设备和网页上的观看记录和进度。收藏会保留。",
                "History and progress will be cleared on all devices and the web. Bookmarks stay.")
          )
          .font(.subheadline).padding(.horizontal, 16).frame(maxHeight: .infinity)
          HStack {
            Button(tr("取消", "Cancel")) { confirm = false }
              .frame(maxWidth: .infinity, minHeight: 44)
            Button(tr("清空", "Clear"), role: .destructive) {
              if library.account.ref == clearOwner { library.clearHistory() }
              confirm = false
            }.foregroundStyle(.red).frame(maxWidth: .infinity, minHeight: 44)
          }.background(.white.opacity(0.04))
        }
      } else if let history {
        HistoryDialog(
          game: history.game, library: library, current: nil, tab: history.tab,
          close: { self.history = nil }
        ) { row in
          self.history = nil
          library.openHistory(row, continuing: true)
        }
      } else if picker {
        ArenaDialog(
          title: tr("全部游戏", "All games"), width: 690, height: 790, close: { picker = false }
        ) {
          LobbyMotion(name: "directory") { player in
            ScrollView {
              LazyVGrid(columns: [GridItem(.adaptive(minimum: 138), spacing: 12)], spacing: 14) {
                let playable = library.availableGames
                let upcoming = library.hub.directory.filter { !playable.contains($0) }
                ForEach(playable + upcoming) { game in
                  let available = playable.contains(game)
                  Button {
                    library.select(game)
                    picker = false
                  } label: {
                    VStack(spacing: 6) {
                      LobbyArtwork(game: game, player: player, directory: true)
                        .clipShape(RoundedRectangle(cornerRadius: 11)).padding(.horizontal, 7).opacity(available ? 1 : 0.68)
                        .overlay(alignment: .topTrailing) {
                          if !available {
                            Image(systemName: "clock").accessibilityLabel(tr("敬请期待", "Coming soon")).font(.caption.bold())
                              .foregroundStyle(.white).padding(.horizontal, 9).padding(.vertical, 4)
                              .background(.black.opacity(0.78), in: Capsule()).padding(.trailing, 8)
                          }
                        }
                      HStack(spacing: 5) {
                        Text(game.title)
                          .font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.74)
                        if library.selection == game {
                          Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.ice).font(
                            .caption)
                        }
                      }.frame(minHeight: 22)
                    }
                    .padding(.top, 8).padding(.bottom, 12).frame(maxWidth: .infinity)
                    .background(Color.panel, in: RoundedRectangle(cornerRadius: 15))
                    .overlay(
                      RoundedRectangle(cornerRadius: 15).stroke(
                        library.selection == game ? Color.ice : Color.clear))
                  }.buttonStyle(.plain).disabled(!available).accessibilityIdentifier("choose-" + game.id)
                }
              }.padding(.horizontal, 14).padding(.vertical, 10)
            }
          }
        }
      }
    }
    .onChange(of: library.route != nil || library.stage != nil || showingStandings || showingMember) { _, away in
      if away { tankPresentation.unlock() }
    }
    .fullScreenCover(
      item: $library.route,
      onDismiss: {
        if library.route == nil && library.stage == nil { tankPresentation.dismissed() }
        Task { await library.refresh() }
      }
    ) { route in
      PlayerScreen(route: route, library: library, presentation: tankPresentation).id(route.id)
    }
    .fullScreenCover(
      item: $library.stage,
      onDismiss: {
        Task { await library.refresh() }
      }
    ) { route in
      if route.game == .mystery && route.practice {
        MysteryPractice(library: library, book: route.book).id(route.id)
      } else if route.game == .moto {
        MotoScreen(library: library, route: route).id(route.id)
      } else {
        Theater(route: route, library: library).id(route.id)
      }
    }
  }
}

struct ReplayOptions {
  var onlyMine = false
  var status = ""
  var period = 0
  var model = ""
  var genre: ReplayGenre?
  var start = Calendar.current.date(byAdding: .day, value: -6, to: Date()) ?? Date()
  var end = Date()

  var labels: [String] {
    var values: [String] = []
    if !status.isEmpty {
      values.append(status == "live" ? tr("进行中", "Live") : status == "paused" ? tr("已暂停", "Paused") : tr("已完赛", "Finished"))
    }
    if period == -1 {
      values.append(start.formatted(date: .numeric, time: .omitted) + " – " + end.formatted(date: .numeric, time: .omitted))
    } else if period > 0 {
      values.append(period == 1 ? tr("近 24 小时", "24 hours") : tr("近 \(period) 天", "\(period) days"))
    }
    if !model.isEmpty { values.append(Hub.label(model)) }
    if let genre { values.append(genre.title) }
    return values
  }

  private func selection(_ game: Game?) -> (Game?, Date) -> Bool {
    let calendar = Calendar.current
    let lower = period == -1 ? calendar.startOfDay(for: start) : Date().addingTimeInterval(-Double(period) * 86400)
    let upper = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: end)) ?? .distantFuture
    return { kind, created in
      (game == nil || kind == game) && (genre?.contains(kind) ?? true)
        && (period == 0 || (created >= lower && (period != -1 || created < upper)))
    }
  }

  func participants(_ rows: [RoomReplay], game: Game?, query: String) -> [RoomReplay] {
    guard status.isEmpty || status == "finished" else { return [] }
    let includes = selection(game)
    return rows.filter { includes($0.game, $0.started) && $0.matches(query) && (model.isEmpty || $0.models.contains(model)) }
  }

  @MainActor func results(_ library: Library, game: Game?, query: String) -> [MatchFeed<Replay>] {
    let includes = selection(game)
    let games = library.replayIndex.filter { row in
      includes(row.kind, Date(timeIntervalSince1970: TimeInterval(row.created))) && row.contains(query)
        && (status.isEmpty || library.historyState(row) == status)
        && (model.isEmpty || row.players.contains(model))
    }
    let cups = library.tankCups.filter { cup in
      includes(.tank, Date(timeIntervalSince1970: TimeInterval(cup.created))) && cup.matches(query)
        && (status.isEmpty || cup.state == status)
        && (model.isEmpty || cup.players?.contains(model) == true)
    }
    if query.isEmpty && game == nil && labels.isEmpty {
      return MatchFeed.discover(games, cups: cups, selected: library.selection)
    }
    return MatchFeed.combine(games, cups: cups) { $0 }
  }
}

private struct ReplayFilterSheet: View {
  let games: [Game]
  let personal: [RoomReplay]
  let rows: [Replay]
  @State var draft: ReplayOptions
  @State var game: Game?
  let apply: (ReplayOptions, Game?) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Picker(tr("游戏", "Game"), selection: Binding(get: { game }, set: { selected in
            if let selected, let genre = draft.genre, !genre.contains(selected) { draft.genre = nil }
            game = selected
          })) {
            Text(tr("全部游戏", "All games")).tag(nil as Game?)
            ForEach(games) { item in Text(item.title).tag(Optional(item)) }
          }.accessibilityIdentifier("filter-game")
          Picker(tr("类型", "Genre"), selection: $draft.genre) {
            Text(tr("全部类型", "All genres")).tag(nil as ReplayGenre?)
            ForEach(ReplayGenre.choices(for: games, selected: game), id: \.self) { item in
              Text(item.title).tag(Optional(item))
            }
          }.accessibilityIdentifier("filter-genre")
          Picker(tr("参赛模型", "Model"), selection: $draft.model) {
            Text(tr("全部模型", "All models")).tag("")
            ForEach(Set(personal.flatMap(\.models)).union(draft.onlyMine ? [] : rows.flatMap(\.players))
              .union([draft.model]).subtracting([""]).sorted(), id: \.self) { model in
              Text(Hub.label(model)).tag(model)
            }
          }.pickerStyle(.navigationLink)
        }
        Section {
          Picker(tr("状态", "Status"), selection: $draft.status) {
            Text(tr("全部状态", "All statuses")).tag("")
            Text(tr("进行中", "Live")).tag("live")
            Text(tr("已暂停", "Paused")).tag("paused")
            Text(tr("已完赛", "Finished")).tag("finished")
          }.accessibilityIdentifier("filter-status")
          Picker(tr("开局时间", "Started"), selection: $draft.period) {
            Text(tr("全部时间", "All time")).tag(0)
            Text(tr("近 24 小时", "Past 24 hours")).tag(1)
            Text(tr("近 7 天", "Past 7 days")).tag(7)
            Text(tr("近 30 天", "Past 30 days")).tag(30)
            Text(tr("自选日期", "Custom dates")).tag(-1)
          }.accessibilityIdentifier("filter-time")
          if draft.period == -1 {
            DatePicker(tr("起始日期", "From"), selection: $draft.start, in: ...draft.end, displayedComponents: .date)
            DatePicker(tr("截止日期", "To"), selection: $draft.end, in: draft.start..., displayedComponents: .date)
          }
        }
      }.arenaForm()
      .navigationTitle(tr("筛选对局", "Filter matches")).navigationBarTitleDisplayMode(.inline)
        .arenaSwipeBack { dismiss() }
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(tr("重置", "Reset")) { draft = ReplayOptions(); game = nil }
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(tr("应用", "Apply")) { apply(draft, game); dismiss() }.accessibilityIdentifier("apply-filters")
          }
        }
    }.presentationDetents([.fraction(0.65), .large]).presentationDragIndicator(.visible)
  }
}
