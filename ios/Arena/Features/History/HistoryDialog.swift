import SwiftUI

struct HistoryDialog: View {
  let game: Game
  let library: Library
  let current: Replay?
  var live = false
  var concealed = false
  @State var tab: Tab = .all
  let close: () -> Void
  let choose: (HistoryEntry) -> Void

  enum Tab: String, CaseIterable {
    case all, done, unfinished, ranks
    var title: String {
      switch self {
      case .all: tr("全部", "All")
      case .done: tr("已完赛", "Final")
      case .unfinished: tr("未完赛", "Open")
      case .ranks: tr("战绩榜", "Ranks")
      }
    }
  }

  @State private var query = ""
  @State private var selectedModel: String?
  @State private var rows = [HistoryEntry]()
  @State private var participation = ParticipantHistory()
  @State private var onlyMine = false
  private var personal: [RoomReplay] { participation.rows(for: library.account) }
  @State private var expanded: String?
  @State private var loading = true
  @State private var failed = false
  @AppStorage("historyResults") private var resultMode = ResultMode.automatic
  @FocusState private var searching: Bool
  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func showsResult(_ row: HistoryEntry) -> Bool {
    if resultMode == .automatic && (row.live || !row.finished) { return false }
    return resultMode.allows(row.replay, in: library, protectedKey: concealed ? current?.key : nil)
  }

  var body: some View {
    ArenaDialog(
      title: tr("历史对局", "Match history"), game: game, width: 860, height: 800, close: close
    ) {
      GeometryReader { geo in
        let wide = geo.size.width > 591
        VStack(spacing: 0) {
          let layout =
            wide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: 4))
          layout {
            tabs
            HStack(spacing: 8) {
              search
              resultsMenu
            }.frame(maxWidth: wide ? 294 : .infinity)
          }.padding(.horizontal, 12).padding(.bottom, 10)
          if RoomReplay.games.contains(game) && library.account.signedIn && tab != .ranks {
            HistoryScope(onlyMine: $onlyMine).padding(.horizontal, 12).padding(.bottom, 8)
          }
          Color.rule.frame(height: 1)
          if failed || participation.failed {
            Button {
              Task { await load() }
            } label: {
              Label(
                tr("仅显示已有记录 · 重试", "Limited history · Retry"), systemImage: "wifi.exclamationmark"
              )
              .font(.caption).foregroundStyle(Color.sand).frame(maxWidth: .infinity, minHeight: 38)
            }
          }
          if (loading || participation.loading) && rows.isEmpty && personal.isEmpty {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
          } else {
            ScrollViewReader { reader in
              ScrollView {
                LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                  if tab == .ranks { standings } else { matches(wide: wide) }
                }
              }.id(tab.rawValue + term + String(onlyMine))
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await load() }
                .accessibilityIdentifier("history-list")
                .onChange(of: expanded) { _, key in
                  if let key { reader.scrollTo(key, anchor: .top) }
                }
            }
          }
        }
      }
    }.task(id: library.account.ref) {
      onlyMine = false
      await load()
    }
  }

  private func load() async {
    async let games: Void = loadMatches()
    await participation.load(library.account, games: [game])
    if game == .tank { await library.refreshCups() }
    await games
  }

  private func loadMatches() async {
    failed = false
    loading = true
    defer { loading = false }
    do {
      let status = try await MatchService.shared.read(game, "status")
      try Task.checkCancellation()
      let fresh = try HistoryEntry.entries(game, status: status)
      rows = fresh
    } catch {
      guard !Task.isCancelled else { return }
      failed = true
      if rows.isEmpty {
        var available = library.allReplays.filter { $0.kind == game }
        if let current, !available.contains(where: { $0.key == current.key }) {
          available.insert(current, at: 0)
        }
        rows = available.map { library.cachedHistory($0, live: live && $0.key == current?.key) }
      }
    }
  }

  private var cups: [TankCup] { game == .tank ? library.tankCups : [] }

  private var tabs: some View {
    let total = personal.count + (onlyMine ? 0 : rows.count + cups.count)
    let done = personal.count + (onlyMine ? 0 : rows.filter(\.finished).count + cups.filter { $0.state == "finished" }.count)
    return HStack(spacing: 2) {
      ForEach(Tab.allCases, id: \.self) { item in
        let active = tab == item
        if item == .ranks { Color.rule.frame(width: 1, height: 16).padding(.horizontal, 3) }
        Button {
          if (tab == .ranks) != (item == .ranks) {
            onlyMine = false
            query = ""
            selectedModel = nil
          }
          tab = item
          expanded = nil
          searching = false
        } label: {
          HStack(spacing: 4) {
            if item == .ranks { Image(systemName: "trophy").font(.caption2) }
            Text(item.title)
            if item != .ranks {
              let count = item == .all ? total : item == .done ? done : total - done
              Text("\(count)").monospacedDigit().opacity(0.8)
            }
          }
          .font(.system(size: 13, weight: active ? .bold : .medium))
          .lineLimit(1).minimumScaleFactor(0.76)
          .foregroundStyle(active ? Color.white : .slate)
          .frame(maxWidth: .infinity, minHeight: 32)
          .background(.white.opacity(active ? 0.1 : 0), in: RoundedRectangle(cornerRadius: 7))
          .frame(minHeight: 44).contentShape(Rectangle())
        }.accessibilityIdentifier("history-" + item.rawValue)
          .accessibilityAddTraits(active ? .isSelected : [])
      }
    }
  }

  private var search: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").foregroundStyle(Color.slate)
      let hint =
        tab == .ranks
        ? tr("搜索模型", "Search models") : tr("搜索模型、局号或种子", "Search model, match or seed")
      TextField(hint, text: Binding(get: { query }, set: { value in
        query = value
        selectedModel = nil
        expanded = nil
      }), prompt: Text(hint).foregroundStyle(Color.slate))
        .focused($searching).submitLabel(.search)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .accessibilityIdentifier("history-query")
      if !query.isEmpty {
        Button {
          query = ""
          selectedModel = nil
          expanded = nil
        } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(Color.slate).frame(
            width: 44, height: 44).contentShape(Rectangle())
        }.accessibilityLabel(tr("清空搜索", "Clear search"))
      }
    }
    .font(.subheadline).padding(.leading, 11).padding(.trailing, 4).frame(height: 44)
    .background(.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(searching ? Color.ice : .rule)
      .allowsHitTesting(false))
  }

  private var resultsMenu: some View {
    Menu {
      Picker(tr("显示赛果", "Results"), selection: $resultMode) {
        ForEach(ResultMode.allCases, id: \.self) { mode in Text(mode.title).tag(mode) }
      }
    } label: {
      Image(systemName: resultMode == .hidden ? "eye.slash" : resultMode == .all ? "trophy.fill" : "eye")
        .font(.body.weight(.medium)).foregroundStyle(resultMode == .all ? Color.sand : .ice)
        .frame(width: 44, height: 44)
        .background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
    }
    .accessibilityLabel(tr("显示赛果", "Results")).accessibilityValue(resultMode.title)
    .accessibilityIdentifier("history-rank-results")
  }

  private func empty(_ message: String) -> some View {
    Text(term.isEmpty ? message : tr("没有匹配的记录", "No matches"))
      .font(.subheadline).foregroundStyle(Color.slate)
      .frame(maxWidth: .infinity, minHeight: 90).accessibilityIdentifier("history-empty")
  }

  @ViewBuilder private func matches(wide: Bool) -> some View {
    let mine = tab == .unfinished ? [] : personal.filter { row in
      if let selectedModel { return onlyMine && row.models.contains(Hub.shortName(selectedModel)) }
      return row.matches(term)
    }
    if !mine.isEmpty {
      ParticipantMatches(library: library, account: library.account, rows: mine).id(library.account.ref).padding(.horizontal, 15)
    }
    let visible = onlyMine ? [] : HistoryEntry.visible(
      rows, current: current?.key, finished: tab == .all ? nil : tab == .done,
      term: term, model: selectedModel)
    let events = onlyMine ? [] : cups.filter { cup in
      selectedModel == nil && (tab == .all || (tab == .done) == (cup.state == "finished"))
        && cup.matches(term)
    }
    let feed = MatchFeed.combine(visible, cups: events, pinned: current?.key) { $0.replay }
    if mine.isEmpty && feed.isEmpty && !participation.loading { empty(tr("暂无对局", "No games yet")) }
    ForEach(feed) { item in
      switch item {
      case .cup(let cup):
        TankCupRow(cup: cup).padding(.horizontal, 15)
          .overlay(alignment: .bottom) { Color.rule.frame(height: 1) }
      case .game(let row, _):
        historyRow(row, wide: wide)
      }
    }
  }

  private func historyRow(_ row: HistoryEntry, wide: Bool) -> some View {
    HistoryRow(
      row: row, wide: wide,
      match: row.replay.kind == .tank && row.players.count == 8
        ? library.matches.first { $0.key == row.id } : nil,
      active: row.id == current?.key,
      continuing: current == nil && library.resume(row.replay) > 0, expanded: row.id == expanded,
      concealed: !showsResult(row)
    ) {
      searching = false
      expanded = expanded == row.id ? nil : row.id
    } play: {
      searching = false
      choose(row)
    }.id(row.id)
      .task(id: row.replay.timelineKey) { await library.resolveEnd(row.replay) }
  }

  @ViewBuilder private var standings: some View {
    if resultMode == .hidden {
      Text(tr("战绩已隐藏", "Results hidden"))
        .font(.subheadline).foregroundStyle(Color.slate)
        .frame(maxWidth: .infinity, minHeight: 90).accessibilityIdentifier("history-empty")
    } else if failed && rows.allSatisfy({ $0.seed.isEmpty }) {
      empty(tr("联网后可查看战绩", "Connect to view standings"))
    } else {
      let records = HistoryEntry.standings(rows.filter(showsResult))
        .enumerated().filter { _, r in
          term.isEmpty || r.id.localizedCaseInsensitiveContains(term)
            || Hub.label(r.id).localizedCaseInsensitiveContains(term)
        }
      if records.isEmpty {
        empty(resultMode == .automatic
          ? tr("暂无已看完的对局", "No watched games yet") : tr("暂无完赛记录", "No finished games"))
      } else {
        Section {
          ForEach(records, id: \.element.id) { index, record in
            Button {
              searching = false
              expanded = nil
              selectedModel = record.id
              query = Hub.label(record.id)
              tab = .done
            } label: {
              StandingRow(rank: index + 1, model: record.id, wins: record.wins, played: record.played)
                .padding(.horizontal, 14)
            }
            .buttonStyle(.plain).accessibilityIdentifier("history-standing-\(index + 1)")
            .overlay(alignment: .bottom) { Color.rule.frame(height: 1) }
          }
        } header: {
          StandingHeader(title: tr("模型", "Model")).padding(.horizontal, 14)
            .background(Color(rgb: 0x151c2a))
        }
      }
    }
  }
}

private struct HistoryRow: View {
  let row: HistoryEntry
  let wide: Bool
  let match: Match?
  @Environment(\.dynamicTypeSize) private var typeSize
  let active, continuing, expanded, concealed: Bool
  let expand: () -> Void
  let play: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        Text("#\(row.replay.id)").mono(15)
        if active {
          Text(tr("当前", "Now")).font(.caption2.bold()).foregroundStyle(Color.ice)
            .padding(.horizontal, 6).padding(.vertical, 3)
            .background(Color.ice.opacity(0.12), in: RoundedRectangle(cornerRadius: 5))
        }
        Text(
          Date(timeIntervalSince1970: Double(row.replay.created)),
          format: .dateTime.month(.twoDigits).day().hour().minute()
        )
        .font(.caption.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.76).foregroundStyle(
          Color.slate)
        Spacer(minLength: 0)
        if row.replay.turns > 0 || (row.canFollowLive && !active) {
          Button(action: play) {
            HStack(spacing: 5) {
              Image(systemName: active ? "arrow.counterclockwise" : "play.fill").font(.caption2)
              Text(
                active ? tr("从头看", "Restart") : row.canFollowLive ? tr("看直播", "Watch live")
                  : continuing ? tr("续看", "Resume") : tr("回放", "Replay")
              ).font(.caption.bold())
            }.lineLimit(1).fixedSize().padding(.horizontal, 12).frame(height: 30)
              .foregroundStyle(active ? Color.black : .white)
              .background(active ? Color.ice : .white.opacity(0.045), in: Capsule())
              .overlay(Capsule().stroke(Color.slate.opacity(0.32)))
              .frame(height: 44).contentShape(Rectangle())
          }.accessibilityIdentifier("history-play-\(row.replay.id)")
        }
        Button(action: expand) {
          Image(systemName: expanded ? "chevron.up" : "chevron.down")
            .font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.slate)
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }.accessibilityLabel(tr("对局 #\(row.replay.id) 详情", "Match #\(row.replay.id) details"))
          .accessibilityIdentifier("history-details-\(row.replay.id)")
      }.padding(.trailing, -6)
      if expanded && (!concealed || !row.seed.isEmpty) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          if !concealed {
            Text(row.outcome).fontWeight(.semibold).foregroundStyle(Color.sand)
              .accessibilityIdentifier("history-result-\(row.replay.id)")
          }
          Spacer(minLength: 0)
          if !row.seed.isEmpty { Text(tr("种子 ", "Seed ") + row.seed).monospacedDigit() }
        }.font(.caption).foregroundStyle(Color.slate).padding(.bottom, 8)
      }
      if expanded {
        lineup
      } else {
        LineupPreview(players: row.replay.players).font(.caption)
      }
      HStack(spacing: 8) {
        Text(row.progress).monospacedDigit()
        if !row.finished {
          Text(
            row.live
              ? tr("进行中", "Live")
              : row.replay.turns > 0 ? tr("已暂停", "Paused") : tr("未开始", "Not started")
          )
          .foregroundStyle(row.live ? Color.lagoon : .slate)
        }
        Spacer(minLength: 0)
        if row.failed > 0 {
          Text(tr("降级 \(row.failed) 次", "\(row.failed) fallback")).foregroundStyle(Color.sand)
        } else if row.missing > 0 {
          Text(tr("用量不全", "Partial")).foregroundStyle(Color.sand)
        }
        if let tokens = row.tokens { TokenCountText(count: TokenCount(tokens)) }
      }.font(.caption).foregroundStyle(Color.slate).padding(.top, 9)
    }
    .padding(.horizontal, 15).padding(.top, 3).padding(.bottom, 13)
    .background(active ? Color.ice.opacity(0.055) : expanded ? .white.opacity(0.03) : .clear)
    .overlay(alignment: .leading) { if active { Color.ice.frame(width: 2) } }
    .overlay(alignment: .bottom) { Color.rule.frame(height: 1) }
  }

  private var lineup: some View {
    let paired = !expanded && !typeSize.isAccessibilitySize && row.players.count >= 4
    let columns = paired ? 2 : 1
    let roster = teamRoster
    let order = roster?.order(singleColumn: !paired) ?? Array(row.players.indices)
    return Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: paired ? 7 : 3) {
      ForEach(Array(stride(from: 0, to: order.count, by: columns)), id: \.self) { start in
        GridRow {
          ForEach(start..<min(start + columns, order.count), id: \.self) { slot in
            let player = row.players[order[slot]]
            let team = roster?.layout?.teams[player.id]
            playerLine(player, paired: paired, team: team)
          }
        }
      }
    }
  }

  private var teamRoster: ReplayRoster? {
    guard row.replay.kind == .tank, row.players.count == 8,
      Set(row.players.map(\.id)).count == 8 else { return nil }
    let roster = ReplayRoster(replay: row.replay, match: match, history: row)
    return roster.layout == nil ? nil : roster
  }

  @ViewBuilder private func playerMetrics(_ p: HistoryEntry.Player) -> some View {
    if let usage = p.usage {
      TokenCountText(count: usage)
    } else {
      Text(p.metrics)
    }
  }

  private func playerLine(_ p: HistoryEntry.Player, paired: Bool, team: TankSide?) -> some View {
    let won = !concealed && p.won
    let color = Color.seat(team?.paintKey ?? p.id)
    return HStack(spacing: paired ? 5 : 8) {
      Text(p.id).mono(11).foregroundStyle(color).frame(width: 18, height: 18)
        .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
        .accessibilityLabel([team?.title, p.id].compactMap { $0 }.joined(separator: " "))
      ParticipantFace(model: p.model, size: expanded ? 30 : 24)
      VStack(alignment: .leading, spacing: 3) {
        Text(expanded ? Hub.label(p.model) : p.label)
          .font(.footnote.weight(.medium))
          .lineLimit(paired ? 2 : nil).minimumScaleFactor(paired ? 0.86 : 1)
          .fixedSize(horizontal: false, vertical: true)
        if expanded && !wide && !concealed && !p.metrics.isEmpty {
          playerMetrics(p).font(.caption).foregroundStyle(Color.slate)
        }
      }
      if won {
        Image(systemName: "trophy.fill").font(.caption).foregroundStyle(Color.sand)
          .accessibilityLabel(tr("胜出", "Winner"))
      }
      Spacer(minLength: 2)
      if !paired && !concealed, let score = p.score {
        Text(String(score)).mono(12).foregroundStyle(won ? Color.sand : .slate)
          .accessibilityLabel(tr("得分 \(score)", "Score \(score)"))
      }
      if !paired && wide && !concealed && !p.metrics.isEmpty {
        playerMetrics(p).font(.caption).foregroundStyle(Color.slate)
          .frame(width: 156, alignment: .trailing)
      }
    }.frame(minHeight: expanded && !wide ? 44 : 24).padding(.vertical, expanded ? 2 : 0)
      .accessibilityElement(children: p.usage == nil ? .combine : .contain)
  }
}

struct ModelMark: View {
  let model: String

  var body: some View {
    let key = Cast.brand(model)
    Group {
      if let key, Cast.publicNames[key] != nil {
        Portrait(model: key).clipShape(Circle())
      } else if let key {
        Artwork(name: "mark-" + key, ext: "png")
      } else {
        Image(systemName: "cpu").resizable().scaledToFit().foregroundStyle(Color.slate)
      }
    }.frame(width: 15, height: 15).accessibilityHidden(true)
  }
}
