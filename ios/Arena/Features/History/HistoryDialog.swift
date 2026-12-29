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
  @State private var rows = [HistoryEntry]()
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
            search.frame(maxWidth: wide ? 260 : .infinity)
          }.padding(.horizontal, 12).padding(.bottom, 10)
          Color.rule.frame(height: 1)
          if failed {
            Button {
              Task { await load() }
            } label: {
              Label(
                tr("仅显示已有记录 · 重试", "Limited history · Retry"), systemImage: "wifi.exclamationmark"
              )
              .font(.caption).foregroundStyle(Color.sand).frame(maxWidth: .infinity, minHeight: 38)
            }
          }
          if loading && rows.isEmpty {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
          } else {
            ScrollViewReader { reader in
              ScrollView {
                LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                  if tab == .ranks { standings } else { matches(wide: wide) }
                }
              }.id(tab.rawValue + term)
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
    }.task { await load() }
  }

  private func load() async {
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
        rows = available.map { HistoryEntry($0, live: live && $0.key == current?.key) }
      }
    }
  }

  private var tabs: some View {
    let done = rows.filter(\.finished).count
    return HStack(spacing: 2) {
      ForEach(Tab.allCases, id: \.self) { item in
        let active = tab == item
        if item == .ranks { Color.rule.frame(width: 1, height: 16).padding(.horizontal, 3) }
        Button {
          if (tab == .ranks) != (item == .ranks) { query = "" }
          tab = item
          expanded = nil
          searching = false
        } label: {
          HStack(spacing: 4) {
            if item == .ranks { Image(systemName: "trophy").font(.caption2) }
            Text(item.title)
            if item != .ranks {
              let count = item == .all ? rows.count : item == .done ? done : rows.count - done
              Text("\(count)").monospacedDigit().opacity(0.8)
            }
          }
          .font(.system(size: 13, weight: active ? .bold : .medium))
          .lineLimit(1).minimumScaleFactor(0.76)
          .foregroundStyle(active ? Color.white : .slate)
          .frame(maxWidth: .infinity, minHeight: 32)
          .background(.white.opacity(active ? 0.1 : 0), in: RoundedRectangle(cornerRadius: 7))
          .frame(minHeight: 40).contentShape(Rectangle())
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
      TextField(hint, text: $query).focused($searching).submitLabel(.search)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .accessibilityIdentifier("history-query")
      if !query.isEmpty {
        Button {
          query = ""
        } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(Color.slate).frame(
            width: 30, height: 36)
        }.accessibilityLabel(tr("清空搜索", "Clear search"))
      }
    }
    .font(.subheadline).padding(.leading, 11).padding(.trailing, 5).frame(height: 38)
    .background(.white.opacity(0.025), in: RoundedRectangle(cornerRadius: 9))
    .overlay(RoundedRectangle(cornerRadius: 9).stroke(searching ? Color.ice : .rule))
  }

  private func empty(_ message: String) -> some View {
    Text(term.isEmpty ? message : tr("没有匹配的记录", "No matches"))
      .font(.subheadline).foregroundStyle(Color.slate)
      .frame(maxWidth: .infinity, minHeight: 90).accessibilityIdentifier("history-empty")
  }

  @ViewBuilder private func matches(wide: Bool) -> some View {
    let visible = HistoryEntry.visible(
      rows, current: current?.key,
      finished: tab == .all ? nil : tab == .done, term: term)
    if visible.isEmpty { empty(tr("暂无对局", "No games yet")) }
    ForEach(visible) { row in
      HistoryRow(
        row: row, wide: wide, active: row.id == current?.key,
        continuing: current == nil && library.resume(row.replay) > 0, expanded: row.id == expanded,
        concealed: !showsResult(row)
      ) {
        searching = false
        expanded = expanded == row.id ? nil : row.id
      } play: {
        searching = false
        choose(row)
      }.id(row.id)
    }
  }

  @ViewBuilder private var standings: some View {
    Picker(tr("显示赛果", "Results"), selection: $resultMode) {
      ForEach(ResultMode.allCases, id: \.self) { mode in Text(mode.title).tag(mode) }
    }.pickerStyle(.menu).accessibilityIdentifier("history-rank-results")
      .frame(maxWidth: .infinity, alignment: .trailing).padding(.horizontal, 8)
    if resultMode == .hidden {
      empty(tr("战绩已隐藏", "Results hidden"))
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
            HStack(spacing: 8) {
              Text("\(index + 1)").mono(12).foregroundStyle(index < 3 ? Color.sand : .slate)
                .frame(width: 17)
              ModelMark(model: record.id)
              Text(Hub.label(record.id)).font(.system(size: 13, weight: .medium))
                .fixedSize(horizontal: false, vertical: true)
              Spacer(minLength: 0)
              Text("\(record.wins)").bold().frame(width: 34)
              Text("\(record.played)").foregroundStyle(Color.slate).frame(width: 34)
              Text("\(record.percentage)%").foregroundStyle(Color.ice).frame(
                width: 48, alignment: .trailing)
            }.font(.caption.monospacedDigit()).padding(.horizontal, 14).padding(.vertical, 8)
              .frame(minHeight: 46)
              .overlay(alignment: .bottom) { Color.rule.frame(height: 1) }
          }
        } header: {
          HStack(spacing: 8) {
            Text(tr("模型", "Model"))
            Spacer()
            Text(tr("胜场", "Wins")).frame(width: 34)
            Text(tr("参赛", "Plays")).frame(width: 34)
            Text(tr("胜率", "Rate")).frame(width: 48, alignment: .trailing)
          }.font(.caption.bold()).foregroundStyle(Color.slate).padding(.horizontal, 14)
            .frame(height: 34).background(Color(rgb: 0x151c2a))
        }
      }
    }
  }
}

private struct HistoryRow: View {
  let row: HistoryEntry
  let wide: Bool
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
            .frame(width: 36, height: 44).contentShape(Rectangle())
        }.accessibilityLabel(tr("对局 #\(row.replay.id) 详情", "Match #\(row.replay.id) details"))
          .accessibilityIdentifier("history-details-\(row.replay.id)")
      }.padding(.trailing, -6)
      ForEach(row.players) { player in
        playerLine(player)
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
      if expanded {
        HStack {
          if !concealed {
            Text(row.result).foregroundStyle(Color.sand)
              .accessibilityIdentifier("history-result-\(row.replay.id)")
          }
          Spacer()
          if !row.seed.isEmpty { Text(tr("种子 ", "Seed ") + row.seed).monospacedDigit() }
        }.font(.caption).padding(.top, 9).foregroundStyle(Color.slate)
      }
    }
    .padding(.horizontal, 15).padding(.top, 3).padding(.bottom, 13)
    .background(active ? Color.ice.opacity(0.055) : expanded ? .white.opacity(0.03) : .clear)
    .overlay(alignment: .leading) { if active { Color.ice.frame(width: 2) } }
    .overlay(alignment: .bottom) { Color.rule.frame(height: 1) }
  }

  @ViewBuilder private func playerMetrics(_ p: HistoryEntry.Player) -> some View {
    if let usage = p.usage {
      TokenCountText(count: usage)
    } else {
      Text(p.metrics)
    }
  }

  private func playerLine(_ p: HistoryEntry.Player) -> some View {
    let won = !concealed && p.won
    return HStack(spacing: 8) {
      Text(p.id).mono(11).foregroundStyle(Color.seat(p.id)).frame(width: 18, height: 18)
        .background(Color.seat(p.id).opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
      ParticipantFace(model: p.model, size: expanded ? 30 : 24)
      VStack(alignment: .leading, spacing: 3) {
        Text(expanded ? Hub.label(p.model) : p.label)
          .font(.system(size: 13, weight: .medium))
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
      if !concealed, let score = p.score {
        Text(String(score)).mono(12).foregroundStyle(won ? Color.sand : .slate)
          .accessibilityLabel(tr("得分 \(score)", "Score \(score)"))
      }
      if wide && !concealed && !p.metrics.isEmpty {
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
